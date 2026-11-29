import {test} from 'node:test';
import assert from 'node:assert/strict';
import {spawn} from 'node:child_process';
import {mkdtempSync,rmSync} from 'node:fs';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import {once} from 'node:events';
test('Website payments: scoped receipts, pending/confirmed, exact ledger, idempotency, promo and conflicts',async()=>{
 const dir=mkdtempSync(join(tmpdir(),'fte-pay-'));let child,base,cookie;
 try{
 child=spawn(process.execPath,['server.mjs'],{env:{...process.env,PORT:'0',CRM_DATA_DIR:dir,BREVO_API_KEY:'',OPENAI_API_KEY:'',CRM_SMTP_POSTAL_ADDRESS:'Test address'},stdio:['ignore','pipe','pipe']});
 base=await new Promise((resolve,reject)=>{const t=setTimeout(()=>reject(Error('start timeout')),10000);child.stdout.on('data',x=>{const m=String(x).match(/http:\/\/127\.0\.0\.1:\d+/);if(m){clearTimeout(t);resolve(m[0]);}});child.once('exit',()=>{clearTimeout(t);reject(Error('server exited'));});});
 async function req(path,method='GET',body,token){const r=await fetch(base+'/api/'+path,{method,headers:{...(token?{Authorization:'Bearer '+token}:cookie?{Cookie:cookie}:{}),...(method==='GET'?{}:{'Content-Type':'application/json'})},...(body===undefined?{}:{body:JSON.stringify(body)})});return {status:r.status,data:await r.json(),cookie:r.headers.get('set-cookie')?.split(';')[0]};}
 async function ok(...args){const r=await req(...args);assert.ok(r.status<300,JSON.stringify(r));return r.data;}
 cookie=(await req('setup','POST',{name:'Admin',email:'admin@example.test',password:'password-123456'})).cookie;
 const e=await ok('records/events','POST',{name:'Riyadh'});
 const source=await ok('capture/sources','POST',{name:'Delegate',eventId:e.id,mode:'Registration',category:'Delegate'}), lead=await ok('capture/sources','POST',{name:'Lead',eventId:e.id,mode:'Lead',category:'Sponsor'}), exhib=await ok('capture/sources','POST',{name:'Exhibit',eventId:e.id,mode:'Registration',category:'Exhibitor'});
 const id=n=>'gateway-12345678901234567890-'+n;
 const sub=(n,email='buyer@example.test')=>({submissionId:id(n),name:'Buyer',email,company:'Example Ltd'});
 const pay=(n,over={})=>({submissionId:id(n),gateway:'paypal',transactionId:'CAP-'+n,reference:'FTE-'+n,package:'Delegate pass',currency:'USD',amountMinor:5149,paidDate:new Date().toISOString().slice(0,10),email:'buyer@example.test',...over});
 const post=(b,t=source.token)=>req('capture/payment','POST',b,t);
 assert.equal((await post(pay(1),lead.token)).status,403);assert.equal((await post(pay(1),'invalid')).status,401);assert.equal((await post(pay(1))).status,425);assert.equal((await post(pay(1,{amountMinor:-1}))).status,400);
 await ok('capture/submit','POST',sub(1),source.token);let state=await ok('bootstrap');assert.equal(state.records.registrations[0].status,'Pending');assert.equal(state.records.invoices.length,0);
 assert.equal((await post(pay(1,{email:'wrong@example.test'}))).status,409);assert.equal((await post(pay(1),exhib.token)).status,425);
 assert.equal((await post(pay(1))).data.paymentSynced,true);assert.equal((await post(pay(1))).data.duplicate,true);assert.equal((await post(pay(1,{amountMinor:5150}))).status,409);
 state=await ok('bootstrap');assert.equal(state.records.registrations[0].status,'Confirmed');assert.equal(state.records.invoices.length,1);assert.equal(state.records.invoices[0].amount,51.49);assert.equal(state.records.invoices[0].status,'Paid');assert.equal(state.commercial.payments.length,1);assert.equal(state.commercial.payments[0].amount,5149);assert.equal(state.commercial.payments[0].reference,'CAP-1');
 await ok('capture/submit','POST',sub(2),exhib.token);assert.equal((await post(pay(2,{transactionId:'CAP-1'}),exhib.token)).status,409);assert.equal((await post(pay(2),exhib.token)).status,200);state=await ok('bootstrap');assert.equal(state.records.registrations.length,2);assert.equal(state.records.invoices.length,2);
 await ok('capture/submit','POST',sub(3,'promo@example.test'),source.token);assert.equal((await post(pay(3,{gateway:'promo',transactionId:id(3),amountMinor:0,email:'promo@example.test'}))).status,200);state=await ok('bootstrap');assert.equal(state.records.registrations.find(r=>r.email==='promo@example.test').status,'Confirmed');assert.equal(state.records.invoices.length,2);
 await ok('capture/submit','POST',sub(4,'cancel@example.test'),source.token);state=await ok('bootstrap');await ok('records/registrations/'+state.records.registrations.find(r=>r.email==='cancel@example.test').id,'PUT',{status:'Cancelled'});assert.equal((await post(pay(4,{email:'cancel@example.test'}))).status,409);
 await ok('capture/submit','POST',sub(5),source.token);state=await ok('bootstrap');assert.equal(state.records.contacts.filter(c=>c.email==='buyer@example.test').length,1);assert.equal(state.records.registrations.filter(r=>r.email==='buyer@example.test'&&r.category==='Delegate').length,2);assert.ok(state.records.registrations.some(r=>r.email==='buyer@example.test'&&r.category==='Delegate'&&r.status==='Pending'));
 await ok('capture/manage','POST',{id:source.id,action:'disable'});assert.equal((await post(pay(1))).status,401);
 }finally{if(child&&child.exitCode===null){const done=once(child,'exit');child.kill();await done;}rmSync(dir,{recursive:true,force:true});}
});
