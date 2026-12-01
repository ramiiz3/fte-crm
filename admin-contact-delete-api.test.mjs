import test from 'node:test';
import assert from 'node:assert/strict';
import {spawn} from 'node:child_process';
import {mkdtempSync,rmSync} from 'node:fs';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import {once} from 'node:events';
test('Admin can delete a linked website contact; staff cannot; capture receipts and invoices survive',async()=>{
 const dir=mkdtempSync(join(tmpdir(),'fte-admin-delete-'));const env={...process.env};for(const k of Object.keys(env))if(/^(CRM_|CRM5_|BREVO_|FTE_|INBOX_|MAIL_|OPENAI_|RESEND_|SMTP_)/.test(k)||k==='NODE_ENV')delete env[k];let child,base,cookie='';
 async function req(p,m='GET',data,auth=cookie,extra={}){const r=await fetch(base+'/api/'+p,{method:m,headers:{...(auth?{Cookie:auth}:{}),...(m==='GET'?{}:{'Content-Type':'application/json'}),...extra},...(data===undefined?{}:{body:JSON.stringify(data)})});return {status:r.status,data:await r.json(),cookie:r.headers.get('set-cookie')?.split(';')[0]};}
 async function ok(...args){const r=await req(...args);assert.ok(r.status<300,JSON.stringify(r));return r.data;}
 try{child=spawn(process.execPath,['server.mjs'],{env:{...env,CRM_DATA_DIR:dir,PORT:'0'},stdio:['ignore','pipe','pipe']});base=await new Promise((resolve,reject)=>{let out='',err='';const timer=setTimeout(()=>reject(Error('Startup timed out: '+err)),12000);child.stderr.on('data',x=>err+=x);child.stdout.on('data',x=>{out+=x;const m=out.match(/http:\/\/127\.0\.0\.1:\d+/);if(m){clearTimeout(timer);resolve(m[0]);}});child.once('exit',()=>{clearTimeout(timer);reject(Error('Startup failed: '+err));});child.once('error',reject);});
 const setup=await req('setup','POST',{name:'Admin',email:'admin@example.test',password:'strong-password-123'});assert.equal(setup.status,201);cookie=setup.cookie;assert.ok(cookie);
 const event=await ok('records/events','POST',{name:'Test event'});const source=await ok('capture/sources','POST',{name:'Test source',eventId:event.id,mode:'Lead',category:'Sponsor'});const submission={submissionId:'lead-1',name:'Linked lead',email:'linked@example.test'};const headers={Authorization:'Bearer '+source.token};await ok('capture/submit','POST',submission,'',headers);
 const contact=(await ok('bootstrap')).records.contacts.find(x=>x.email===submission.email);assert.ok(contact);const invoice=await ok('records/invoices','POST',{name:'Linked invoice',contactId:contact.id,eventId:event.id,amount:100});
 await ok('users','POST',{name:'Employee',email:'staff@example.test',password:'strong-password-123',role:'Member'});const staff=(await req('login','POST',{email:'staff@example.test',password:'strong-password-123'},'')).cookie;assert.ok(staff);
 const payload={ids:[contact.id],confirm:true,includeLinked:true};assert.equal((await req('contact/delete-bulk','POST',payload,staff)).status,403);assert.equal((await req('contact/delete-bulk','POST',{...payload,confirm:false})).status,400);
 assert.deepEqual(await ok('contact/delete-bulk','POST',payload),{deleted:1,skipped:0});let b=await ok('bootstrap');assert.ok(!b.records.contacts.some(c=>c.id===contact.id));assert.ok(b.records.invoices.some(i=>i.id===invoice.id&&i.contactId===contact.id));
 assert.equal((await req('records/contacts/'+contact.id,'PUT',{name:'Should not restore'})).status,404);await ok('records/invoices/'+invoice.id,'PUT',{notes:'Historical reference retained'});
 assert.equal((await ok('capture/submit','POST',submission,'',headers)).duplicate,true);assert.equal((await ok('capture/submit','POST',{...submission,submissionId:'lead-2'},'',headers)).contactCreated,true);b=await ok('bootstrap');assert.ok(b.records.contacts.some(c=>c.email===submission.email&&c.id!==contact.id));assert.deepEqual(await ok('contact/delete-bulk','POST',payload),{deleted:0,skipped:1});
 }finally{if(child&&child.exitCode===null&&child.signalCode===null){const done=once(child,'exit');child.kill('SIGTERM');await done;}rmSync(dir,{recursive:true,force:true});}
});
