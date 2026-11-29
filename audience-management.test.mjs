import {test} from 'node:test';
import assert from 'node:assert/strict';
import {spawn} from 'node:child_process';
import {mkdtempSync,rmSync,writeFileSync,readFileSync} from 'node:fs';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import {once} from 'node:events';

test('Marketing contacts, precise category targeting, bulk deletion, consent and CRM retention',async()=>{
 const dir=mkdtempSync(join(tmpdir(),'fte-audience-'));let child,base,cookie;
 const env={...process.env};for(const k of Object.keys(env))if(/^(CRM_|BREVO_|FTE_|INBOX_|MAIL_|OPENAI_|RESEND_|SMTP_)/.test(k)||k==='NODE_ENV')delete env[k];Object.assign(env,{PORT:'0',CRM_DATA_DIR:dir});
 async function start(){child=spawn(process.execPath,['server.mjs'],{env,stdio:['ignore','pipe','pipe']});base=await new Promise((resolve,reject)=>{let out='',err='';const timer=setTimeout(()=>reject(Error('Startup '+err)),10000);child.stderr.on('data',d=>err+=d);child.stdout.on('data',d=>{out+=d;const m=out.match(/http:\/\/127\.0\.0\.1:\d+/);if(m){clearTimeout(timer);resolve(m[0]);}});child.once('exit',()=>{clearTimeout(timer);reject(Error(err));});});}
 async function stop(){if(child&&child.exitCode===null&&child.signalCode===null){const done=once(child,'exit');child.kill();await done;}child=null;}
 async function req(path,method='GET',body,auth=cookie){const r=await fetch(base+'/api/'+path,{method,headers:{...(auth?{Cookie:auth}:{}),...(method==='GET'?{}:{'Content-Type':'application/json'})},...(body===undefined?{}:{body:JSON.stringify(body)})});return {status:r.status,data:await r.json(),cookie:r.headers.get('set-cookie')?.split(';')[0]};}
 async function ok(...args){const r=await req(...args);assert.ok(r.status<300,JSON.stringify(r));return r.data;}
 try{await start();const password='test-password-123';cookie=(await req('setup','POST',{name:'Admin',email:'admin@example.test',password},'')).cookie;assert.ok(cookie);
 const ai=await ok('marketing/categories','POST',{name:'AI Partner'}),cy=await ok('marketing/categories','POST',{name:'Cybersecurity Partner'});
 const save=(data)=>ok('marketing/contact','POST',data),bulk=(ids,mode)=>ok('marketing/contact-bulk','POST',{ids,mode,confirm:true});
 const add=(email,categoryId,consent='Yes')=>save({name:email.split('@')[0],email,categoryId,consent,confirmPermission:true});
 const a=(await add('ai@example.test',ai.id)).contact,b=(await add('cyber@example.test',cy.id)).contact,c=(await add('pending@example.test',ai.id,'No')).contact;
 const generic=await ok('records/contacts','POST',{name:'Generic Sponsor',email:'generic@example.test',category:'Sponsor',consent:'Yes'});
 assert.equal((await ok('bootstrap')).audience.categories.length,2,'lead type must not create an audience category');
 assert.equal((await req('marketing/contact','POST',{email:'missing-consent@example.test',categoryId:ai.id,consent:'Yes'})).status,400);
 const camp=async (name,category)=>ok('records/campaigns','POST',{name,subject:'Test',body:'Test',audienceIds:category});
 const ac=await camp('AI',ai.id),cc=await camp('Cyber',cy.id),both=await camp('Both',ai.id+','+cy.id),all=await camp('All','');
 const recipients=async c=>(await ok('marketing/audience','POST',{id:c.id})).contacts.map(x=>x.email).sort();
 const wizard=await ok('records/campaigns','POST',{name:'Saved content',subject:'Visible inbox subject',body:'Email body',audienceMode:'Pending'});assert.deepEqual(await recipients(wizard),[]);assert.equal(wizard.subject,'Visible inbox subject');await ok('records/campaigns/'+wizard.id,'PUT',{audienceIds:ai.id,audienceMode:'Categories'});assert.deepEqual(await recipients(wizard),[a.email]);await ok('records/campaigns/'+wizard.id,'PUT',{audienceIds:cy.id,audienceMode:'Categories'});assert.deepEqual(await recipients(wizard),[b.email]);assert.equal((await req('marketing/send-test','POST',{id:wizard.id,email:'test@example.test',confirm:true})).status,409);await ok('records/campaigns/'+wizard.id,'DELETE');
 assert.deepEqual(await recipients(ac),[a.email]);assert.deepEqual(await recipients(cc),[b.email]);assert.deepEqual(await recipients(both),[a.email,b.email].sort());assert.ok((await recipients(all)).includes(generic.email));
 const duplicate=await save({name:'Do not overwrite',email:a.email.toUpperCase(),categoryId:cy.id});assert.equal(duplicate.contact.id,a.id);assert.equal(duplicate.contact.name,a.name);assert.equal(duplicate.existing,true);assert.deepEqual(await recipients(both),[a.email,b.email].sort());
 await ok('marketing/members','POST',{mode:'remove',categoryId:cy.id,ids:[a.id]});assert.deepEqual(await recipients(cc),[b.email]);
 await ok('marketing/suppress','POST',{email:c.email});assert.equal((await req('marketing/contact','POST',{id:c.id,name:c.name,email:c.email,consent:'Yes',confirmPermission:true})).status,409);assert.equal((await bulk([c.id],'optin')).skipped,1);
 const d=(await add('other@example.test',ai.id,'No')).contact;assert.equal((await req('marketing/contact-bulk','POST',{ids:[d.id],mode:'optin'})).status,400);await bulk([d.id],'optin');assert.deepEqual(await recipients(ac),[a.email,d.email].sort());
 const linked=await ok('records/deals','POST',{name:'Preserve deal',contactId:a.id});await bulk([a.id],'archive');let state=await ok('bootstrap');assert.ok(state.audience.hidden.includes(a.id));assert.ok(state.records.contacts.some(x=>x.id===a.id&&x.consent==='No'));assert.ok(state.records.deals.some(x=>x.id===linked.id&&x.contactId===a.id));assert.ok(!(await recipients(all)).includes(a.email));assert.ok(!(await ok('marketing/contacts-export')).rows.some(x=>x.id===a.id));
 await stop();await start();assert.ok((await ok('bootstrap')).audience.hidden.includes(a.id));const restored=await save({email:a.email,categoryId:ai.id});assert.equal(restored.contact.id,a.id);assert.equal(restored.contact.consent,'No');assert.ok(!(await recipients(ac)).includes(a.email));
 const updated=await save({id:b.id,name:'Updated cyber',email:'cyber-new@example.test',company:'Company',phone:'123'});assert.equal(updated.contact.consent,'No');assert.equal(updated.contact.id,b.id);assert.deepEqual(await recipients(cc),[]);
 const imported=await ok('import/contacts','POST',{mode:'skip',audienceId:cy.id,rows:[{name:'Imported',email:'imported@example.test',category:'Sponsor'},{email:d.email}]});assert.equal(imported.created,1);assert.equal(imported.skipped,1);const exportRows=(await ok('marketing/contacts-export?category='+cy.id)).rows;assert.ok(exportRows.some(x=>x.email==='imported@example.test'&&x.consent==='No'));assert.ok(exportRows.some(x=>x.id===d.id));assert.equal((await ok('bootstrap')).audience.categories.length,2);
 const emp=await ok('users','POST',{name:'Employee',email:'staff@example.test',password,role:'Member'}),employee=(await req('login','POST',{email:emp.email,password},'')).cookie;assert.ok(employee);assert.equal((await req('marketing/contact','POST',{email:'staff-add@example.test'},employee)).status,403);assert.equal((await req('marketing/contact-bulk','POST',{ids:[d.id],mode:'archive',confirm:true},employee)).status,403);
 assert.equal((await req('marketing/contact-bulk','POST',{ids:[d.id,'missing'],mode:'archive',confirm:true})).status,404);assert.ok(!(await ok('bootstrap')).audience.hidden.includes(d.id));
 const disposable=(await add('disposable@example.test',ai.id)).contact;assert.equal((await req('contact/delete-bulk','POST',{ids:[disposable.id],confirm:true},employee)).status,403);assert.equal((await req('contact/delete-bulk','POST',{ids:[disposable.id]})).status,400);const result=await ok('contact/delete-bulk','POST',{ids:[disposable.id,a.id],confirm:true});assert.deepEqual(result,{deleted:1,skipped:1});state=await ok('bootstrap');assert.ok(!state.records.contacts.some(x=>x.id===disposable.id));assert.ok(!state.audience.members.some(x=>x.contact_id===disposable.id));assert.ok(state.records.contacts.some(x=>x.id===a.id));assert.ok(state.records.deals.some(x=>x.id===linked.id));
 // Imported contacts have automatic follow-up tasks. They must not make otherwise unused contacts undeletable.
 const importedSet=await ok('import/contacts','POST',{mode:'skip',rows:Array.from({length:742},(_,i)=>({name:'Bulk lead '+i,email:'bulk'+i+'@example.test'}))});assert.equal(importedSet.created,742);
 state=await ok('bootstrap');const bulkLeads=state.records.contacts.filter(x=>x.email?.startsWith('bulk'));assert.equal(bulkLeads.length,742);
 const keep=bulkLeads[0],worked=bulkLeads[1];const auto=state.records.tasks.find(t=>t.contactId===worked.id);assert.ok(auto);await ok('records/tasks/'+auto.id,'PUT',{status:'In progress'});await ok('records/deals','POST',{name:'Keep linked contact',contactId:keep.id});
 const bulkResult=await ok('contact/delete-bulk','POST',{ids:bulkLeads.map(x=>x.id),confirm:true});assert.deepEqual(bulkResult,{deleted:740,skipped:2});
 state=await ok('bootstrap');assert.deepEqual(state.records.contacts.filter(x=>x.email?.startsWith('bulk')).map(x=>x.id).sort(),[keep.id,worked.id].sort());assert.equal(state.records.tasks.filter(t=>bulkLeads.some(c=>c.id===t.contactId)).length,2);assert.ok(state.records.tasks.some(t=>t.id===auto.id&&t.status==='In progress'));


 }finally{await stop();rmSync(dir,{recursive:true,force:true});}
});


test('Four-stage campaign lifecycle: save, select, test, approve; edits invalidate tests',async()=>{
 const dir=mkdtempSync(join(tmpdir(),'fte-campaign-flow-'));const mock=join(dir,'mock.mjs'),calls=join(dir,'calls.jsonl');let child,base,cookie;
 writeFileSync(mock,`import {appendFileSync} from 'node:fs';globalThis.fetch=async(url,o)=>{appendFileSync(${JSON.stringify(calls)},JSON.stringify({url,body:o?.body?JSON.parse(o.body):null})+'\\n');if(url.endsWith('/account'))return new Response(JSON.stringify({address:{street:'1 Test Street',city:'Dubai',country:'UAE'}}),{status:200});if(url.endsWith('/emailCampaigns'))return new Response(JSON.stringify({id:81}),{status:201});if(url.endsWith('/81/sendTest'))return new Response(null,{status:204});throw Error('Unexpected provider call');};`);
 const env={...process.env};for(const k of Object.keys(env))if(/^(CRM_|BREVO_|FTE_|INBOX_|MAIL_|OPENAI_|RESEND_|SMTP_)/.test(k)||k==='NODE_ENV')delete env[k];Object.assign(env,{PORT:'0',CRM_DATA_DIR:dir,BREVO_API_KEY:'fake',BREVO_SENDER_EMAIL:'sender@example.test'});
 try{child=spawn(process.execPath,['--import',mock,'server.mjs'],{env,stdio:['ignore','pipe','pipe']});base=await new Promise((resolve,reject)=>{let out='',err='';const timer=setTimeout(()=>reject(Error('Startup '+err)),10000);child.stderr.on('data',d=>err+=d);child.stdout.on('data',d=>{out+=d;const m=out.match(/http:\/\/127\.0\.0\.1:\d+/);if(m){clearTimeout(timer);resolve(m[0]);}});child.once('exit',()=>{clearTimeout(timer);reject(Error(err));});});
 async function req(path,method='GET',body){const r=await fetch(base+'/api/'+path,{method,headers:{...(cookie?{Cookie:cookie}:{}),...(method==='GET'?{}:{'Content-Type':'application/json'})},...(body===undefined?{}:{body:JSON.stringify(body)})});return {status:r.status,data:await r.json(),cookie:r.headers.get('set-cookie')?.split(';')[0]};}
 async function ok(...args){const r=await req(...args);assert.ok(r.status<300,JSON.stringify(r));return r.data;}
 cookie=(await req('setup','POST',{name:'Admin',email:'admin@example.test',password:'test-password-123'})).cookie;
 const ai=await ok('marketing/categories','POST',{name:'AI'}),cy=await ok('marketing/categories','POST',{name:'Cybersecurity'});for(const [email,categoryId] of [['ai@example.test',ai.id],['cyber@example.test',cy.id]])await ok('marketing/contact','POST',{email,categoryId,consent:'Yes',confirmPermission:true});
 const c=await ok('records/campaigns','POST',{name:'Internal title',subject:'Inbox subject',body:'Body',audienceMode:'Pending'});
 const audience=()=>ok('marketing/audience','POST',{id:c.id});const schedule=async()=>req('marketing/schedule','POST',{id:c.id,due:new Date(Date.now()+3600000).toISOString(),confirm:true,fingerprint:(await audience()).fingerprint});
 assert.equal((await audience()).count,0);assert.equal((await schedule()).status,400);await ok('records/campaigns/'+c.id,'PUT',{audienceIds:ai.id,audienceMode:'Categories'});assert.deepEqual((await audience()).contacts.map(x=>x.email),['ai@example.test']);assert.equal((await schedule()).status,409);
 assert.equal((await req('marketing/send-test','POST',{id:c.id,email:'bad',confirm:true})).status,400);await ok('marketing/send-test','POST',{id:c.id,email:'tester@example.test',confirm:true});assert.equal((await ok('bootstrap')).studioTests[0].recipient,'tester@example.test');
 await ok('records/campaigns/'+c.id,'PUT',{subject:'Revised subject'});assert.equal((await ok('bootstrap')).studioTests.length,0);assert.equal((await schedule()).status,409);await ok('marketing/send-test','POST',{id:c.id,email:'tester@example.test',confirm:true});assert.equal((await schedule()).status,201);assert.equal((await schedule()).status,409);
 const log=readFileSync(calls,'utf8').trim().split('\n').map(JSON.parse).filter(x=>!x.url.endsWith('/account'));assert.equal(log.length,4);assert.ok(log.every(x=>!x.url.includes('sendNow')&&!x.url.includes('/contacts')));assert.ok(!('recipients' in log[0].body));assert.deepEqual(log[1].body,{emailTo:['tester@example.test']});assert.equal(log[2].body.subject,'Revised subject');
 }finally{if(child&&child.exitCode===null&&child.signalCode===null){const done=once(child,'exit');child.kill();await done;}rmSync(dir,{recursive:true,force:true});}
});
