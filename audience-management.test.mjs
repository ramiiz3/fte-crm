import {test} from 'node:test';
import assert from 'node:assert/strict';
import {spawn} from 'node:child_process';
import {mkdtempSync,rmSync} from 'node:fs';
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
 }finally{await stop();rmSync(dir,{recursive:true,force:true});}
});
