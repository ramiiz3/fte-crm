import {test} from 'node:test';
import assert from 'node:assert/strict';
import {DatabaseSync} from 'node:sqlite';
import {installMyTaskTracker} from './my-task-tracker.mjs';

function fixture(legacyBrandSchema=false){
 const db=new DatabaseSync(':memory:');
 db.exec('PRAGMA foreign_keys=ON');
 db.exec(`
  CREATE TABLE users(id TEXT PRIMARY KEY,name TEXT NOT NULL,role TEXT NOT NULL);
  CREATE TABLE records(id TEXT PRIMARY KEY,kind TEXT NOT NULL,data TEXT NOT NULL,created TEXT NOT NULL,updated TEXT NOT NULL);
  CREATE TABLE v5_events(id TEXT PRIMARY KEY,brand_id TEXT NOT NULL);
  CREATE TABLE v5_event_access(user_id TEXT NOT NULL,event_id TEXT NOT NULL,PRIMARY KEY(user_id,event_id));
  CREATE TABLE crm_team_tasks(id TEXT PRIMARY KEY,title TEXT NOT NULL);
 `);
 for(const [id,name,role] of [['owner','Owner','Admin'],['assignee','Assignee','Member'],['outsider','Outsider','Member'],['other-admin','Second Admin','Admin']])
  db.prepare('INSERT INTO users VALUES(?,?,?)').run(id,name,role);
 db.prepare('INSERT INTO records VALUES(?,?,?,?,?)').run('event-1','events',JSON.stringify({name:'Riyadh'}),'2026-01-01','2026-01-01');
 db.prepare('INSERT INTO v5_events VALUES(?,?)').run('event-1','fte');
 db.prepare('INSERT INTO v5_event_access VALUES(?,?)').run('owner','event-1');
 db.prepare('INSERT INTO v5_event_access VALUES(?,?)').run('assignee','event-1');
 db.prepare('INSERT INTO crm_team_tasks VALUES(?,?)').run('existing-team-task','Existing CRM Team Task');
 if(legacyBrandSchema) db.exec(`CREATE TABLE my_tracker_brands(
  id TEXT PRIMARY KEY,owner_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  name TEXT NOT NULL COLLATE NOCASE,description TEXT NOT NULL DEFAULT '',
  created_at TEXT NOT NULL,updated_at TEXT NOT NULL,UNIQUE(owner_id,name)
 );`);
 const active=new Set(['owner','assignee','outsider','other-admin']);
 const tracker=installMyTaskTracker(db,{
  isActiveUser:id=>active.has(id),
  canOwnTracker:u=>u.role==='Admin',
  canAccessEvent:(u,id,brand)=>id==='event-1'&&brand==='fte'&&(u.role==='Admin'||u.id==='assignee'||u.id==='owner')
 });
 const users={owner:{id:'owner',name:'Owner',role:'Admin'},assignee:{id:'assignee',name:'Assignee',role:'Member'},outsider:{id:'outsider',name:'Outsider',role:'Member'},admin:{id:'other-admin',name:'Second Admin',role:'Admin'},'other-admin':{id:'other-admin',name:'Second Admin',role:'Admin'}};
 const call=async(u,path,method='GET',body,headers={crmBrandId:'fte',selectedEvent:'event-1'})=>{
  try{return await tracker.handle(users[u],'/api/my-task-tracker'+(path?'/'+path:''),method,async()=>body||{},headers);}
  catch(error){return {status:error.status||500,body:{error:error.message}};}
 };
 return {db,tracker,call,users};
}
const unwrap=async promise=>{const r=await promise;if(r.status>=400)throw Object.assign(new Error(r.body?.error||'request failed'),{status:r.status});return r.body;};

test('tracker tables are separate and never mutate existing CRM Team Tasks',async()=>{
 const h=fixture();try{
  const before=h.db.prepare('SELECT * FROM crm_team_tasks').all();
  const made=await unwrap(h.call('owner','tasks','POST',{title:'Prepare sponsor pack',eventId:'event-1'}));
  assert.equal(made.task.title,'Prepare sponsor pack');
  assert.deepEqual(h.db.prepare('SELECT * FROM crm_team_tasks').all(),before);
  assert.equal(h.db.prepare("SELECT COUNT(*) AS n FROM records WHERE kind='tasks'").get().n,0);
  assert.equal(h.db.prepare('SELECT COUNT(*) AS n FROM my_tracker_tasks').get().n,1);
 }finally{h.db.close();}
});

test('personal tasks are private and assigned teammates can only update status and comment',async()=>{
 const h=fixture();try{
  const created=await unwrap(h.call('owner','tasks','POST',{title:'Only owner and assignee',description:'private details',eventId:'event-1',assigneeId:'assignee'}));
  const id=created.task.id;
  const owner=await unwrap(h.call('owner','','GET'));
  const assigned=await unwrap(h.call('assignee','','GET'));
  const outsider=await unwrap(h.call('outsider','','GET'));
  assert.ok(owner.tasks.some(t=>t.id===id&&t.access==='owner'));
  assert.ok(assigned.tasks.some(t=>t.id===id&&t.access==='assignee'));
  assert.ok(!outsider.tasks.some(t=>t.id===id));
  assert.equal((await h.call('outsider','tasks/'+id,'GET')).status,404);
  assert.equal((await h.call('other-admin','tasks/'+id,'GET')).status,404);
  assert.equal((await h.call('assignee','brands','POST',{name:'Not allowed'})).status,403);
  assert.equal((await h.call('assignee','kpis','POST',{name:'Not allowed',target:10})).status,403);
  assert.equal((await h.call('assignee','okrs','POST',{title:'Not allowed'})).status,403);
  assert.equal((await h.call('assignee','posts','POST',{body:'Not allowed'})).status,403);
  assert.equal((await h.call('assignee','tasks/'+id,'PUT',{title:'Changed by teammate'})).status,403);
  assert.equal((await h.call('assignee','tasks/'+id,'DELETE')).status,404);
  await unwrap(h.call('assignee','tasks/'+id,'PUT',{status:'In Progress'}));
  await unwrap(h.call('assignee','tasks/'+id+'/comments','POST',{body:'I have started this task.'}));
  const detail=await unwrap(h.call('owner','tasks/'+id,'GET'));
  assert.equal(detail.task.status,'In Progress');
  assert.equal(detail.comments.length,1);
  assert.equal(detail.comments[0].body,'I have started this task.');
 }finally{h.db.close();}
});

test('event access is checked for task owners and assigned users',async()=>{
 const h=fixture();try{
  assert.equal((await h.call('outsider','tasks','POST',{title:'No event access',eventId:'event-1'})).status,403);
  const created=await unwrap(h.call('owner','tasks','POST',{title:'Riyadh-only task',eventId:'event-1',assigneeId:'assignee'}));
  assert.ok(created.task.id);
  assert.equal((await h.call('outsider','tasks/'+created.task.id,'GET')).status,404);
 }finally{h.db.close();}
});

test('brands are personal workspaces and cannot be deleted while tasks use them',async()=>{
 const h=fixture();try{
  const brand=await unwrap(h.call('owner','brands','POST',{name:'FutureTech Expo',description:'Personal FTE workspace'}));
  const created=await unwrap(h.call('owner','tasks','POST',{title:'Task in workspace',brandId:brand.id}));
  assert.equal(created.task.brandId,brand.id);
  assert.equal((await h.call('owner','brands/'+brand.id,'DELETE')).status,409);
  await unwrap(h.call('owner','tasks/'+created.task.id,'PUT',{brandId:''}));
  await unwrap(h.call('owner','brands/'+brand.id,'DELETE'));
  const afterDelete=await h.call('owner','','GET');
  assert.equal(afterDelete.status,200);
  assert.equal(afterDelete.body.brands.length,0);
 }finally{h.db.close();}
});

test('time tracking, KPIs and OKRs save to tracker-only tables',async()=>{
 const h=fixture();try{
  const task=await unwrap(h.call('owner','tasks','POST',{title:'Timed task'}));
  await unwrap(h.call('owner','tasks/'+task.task.id+'/timer/start','POST',{}));
  const timerStatus=await h.call('owner','tasks/'+task.task.id+'/timer/status','GET');
  assert.equal(timerStatus.status,200);
  assert.equal(timerStatus.body.active.taskId,task.task.id);
  const stopped=await unwrap(h.call('owner','tasks/'+task.task.id+'/timer/stop','POST',{}));
  assert.ok(stopped.seconds>=0);
  await unwrap(h.call('owner','kpis','POST',{name:'Revenue',target:100,current:25,unit:'USD'}));
  await unwrap(h.call('owner','okrs','POST',{title:'Launch next event',progress:40,status:'On track'}));
  const state=await unwrap(h.call('owner','','GET'));
  assert.equal(state.kpis.length,1);
  assert.equal(state.okrs.length,1);
  assert.equal(h.db.prepare('SELECT COUNT(*) AS n FROM records').get().n,1);
 }finally{h.db.close();}
});

test('attachments are isolated to tasks and only visible to task participants',async()=>{
 const h=fixture();try{
  const made=await unwrap(h.call('owner','tasks','POST',{title:'Attachment task',eventId:'event-1',assigneeId:'assignee'}));
  const id=made.task.id;
  const payload='data:application/pdf;base64,JVBERi0xLjQK';
  const saved=await unwrap(h.call('owner','tasks/'+id+'/attachments','POST',{fileName:'brief.pdf',mimeType:'application/pdf',dataUrl:payload}));
  assert.equal(saved.fileName,'brief.pdf');
  const list=await unwrap(h.call('assignee','tasks/'+id+'/attachments','GET'));
  assert.equal(list.attachments.length,1);
  assert.equal(list.attachments[0].dataUrl,payload);
  assert.equal((await h.call('outsider','tasks/'+id+'/attachments','GET')).status,404);
  assert.equal((await h.call('assignee','tasks/'+id+'/attachments/'+saved.id,'DELETE')).status,404);
  const ownFile=await unwrap(h.call('assignee','tasks/'+id+'/attachments','POST',{fileName:'assignee-notes.pdf',mimeType:'application/pdf',dataUrl:payload}));
  assert.equal((await h.call('assignee','tasks/'+id+'/attachments/'+ownFile.id,'DELETE')).status,200);
  assert.equal((await h.call('owner','tasks/'+id+'/attachments','GET')).body.attachments.length,1);
  assert.equal((await h.call('owner','tasks/'+id+'/attachments/'+saved.id,'DELETE')).status,200);
  assert.equal((await h.call('owner','tasks/'+id+'/attachments','GET')).body.attachments.length,0);
 }finally{h.db.close();}
});

test('tracker rejects invalid dates, invalid priorities, oversized attachments and duplicate active timers',async()=>{
 const h=fixture();try{
  assert.equal((await h.call('owner','tasks','POST',{title:'Bad date',dueDate:'2026-02-30'})).status,400);
  assert.equal((await h.call('owner','tasks','POST',{title:'Bad priority',priority:'Critical'})).status,400);
  const attachmentTask=await unwrap(h.call('owner','tasks','POST',{title:'Oversized attachment'}));
  const huge='data:application/pdf;base64,'+'A'.repeat(2_666_668);
  assert.equal((await h.call('owner','tasks/'+attachmentTask.task.id+'/attachments','POST',{fileName:'too-large.pdf',mimeType:'application/pdf',dataUrl:huge})).status,413);
  const task=await unwrap(h.call('owner','tasks','POST',{title:'Timer guard'}));
  await unwrap(h.call('owner','tasks/'+task.task.id+'/timer/start','POST',{}));
  assert.equal((await h.call('owner','tasks/'+task.task.id+'/timer/start','POST',{})).status,409);
 }finally{h.db.close();}
});

test('each CRM admin can manage a separate private tracker while teammates remain restricted',async()=>{
 const h=fixture();try{
  const adminBrand=await unwrap(h.call('other-admin','brands','POST',{name:'Second admin workspace'}));
  const adminTask=await unwrap(h.call('other-admin','tasks','POST',{title:'Second admin private task',brandId:adminBrand.id}));
  const adminState=await unwrap(h.call('other-admin','','GET'));
  assert.equal(adminState.canManageTracker,true);
  assert.equal(adminState.brands.length,1);
  assert.equal(adminState.brands[0].id,adminBrand.id);
  assert.equal(adminState.tasks.length,1);
  assert.equal(adminState.tasks[0].id,adminTask.task.id);

  const ownerBrand=await unwrap(h.call('owner','brands','POST',{name:'Primary admin workspace'}));
  const ownerTask=await unwrap(h.call('owner','tasks','POST',{title:'Primary admin private task',brandId:ownerBrand.id}));
  const ownerState=await unwrap(h.call('owner','','GET'));
  assert.equal(ownerState.canManageTracker,true);
  assert.equal(ownerState.brands.length,1);
  assert.equal(ownerState.brands[0].id,ownerBrand.id);
  assert.equal(ownerState.tasks.length,1);
  assert.equal(ownerState.tasks[0].id,ownerTask.task.id);

  assert.equal((await h.call('other-admin','brands/'+ownerBrand.id,'PUT',{name:'Changed'})).status,404);
  assert.equal((await h.call('owner','brands/'+adminBrand.id,'PUT',{name:'Changed'})).status,404);
  assert.equal((await h.call('assignee','','GET')).body.canManageTracker,false);
 }finally{h.db.close();}
});

test('reassignment stops the previous assignee timer and keeps timer totals on the owner task',async()=>{
 const h=fixture();try{
  const created=await unwrap(h.call('owner','tasks','POST',{title:'Reassignable work',assigneeId:'assignee'}));
  const id=created.task.id;
  await unwrap(h.call('assignee','tasks/'+id+'/timer/start','POST',{}));
  await unwrap(h.call('owner','tasks/'+id,'PUT',{assigneeId:''}));
  assert.equal((await h.call('assignee','tasks/'+id,'GET')).status,404);
  const active=h.db.prepare("SELECT COUNT(*) AS n FROM my_tracker_time_entries WHERE task_id=? AND ended_at=''").get(id).n;
  assert.equal(active,0);
  const logged=h.db.prepare("SELECT SUM(seconds) AS n FROM my_tracker_time_entries WHERE task_id=?").get(id).n;
  assert.ok(logged>=0);
 }finally{h.db.close();}
});

test('brand logos upload, persist through edits, and can be removed safely',async()=>{
 const h=fixture();try{
  const logo='data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+/jR8AAAAASUVORK5CYII=';
  const brand=await unwrap(h.call('owner','brands','POST',{name:'FutureTech Expo',description:'Main workspace',logoDataUrl:logo}));
  let state=await unwrap(h.call('owner','','GET'));
  assert.equal(state.brands[0].logoDataUrl,logo);
  await unwrap(h.call('owner','brands/'+brand.id,'PUT',{description:'Updated workspace details'}));
  state=await unwrap(h.call('owner','','GET'));
  assert.equal(state.brands[0].logoDataUrl,logo,'editing text must retain the current logo');
  await unwrap(h.call('owner','brands/'+brand.id,'PUT',{clearLogo:true}));
  state=await unwrap(h.call('owner','','GET'));
  assert.equal(state.brands[0].logoDataUrl,'','clear logo must persist');
  assert.equal((await h.call('other-admin','brands/'+brand.id,'PUT',{logoDataUrl:logo})).status,404);
 }finally{h.db.close();}
});

test('brand logo upload rejects invalid image data and files over 1 MB',async()=>{
 const h=fixture();try{
  assert.equal((await h.call('owner','brands','POST',{name:'Bad logo',logoDataUrl:'data:image/svg+xml;base64,PHN2Zz4='})).status,400);
  const large='data:image/png;base64,iVBORw0KGgo'+'A'.repeat(1_400_000);
  assert.equal((await h.call('owner','brands','POST',{name:'Large logo',logoDataUrl:large})).status,413);
  assert.equal((await h.call('owner','','GET')).body.brands.length,0);
 }finally{h.db.close();}
});

test('existing tracker databases migrate the brand logo column without losing stored brands',async()=>{
 const h=fixture(true);try{
  const created=await unwrap(h.call('owner','brands','POST',{name:'Legacy brand',description:'Keep me'}));
  const columns=h.db.prepare('PRAGMA table_info(my_tracker_brands)').all().map(x=>x.name);
  assert.ok(columns.includes('logo_data_url'));
  const row=h.db.prepare('SELECT name,description,logo_data_url FROM my_tracker_brands WHERE id=?').get(created.id);
  assert.equal(row.name,'Legacy brand');
  assert.equal(row.description,'Keep me');
  assert.equal(row.logo_data_url,'');
 }finally{h.db.close();}
});
