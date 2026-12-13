const h = value => String(value ?? "").replace(/[&<>"']/g,c=>({"&":"&amp;","<":"&lt;",">":"&gt;",'"':"&quot;","'":"&#39;"}[c]));
const day = value => value ? new Date(value + "T12:00:00").toLocaleDateString(undefined,{day:"numeric",month:"short",year:"numeric"}) : "No deadline";
const moneyDate = value => value ? new Date(value+"T12:00:00").toLocaleDateString(undefined,{day:"numeric",month:"short"}) : "";
const today = () => {const p=new Intl.DateTimeFormat("en-CA",{timeZone:"Asia/Kolkata",year:"numeric",month:"2-digit",day:"2-digit"}).formatToParts(new Date());const o={};for(const x of p)o[x.type]=x.value;return o.year+"-"+o.month+"-"+o.day;};
const uid = () => Math.random().toString(36).slice(2,10);
const statuses = ["To Do","In Progress","Review","Done"];
const priorities = ["Low","Medium","High","Urgent"];
const statusClass = s => s==="Done"?"done":s==="In Progress"?"progress":s==="Review"?"review":"todo";
const priorityClass = p => "priority-"+String(p||"Medium").toLowerCase();
const icon = name => ({
  home:"⌂",tasks:"☷",brands:"▱",stats:"▥",executive:"▣",search:"⌕",plus:"+",
  bell:"♧",calendar:"▦",list:"☷",board:"▦",edit:"✎",delete:"×",timer:"◷",
  comment:"▤",filter:"☷",chevron:"‹",close:"×",check:"✓",target:"◎"
}[name]||"•");

export async function renderMyTaskTracker(root,api,context={}) {
  const oldController=root._myTrackerController;
  if(oldController) oldController.abort();
  root._myTrackerBound=false;
  const controller=new AbortController();root._myTrackerController=controller;
  const events=context.events||[];
  const crmBrandId=context.crmBrandId||"";
  const selectedEvent=context.selectedEvent||"";
  const user=context.user||{};
  let data,tab="home",view="grid",statusFilter="All",search="",selectedBrand="",analyticsRange="30",calendarMonth=new Date(new Date().getFullYear(),new Date().getMonth(),1),selectedDay="";
  let showNotifications=false,taskOverlay=null,brandOverlay=false,kpiOverlay=false,okrOverlay=false,brandLogoPreview="",brandLogoClear=false;
  let currentTask=null,comments=[],taskAttachments=[],activeTimer=null,postImage="";
  const req=async(path,method="GET",body)=>api("my-task-tracker"+(path?"/"+path:""),method,body);
  const ownTasks=()=>data.tasks.filter(t=>t.ownerId===data.viewerId);
  const visibleTasks=()=>data.tasks.filter(t=>{
    const matchStatus=statusFilter==="All"||t.status===statusFilter;
    const matchSearch=!search||(t.title+" "+t.description+" "+t.brandName+" "+t.assigneeName).toLowerCase().includes(search.toLowerCase());
    const matchDay=!selectedDay||t.dueDate===selectedDay;
    const matchBrand=!selectedBrand||t.brandId===selectedBrand;
    return matchStatus&&matchSearch&&matchDay&&matchBrand;
  });
  const load=async()=>{data=await req("", "GET");};
  const metric=(label,value,kind,sub="")=>`<div class="mtt-metric ${kind}"><div class="mtt-metric-top"><span>${h(label)}</span><b>${icon(kind)}</b></div><strong>${h(value)}</strong>${sub?`<small>${h(sub)}</small>`:""}</div>`;
  const statusPill=s=>`<span class="mtt-pill ${statusClass(s)}">${h(s)}</span>`;
  const priorityPill=p=>`<span class="mtt-priority ${priorityClass(p)}">${h(p)}</span>`;
  const taskCard=t=>`<article class="mtt-task-card ${priorityClass(t.priority)}" data-task-id="${h(t.id)}" draggable="${view==="board"&&t.access==="owner"?"true":"false"}">
    <div class="mtt-task-card-head"><span class="mtt-dot"></span><strong>${h(t.title)}</strong>${t.access==="owner"?`<button type="button" class="mtt-quiet" data-mtt="edit-task" data-id="${h(t.id)}" aria-label="Edit task">•••</button>`:""}</div>
    ${t.description?`<p>${h(t.description.slice(0,150))}${t.description.length>150?"…":""}</p>`:""}
    <div class="mtt-task-meta">${statusPill(t.status)} ${priorityPill(t.priority)}${t.brandName?`<span class="mtt-tag">${h(t.brandName)}</span>`:""}</div>
    <div class="mtt-task-foot"><span>${t.dueDate?`◷ ${h(moneyDate(t.dueDate))}`:"No deadline"}${t.dueDate&&t.dueDate<today()&&t.status!=="Done"?'<em>Overdue</em>':""}</span><span>${t.assigneeName?"Assigned: "+h(t.assigneeName):"Personal"} ${t.commentCount?`· ▤ ${t.commentCount}`:""}</span></div>
    <div class="mtt-task-actions"><button type="button" class="mtt-link" data-mtt="open-task" data-id="${h(t.id)}">Open task</button>${t.access==="owner"?`<button type="button" class="mtt-link" data-mtt="edit-task" data-id="${h(t.id)}">Edit</button>`:""}<button type="button" class="mtt-link" data-mtt="next-status" data-id="${h(t.id)}">Next status</button></div>
  </article>`;
  const heading=(title,subtitle,actions="")=>`<div class="mtt-page-head"><div><h2>${h(title)}</h2><p>${h(subtitle)}</p></div><div class="mtt-head-actions">${actions}</div></div>`;
  const button=(label,action,cls="",id="")=>`<button type="button" class="mtt-btn ${cls}" data-mtt="${action}" ${id?`data-id="${h(id)}"`:""}>${label}</button>`;
  const taskForm=(t={})=>{
    const editing=!!t.id,owner=t.access!=="assignee";
    return `<div class="mtt-overlay" data-mtt-overlay><section class="mtt-dialog"><div class="mtt-dialog-head"><div><span class="mtt-kicker">MY TASK TRACKER</span><h3>${editing?"Task details":"Create a task"}</h3></div>${button("×","close-overlay","mtt-icon-btn")}</div>
      <form id="mtt-task-form" class="mtt-form">
        <label>Task title<input name="title" maxlength="200" required value="${h(t.title||"")}" ${owner?"":"disabled"} placeholder="What needs to be done?"></label>
        <label>Description<textarea name="description" maxlength="10000" rows="3" ${owner?"":"disabled"} placeholder="Add details, checklist or instructions…">${h(t.description||"")}</textarea></label>
        <div class="mtt-form-grid"><label>Status<select name="status">${statuses.map(s=>`<option ${(t.status||"To Do")===s?"selected":""}>${s}</option>`).join("")}</select></label><label>Priority<select name="priority" ${owner?"":"disabled"}>${priorities.map(s=>`<option ${(t.priority||"Medium")===s?"selected":""}>${s}</option>`).join("")}</select></label></div>
        <div class="mtt-form-grid"><label>Start date<input name="startDate" type="date" value="${h(t.startDate||"")}" ${owner?"":"disabled"}></label><label>Due date<input name="dueDate" type="date" value="${h(t.dueDate||"")}" ${owner?"":"disabled"}></label></div>
        <div class="mtt-form-grid"><label>Tracker brand / workspace<select name="brandId" ${owner?"":"disabled"}><option value="">No workspace</option>${data.brands.map(b=>`<option value="${h(b.id)}" ${(t.brandId||"")===b.id?"selected":""}>${h(b.name)}</option>`).join("")}</select></label>
        <label>CRM event<select name="eventId" ${owner?"":"disabled"}><option value="">No event</option>${events.map(e=>`<option value="${h(e.id)}" ${(t.eventId||selectedEvent)===e.id?"selected":""}>${h(e.name)}</option>`).join("")}</select></label></div>
        <label>Assign to teammate <select name="assigneeId" ${owner?"":"disabled"}><option value="">Keep this task personal</option>${data.team.map(x=>`<option value="${h(x.id)}" ${(t.assigneeId||"")===x.id?"selected":""}>${h(x.name)} · ${h(x.role)}</option>`).join("")}</select></label>
        <div class="mtt-form-note">Personal tasks are visible only to you. Assigned teammates see only the tasks assigned to them. This tracker is separate from CRM Team Tasks.</div>
        <div class="mtt-form-actions">${editing&&owner?button("Delete task","delete-task","mtt-danger",t.id):""}<span></span><button type="button" class="mtt-btn mtt-secondary" data-mtt="close-overlay">Cancel</button><button class="mtt-btn mtt-primary" type="submit">${editing?"Save changes":"Create task"}</button></div>
        <p class="mtt-error" id="mtt-task-error"></p>
      </form>
    </section></div>`;
  };
  const brandForm=(b={})=>`<div class="mtt-overlay"><section class="mtt-dialog"><div class="mtt-dialog-head"><div><span class="mtt-kicker">WORKSPACE</span><h3>${b.id?"Edit brand":"Create a brand"}</h3></div>${button("×","close-overlay","mtt-icon-btn")}</div><form id="mtt-brand-form" class="mtt-form"><label>Brand name<input name="name" required maxlength="100" value="${h(b.name||"")}" placeholder="e.g. FutureTech Expo"></label><label>Description<textarea name="description" maxlength="1000" rows="3">${h(b.description||"")}</textarea></label><div class="mtt-brand-logo-control"><span class="mtt-logo-label">Brand logo</span><div class="mtt-logo-preview">${brandLogoPreview?`<img src="${h(brandLogoPreview)}" alt="Brand logo preview">`:'<span class="mtt-brand-placeholder">Logo preview</span>'}</div><div class="mtt-logo-actions"><label class="mtt-btn mtt-secondary mtt-upload-logo">Upload logo<input id="mtt-brand-logo" type="file" accept="image/png,image/jpeg,image/webp"></label>${brandLogoPreview?button("Remove logo","remove-brand-logo","mtt-link"):""}</div><small>PNG, JPG or WebP · up to 1 MB</small></div><div class="mtt-form-actions"><span></span><button type="button" class="mtt-btn mtt-secondary" data-mtt="close-overlay">Cancel</button><button class="mtt-btn mtt-primary" type="submit">Save brand</button></div><p class="mtt-error" id="mtt-brand-error"></p></form></section></div>`;
  const goalForm=(kind,record={})=>{
    const isKpi=kind==="kpi";
    return `<div class="mtt-overlay"><section class="mtt-dialog"><div class="mtt-dialog-head"><div><span class="mtt-kicker">EXECUTIVE</span><h3>${record.id?"Edit":"Add"} ${isKpi?"KPI":"OKR"}</h3></div>${button("×","close-overlay","mtt-icon-btn")}</div>
    <form id="mtt-goal-form" class="mtt-form" data-kind="${kind}">
    ${isKpi?`<label>KPI name<input name="name" required maxlength="150" value="${h(record.name||"")}" placeholder="Revenue, growth, pipeline…"></label><div class="mtt-form-grid"><label>Target<input name="target" type="number" min="0.01" step="any" required value="${h(record.target??"")}"></label><label>Current value<input name="current" type="number" min="0" step="any" value="${h(record.current??0)}"></label></div><label>Unit<input name="unit" maxlength="40" value="${h(record.unit||"")}" placeholder="AED, %, leads…"></label>`:`<label>Objective<input name="title" required maxlength="200" value="${h(record.title||"")}" placeholder="What do you want to achieve?"></label><label>Description<textarea name="description" maxlength="3000" rows="3">${h(record.description||"")}</textarea></label><div class="mtt-form-grid"><label>Progress (%)<input name="progress" type="number" min="0" max="100" value="${h(record.progress??0)}"></label><label>Status<select name="status">${["On track","At risk","Off track","Completed"].map(x=>`<option ${(record.status||"On track")===x?"selected":""}>${x}</option>`).join("")}</select></label></div><label>Due date<input name="dueDate" type="date" value="${h(record.dueDate||"")}"></label>`}
    <label>Period<input name="period" maxlength="60" value="${h(record.period||"")}" placeholder="e.g. Q1 2027"></label>
    <div class="mtt-form-actions">${record.id?button("Delete","delete-goal","mtt-danger",record.id):""}<span></span><button type="button" class="mtt-btn mtt-secondary" data-mtt="close-overlay">Cancel</button><button class="mtt-btn mtt-primary" type="submit">Save</button></div><p class="mtt-error" id="mtt-goal-error"></p></form></section></div>`;
  };
  const taskDetail=async id=>{
    currentTask=data.tasks.find(t=>t.id===id);
    if(!currentTask)return;
    const result=await req("tasks/"+id);
    currentTask=result.task;comments=result.comments||[];taskAttachments=result.attachments||[];
    const [timer,files]=await Promise.all([req("tasks/"+id+"/timer/status"),req("tasks/"+id+"/attachments")]);
    activeTimer=timer.active;taskAttachments=files.attachments||[];
    render();
    root.querySelector(".mtt-detail-open")?.scrollIntoView({block:"nearest"});
  };
  const taskDetailHtml=()=>{
    const t=currentTask;if(!t)return "";
    return `<div class="mtt-overlay mtt-detail-open"><section class="mtt-dialog mtt-detail-dialog"><div class="mtt-dialog-head"><div><span class="mtt-kicker">TASK DETAIL</span><h3>${h(t.title)}</h3></div>${button("×","close-detail","mtt-icon-btn")}</div>
    <div class="mtt-detail-meta">${statusPill(t.status)} ${priorityPill(t.priority)} <span>${t.dueDate?"Due "+h(day(t.dueDate)):"No deadline"}</span></div>
    <p class="mtt-detail-desc">${h(t.description||"No description added.")}</p>
    <div class="mtt-detail-grid"><div><small>Created by</small><strong>${h(t.ownerName)}</strong></div><div><small>Assigned to</small><strong>${h(t.assigneeName||"Personal task")}</strong></div><div><small>Workspace</small><strong>${h(t.brandName||"None")}</strong></div><div><small>Time logged</small><strong>${h(formatDuration(t.timeSeconds))}</strong></div></div>
    <div class="mtt-detail-actions">${t.access==="owner"?button("Edit task","edit-task","mtt-secondary",t.id):""}${button(activeTimer?.taskId===t.id?"Stop timer":"Start timer",activeTimer?.taskId===t.id?"stop-timer":"start-timer",activeTimer?.taskId===t.id?"mtt-primary":"mtt-secondary",t.id)}${button("Next status","next-status","mtt-secondary",t.id)}</div>
    <div class="mtt-attachments"><div class="mtt-section-heading"><h4>Attachments · ${taskAttachments.length}</h4><label class="mtt-file">＋ Add file<input type="file" id="mtt-task-file" accept="image/png,image/jpeg,image/webp,application/pdf"></label></div><div class="mtt-attachment-list">${taskAttachments.map(a=>`<div class="mtt-attachment"><a href="${h(a.dataUrl)}" download="${h(a.fileName)}" target="_blank" rel="noopener">${h(a.fileName)}</a><small>${h((a.sizeBytes/1024).toFixed(0))} KB · ${h(a.uploaderName)}</small>${(t.access==="owner"||a.uploaderId===data.viewerId)?button("Remove","delete-attachment","mtt-link",a.id):""}</div>`).join("")||'<div class="mtt-empty-line">No attachments yet.</div>'}</div></div>
    <div class="mtt-comments"><h4>Comments · ${comments.length}</h4><div class="mtt-comment-list">${comments.map(c=>`<div class="mtt-comment"><strong>${h(c.userName)}</strong><small>${h(new Date(c.createdAt).toLocaleString())}</small><p>${h(c.body)}</p></div>`).join("")||'<div class="mtt-empty-line">No comments yet.</div>'}</div><form id="mtt-comment-form"><textarea name="body" rows="2" maxlength="3000" required placeholder="Write a comment…"></textarea><button class="mtt-btn mtt-primary">Add comment</button></form></div>
    </section></div>`;
  };
  const formatDuration=s=>{
    const mins=Math.max(0,Math.floor(Number(s||0)/60)),hours=Math.floor(mins/60);
    return hours+"h "+(mins%60)+"m";
  };
  const calendar=()=>{
    const y=calendarMonth.getFullYear(),m=calendarMonth.getMonth(),first=new Date(y,m,1),offset=(first.getDay()+6)%7,last=new Date(y,m+1,0).getDate(),cells=Math.ceil((offset+last)/7)*7;
    const days=Array.from({length:cells},(_,i)=>{const n=i-offset+1,d=new Date(y,m,n),date=[d.getFullYear(),String(d.getMonth()+1).padStart(2,"0"),String(d.getDate()).padStart(2,"0")].join("-"),inside=n>0&&n<=last,items=data.tasks.filter(t=>t.dueDate===date);return {date,label:d.getDate(),inside,items};});
    return `<section class="mtt-panel mtt-calendar"><div class="mtt-panel-head"><strong>Deadlines</strong><div class="mtt-calendar-nav"><button data-mtt="prev-month">‹</button><strong>${calendarMonth.toLocaleDateString(undefined,{month:"short",year:"numeric"})}</strong><button data-mtt="next-month">›</button></div></div><div class="mtt-calendar-grid"><div class="mtt-weekdays">${["Mon","Tue","Wed","Thu","Fri","Sat","Sun"].map(x=>`<span>${x}</span>`).join("")}</div><div class="mtt-days">${days.map(d=>`<button type="button" data-mtt="calendar-day" data-day="${d.date}" class="${d.inside?"":"outside"} ${d.date===today()?"today":""} ${selectedDay===d.date?"selected":""}" title="${d.items.length} deadline(s)"><span>${d.label}</span>${d.items.length?`<i>${d.items.length}</i>`:""}</button>`).join("")}</div></div>${selectedDay?`<div class="mtt-calendar-selected"><span>Showing deadlines for <strong>${h(day(selectedDay))}</strong></span>${button("Clear","clear-day","mtt-link")}</div>`:""}</section>`;
  };
  const home=()=>{
    const s=data.summary,items=data.posts;
    const rows=data.tasks.filter(t=>t.ownerId===data.viewerId).slice(0,4);
    return `<div class="mtt-home-head"><div><span class="mtt-kicker">PERSONAL WORKSPACE</span><h1>Good ${new Date().getHours()<12?"morning":new Date().getHours()<18?"afternoon":"evening"}, <span>${h(data.viewerName)}</span></h1><p>${h(new Date().toLocaleDateString(undefined,{weekday:"long",month:"long",day:"numeric"}))}</p></div>${button("＋ New task","new-task","mtt-primary")}</div>
    <div class="mtt-metrics-grid">${metric("To Do",s.toDo,"violet")}${metric("In Progress",s.inProgress,"cyan")}${metric("Done",s.done,"green")}${metric("Urgent",s.urgent,"red")}</div>
    <section class="mtt-panel mtt-composer"><div class="mtt-avatar">${h((data.viewerName||"R").slice(0,1).toUpperCase())}</div><form id="mtt-post-form"><textarea name="body" maxlength="2000" placeholder="What's on your mind?"></textarea><div class="mtt-composer-tools"><label class="mtt-file">▧ Add image<input type="file" id="mtt-post-image" accept="image/png,image/jpeg,image/webp"></label><span id="mtt-image-name"></span><button class="mtt-btn mtt-primary">➤ Post</button></div></form></section>
    <div class="mtt-posts">${items.length?items.map(p=>`<article class="mtt-panel mtt-post"><p>${h(p.body)}</p>${p.imageDataUrl?`<img src="${p.imageDataUrl}" alt="Post attachment">`:""}<div class="mtt-post-footer"><small>${h(new Date(p.createdAt).toLocaleString())}</small>${button("Delete","delete-post","mtt-link",p.id)}</div></article>`).join(""):'<p class="mtt-empty-line">No posts yet. Share something!</p>'}</div>
    <div class="mtt-status-tabs">${["All","To Do","In Progress","Review","Done"].map(s=>`<button type="button" data-mtt="status" data-status="${s}" class="${statusFilter===s?"active":""}">${s==="All"?"All Tasks":s}</button>`).join("")}</div>
    <div class="mtt-section-heading"><h3>My tasks</h3><div>${button("View all","tab-tasks","mtt-link")}</div></div>
    <div class="mtt-task-grid">${rows.map(taskCard).join("")||'<div class="mtt-empty-line">No personal tasks yet. Create your first task.</div>'}</div>
    ${calendar()}`;
  };
  const taskPage=()=>{
    const tasks=visibleTasks(),columns=statuses;
    return `${heading("Tasks",data.canManageTracker?"Your private tasks and tasks assigned to you.":"Tasks assigned to you.",data.canManageTracker?button("＋ Add task","new-task","mtt-primary"):"")}
      <div class="mtt-toolbar"><label class="mtt-search">⌕<input id="mtt-search" placeholder="Search tasks…" value="${h(search)}"></label><select id="mtt-status"><option>All</option>${statuses.map(s=>`<option ${statusFilter===s?"selected":""}>${s}</option>`).join("")}</select>${data.canManageTracker?`<select id="mtt-brand-filter" aria-label="Filter by tracker brand"><option value="">All workspaces</option>${data.brands.map(b=>`<option value="${h(b.id)}" ${selectedBrand===b.id?"selected":""}>${h(b.name)}</option>`).join("")}</select>`:""}<div class="mtt-view-toggle"><button data-mtt="view" data-view="list" class="${view==="list"?"active":""}">☷</button><button data-mtt="view" data-view="grid" class="${view==="grid"?"active":""}">▦</button><button data-mtt="view" data-view="board" class="${view==="board"?"active":""}">Columns</button></div></div>
      <div class="mtt-status-tabs compact">${["All","To Do","In Progress","Review","Done"].map(s=>`<button data-mtt="status" data-status="${s}" class="${statusFilter===s?"active":""}">${s}</button>`).join("")}</div>
      <div class="${view==="board"?"mtt-board":"mtt-task-grid "+(view==="list"?"list":"")}">${view==="board"?columns.map(s=>`<section class="mtt-board-col" data-board-status="${h(s)}"><div class="mtt-board-title">${h(s)} <b>${tasks.filter(t=>t.status===s).length}</b></div>${tasks.filter(t=>t.status===s).map(taskCard).join("")||'<small class="mtt-muted">Drop tasks here</small>'}</section>`).join(""):tasks.map(taskCard).join("")||'<div class="mtt-empty-line">No matching tasks.</div>'}</div>`;
  };
  const brandsPage=()=>{
    return `${heading("Brands","Create personal workspaces to organise your tasks.",button("＋ Create brand","new-brand","mtt-primary"))}
      <div class="mtt-brand-grid">${data.brands.map(b=>`<article class="mtt-panel mtt-brand-card"><div class="mtt-brand-identity">${b.logoDataUrl?`<img class="mtt-brand-logo" src="${h(b.logoDataUrl)}" alt="${h(b.name)} logo">`:'<span class="mtt-brand-icon">▱</span>'}<div><h3>${h(b.name)}</h3><p>${h(b.description||"Personal tracker workspace")}</p><small>${b.taskCount} task(s)</small></div></div><div class="mtt-row-actions">${button("Edit","edit-brand","mtt-link",b.id)}${button("Delete","delete-brand","mtt-danger mtt-link",b.id)}</div></article>`).join("")||'<div class="mtt-empty-line">No workspaces yet. Create your first brand.</div>'}</div>`;
  };
  const statsPage=()=>{
    const s=data.summary,activity=s.activity||[],max=Math.max(1,...activity.map(x=>x.created+x.completed));
    return `${heading("Analytics","Your personal productivity and task activity.",`<select id="mtt-analytics-range" aria-label="Analytics period"><option value="7" ${analyticsRange==="7"?"selected":""}>7 days</option><option value="30" ${analyticsRange==="30"?"selected":""}>30 days</option><option value="90" ${analyticsRange==="90"?"selected":""}>90 days</option><option value="all" ${analyticsRange==="all"?"selected":""}>All time</option></select>`)}<div class="mtt-metrics-grid">${metric("Completion",s.completion+"%","violet",s.done+" of "+s.total+" tasks")}${metric("Done",s.done,"green")}${metric("Overdue",s.overdue,"red")}${metric("This week",s.createdThisWeek,"cyan","Tasks created")}</div>
      <section class="mtt-panel mtt-score"><h3>Productivity score</h3><div class="mtt-score-number">${s.completion}<small>/100</small></div><div class="mtt-progress"><span style="width:${s.completion}%"></span></div><div class="mtt-score-grid"><div>Time logged<strong>${formatDuration(s.seconds)}</strong></div><div>Completion<strong>${s.weekRate}%</strong></div></div></section>
      <section class="mtt-panel"><h3>Status breakdown</h3><div class="mtt-breakdown">${(s.statusBreakdown||[]).map(x=>`<div><span>${h(x.status)}</span><b>${x.count}</b><i><em style="width:${s.total?x.count/s.total*100:0}%"></em></i></div>`).join("")}</div></section>
      <section class="mtt-panel"><h3>7-day activity</h3><div class="mtt-activity">${activity.map(x=>`<div class="mtt-activity-day"><div class="mtt-activity-bars"><i style="height:${x.created/max*100}%"></i><b style="height:${x.completed/max*100}%"></b></div><small>${h(x.label)}</small><span>${x.created+x.completed}</span></div>`).join("")}</div><div class="mtt-legend"><span>Created</span><span>Completed</span></div></section>
      <section class="mtt-panel"><h3>Activity heatmap · last 90 days</h3><div class="mtt-heatmap">${(s.heatmap||[]).map(x=>`<i title="${h(x.date)} · ${x.count} activity" class="level-${Math.min(4,x.count)}"></i>`).join("")}</div></section>`;
  };
  const executivePage=()=>{
    const grouped=new Map();ownTasks().forEach(t=>{const key=t.assigneeId||data.viewerId;const row=grouped.get(key)||{name:t.assigneeName||data.viewerName,total:0,done:0,overdue:0};row.total++;if(t.status==="Done")row.done++;if(t.dueDate&&t.dueDate<today()&&t.status!=="Done")row.overdue++;grouped.set(key,row);});
    return `${heading("Executive dashboard","KPIs · OKRs · Team · Reports",button("＋ Add KPI","new-kpi","mtt-primary"))}
      <div class="mtt-exec-metrics"><div class="mtt-panel"><strong>${data.kpis.length}</strong><span>KPIs tracked</span></div><div class="mtt-panel"><strong>${data.okrs.filter(x=>x.status==="On track").length}/${data.okrs.length}</strong><span>OKRs on track</span></div><div class="mtt-panel"><strong>${data.team.length}</strong><span>Available teammates</span></div></div>
      <div class="mtt-exec-tabs"><button data-mtt="exec-tab" data-tab="kpis" class="${execTab==="kpis"?"active":""}">KPIs</button><button data-mtt="exec-tab" data-tab="okrs" class="${execTab==="okrs"?"active":""}">OKRs</button><button data-mtt="exec-tab" data-tab="team" class="${execTab==="team"?"active":""}">Team</button><button data-mtt="exec-tab" data-tab="reports" class="${execTab==="reports"?"active":""}">Reports</button></div>
      <div class="mtt-exec-content">${execTab==="kpis"?`<div class="mtt-section-heading"><h3>Key performance indicators</h3>${button("＋ Add KPI","new-kpi","mtt-secondary")}</div>${data.kpis.map(k=>`<article class="mtt-panel mtt-goal"><div><h3>${h(k.name)}</h3><small>${h(k.period||"No period")}</small></div><strong>${h(k.current)} / ${h(k.target)} ${h(k.unit)}</strong><div class="mtt-progress"><span style="width:${Math.min(100,k.current/k.target*100)}%"></span></div><div class="mtt-row-actions">${button("Edit","edit-kpi","mtt-link",k.id)}</div></article>`).join("")||'<div class="mtt-empty-line">No KPIs tracked yet. Add your first metric.</div>'}`:execTab==="okrs"?`<div class="mtt-section-heading"><h3>Objectives and key results</h3>${button("＋ Add OKR","new-okr","mtt-secondary")}</div>${data.okrs.map(o=>`<article class="mtt-panel mtt-goal"><div><h3>${h(o.title)}</h3><small>${h(o.period||"No period")} · ${h(o.status)}</small></div><p>${h(o.description)}</p><strong>${o.progress}%</strong><div class="mtt-progress"><span style="width:${o.progress}%"></span></div><div class="mtt-row-actions">${button("Edit","edit-okr","mtt-link",o.id)}</div></article>`).join("")||'<div class="mtt-empty-line">No OKRs yet. Add an objective.</div>'}`:execTab==="team"?`<div class="mtt-section-heading"><h3>Tasks assigned by you</h3><small>Only summary counts are shown.</small></div>${[...grouped.entries()].map(([id,x])=>`<article class="mtt-panel mtt-team-row"><div><strong>${h(x.name)}</strong><small>${id===data.viewerId?"Personal tasks":"Assigned tasks"}</small></div><span>${x.done}/${x.total} completed</span><span class="${x.overdue?"mtt-red":""}">${x.overdue} overdue</span></article>`).join("")||'<div class="mtt-empty-line">No assigned tasks to report yet.</div>'}`: `<div class="mtt-metrics-grid">${metric("Tasks",data.summary.total,"violet")}${metric("Done",data.summary.done,"green")}${metric("Overdue",data.summary.overdue,"red")}${metric("Completion",data.summary.completion+"%","cyan")}</div><section class="mtt-panel"><h3>Personal report</h3><p>Time logged: <strong>${formatDuration(data.summary.seconds)}</strong></p><p>Tasks created this week: <strong>${data.summary.createdThisWeek}</strong></p><p>Available team members: <strong>${data.team.length}</strong></p></section>`}</div>`;
  };
  let execTab="kpis";
  const render=()=>{
    if(controller.signal.aborted)return;
    const tabs=data.canManageTracker?[["home","Home"],["tasks","Tasks"],["brands","Brands"],["stats","Stats"],["executive","Executive"]]:[["tasks","Assigned tasks"]];
    if(!data.canManageTracker)tab="tasks";
    root.innerHTML=`<div class="mtt-app">
      <header class="mtt-topbar"><div><div class="mtt-wordmark">My Task Tracker</div><small>Personal productivity workspace</small></div></header>
      <nav class="mtt-tabs">${tabs.map(([id,label])=>`<button data-mtt="tab" data-tab="${id}" class="${tab===id?"active":""}">${icon(id)} <span>${label}</span></button>`).join("")}</nav>
      <main class="mtt-main">${tab==="home"&&data.canManageTracker?home():tab==="tasks"?taskPage():tab==="brands"&&data.canManageTracker?brandsPage():tab==="stats"&&data.canManageTracker?statsPage():tab==="executive"&&data.canManageTracker?executivePage():taskPage()}</main>
      ${taskOverlay?taskForm(taskOverlay):brandOverlay?brandForm(brandOverlay===true?{}:brandOverlay):kpiOverlay?goalForm("kpi",kpiOverlay===true?{}:kpiOverlay):okrOverlay?goalForm("okr",okrOverlay===true?{}:okrOverlay):currentTask?taskDetailHtml():""}
      ${data.canManageTracker?'<button type="button" class="mtt-fab" data-mtt="new-task" aria-label="Create task">+</button>':""}
    </div>`;
    const searchBox=root.querySelector("#mtt-search");
    if(searchBox)searchBox.addEventListener("input",e=>{search=e.target.value;});
  };
  const refresh=async()=>{await load();render();};
  const changeStatus=async id=>{
    const t=data.tasks.find(x=>x.id===id);if(!t)return;
    const i=statuses.indexOf(t.status),next=statuses[(i+1)%statuses.length];
    await req("tasks/"+id,"PUT",{status:next});await refresh();
    if(currentTask?.id===id)await taskDetail(id);
  };
  const closeOverlays=()=>{taskOverlay=null;brandOverlay=false;kpiOverlay=false;okrOverlay=false;currentTask=null;};
  if(!root._myTrackerBound){
    root._myTrackerBound=true;
    root.addEventListener("click",async e=>{
      const b=e.target.closest("[data-mtt]");if(!b||b.disabled||controller.signal.aborted)return;
      const action=b.dataset.mtt,id=b.dataset.id;
      try{
        if(action==="tab"){tab=b.dataset.tab;search="";statusFilter="All";selectedDay="";currentTask=null;render();}
        else if(action==="view"){view=b.dataset.view;render();}
        else if(action==="board-status"){const id=b.dataset.task;if(id)await req("tasks/"+id,"PUT",{status:b.dataset.status});await refresh();}
        else if(action==="status"){statusFilter=b.dataset.status;selectedDay="";tab="tasks";render();}
        else if(action==="new-task"){taskOverlay={};render();}
        else if(action==="edit-task"){const t=data.tasks.find(x=>x.id===id);if(t){taskOverlay=t;currentTask=null;render();}}
        else if(action==="open-task"){await taskDetail(id);}
        else if(action==="close-overlay"){taskOverlay=null;brandOverlay=false;kpiOverlay=false;okrOverlay=false;render();}
        else if(action==="close-detail"){currentTask=null;render();}
        else if(action==="delete-attachment"&&currentTask){await req("tasks/"+currentTask.id+"/attachments/"+id,"DELETE");await taskDetail(currentTask.id);}
        else if(action==="next-status"){await changeStatus(id);}
        else if(action==="delete-task"){if(!confirm("Permanently delete this personal tracker task?"))return;await req("tasks/"+id,"DELETE");closeOverlays();await refresh();}
        else if(action==="new-brand"){brandLogoPreview="";brandLogoClear=false;brandOverlay={};render();}
        else if(action==="edit-brand"){brandOverlay=data.brands.find(x=>x.id===id)||true;brandLogoPreview=brandOverlay.logoDataUrl||"";brandLogoClear=false;render();}
        else if(action==="delete-brand"){if(!confirm("Delete this tracker workspace? It must not contain tasks."))return;await req("brands/"+id,"DELETE");await refresh();}
        else if(action==="new-kpi"){execTab="kpis";kpiOverlay=true;render();}
        else if(action==="new-okr"){execTab="okrs";okrOverlay=true;render();}
        else if(action==="edit-kpi"){kpiOverlay=data.kpis.find(x=>x.id===id)||true;render();}
        else if(action==="edit-okr"){okrOverlay=data.okrs.find(x=>x.id===id)||true;render();}
        else if(action==="delete-goal"){
          const kind=b.closest("form")?.dataset.kind||"kpi";
          if(!confirm("Delete this "+(kind==="kpi"?"KPI":"OKR")+"?"))return;
          await req((kind==="kpi"?"kpis/":"okrs/")+id,"DELETE");closeOverlays();await refresh();
        }
        else if(action==="exec-tab"){execTab=b.dataset.tab;render();}
        else if(action==="remove-brand-logo"){brandLogoPreview="";brandLogoClear=true;render();}
        else if(action==="toggle-notifications"){showNotifications=!showNotifications;render();}
        else if(action==="read-notice"){await req("notifications/"+id,"POST",{});if(b.dataset.task)await taskDetail(b.dataset.task);else await refresh();}
        else if(action==="delete-post"){if(!confirm("Delete this post?"))return;await req("posts/"+id,"DELETE");await refresh();}
        else if(action==="prev-month"){calendarMonth=new Date(calendarMonth.getFullYear(),calendarMonth.getMonth()-1,1);render();}
        else if(action==="next-month"){calendarMonth=new Date(calendarMonth.getFullYear(),calendarMonth.getMonth()+1,1);render();}
        else if(action==="calendar-day"){selectedDay=b.dataset.day;statusFilter="All";tab="tasks";render();}
        else if(action==="clear-day"){selectedDay="";render();}
        else if(action==="start-timer"){await req("tasks/"+id+"/timer/start","POST",{});await taskDetail(id);}
        else if(action==="stop-timer"){await req("tasks/"+id+"/timer/stop","POST",{});await taskDetail(id);}
        else if(action==="close-notifications"){showNotifications=false;render();}
      }catch(err){root.querySelector(".mtt-error")?.replaceChildren(document.createTextNode(err.message));if(!root.querySelector(".mtt-error"))alert(err.message);}
    },{signal:controller.signal});
    root.addEventListener("submit",async e=>{
      if(controller.signal.aborted)return;
      const form=e.target;
      try{
        if(form.id==="mtt-task-form"){
          e.preventDefault();const b=Object.fromEntries(new FormData(form));
          if(taskOverlay?.id)await req("tasks/"+taskOverlay.id,"PUT",b);else await req("tasks","POST",b);
          taskOverlay=null;await refresh();
        } else if(form.id==="mtt-brand-form"){
          e.preventDefault();const b=Object.fromEntries(new FormData(form));
          b.logoDataUrl=brandLogoPreview;b.clearLogo=brandLogoClear;if(brandOverlay?.id)await req("brands/"+brandOverlay.id,"PUT",b);else await req("brands","POST",b);
          brandOverlay=false;await refresh();
        } else if(form.id==="mtt-goal-form"){
          e.preventDefault();const kind=form.dataset.kind,b=Object.fromEntries(new FormData(form));
          if(kind==="kpi"){
            if(kpiOverlay?.id)await req("kpis/"+kpiOverlay.id,"PUT",b);else await req("kpis","POST",b);
            kpiOverlay=false;
          }else{
            if(okrOverlay?.id)await req("okrs/"+okrOverlay.id,"PUT",b);else await req("okrs","POST",b);
            okrOverlay=false;
          }
          await refresh();
        } else if(form.id==="mtt-comment-form"){
          e.preventDefault();const b=Object.fromEntries(new FormData(form));await req("tasks/"+currentTask.id+"/comments","POST",b);await taskDetail(currentTask.id);
        } else if(form.id==="mtt-post-form"){
          e.preventDefault();const b=Object.fromEntries(new FormData(form));if(postImage)b.imageDataUrl=postImage;await req("posts","POST",b);postImage="";await refresh();
        }
      }catch(err){const error=form.querySelector(".mtt-error");if(error)error.textContent=err.message;else alert(err.message);const submit=form.querySelector('[type="submit"]');if(submit)submit.disabled=false;}
    },{signal:controller.signal});
    root.addEventListener("change",async e=>{
      if(e.target.id==="mtt-status"){statusFilter=e.target.value;render();}
      if(e.target.id==="mtt-brand-filter"){selectedBrand=e.target.value;render();}
      if(e.target.id==="mtt-analytics-range"){analyticsRange=e.target.value;try{const result=await req("analytics/"+analyticsRange);data.summary=result.summary;render();}catch(err){alert(err.message);}}
      if(e.target.id==="mtt-brand-logo"&&e.target.files?.[0]){
        const file=e.target.files[0];
        if(!["image/png","image/jpeg","image/webp"].includes(file.type)){alert("Choose a PNG, JPG or WebP logo.");e.target.value="";return;}
        if(file.size>1_000_000){alert("Brand logos must be 1 MB or smaller.");e.target.value="";return;}
        const reader=new FileReader();reader.onload=()=>{brandLogoPreview=String(reader.result||"");brandLogoClear=false;render();};reader.onerror=()=>alert("The selected logo could not be read.");reader.readAsDataURL(file);
      }
      if(e.target.id==="mtt-post-image"&&e.target.files?.[0]){
        const file=e.target.files[0];if(file.size>2_000_000){alert("Choose an image smaller than 2 MB.");e.target.value="";return;}
        const reader=new FileReader();reader.onload=()=>{postImage=String(reader.result||"");const label=root.querySelector("#mtt-image-name");if(label)label.textContent=file.name;};reader.readAsDataURL(file);
      }
      if(e.target.id==="mtt-task-file"&&e.target.files?.[0]&&currentTask){
        const file=e.target.files[0];if(file.size>2_000_000){alert("Choose a file smaller than 2 MB.");e.target.value="";return;}
        const reader=new FileReader();reader.onload=async()=>{try{await req("tasks/"+currentTask.id+"/attachments","POST",{fileName:file.name,mimeType:file.type,dataUrl:String(reader.result||"")});await taskDetail(currentTask.id);}catch(err){alert(err.message);}};reader.readAsDataURL(file);
      }
    },{signal:controller.signal});
    root.addEventListener("input",e=>{if(e.target.id==="mtt-search"){search=e.target.value;const tasks=root.querySelector(".mtt-task-grid,.mtt-board");if(tasks){const filtered=visibleTasks();tasks.innerHTML=view==="board"?statuses.map(s=>`<section class="mtt-board-col" data-board-status="${s}"><div class="mtt-board-title">${h(s)}</div>${filtered.filter(t=>t.status===s).map(taskCard).join("")||'<small class="mtt-muted">Drop tasks here</small>'}</section>`).join(""):filtered.map(taskCard).join("");} }},{signal:controller.signal});
    root.addEventListener("dragstart",e=>{const card=e.target.closest(".mtt-task-card[draggable=true]");if(card)e.dataTransfer.setData("text/plain",card.dataset.taskId);},{signal:controller.signal});
    root.addEventListener("dragover",e=>{const col=e.target.closest("[data-board-status]");if(col)e.preventDefault();},{signal:controller.signal});
    root.addEventListener("drop",async e=>{const col=e.target.closest("[data-board-status]");if(!col)return;e.preventDefault();const id=e.dataTransfer.getData("text/plain");if(!id)return;try{await req("tasks/"+id,"PUT",{status:col.dataset.boardStatus});await refresh();}catch(err){alert(err.message);}},{signal:controller.signal});
  }
  await load();
  if(controller.signal.aborted)return;
  if(!context.events)context.events=[];
  render();
}
