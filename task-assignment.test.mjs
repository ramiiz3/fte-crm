import {test} from 'node:test';
import assert from 'node:assert/strict';
import {spawn} from 'node:child_process';
import {mkdtempSync,rmSync} from 'node:fs';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import {once} from 'node:events';
import {DatabaseSync} from 'node:sqlite';

test('Task assignment: independent owner scope, private linked records, immediate per-user notification, reassignment, completion and legacy tasks',async()=>{
 const dir=mkdtempSync(join(tmpdir(),'fte-task-'));let child,base,admin;
 const env={...process.env};for(const k of Object.keys(env))if(/^(CRM_|BREVO_|FTE_|INBOX_|MAIL_|OPENAI_|RESEND_|SMTP_)/.test(k)||k==='NODE_ENV')delete env[k];
 Object.assign(env,{PORT:'0',CRM_DATA_DIR:dir});
 async function start(){child=spawn(process.execPath,['server.mjs'],{env,stdio:['ignore','pipe','pipe']});base=await new Promise((resolve,reject)=>{let err='',out='';const timer=setTimeout(()=>reject(Error('Startup timeout '+err)),10000);child.stderr.on('data',d=>err+=d);child.stdout.on('data',d=>{out+=d;const match=out.match(/http:\/\/127\.0\.0\.1:\d+/);if(match){clearTimeout(timer);resolve(match[0]);}});child.once('exit',()=>{clearTimeout(timer);reject(Error(err));});});}
 async function stop(){if(child&&child.exitCode===null&&child.signalCode===null){const p=once(child,'exit');child.kill();await p;}child=null;}
 async function req(path,method='GET',body,cookie=admin){const r=await fetch(base+'/api/'+path,{method,headers:{...(cookie?{Cookie:cookie}:{}),...(method==='GET'?{}:{'Content-Type':'application/json'})},...(body===undefined?{}:{body:JSON.stringify(body)})});return {status:r.status,data:await r.json(),cookie:r.headers.get('set-cookie')?.split(';')[0]};}
 async function ok(...args){const r=await req(...args);assert.ok(r.status<300,JSON.stringify(r));return r.data;}
 const view=c=>ok('bootstrap','GET',undefined,c);
 const assignment=(state,id)=>state.notices.find(n=>n.title==='Task assigned'&&n.taskId===id);
 const task=(state,id)=>state.records.tasks.find(t=>t.id===id);
 try{await start();const password='test-password-123';admin=(await req('setup','POST',{name:'Admin',email:'admin@example.test',password},'')).cookie;assert.ok(admin);
 const [a,b]=await Promise.all(['Alice','Bob'].map(async name=>{const email=name.toLowerCase()+'@example.test';const u=await ok('users','POST',{name,email,password,role:'Member'});const cookie=(await req('login','POST',{email,password},'')).cookie;assert.ok(cookie);return {...u,cookie};}));
 const c=await ok('records/contacts','POST',{name:'Bob confidential lead',email:'private@example.test',owner:b.id});const d=await ok('records/deals','POST',{name:'Bob confidential deal',contactId:c.id,owner:b.id,amount:987654});
 const e=await ok('records/events','POST',{name:'Event B'});
 const t=await ok('records/tasks','POST',{name:'Prepare sponsor report',owner:a.id,contactId:c.id,dealId:d.id,eventId:e.id,due:'2099-12-31',priority:'High',notes:'Prepare the report'});
 assert.equal(t.owner,a.id);assert.ok(t.assignmentId);let av=await view(a.cookie),bv=await view(b.cookie);
 assert.equal(task(av,t.id).name,t.name);assert.equal(task(av,t.id).contactId,'');assert.equal(task(av,t.id).dealId,'');assert.equal(task(av,t.id).restrictedContact,true);assert.equal(task(av,t.id).restrictedDeal,true);assert.equal(task(av,t.id).eventId,e.id);assert.equal(task(av,t.id).notes,'Prepare the report');assert.ok(!av.records.contacts.some(x=>x.id===c.id));assert.ok(!av.records.deals.some(x=>x.id===d.id));assert.ok(!JSON.stringify(av).includes('private@example.test'));assert.ok(!task(bv,t.id));assert.ok(!assignment(bv,t.id));
 let n=assignment(av,t.id);assert.ok(n);assert.equal(n.seen,0);assert.ok(n.detail.includes('2099-12-31'));assert.ok(!assignment(await view(admin),t.id));
 assert.equal((await req('notices/seen','POST',{ids:[n.id]},b.cookie)).status,400);await ok('notices/seen','POST',{ids:[n.id]},a.cookie);assert.equal(assignment(await view(a.cookie),t.id).seen,1);
 assert.equal((await req('records/tasks/'+t.id,'PUT',{status:'Done'},b.cookie)).status,404);assert.equal((await req('records/tasks/'+t.id,'PUT',{owner:b.id},a.cookie)).status,403);assert.equal((await req('records/tasks/'+t.id,'PUT',{contactId:''},a.cookie)).status,403);
 const edited=await ok('records/tasks/'+t.id,'PUT',{status:'In progress',notes:'Working'},a.cookie);assert.equal(edited.contactId,'');assert.equal(task(await view(admin),t.id).contactId,c.id);assert.equal(task(await view(admin),t.id).dealId,d.id);assert.equal(assignment(await view(a.cookie),t.id).id,n.id);assert.equal(assignment(await view(a.cookie),t.id).seen,1);
 await ok('records/tasks/'+t.id,'PUT',{owner:b.id});av=await view(a.cookie);bv=await view(b.cookie);assert.ok(!task(av,t.id));assert.ok(!assignment(av,t.id));assert.equal(task(bv,t.id).contactId,c.id);assert.equal(assignment(bv,t.id).seen,0);
 await ok('records/tasks/'+t.id,'PUT',{owner:a.id});av=await view(a.cookie);assert.notEqual(assignment(av,t.id).id,n.id);assert.equal(assignment(av,t.id).seen,0);
 const completed=await ok('records/tasks/'+t.id,'PUT',{status:'Done'},a.cookie);assert.equal(completed.status,'Done');assert.equal(completed.completedOwner,a.id);assert.equal(task(await view(admin),t.id).contactId,c.id);assert.ok(!assignment(await view(a.cookie),t.id));
 const noDate=await ok('records/tasks','POST',{name:'No deadline',owner:a.id});assert.match(assignment(await view(a.cookie),noDate.id).detail,/No due date/);
 const overdue=await ok('records/tasks','POST',{name:'Overdue linked',owner:a.id,contactId:c.id,dealId:d.id,due:'2000-01-01'});assert.ok((await view(a.cookie)).notices.some(n=>n.title==='Overdue task'&&n.taskId===overdue.id));
 const legacy=await ok('records/tasks','POST',{name:'Already assigned before update',owner:a.id});await stop();const db=new DatabaseSync(join(dir,'crm.sqlite'));db.prepare("UPDATE records SET data=json_remove(data,'$.assignmentId','$.assignedAt') WHERE id=?").run(legacy.id);db.close();await start();const legacyNotice=assignment(await view(a.cookie),legacy.id);assert.ok(legacyNotice);await ok('notices/seen','POST',{ids:[legacyNotice.id]},a.cookie);await ok('records/tasks/'+legacy.id,'PUT',{status:'In progress'},a.cookie);assert.equal(assignment(await view(a.cookie),legacy.id).seen,1);
 await ok('users/manage','POST',{id:b.id,role:'Member',active:false});assert.equal((await req('records/tasks','POST',{name:'Disabled account',owner:b.id})).status,400);assert.equal((await req('records/tasks/'+noDate.id,'PUT',{owner:b.id})).status,400);
 // Bulk task deletion preserves linked contact, deal and event records and administrator-only permissions.
 const bulkTasks=[];for(let i=0;i<55;i++)bulkTasks.push(await ok('records/tasks','POST',{name:'Bulk task '+i,contactId:c.id,dealId:d.id,eventId:e.id,owner:a.id}));
 const ids=bulkTasks.map(x=>x.id);assert.equal((await req('task/delete-bulk','POST',{ids,confirm:true},a.cookie)).status,403);assert.equal((await req('task/delete-bulk','POST',{ids})).status,400);assert.equal((await req('task/delete-bulk','POST',{ids:[ids[0],ids[0]],confirm:true})).status,400);
 const ceo=await ok('users','POST',{name:'CEO',email:'ceo@example.test',password,role:'CEO'});const ceoCookie=(await req('login','POST',{email:ceo.email,password},'')).cookie;assert.ok(ceoCookie);assert.equal((await req('task/delete-bulk','POST',{ids,confirm:true},ceoCookie)).status,403);
 assert.deepEqual(await ok('task/delete-bulk','POST',{ids:[...ids,c.id,'missing-task'],confirm:true}),{deleted:55,skipped:2});const remaining=await view(admin);assert.ok(!remaining.records.tasks.some(x=>ids.includes(x.id)));assert.ok(remaining.records.tasks.some(x=>x.id===legacy.id));assert.ok(remaining.records.contacts.some(x=>x.id===c.id));assert.ok(remaining.records.deals.some(x=>x.id===d.id));assert.ok(remaining.records.events.some(x=>x.id===e.id));assert.ok(!(await view(a.cookie)).notices.some(n=>ids.includes(n.taskId)));
 assert.deepEqual(await ok('task/delete-bulk','POST',{ids,confirm:true}),{deleted:0,skipped:55});
 }finally{await stop();rmSync(dir,{recursive:true,force:true});}
});
