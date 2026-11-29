import {test} from 'node:test';
import assert from 'node:assert/strict';
import {spawn} from 'node:child_process';
import {mkdtempSync,rmSync,existsSync} from 'node:fs';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import {once} from 'node:events';
import {DatabaseSync} from 'node:sqlite';
test('One-time reset: authorization, paid-record cleanup, backup, linked data removal and replay protection',async()=>{
 const dir=mkdtempSync(join(tmpdir(),'fte-reset-'));let child,base,cookie;
 try{
 const env={...process.env,PORT:'0',CRM_DATA_DIR:dir};for(const k of Object.keys(env))if(k!=='CRM_DATA_DIR'&&/^(CRM_|BREVO_|INBOX_|SMTP_|OPENAI_|RESEND_|MAIL_|NODE_ENV)/.test(k))delete env[k];
 child=spawn(process.execPath,['server.mjs'],{env,stdio:['ignore','pipe','pipe']});
 base=await new Promise((resolve,reject)=>{let err='';const t=setTimeout(()=>reject(Error('startup '+err)),10000);child.stderr.on('data',x=>err+=x);child.stdout.on('data',x=>{const m=String(x).match(/http:\/\/127\.0\.0\.1:\d+/);if(m){clearTimeout(t);resolve(m[0]);}});child.once('exit',()=>{clearTimeout(t);reject(Error('server exited '+err));});});
 async function req(path,method='GET',body,auth=cookie){const r=await fetch(base+'/api/'+path,{method,headers:{...(auth?.startsWith('ftecap_')?{Authorization:'Bearer '+auth}:auth?{Cookie:auth}:{}),...(method==='GET'?{}:{'Content-Type':'application/json'})},...(body===undefined?{}:{body:JSON.stringify(body)})});return {status:r.status,data:await r.json(),cookie:r.headers.get('set-cookie')?.split(';')[0]};}
 async function ok(...args){const r=await req(...args);assert.ok(r.status<300,JSON.stringify(r));return r.data;}
 const pw='password-123456';cookie=(await req('setup','POST',{name:'Admin',email:'admin@example.test',password:pw})).cookie;
 await ok('users','POST',{name:'Employee',email:'employee@example.test',password:pw,role:'Member'});const member=(await req('login','POST',{email:'employee@example.test',password:pw},'')).cookie;
 assert.equal((await req('security/test-reset','GET',undefined,member)).status,403);assert.equal((await req('security/test-reset','POST',{confirmation:'DELETE TEST DATA'},member)).status,403);
 const e=await ok('records/events','POST',{name:'Riyadh'}),cat=await ok('marketing/categories','POST',{name:'AI'}),tpl=await ok('records/templates','POST',{name:'Welcome',subject:'Welcome',body:'Hello'});
 const source=await ok('capture/sources','POST',{name:'Delegate',eventId:e.id,mode:'Registration',category:'Delegate'}),sub={submissionId:'gateway-12345678901234567890-1',name:'Test',email:'test@example.test',marketingConsent:true,consentVersion:'fte-marketing-v1'};
 await ok('capture/submit','POST',sub,source.token);let state=await ok('bootstrap');const contact=state.records.contacts[0];await ok('marketing/members','POST',{categoryId:cat.id,ids:[contact.id],mode:'add'});
 await ok('capture/payment','POST',{submissionId:sub.submissionId,gateway:'promo',transactionId:sub.submissionId,reference:'TEST',package:'Delegate',currency:'USD',amountMinor:0,paidDate:new Date().toISOString().slice(0,10),email:sub.email},source.token);
 await ok('records/deals','POST',{name:'Test deal',contactId:contact.id,eventId:e.id});await ok('records/campaigns','POST',{name:'Demo campaign',subject:'Demo',body:'Demo'});await ok('sequences','POST',{name:'Saved workflow',audienceIds:cat.id,steps:[{type:'Email',delay:0,template:tpl.id}]});await ok('marketing/suppress','POST',{email:'blocked@example.test'});
 const paid=await ok('records/invoices','POST',{name:'Paid record',amount:10,status:'Paid',currency:'USD'});await ok('commercial/payment','POST',{id:paid.id,amount:10,date:'2025-01-01',reference:'DEMO-PAYMENT',method:'PayPal',confirmHistorical:true});
 const paidSub={...sub,submissionId:'gateway-12345678901234567890-3'};await ok('capture/submit','POST',paidSub,source.token);await ok('capture/payment','POST',{submissionId:paidSub.submissionId,gateway:'paypal',transactionId:'TEST-PAID-TX',reference:'TEST-PAID',package:'Delegate',currency:'USD',amountMinor:500,paidDate:new Date().toISOString().slice(0,10),email:sub.email},source.token);
 assert.ok((await ok('security/test-reset')).paid>0);assert.equal((await ok('bootstrap')).records.contacts.length,1);
 assert.equal((await req('security/test-reset','POST',{confirmation:'wrong'})).status,400);
 const p=await ok('security/test-reset');assert.equal(p.records.contacts,1);assert.equal(p.records.registrations,2);assert.ok(p.records.tasks>0);
 const result=await ok('security/test-reset','POST',{confirmation:'DELETE TEST DATA'});assert.ok(existsSync(join(dir,'backups',result.backup)));const backup=new DatabaseSync(join(dir,'backups',result.backup),{readOnly:true});assert.equal(backup.prepare("SELECT COUNT(*) n FROM records WHERE kind='contacts'").get().n,1);assert.equal(backup.prepare('SELECT COUNT(*) n FROM commercial_payments').get().n,2);backup.close();const live=new DatabaseSync(join(dir,'crm.sqlite'),{readOnly:true});assert.equal(live.prepare('SELECT COUNT(*) n FROM commercial_payments').get().n,0);assert.equal(live.prepare("SELECT COUNT(*) n FROM website_payment_receipts WHERE registration_id<>'' OR invoice_id<>''").get().n,0);live.close();
 state=await ok('bootstrap');for(const k of ['contacts','tasks','deals','registrations','invoices','campaigns','interactions'])assert.equal(state.records[k].length,0,k);assert.equal(state.records.events.length,1);assert.equal(state.records.templates.length,1);assert.equal(state.records.automations.length,4);assert.equal(state.audience.categories.length,1);assert.equal(state.audience.members.length,0);assert.equal(state.sequences.length,1);assert.equal(state.users.length,2);assert.equal((await ok('capture/sources')).receipts.length,0);assert.equal((await ok('marketing/status')).suppressed,1);
 assert.equal((await ok('capture/submit','POST',sub,source.token)).duplicate,true);assert.equal((await ok('bootstrap')).records.contacts.length,0);
 await ok('capture/submit','POST',{...sub,submissionId:'gateway-12345678901234567890-2',email:'new@example.test'},source.token);assert.equal((await ok('bootstrap')).records.contacts.length,1);assert.equal((await req('security/test-reset','POST',{confirmation:'DELETE TEST DATA'})).status,409);
 }finally{if(child&&child.exitCode===null){const end=once(child,'exit');child.kill();await end;}rmSync(dir,{recursive:true,force:true});}
});
