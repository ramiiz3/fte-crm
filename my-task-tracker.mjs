import {randomUUID} from "node:crypto";

const STATUSES = ["To Do", "In Progress", "Review", "Done"];
const PRIORITIES = ["Low", "Medium", "High", "Urgent"];
const stamp = () => new Date().toISOString();
const localDay = (value=new Date()) => new Intl.DateTimeFormat("en-CA",{timeZone:"Asia/Kolkata",year:"numeric",month:"2-digit",day:"2-digit"}).format(new Date(value));
const text = (value, label, max=5000, required=false) => {
  const valueText = String(value ?? "").trim();
  if (required && !valueText) throw Object.assign(new Error(label + " is required"), {status:400});
  if (valueText.length > max) throw Object.assign(new Error(label + " is too long"), {status:400});
  return valueText;
};
const date = (value, label) => {
  const v = text(value, label, 10);
  if (!v) return "";
  const parsed = new Date(v + "T00:00:00.000Z");
  if (!/^\d{4}-\d{2}-\d{2}$/.test(v) || !Number.isFinite(parsed.valueOf()) || parsed.toISOString().slice(0,10) !== v) {
    throw Object.assign(new Error("Invalid " + label), {status:400});
  }
  return v;
};
const fail = (status, message) => { throw Object.assign(new Error(message), {status}); };
const activeStatus = (status) => STATUSES.includes(status) ? status : fail(400, "Invalid task status");
const activePriority = (priority) => PRIORITIES.includes(priority) ? priority : fail(400, "Invalid task priority");
const brandLogo = (value, fallback="") => {
  if (value === undefined || value === null) return fallback;
  const dataUrl = text(value, "Brand logo", 1_500_000);
  if (!dataUrl) return "";
  const match = dataUrl.match(/^data:image\/(png|jpeg|webp);base64,([A-Za-z0-9+/]+={0,2})$/);
  if (!match) fail(400, "Upload a PNG, JPG or WebP brand logo");
  const bytes = Buffer.from(match[2], "base64");
  if (!bytes.length || bytes.length > 1_000_000) fail(413, "Brand logos must be 1 MB or smaller");
  const valid = match[1] === "png" ? bytes.subarray(0,8).toString("hex") === "89504e470d0a1a0a"
    : match[1] === "jpeg" ? bytes[0] === 0xff && bytes[1] === 0xd8 && bytes[2] === 0xff
    : bytes.subarray(0,4).toString("ascii") === "RIFF" && bytes.subarray(8,12).toString("ascii") === "WEBP";
  if (!valid) fail(400, "The selected file is not a valid PNG, JPG or WebP image");
  return dataUrl;
};

export function installMyTaskTracker(db, {isActiveUser = () => true, canOwnTracker = u => u.role === "Admin", canAccessEvent = () => true, now = stamp} = {}) {
  db.exec(`
    CREATE TABLE IF NOT EXISTS my_tracker_brands(
      id TEXT PRIMARY KEY,
      owner_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
      name TEXT NOT NULL COLLATE NOCASE,
      description TEXT NOT NULL DEFAULT '',
      logo_data_url TEXT NOT NULL DEFAULT '',
      created_at TEXT NOT NULL,
      updated_at TEXT NOT NULL,
      UNIQUE(owner_id,name)
    );
    CREATE TABLE IF NOT EXISTS my_tracker_tasks(
      id TEXT PRIMARY KEY,
      owner_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
      assignee_id TEXT REFERENCES users(id) ON DELETE SET NULL,
      brand_id TEXT REFERENCES my_tracker_brands(id) ON DELETE SET NULL,
      event_id TEXT NOT NULL DEFAULT '',
      title TEXT NOT NULL,
      description TEXT NOT NULL DEFAULT '',
      status TEXT NOT NULL DEFAULT 'To Do' CHECK(status IN ('To Do','In Progress','Review','Done')),
      priority TEXT NOT NULL DEFAULT 'Medium' CHECK(priority IN ('Low','Medium','High','Urgent')),
      start_date TEXT NOT NULL DEFAULT '',
      due_date TEXT NOT NULL DEFAULT '',
      sort_order INTEGER NOT NULL DEFAULT 0,
      created_at TEXT NOT NULL,
      updated_at TEXT NOT NULL,
      completed_at TEXT NOT NULL DEFAULT ''
    );
    CREATE INDEX IF NOT EXISTS my_tracker_tasks_owner ON my_tracker_tasks(owner_id,updated_at);
    CREATE INDEX IF NOT EXISTS my_tracker_tasks_assignee ON my_tracker_tasks(assignee_id,updated_at);
    CREATE INDEX IF NOT EXISTS my_tracker_tasks_due ON my_tracker_tasks(due_date,status);
    CREATE TABLE IF NOT EXISTS my_tracker_attachments(
      id TEXT PRIMARY KEY,
      task_id TEXT NOT NULL REFERENCES my_tracker_tasks(id) ON DELETE CASCADE,
      uploader_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
      file_name TEXT NOT NULL,
      mime_type TEXT NOT NULL,
      size_bytes INTEGER NOT NULL,
      data_url TEXT NOT NULL,
      created_at TEXT NOT NULL
    );
    CREATE INDEX IF NOT EXISTS my_tracker_attachments_task ON my_tracker_attachments(task_id,created_at);
    CREATE TABLE IF NOT EXISTS my_tracker_comments(
      id TEXT PRIMARY KEY,
      task_id TEXT NOT NULL REFERENCES my_tracker_tasks(id) ON DELETE CASCADE,
      user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
      body TEXT NOT NULL,
      created_at TEXT NOT NULL
    );
    CREATE INDEX IF NOT EXISTS my_tracker_comments_task ON my_tracker_comments(task_id,created_at);
    CREATE TABLE IF NOT EXISTS my_tracker_time_entries(
      id TEXT PRIMARY KEY,
      task_id TEXT NOT NULL REFERENCES my_tracker_tasks(id) ON DELETE CASCADE,
      user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
      started_at TEXT NOT NULL,
      ended_at TEXT NOT NULL DEFAULT '',
      seconds INTEGER NOT NULL DEFAULT 0
    );
    CREATE UNIQUE INDEX IF NOT EXISTS my_tracker_one_active_timer
      ON my_tracker_time_entries(user_id) WHERE ended_at='';
    CREATE TABLE IF NOT EXISTS my_tracker_kpis(
      id TEXT PRIMARY KEY,
      owner_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
      name TEXT NOT NULL,
      unit TEXT NOT NULL DEFAULT '',
      target REAL NOT NULL DEFAULT 0,
      current REAL NOT NULL DEFAULT 0,
      period TEXT NOT NULL DEFAULT '',
      created_at TEXT NOT NULL,
      updated_at TEXT NOT NULL
    );
    CREATE TABLE IF NOT EXISTS my_tracker_okrs(
      id TEXT PRIMARY KEY,
      owner_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
      title TEXT NOT NULL,
      description TEXT NOT NULL DEFAULT '',
      period TEXT NOT NULL DEFAULT '',
      progress INTEGER NOT NULL DEFAULT 0 CHECK(progress BETWEEN 0 AND 100),
      status TEXT NOT NULL DEFAULT 'On track',
      due_date TEXT NOT NULL DEFAULT '',
      created_at TEXT NOT NULL,
      updated_at TEXT NOT NULL
    );
    CREATE TABLE IF NOT EXISTS my_tracker_posts(
      id TEXT PRIMARY KEY,
      owner_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
      body TEXT NOT NULL,
      image_data_url TEXT NOT NULL DEFAULT '',
      created_at TEXT NOT NULL
    );
    CREATE TABLE IF NOT EXISTS my_tracker_notifications(
      id TEXT PRIMARY KEY,
      user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
      actor_id TEXT REFERENCES users(id) ON DELETE SET NULL,
      task_id TEXT REFERENCES my_tracker_tasks(id) ON DELETE CASCADE,
      kind TEXT NOT NULL,
      message TEXT NOT NULL,
      created_at TEXT NOT NULL,
      read_at TEXT NOT NULL DEFAULT ''
    );
    CREATE INDEX IF NOT EXISTS my_tracker_notifications_user ON my_tracker_notifications(user_id,created_at);
  `);
  const brandColumns=new Set(db.prepare("PRAGMA table_info(my_tracker_brands)").all().map(column=>column.name));
  if(!brandColumns.has("logo_data_url")) db.exec("ALTER TABLE my_tracker_brands ADD COLUMN logo_data_url TEXT NOT NULL DEFAULT '';");


  const tx = fn => {
    if (db.isTransaction) return fn();
    db.exec("BEGIN IMMEDIATE");
    try { const result = fn(); db.exec("COMMIT"); return result; }
    catch (error) { db.exec("ROLLBACK"); throw error; }
  };
  const userRow = id => db.prepare("SELECT id,name,role FROM users WHERE id=?").get(id);
  const userName = id => userRow(id)?.name || "Former team member";
  const checkActive = id => {
    const u = userRow(id);
    if (!u || !isActiveUser(id)) fail(400, "Select an active CRM team member");
    return u;
  };
  const visibleTask = (u, id, crmBrandId="") => {
    const row = db.prepare("SELECT * FROM my_tracker_tasks WHERE id=? AND (owner_id=? OR assignee_id=?)").get(id,u.id,u.id);
    if (!row) fail(404, "Task not found or not assigned to you");
    if (row.owner_id!==u.id && row.event_id && !canAccessEvent(u,row.event_id,crmBrandId)) fail(404,"Task not found or not assigned to you");
    return row;
  };
  const ownerTask = (u,id) => {
    const row = db.prepare("SELECT * FROM my_tracker_tasks WHERE id=? AND owner_id=?").get(id,u.id);
    if (!row) fail(404, "Task not found in your personal tracker");
    return row;
  };
  const taskView = (row, viewerId) => {
    const commentCount = db.prepare("SELECT COUNT(*) AS n FROM my_tracker_comments WHERE task_id=?").get(row.id).n;
    const timeSeconds = db.prepare("SELECT COALESCE(SUM(CASE WHEN ended_at='' THEN max(0,CAST((julianday('now')-julianday(started_at))*86400 AS INTEGER)) ELSE seconds END),0) AS n FROM my_tracker_time_entries WHERE task_id=?").get(row.id).n;
    const attachmentCount = db.prepare("SELECT COUNT(*) AS n FROM my_tracker_attachments WHERE task_id=?").get(row.id).n;
    return {
      id:row.id, ownerId:row.owner_id, ownerName:userName(row.owner_id), brandName:row.brand_id?db.prepare("SELECT name FROM my_tracker_brands WHERE id=? AND owner_id=?").get(row.brand_id,row.owner_id)?.name||"": "",
      assigneeId:row.assignee_id||"", assigneeName:row.assignee_id?userName(row.assignee_id):"",
      brandId:row.brand_id||"", eventId:row.event_id||"", title:row.title,
      description:row.description, status:row.status, priority:row.priority,
      startDate:row.start_date, dueDate:row.due_date, sortOrder:row.sort_order,
      createdAt:row.created_at, updatedAt:row.updated_at, completedAt:row.completed_at,
      commentCount, attachmentCount, timeSeconds, access:row.owner_id===viewerId?"owner":"assignee"
    };
  };
  const listTasks = (u,crmBrandId="") => {
    const rows = db.prepare(`
      SELECT t.*,b.name AS brand_name FROM my_tracker_tasks t
      LEFT JOIN my_tracker_brands b ON b.id=t.brand_id
      WHERE t.owner_id=? OR t.assignee_id=?
      ORDER BY CASE t.priority WHEN 'Urgent' THEN 0 WHEN 'High' THEN 1 WHEN 'Medium' THEN 2 ELSE 3 END,
        CASE WHEN t.due_date='' THEN 1 ELSE 0 END,t.due_date,t.updated_at DESC
    `).all(u.id,u.id);
    return rows.filter(row=>row.owner_id===u.id||!row.event_id||canAccessEvent(u,row.event_id,crmBrandId))
      .map(row=>({...taskView(row,u.id),brandName:row.brand_name||""}));
  };
  const notify = (userId,actorId,taskId,kind,message) => {
    if (!userId || userId===actorId) return;
    db.prepare("INSERT INTO my_tracker_notifications(id,user_id,actor_id,task_id,kind,message,created_at) VALUES(?,?,?,?,?,?,?)")
      .run(randomUUID(),userId,actorId,taskId,kind,message,now());
  };
  const ensureEvent = (u, eventId, crmBrandId) => {
    if (!eventId) return "";
    const exists = db.prepare("SELECT id FROM records WHERE id=? AND kind='events'").get(eventId);
    if (!exists) fail(400,"Select a valid CRM event");
    if (!canAccessEvent(u,eventId,crmBrandId)) fail(403,"You do not have access to the selected event");
    const hasV5 = !!db.prepare("SELECT 1 FROM sqlite_master WHERE type='table' AND name='v5_events'").get();
    if (hasV5) {
      const row = db.prepare("SELECT brand_id FROM v5_events WHERE id=?").get(eventId);
      if (!row || (crmBrandId && row.brand_id!==crmBrandId)) fail(400,"The selected event does not belong to the active CRM brand");
    }
    return eventId;
  };
  const ensureBrand = (u,id) => {
    if (!id) return "";
    const row = db.prepare("SELECT id FROM my_tracker_brands WHERE id=? AND owner_id=?").get(id,u.id);
    if (!row) fail(400,"Workspace not found in your personal tracker");
    return id;
  };
  const taskInput = (u,input,old,crmBrandId) => {
    const title = text(input.title ?? old?.title,"Task title",200,true);
    const description = text(input.description ?? old?.description,"Description",10000);
    const status = activeStatus(input.status ?? old?.status ?? "To Do");
    const priority = activePriority(input.priority ?? old?.priority ?? "Medium");
    const startDate = date(input.startDate ?? old?.start_date ?? "","start date");
    const dueDate = date(input.dueDate ?? old?.due_date ?? "","due date");
    if (startDate && dueDate && dueDate < startDate) fail(400,"Due date cannot be before the start date");
    const brandId = ensureBrand(u,input.brandId ?? old?.brand_id ?? "");
    const eventId = ensureEvent(u,input.eventId ?? old?.event_id ?? "",crmBrandId);
    const assigneeId = input.assigneeId === undefined ? (old?.assignee_id||"") : text(input.assigneeId,"Assignee",100);
    if (assigneeId) {
      const assignee=checkActive(assigneeId);
      if (eventId && !canAccessEvent(assignee,eventId,crmBrandId)) fail(400,"The selected teammate does not have access to this event");
    }
    return {title,description,status,priority,startDate,dueDate,brandId,eventId,assigneeId};
  };
  const attachments = (u,taskId,crmBrandId="") => {
    visibleTask(u,taskId,crmBrandId);
    return db.prepare("SELECT id,task_id,uploader_id,file_name,mime_type,size_bytes,data_url,created_at FROM my_tracker_attachments WHERE task_id=? ORDER BY created_at")
      .all(taskId).map(a=>({id:a.id,taskId:a.task_id,uploaderId:a.uploader_id,uploaderName:userName(a.uploader_id),fileName:a.file_name,mimeType:a.mime_type,sizeBytes:a.size_bytes,dataUrl:a.data_url,createdAt:a.created_at}));
  };
  const comments = (u,taskId,crmBrandId="") => {
    visibleTask(u,taskId,crmBrandId);
    return db.prepare("SELECT c.id,c.task_id,c.user_id,c.body,c.created_at FROM my_tracker_comments c WHERE c.task_id=? ORDER BY c.created_at")
      .all(taskId).map(c=>({id:c.id,taskId:c.task_id,userId:c.user_id,userName:userName(c.user_id),body:c.body,createdAt:c.created_at}));
  };
  const analytics = (tasks,ownerId,days=30) => {
    const cutoff = days===0 ? "0000-01-01" : localDay(Date.now()-days*86400000);
    const allOwned = tasks.filter(t=>t.ownerId===ownerId);
    const owned = days===0 ? allOwned : allOwned.filter(t=>localDay(t.createdAt)>=cutoff);
    const active = owned.filter(t=>t.status!=="Done");
    const done = owned.filter(t=>t.status==="Done");
    const today = localDay();
    const overdue = active.filter(t=>t.dueDate && t.dueDate<today);
    const createdRange = owned.filter(t=>localDay(t.createdAt)>=cutoff);
    const denominator = owned.length;
    const completion = denominator ? Math.round(done.length/denominator*100) : 0;
    const todayDate = new Date(localDay()+"T00:00:00.000Z");
    const weekAgo = new Date(todayDate.getTime()-6*86400000).toISOString().slice(0,10);
    const weekTasks = allOwned.filter(t=>localDay(t.createdAt)>=weekAgo);
    const activity = Array.from({length:7},(_,i)=>{
      const d=new Date(todayDate.getTime()-(6-i)*86400000).toISOString().slice(0,10);
      return {date:d,label:new Date(d+"T00:00:00").toLocaleDateString("en-US",{weekday:"short"}),created:allOwned.filter(t=>localDay(t.createdAt)===d).length,completed:allOwned.filter(t=>t.status==="Done"&&t.completedAt&&localDay(t.completedAt)===d).length};
    });
    const heatmap = Array.from({length:90},(_,i)=>{
      const d=new Date(todayDate.getTime()-(89-i)*86400000).toISOString().slice(0,10);
      return {date:d,count:allOwned.filter(t=>localDay(t.createdAt)===d||t.completedAt&&localDay(t.completedAt)===d).length};
    });
    const seconds = db.prepare("SELECT COALESCE(SUM(CASE WHEN e.ended_at='' THEN max(0,CAST((julianday('now')-julianday(e.started_at))*86400 AS INTEGER)) ELSE e.seconds END),0) AS n FROM my_tracker_time_entries e JOIN my_tracker_tasks t ON t.id=e.task_id WHERE t.owner_id=? AND e.started_at>=?").get(ownerId,cutoff+"T00:00:00.000Z").n;
    return {
      total:owned.length,toDo:active.filter(t=>t.status==="To Do").length,
      inProgress:active.filter(t=>t.status==="In Progress").length,
      review:active.filter(t=>t.status==="Review").length,done:done.length,
      urgent:active.filter(t=>t.priority==="Urgent").length,overdue:overdue.length,
      completion,createdThisWeek:weekTasks.length,createdInRange:createdRange.length,
      seconds,weekRate:denominator?Math.round(done.length/denominator*100):0,
      activity,heatmap,statusBreakdown:STATUSES.map(status=>({status,count:owned.filter(t=>t.status===status).length}))
    };
  };
  const bootstrap = (u,crmBrandId="",selectedEvent="") => {
    const tasks=listTasks(u,crmBrandId);
    const ownerAccess=canOwnTracker(u);
    const brands=ownerAccess?db.prepare("SELECT * FROM my_tracker_brands WHERE owner_id=? ORDER BY name COLLATE NOCASE").all(u.id)
      .map(b=>({id:b.id,name:b.name,description:b.description,logoDataUrl:b.logo_data_url||"",createdAt:b.created_at,updatedAt:b.updated_at,taskCount:db.prepare("SELECT COUNT(*) AS n FROM my_tracker_tasks WHERE owner_id=? AND brand_id=?").get(u.id,b.id).n})):[];
    const team=ownerAccess?db.prepare("SELECT id,name,role FROM users ORDER BY name COLLATE NOCASE").all().filter(x=>x.id!==u.id&&isActiveUser(x.id)&&(!selectedEvent||canAccessEvent(x,selectedEvent,crmBrandId))):[];
    const kpis=ownerAccess?db.prepare("SELECT * FROM my_tracker_kpis WHERE owner_id=? ORDER BY created_at DESC").all(u.id).map(k=>({id:k.id,name:k.name,unit:k.unit,target:k.target,current:k.current,period:k.period,createdAt:k.created_at})):[];
    const okrs=ownerAccess?db.prepare("SELECT * FROM my_tracker_okrs WHERE owner_id=? ORDER BY created_at DESC").all(u.id).map(o=>({id:o.id,title:o.title,description:o.description,period:o.period,progress:o.progress,status:o.status,dueDate:o.due_date,createdAt:o.created_at})):[];
    const posts=ownerAccess?db.prepare("SELECT * FROM my_tracker_posts WHERE owner_id=? ORDER BY created_at DESC LIMIT 30").all(u.id).map(p=>({id:p.id,body:p.body,imageDataUrl:p.image_data_url,createdAt:p.created_at})):[];
    const notifications=db.prepare("SELECT n.*,u.name AS actor_name,t.owner_id AS task_owner_id,t.assignee_id AS task_assignee_id,t.event_id AS task_event_id FROM my_tracker_notifications n LEFT JOIN users u ON u.id=n.actor_id LEFT JOIN my_tracker_tasks t ON t.id=n.task_id WHERE n.user_id=? ORDER BY n.created_at DESC LIMIT 100").all(u.id)
      .filter(n=>!n.task_id || (n.task_owner_id===u.id || n.task_assignee_id===u.id) && (!n.task_event_id || canAccessEvent(u,n.task_event_id,crmBrandId)))
      .slice(0,50).map(n=>({id:n.id,taskId:n.task_id||"",kind:n.kind,message:n.message,actorName:n.actor_name||"CRM",createdAt:n.created_at,read:!!n.read_at}));
    const own=tasks.filter(t=>t.ownerId===u.id);
    return {tasks,brands,team,kpis,okrs,posts,notifications,summary:ownerAccess?analytics(own,u.id,30):analytics([],u.id,30),crmBrandId,selectedEvent,viewerId:u.id,viewerName:u.name,canManageTracker:ownerAccess};
  };

  function handleTask(u,id,method,b,crmBrandId) {
    if(method==="GET") {
      const row=visibleTask(u,id,crmBrandId);
      return {task:taskView(row,u.id),comments:comments(u,id,crmBrandId),attachments:attachments(u,id,crmBrandId)};
    }
    if(method==="PUT") {
      const old=visibleTask(u,id,crmBrandId);
      if(old.owner_id!==u.id) {
        const keys=Object.keys(b||{});
        if(keys.length!==1||keys[0]!=="status") fail(403,"Assigned teammates can only update task status; the owner manages task details");
        const status=activeStatus(b.status);
        tx(()=>{
          if(status==="Done"){
            for(const entry of db.prepare("SELECT * FROM my_tracker_time_entries WHERE task_id=? AND ended_at=''").all(id)){
              const end=now(),seconds=Math.max(0,Math.round((Date.parse(end)-Date.parse(entry.started_at))/1000));
              db.prepare("UPDATE my_tracker_time_entries SET ended_at=?,seconds=? WHERE id=?").run(end,seconds,entry.id);
            }
          }
          db.prepare("UPDATE my_tracker_tasks SET status=?,completed_at=?,updated_at=? WHERE id=?").run(status,status==="Done"?now():"",now(),id);
          notify(old.owner_id,u.id,id,"status","Task status updated by "+userName(u.id));
        });
        return {task:taskView(visibleTask(u,id,crmBrandId),u.id)};
      }
      const value=taskInput(u,b||{},old,crmBrandId);
      tx(()=>{
        if(value.status==="Done"){
          for(const entry of db.prepare("SELECT * FROM my_tracker_time_entries WHERE task_id=? AND ended_at=''").all(id)){
            const end=now(),seconds=Math.max(0,Math.round((Date.parse(end)-Date.parse(entry.started_at))/1000));
            db.prepare("UPDATE my_tracker_time_entries SET ended_at=?,seconds=? WHERE id=?").run(end,seconds,entry.id);
          }
        }
        db.prepare("UPDATE my_tracker_tasks SET assignee_id=?,brand_id=?,event_id=?,title=?,description=?,status=?,priority=?,start_date=?,due_date=?,updated_at=?,completed_at=? WHERE id=?")
          .run(value.assigneeId||null,value.brandId||null,value.eventId,value.title,value.description,value.status,value.priority,value.startDate,value.dueDate,now(),value.status==="Done"?(old.completed_at||now()):"",id);
        if(value.assigneeId!==old.assignee_id){
          if(old.assignee_id){
            const activeEntry=db.prepare("SELECT * FROM my_tracker_time_entries WHERE task_id=? AND user_id=? AND ended_at=''").get(id,old.assignee_id);
            if(activeEntry){const end=now(),seconds=Math.max(0,Math.round((Date.parse(end)-Date.parse(activeEntry.started_at))/1000));db.prepare("UPDATE my_tracker_time_entries SET ended_at=?,seconds=? WHERE id=?").run(end,seconds,activeEntry.id);}
          }
          if(value.assigneeId)notify(value.assigneeId,u.id,id,"assigned","New task assigned to you: "+value.title);
        }
      });
      return {task:taskView(visibleTask(u,id,crmBrandId),u.id)};
    }
    if(method==="DELETE") {
      ownerTask(u,id);
      tx(()=>db.prepare("DELETE FROM my_tracker_tasks WHERE id=?").run(id));
      return {ok:true};
    }
    fail(405,"Unsupported task operation");
  }

  async function handle(u,path,method,readBody,headers={}) {
    const prefix="/api/my-task-tracker";
    const route=path.slice(prefix.length);
    const parts=route.split("/").filter(Boolean);
    const crmBrandId=String(headers.crmBrandId||"");
    const requireOwner=()=>{if(!canOwnTracker(u))fail(403,"Only the personal tracker owner can manage this workspace");};
    if(!parts.length && method==="GET") return {status:200,body:bootstrap(u,crmBrandId,String(headers.selectedEvent||""))};
    if(parts[0]==="analytics") {
      if(method!=="GET" || !canOwnTracker(u)) fail(403,"Personal analytics are available only to the tracker owner");
      const days=parts[1]==="all"?0:Number(parts[1]);
      if(![0,7,30,90].includes(days)) fail(400,"Choose 7, 30, 90 or all-time analytics");
      const tasks=listTasks(u,crmBrandId);
      return {status:200,body:{summary:analytics(tasks,u.id,days),days}};
    }
    if(parts[0]==="brands") {
      if(parts.length===1&&method==="POST") {
        requireOwner();
        const b=await readBody(),name=text(b.name,"Workspace name",100,true),description=text(b.description,"Description",1000),logoDataUrl=brandLogo(b.logoDataUrl);
        const id=randomUUID(),time=now();
        try{tx(()=>db.prepare("INSERT INTO my_tracker_brands(id,owner_id,name,description,logo_data_url,created_at,updated_at) VALUES(?,?,?,?,?,?,?)").run(id,u.id,name,description,logoDataUrl,time,time));}
        catch(e){if(/UNIQUE|constraint/i.test(e.message))fail(409,"A workspace with that name already exists");throw e;}
        return {status:201,body:{id,name,description,logoDataUrl,createdAt:time,updatedAt:time,taskCount:0}};
      }
      const id=parts[1];if(!id)fail(404,"Workspace not found");
      const old=db.prepare("SELECT * FROM my_tracker_brands WHERE id=? AND owner_id=?").get(id,u.id);
      if(!old)fail(404,"Workspace not found");
      if(method==="PUT") {
        requireOwner();
        const b=await readBody(),name=text(b.name??old.name,"Workspace name",100,true),description=text(b.description??old.description,"Description",1000),logoDataUrl=b.clearLogo===true?"":brandLogo(b.logoDataUrl,old.logo_data_url||"");
        try{tx(()=>db.prepare("UPDATE my_tracker_brands SET name=?,description=?,logo_data_url=?,updated_at=? WHERE id=? AND owner_id=?").run(name,description,logoDataUrl,now(),id,u.id));}
        catch(e){if(/UNIQUE|constraint/i.test(e.message))fail(409,"A workspace with that name already exists");throw e;}
        return {status:200,body:{ok:true}};
      }
      if(method==="DELETE") {
        requireOwner();
        const count=db.prepare("SELECT COUNT(*) AS n FROM my_tracker_tasks WHERE owner_id=? AND brand_id=?").get(u.id,id).n;
        if(count)fail(409,"Move the workspace tasks to another workspace before deleting it");
        tx(()=>db.prepare("DELETE FROM my_tracker_brands WHERE id=? AND owner_id=?").run(id,u.id));
        return {status:200,body:{ok:true}};
      }
      fail(405,"Unsupported workspace operation");
    }
    if(parts[0]==="tasks") {
      const id=parts[1];
      if(!id && method==="POST") {
        requireOwner();
        const b=await readBody(),value=taskInput(u,b||{},null,crmBrandId),taskId=randomUUID(),time=now();
        tx(()=>{
          db.prepare("INSERT INTO my_tracker_tasks(id,owner_id,assignee_id,brand_id,event_id,title,description,status,priority,start_date,due_date,created_at,updated_at,completed_at) VALUES(?,?,?,?,?,?,?,?,?,?,?,?,?,?)")
            .run(taskId,u.id,value.assigneeId||null,value.brandId||null,value.eventId,value.title,value.description,value.status,value.priority,value.startDate,value.dueDate,time,time,value.status==="Done"?time:"");
          if(value.assigneeId) notify(value.assigneeId,u.id,taskId,"assigned","New task assigned to you: "+value.title);
        });
        return {status:201,body:{task:taskView(db.prepare("SELECT * FROM my_tracker_tasks WHERE id=?").get(taskId),u.id)}};
      }
      if(!id)fail(404,"Task not found");
      if(parts[2]==="comments") {
        visibleTask(u,id,crmBrandId);
        if(method==="GET") return {status:200,body:{comments:comments(u,id,crmBrandId)}};
        if(method==="POST") {
          const b=await readBody(),body=text(b.body,"Comment",3000,true),task=visibleTask(u,id,crmBrandId),commentId=randomUUID(),time=now();
          tx(()=>{
            db.prepare("INSERT INTO my_tracker_comments VALUES(?,?,?,?,?)").run(commentId,id,u.id,body,time);
            const recipient=task.owner_id===u.id?task.assignee_id:task.owner_id;
            notify(recipient,u.id,id,"comment","New comment on task: "+task.title);
          });
          return {status:201,body:{id:commentId,taskId:id,userId:u.id,userName:userName(u.id),body,createdAt:time}};
        }
        fail(405,"Unsupported comments operation");
      }
      if(parts[2]==="attachments") {
        const task=visibleTask(u,id,crmBrandId);
        if(parts.length===3 && method==="GET") return {status:200,body:{attachments:attachments(u,id,crmBrandId)}};
        if(parts.length===3 && method==="POST") {
          const b=await readBody(),fileName=text(b.fileName,"File name",180,true).replace(/[\\/\\\\]/g,"_");
          const mimeType=text(b.mimeType,"File type",80,true),dataUrl=text(b.dataUrl,"File data",2_850_000,true);
          const allowed=new Set(["image/png","image/jpeg","image/webp","application/pdf"]);
          if(!allowed.has(mimeType)) fail(400,"Attach a PNG, JPEG, WebP or PDF file");
          const match=dataUrl.match(/^data:([^;,]+);base64,([A-Za-z0-9+/=]+)$/);
          if(!match||match[1]!==mimeType) fail(400,"Invalid attachment data");
          const sizeBytes=Buffer.from(match[2],"base64").length;
          if(!sizeBytes||sizeBytes>2_000_000) fail(413,"Attachments must be 2 MB or smaller");
          const attachmentId=randomUUID(),time=now();
          tx(()=>db.prepare("INSERT INTO my_tracker_attachments VALUES(?,?,?,?,?,?,?,?)").run(attachmentId,id,u.id,fileName,mimeType,sizeBytes,dataUrl,time));
          return {status:201,body:{id:attachmentId,taskId:id,fileName,mimeType,sizeBytes,createdAt:time}};
        }
        if(parts[3] && method==="DELETE") {
          const row=db.prepare("SELECT * FROM my_tracker_attachments WHERE id=? AND task_id=?").get(parts[3],id);
          if(!row || (task.owner_id!==u.id && row.uploader_id!==u.id)) fail(404,"Attachment not found");
          db.prepare("DELETE FROM my_tracker_attachments WHERE id=? AND task_id=?").run(parts[3],id);
          return {status:200,body:{ok:true}};
        }
        fail(405,"Unsupported attachment operation");
      }
      if(parts[2]==="timer") {
        const task=visibleTask(u,id,crmBrandId);
        if(parts[3]==="status" && method==="GET") {
          const entry=db.prepare("SELECT * FROM my_tracker_time_entries WHERE user_id=? AND ended_at=''").get(u.id);
          return {status:200,body:{active:entry?{taskId:entry.task_id,startedAt:entry.started_at}:null}};
        }
        if(method!=="POST")fail(405,"Unsupported timer operation");
        const b=await readBody();
        if(parts[3]==="start") {
          if(task.status==="Done")fail(409,"Completed tasks cannot be timed. Reopen the task first.");
          const already=db.prepare("SELECT id,task_id FROM my_tracker_time_entries WHERE user_id=? AND ended_at=''").get(u.id);
          if(already)fail(409,"You already have an active timer. Stop it before starting another.");
          const entryId=randomUUID(),time=now();
          tx(()=>db.prepare("INSERT INTO my_tracker_time_entries VALUES(?,?,?,?,?,0)").run(entryId,id,u.id,time,""));
          return {status:201,body:{ok:true,entryId,startedAt:time}};
        }
        if(parts[3]==="stop") {
          const entry=db.prepare("SELECT * FROM my_tracker_time_entries WHERE task_id=? AND user_id=? AND ended_at=''").get(id,u.id);
          if(!entry)fail(409,"There is no active timer for this task");
          const end=now(),seconds=Math.max(0,Math.round((Date.parse(end)-Date.parse(entry.started_at))/1000));
          tx(()=>db.prepare("UPDATE my_tracker_time_entries SET ended_at=?,seconds=? WHERE id=?").run(end,seconds,entry.id));
          return {status:200,body:{ok:true,seconds}};
        }
        fail(404,"Unknown timer action");
      }
      if(parts.length===2)return {status:200,body:handleTask(u,id,method,method==="PUT"?await readBody():{},crmBrandId)};
      fail(404,"Unknown task action");
    }
    if(parts[0]==="kpis") {
      if(parts.length===1&&method==="POST") {
        requireOwner();
        const b=await readBody(),name=text(b.name,"KPI name",150,true),unit=text(b.unit,"Unit",40),target=Number(b.target),current=Number(b.current||0);
        if(!Number.isFinite(target)||target<=0||!Number.isFinite(current)||current<0)fail(400,"Enter a positive target and a valid current value");
        const id=randomUUID(),time=now();tx(()=>db.prepare("INSERT INTO my_tracker_kpis VALUES(?,?,?,?,?,?,?,?,?)").run(id,u.id,name,unit,target,current,text(b.period,"Period",60),time,time));
        return {status:201,body:{id,name,unit,target,current,period:text(b.period,"Period",60),createdAt:time}};
      }
      const id=parts[1];if(!id)fail(404,"KPI not found");
      const old=db.prepare("SELECT * FROM my_tracker_kpis WHERE id=? AND owner_id=?").get(id,u.id);if(!old)fail(404,"KPI not found");
      if(method==="PUT") {
        requireOwner();
        const b=await readBody(),name=text(b.name??old.name,"KPI name",150,true),unit=text(b.unit??old.unit,"Unit",40),target=Number(b.target??old.target),current=Number(b.current??old.current);
        if(!Number.isFinite(target)||target<=0||!Number.isFinite(current)||current<0)fail(400,"Enter a positive target and a valid current value");
        tx(()=>db.prepare("UPDATE my_tracker_kpis SET name=?,unit=?,target=?,current=?,period=?,updated_at=? WHERE id=? AND owner_id=?").run(name,unit,target,current,text(b.period??old.period,"Period",60),now(),id,u.id));
        return {status:200,body:{ok:true}};
      }
      if(method==="DELETE"){requireOwner();db.prepare("DELETE FROM my_tracker_kpis WHERE id=? AND owner_id=?").run(id,u.id);return {status:200,body:{ok:true}};}
      fail(405,"Unsupported KPI operation");
    }
    if(parts[0]==="okrs") {
      if(parts.length===1&&method==="POST") {
        requireOwner();
        const b=await readBody(),title=text(b.title,"Objective",200,true),description=text(b.description,"Description",3000),period=text(b.period,"Period",60),progress=Number(b.progress||0);
        if(!Number.isInteger(progress)||progress<0||progress>100)fail(400,"Progress must be between 0 and 100");
        const status=text(b.status||"On track","Status",40),dueDate=date(b.dueDate,"due date"),id=randomUUID(),time=now();
        if(!["On track","At risk","Off track","Completed"].includes(status))fail(400,"Invalid OKR status");
        tx(()=>db.prepare("INSERT INTO my_tracker_okrs VALUES(?,?,?,?,?,?,?,?,?,?)").run(id,u.id,title,description,period,progress,status,dueDate,time,time));
        return {status:201,body:{id,title,description,period,progress,status,dueDate,createdAt:time}};
      }
      const id=parts[1];if(!id)fail(404,"Objective not found");
      const old=db.prepare("SELECT * FROM my_tracker_okrs WHERE id=? AND owner_id=?").get(id,u.id);if(!old)fail(404,"Objective not found");
      if(method==="PUT") {
        requireOwner();
        const b=await readBody(),title=text(b.title??old.title,"Objective",200,true),description=text(b.description??old.description,"Description",3000),period=text(b.period??old.period,"Period",60),progress=Number(b.progress??old.progress);
        if(!Number.isInteger(progress)||progress<0||progress>100)fail(400,"Progress must be between 0 and 100");
        const status=text(b.status??old.status,"Status",40),dueDate=date(b.dueDate??old.due_date,"due date");
        if(!["On track","At risk","Off track","Completed"].includes(status))fail(400,"Invalid OKR status");
        tx(()=>db.prepare("UPDATE my_tracker_okrs SET title=?,description=?,period=?,progress=?,status=?,due_date=?,updated_at=? WHERE id=? AND owner_id=?").run(title,description,period,progress,status,dueDate,now(),id,u.id));
        return {status:200,body:{ok:true}};
      }
      if(method==="DELETE"){requireOwner();db.prepare("DELETE FROM my_tracker_okrs WHERE id=? AND owner_id=?").run(id,u.id);return {status:200,body:{ok:true}};}
      fail(405,"Unsupported OKR operation");
    }
    if(parts[0]==="posts") {
      if(parts.length===1&&method==="POST") {
        requireOwner();
        const b=await readBody(),body=text(b.body,"Post",2000,true),imageDataUrl=text(b.imageDataUrl,"Image",2_850_000);
        if(imageDataUrl && !/^data:image\/(?:png|jpeg|webp);base64,[A-Za-z0-9+/=]+$/.test(imageDataUrl))fail(400,"Use a PNG, JPEG or WebP image");
        const id=randomUUID(),time=now();tx(()=>db.prepare("INSERT INTO my_tracker_posts VALUES(?,?,?,?,?)").run(id,u.id,body,imageDataUrl,time));
        return {status:201,body:{id,body,imageDataUrl,createdAt:time}};
      }
      const id=parts[1];if(method==="DELETE"&&id){requireOwner();const result=db.prepare("DELETE FROM my_tracker_posts WHERE id=? AND owner_id=?").run(id,u.id);if(!result.changes)fail(404,"Post not found");return {status:200,body:{ok:true}};}
      fail(405,"Unsupported post operation");
    }
    if(parts[0]==="notifications") {
      if(method==="POST"&&parts[1]) {
        const result=db.prepare("UPDATE my_tracker_notifications SET read_at=? WHERE id=? AND user_id=?").run(now(),parts[1],u.id);
        if(!result.changes)fail(404,"Notification not found");
        return {status:200,body:{ok:true}};
      }
      fail(405,"Unsupported notification operation");
    }
    fail(404,"Unknown personal task tracker action");
  }

  return {bootstrap,handle,listTasks,analytics};
}
