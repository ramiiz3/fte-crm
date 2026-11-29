import {test} from 'node:test';
import assert from 'node:assert/strict';
import {spawn} from 'node:child_process';
import {mkdtempSync,rmSync,readdirSync,cpSync,existsSync} from 'node:fs';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import {once} from 'node:events';
import {DatabaseSync} from 'node:sqlite';
import {editionDevelopment,localRecoveryCandidates,copyLocalDevelopment} from './edition-v5.mjs';
test('CRM5 development refuses production',()=>{assert.throws(()=>editionDevelopment({CRM5_DEV:'1',NODE_ENV:'production'}),/cannot run on production/);assert.equal(editionDevelopment({}),null);});
test('Real CRM API: independent edition leads, scoped registrations and invoices, separate marketing imports',async()=>{
 const dir=mkdtempSync(join(tmpdir(),'fte-edition-test-'));let child,base,cookie,errors='';
 try{
 child=spawn(process.execPath,['server.mjs'],{env:{...process.env,CRM5_DEV:'1',CRM5_EPHEMERAL:'1',NODE_ENV:'development',CRM_DEPLOYMENT:'',TMPDIR:dir,PORT:'0',CRM_DATA_DIR:join(dir,'must-not-open')},stdio:['ignore','pipe','pipe']});child.stderr.on('data',x=>errors+=x);
 base=await new Promise((resolve,reject)=>{const t=setTimeout(()=>reject(Error('Startup timeout '+errors)),10000);child.stdout.on('data',x=>{const m=String(x).match(/http:\/\/127\.0\.0\.1:\d+/);if(m){clearTimeout(t);resolve(m[0]);}});child.once('exit',()=>{clearTimeout(t);reject(Error('Server exited '+errors));});});
 async function req(path,method='GET',body,token){const r=await fetch(base+'/api/'+path,{method,headers:{...(token?{Authorization:'Bearer '+token}:cookie?{Cookie:cookie}:{}),...(method==='GET'?{}:{'Content-Type':'application/json'})},...(body===undefined?{}:{body:JSON.stringify(body)})});return {status:r.status,data:await r.json(),cookie:r.headers.get('set-cookie')?.split(';')[0]};}
 async function ok(...args){const r=await req(...args);assert.ok(r.status<300,JSON.stringify(r));return r.data;}
 assert.equal((await ok('health')).version,'5.0.0-dev6');
 cookie=(await req('setup','POST',{name:'Admin',email:'admin@example.test',password:'password-123456'})).cookie;assert.ok(cookie);
 const r=await ok('records/events','POST',{name:'Riyadh February'}),d=await ok('records/events','POST',{name:'Dubai March'}),o=await ok('records/events','POST',{name:'Dubai October'});
 const rs=await ok('capture/sources','POST',{name:'Riyadh sponsor',eventId:r.id,mode:'Lead',category:'Sponsor'}),ds=await ok('capture/sources','POST',{name:'Dubai delegate',eventId:d.id,mode:'Registration',category:'Delegate'});
 const form={submissionId:'gateway-12345678901234567890-1',name:'Same buyer',email:'buyer@example.test'};
 assert.equal((await ok('capture/submit','POST',form,rs.token)).contactCreated,true);assert.equal((await ok('capture/submit','POST',form,ds.token)).contactCreated,true);assert.equal((await ok('capture/submit','POST',form,ds.token)).duplicate,true);
 let b=await ok('bootstrap');assert.equal(b.records.contacts.length,2);const a=b.records.contacts.find(c=>c.eventId===r.id),z=b.records.contacts.find(c=>c.eventId===d.id);assert.notEqual(a.id,z.id);assert.equal(b.records.registrations[0].contactId,z.id);assert.equal(b.records.tasks.length,2);
 assert.equal((await req('records/contacts','POST',{name:'Duplicate',email:'BUYER@example.test',eventId:d.id})).status,409);
 assert.equal((await req('records/tasks','POST',{name:'Bad link',eventId:r.id,contactId:z.id})).status,409);
 assert.equal((await req('records/deals','POST',{name:'Bad deal',eventId:r.id,contactId:z.id})).status,409);
 assert.equal((await req('records/contacts/'+a.id,'PUT',{eventId:d.id})).status,409);
 await ok('records/contacts/'+a.id,'PUT',{phone:'12345'});
 const pay={submissionId:form.submissionId,gateway:'paypal',transactionId:'CRM5-TEST-1',reference:'FTE-TEST-1',package:'Delegate pass',currency:'USD',amountMinor:5149,paidDate:new Date().toISOString().slice(0,10),email:form.email};
 assert.equal((await ok('capture/payment','POST',pay,ds.token)).paymentSynced,true);
 b=await ok('bootstrap');assert.equal(b.records.registrations[0].status,'Confirmed');assert.equal(b.records.invoices[0].eventId,d.id);assert.equal(b.records.invoices[0].contactId,z.id);
 const imp=await ok('import/contacts','POST',{rows:[{name:'Buyer October',email:form.email,eventId:o.id}],mode:'skip'});assert.equal(imp.created,1);
 const list=await ok('v5/email-contacts');assert.equal(list.contacts.length,1);assert.equal(list.contacts[0].consent,0);assert.ok(list.categories.some(x=>x.name==='Sponsor'));assert.ok(list.categories.some(x=>x.name==='Delegate'));
 const cat=await ok('v5/email-categories','POST',{name:'AI'});const rows=Array.from({length:10000},(_,i)=>({email:`list${i}@example.test`}));
 const imported=await ok('v5/email-import','POST',{rows,categoryIds:[cat.id],eventId:r.id});assert.equal(imported.inserted,10000);
 assert.equal((await ok('v5/email-import','POST',{rows:[{email:rows[0].email.toUpperCase()}],categoryIds:[cat.id]})).inserted,0);
 b=await ok('bootstrap');assert.equal(b.records.contacts.length,3);assert.equal(b.records.tasks.length,3);assert.equal((await ok('v5/email-contacts')).contacts.length,10001);
 assert.equal((await req('v5/email-import','POST',{rows:[{email:'valid@example.test'},{email:'bad'}],categoryIds:[cat.id]})).status,400);assert.equal((await ok('v5/email-contacts')).contacts.length,10001);
 assert.equal((await req('marketing/send-test','POST',{})).status,409);
 // Real scoped read responses: all event choices remain available, but business rows are scoped.
 const rb=await ok('bootstrap?edition='+r.id),dbView=await ok('bootstrap?edition='+d.id),ob=await ok('bootstrap?edition='+o.id);
 assert.equal(rb.crm5Development,true);assert.equal(rb.edition,r.id);assert.equal(rb.records.events.length,3);assert.equal(rb.records.contacts.length,1);assert.equal(rb.records.contacts[0].id,a.id);assert.equal(rb.records.tasks.length,1);assert.equal(rb.records.registrations.length,0);assert.equal(rb.records.invoices.length,0);assert.equal(rb.commercial.payments.length,0);
 assert.equal(dbView.records.contacts[0].id,z.id);assert.equal(dbView.records.registrations.length,1);assert.equal(dbView.records.invoices.length,1);assert.equal(dbView.commercial.payments.length,1);assert.equal(ob.records.contacts.length,1);assert.equal(ob.records.registrations.length,0);assert.equal((await req('bootstrap?edition=missing')).status,404);
 const rm=await ok('v5/email-contacts?event='+r.id),dm=await ok('v5/email-contacts?event='+d.id);assert.equal(rm.contacts.length,10001);assert.equal(dm.contacts.length,1);assert.ok(rm.members.some(x=>x.category_id===cat.id));assert.ok(!dm.members.some(x=>x.category_id===cat.id));assert.equal((await req('v5/email-contacts?event=missing')).status,404);
 const importedOnly=rm.contacts.find(x=>x.email===rows[0].email);assert.equal((await req('v5/email-delete','POST',{ids:[importedOnly.id]})).status,400);assert.equal((await ok('v5/email-delete','POST',{ids:[importedOnly.id,importedOnly.id],confirm:true})).deleted,1);assert.equal((await ok('v5/email-contacts')).contacts.length,10000);assert.equal((await ok('bootstrap')).records.contacts.length,3);assert.equal((await ok('bootstrap')).records.tasks.length,3);
 const gx=await ok('v5/brands','POST',{name:'GrowthX Expo'});
 assert.equal((await ok('inbox/status?brand='+gx.id)).configured,false);assert.deepEqual((await ok('inbox/list?brand='+gx.id)).rows,[]);assert.equal((await req('inbox/status?brand=missing')).status,404);assert.equal((await req('inbox/sync','POST',{})).status,409);assert.equal((await req('inbox/send','POST',{})).status,409);assert.equal((await req('v5/brands','POST',{name:'growthx expo'})).status,409);
 const ge=await ok('records/events','POST',{name:'GrowthX Dubai',brandId:gx.id});assert.equal((await req('records/events/'+ge.id,'PUT',{brandId:'fte'})).status,409);
 const gc=await ok('records/contacts','POST',{name:'Independent buyer',email:form.email,eventId:ge.id});
 const wrongBrand=await fetch(base+'/api/records/contacts',{method:'POST',headers:{Cookie:cookie,'Content-Type':'application/json','X-CRM-Brand':gx.id},body:JSON.stringify({name:'Wrong workspace',eventId:r.id})});assert.equal(wrongBrand.status,400);assert.notEqual(gc.id,a.id);
 const gcat=await ok('v5/email-categories','POST',{brandId:gx.id,name:'AI'});assert.notEqual(gcat.id,cat.id);
 assert.equal((await ok('v5/email-import','POST',{brandId:gx.id,rows:[{email:'growth@example.test'}],categoryIds:[gcat.id],eventId:ge.id})).inserted,1);
 assert.equal((await req('v5/email-import','POST',{brandId:gx.id,rows:[{email:'bad-scope@example.test'}],categoryIds:[cat.id],eventId:ge.id})).status,400);
 assert.equal((await req('v5/email-contacts?brand='+gx.id+'&event='+r.id)).status,404);assert.equal((await req('bootstrap?brand='+gx.id+'&edition='+r.id)).status,404);
 const gb=await ok('bootstrap?brand='+gx.id);assert.equal(gb.brandName,'GrowthX Expo');assert.equal(gb.records.events.length,1);assert.equal(gb.records.contacts.length,1);assert.equal(gb.records.contacts[0].id,gc.id);assert.equal(gb.records.tasks.length,1);assert.equal(gb.records.invoices.length,0);assert.equal(gb.commercial.payments.length,0);
 assert.equal((await ok('bootstrap')).records.events.length,3);assert.equal((await ok('bootstrap')).records.contacts.length,3);
 const gm=await ok('v5/email-contacts?brand='+gx.id);assert.equal(gm.contacts.length,2);assert.notEqual(gm.contacts.find(c=>c.email===form.email).id,list.contacts[0].id);assert.equal((await ok('v5/email-delete','POST',{brandId:gx.id,ids:[list.contacts[0].id],confirm:true})).deleted,0);
 const member=await ok('users','POST',{name:'Test member',email:'member@example.test',password:'password-123456',role:'Member'});assert.equal((await req('records/contacts/'+gc.id,'PUT',{owner:member.id})).status,400);await ok('v5/event-access','POST',{userId:member.id,eventIds:[ge.id]});await ok('records/contacts/'+gc.id,'PUT',{owner:member.id});const adminCookie=cookie;cookie=(await req('login','POST',{email:'member@example.test',password:'password-123456'})).cookie;assert.ok(cookie);assert.equal((await req('v5/email-contacts')).status,403);assert.equal((await req('v5/email-delete','POST',{ids:[importedOnly.id],confirm:true})).status,403);assert.equal((await req('bootstrap?edition='+r.id)).status,404);assert.equal((await ok('bootstrap')).brandId,gx.id);assert.deepEqual((await ok('bootstrap')).brands.map(b=>b.id),[gx.id]);assert.equal((await req('bootstrap?brand=fte')).status,404);assert.equal((await ok('bootstrap?brand='+gx.id)).records.contacts[0].id,gc.id);assert.equal((await req('records/contacts/'+gc.id,'PUT',{phone:'123'})).status,403);
 const upd={kind:'contacts',id:gc.id,brandId:gx.id,eventId:ge.id,patch:{phone:'123',status:'Contacted'}};
 assert.equal((await ok('v5/member-update','POST',upd)).phone,'123');
 assert.equal((await req('v5/member-update','POST',{...upd,patch:{owner:member.id}})).status,400);
 assert.equal((await req('v5/member-update','POST',{...upd,patch:{consent:'Yes'}})).status,400);
 assert.equal((await req('v5/member-update','POST',{...upd,brandId:'fte'})).status,404);
 assert.equal((await req('v5/member-update','POST',{...upd,eventId:r.id})).status,404);
 assert.equal((await req('v5/member-update','POST',{...upd,id:a.id})).status,404);
 assert.equal((await req('v5/event-access')).status,403);
 cookie=adminCookie;
 const staffTask=await ok('records/tasks','POST',{name:'Assigned task',eventId:ge.id,owner:member.id,contactId:gc.id});
 const accessInfo=await ok('v5/event-access');assert.ok(accessInfo.events.some(e=>e.id===ge.id&&e.brand_name==='GrowthX Expo'));
 cookie=(await req('login','POST',{email:'member@example.test',password:'password-123456'})).cookie;
 const taskUpd={kind:'tasks',id:staffTask.id,brandId:gx.id,eventId:ge.id,patch:{status:'Done'}};
 const scopedNotices=(await ok('bootstrap?brand='+gx.id+'&edition='+ge.id)).notices;assert.ok(scopedNotices.some(n=>n.taskId===staffTask.id));assert.ok(scopedNotices.every(n=>!n.contactId||n.contactId===gc.id));const mark=await fetch(base+'/api/notices/seen',{method:'POST',headers:{Cookie:cookie,'Content-Type':'application/json','X-CRM-Brand':gx.id,'X-CRM-Edition':ge.id},body:JSON.stringify({ids:scopedNotices.map(n=>n.id)})});assert.equal(mark.status,200);assert.ok((await ok('bootstrap?brand='+gx.id+'&edition='+ge.id)).notices.every(n=>n.seen));
 assert.equal((await ok('v5/member-update','POST',taskUpd)).status,'Done');
 assert.equal((await req('v5/member-update','POST',{...taskUpd,patch:{contactId:a.id}})).status,400);
 cookie=adminCookie;await ok('v5/event-access','POST',{userId:member.id,eventIds:[]});cookie=(await req('login','POST',{email:'member@example.test',password:'password-123456'})).cookie;assert.equal((await req('bootstrap?brand='+gx.id)).status,404);assert.equal((await req('v5/member-update','POST',upd)).status,404);assert.equal((await req('v5/member-update','POST',taskUpd)).status,404);cookie=adminCookie;
 // Campaign and workflow reviews use only the separate email directory, with brand/event checks.
 const originalLeadCount=(await ok('bootstrap')).records.contacts.length;
 const importRow=(await ok('v5/email-contacts?event='+r.id)).contacts.find(c=>c.email===rows[1].email);
 const buyer=(await ok('v5/email-contacts')).contacts.find(c=>c.email===form.email);
 const consent=await ok('capture/submit','POST',{...form,submissionId:'explicit-consent-test',marketingConsent:true,consentVersion:'fte-marketing-v1'},rs.token);assert.equal(consent.contactCreated,false);
 assert.equal((await ok('v5/email-contacts')).contacts.find(c=>c.id===buyer.id).consent,1);
 assert.equal((await ok('v5/email-contacts?brand='+gx.id)).contacts.find(c=>c.email===form.email).consent,0);
 assert.equal((await req('v5/email-consent','POST',{ids:[importRow.id],consent:true})).status,400);
 await ok('v5/email-consent','POST',{ids:[importRow.id],consent:true,evidence:'Test permission record'});
 const preview=await ok('v5/email-preview','POST',{eventId:r.id,audienceIds:cat.id});assert.deepEqual(preview.contacts.map(c=>c.email),[importRow.email]);
 assert.equal((await ok('v5/email-preview','POST',{eventId:d.id,audienceIds:cat.id})).count,0);
 assert.equal((await req('v5/email-preview','POST',{brandId:gx.id,eventId:r.id})).status,400);
 assert.equal((await req('v5/email-preview','POST',{brandId:gx.id,audienceIds:cat.id})).status,400);
 const camp=await ok('records/campaigns','POST',{name:'Marketing test',subject:'Test',body:'Hello',eventId:r.id,audienceIds:cat.id,audienceMode:'Categories',category:'All',deliveryProvider:'Hostinger SMTP'});
 assert.equal((await ok('marketing/audience','POST',{id:camp.id})).count,1);
 const tpl=await ok('records/templates','POST',{name:'Test template',subject:'Test',body:'Hello'});
 const flow=await ok('sequences','POST',{name:'Manual scoped flow',eventId:r.id,audienceIds:cat.id,trigger:'Manual',provider:'Hostinger SMTP',steps:[{type:'Email',delay:0,template:tpl.id}]});
 assert.deepEqual((await ok('sequences/review','POST',{id:flow.id})).contacts.map(x=>x.email),[importRow.email]);
 assert.equal((await req('sequences/start','POST',{id:flow.id})).status,409);
 assert.equal((await req('marketing/schedule','POST',{id:camp.id})).status,409);
 const gxReq=async(path,body)=>{const resp=await fetch(base+'/api/'+path,{method:'POST',headers:{Cookie:cookie,'Content-Type':'application/json','X-CRM-Brand':gx.id},body:JSON.stringify(body)});return {status:resp.status,data:await resp.json()};};
 assert.equal((await gxReq('marketing/audience',{id:camp.id})).status,404);assert.equal((await gxReq('sequences/review',{id:flow.id})).status,404);
 assert.equal((await gxReq('sequences',{name:'Cross brand template',eventId:ge.id,steps:[{type:'Email',delay:0,template:tpl.id}]})).status,400);
 assert.equal((await ok('bootstrap?brand='+gx.id)).records.templates.length,0);assert.equal((await ok('bootstrap?brand='+gx.id)).sequences.length,0);
 await ok('v5/email-consent','POST',{ids:[importRow.id],consent:false});assert.equal((await ok('marketing/audience','POST',{id:camp.id})).count,0);assert.equal((await ok('sequences/review','POST',{id:flow.id})).count,0);
 assert.equal((await ok('bootstrap')).records.contacts.length,originalLeadCount);
 const actual=readdirSync(dir).find(n=>n.startsWith('fte-crm5-dev-'));assert.ok(actual);assert.ok(!readdirSync(dir).includes('must-not-open'));
 const db=new DatabaseSync(join(dir,actual,'crm.sqlite'),{readOnly:true});try{assert.equal(db.prepare('SELECT COUNT(*) n FROM v5_leads').get().n,0);assert.equal(db.prepare('SELECT COUNT(*) n FROM v5_email_events WHERE contact_id=?').get(list.contacts[0].id).n,3);assert.deepEqual(db.prepare('PRAGMA foreign_key_check').all(),[]);}finally{db.close();}
 }finally{if(child&&child.exitCode===null){const p=once(child,'exit');child.kill();await p;}rmSync(dir,{recursive:true,force:true});}
});


test('Local preview keeps account and edition-specific leads after restart and can copy earlier local database',async()=>{
 const dir=mkdtempSync(join(tmpdir(),'fte5-persistent-test-')),project=join(dir,'project');let child,base,cookie;
 const clean={...process.env};for(const k of Object.keys(clean))if(/^(CRM_|CRM5_|BREVO_|FTE_|INBOX_|MAIL_|OPENAI_|RESEND_|SMTP_)/.test(k)||k==='NODE_ENV')delete clean[k];
 async function start(extra={}){let errors='';child=spawn(process.execPath,['server.mjs'],{cwd:project,env:{...clean,CRM5_DEV:'1',TMPDIR:dir,PORT:'0',CRM_DATA_DIR:join(dir,'must-not-open'),...extra},stdio:['ignore','pipe','pipe']});child.stderr.on('data',x=>errors+=x);base=await new Promise((resolve,reject)=>{const t=setTimeout(()=>reject(Error('Startup timeout '+errors)),15000);child.stdout.on('data',x=>{const m=String(x).match(/http:\/\/127\.0\.0\.1:\d+/);if(m){clearTimeout(t);resolve(m[0]);}});child.once('exit',()=>{clearTimeout(t);reject(Error('Server exited '+errors));});});}
 async function stop(){if(child&&child.exitCode===null){const p=once(child,'exit');child.kill();await p;}}
 async function req(path,method='GET',data){const r=await fetch(base+'/api/'+path,{method,headers:{...(cookie?{Cookie:cookie}:{}),...(data?{'Content-Type':'application/json'}:{})},...(data?{body:JSON.stringify(data)}:{})});const result=await r.json();assert.ok(r.status<300,JSON.stringify(result));const next=r.headers.get('set-cookie')?.split(';')[0];if(next)cookie=next;return result;}
 try{
  cpSync(process.cwd(),project,{recursive:true,filter:p=>!['.git','node_modules','.fte-crm5-local','data','private-data','.env'].includes(p.split('/').pop())});
  await start({CRM5_EPHEMERAL:'1'});await req('setup','POST',{name:'Local admin',email:'local@example.test',password:'test-password-1234'});
  const r=await req('records/events','POST',{name:'Riyadh'}),d=await req('records/events','POST',{name:'Dubai'});
  await req('records/contacts','POST',{name:'Buyer R',email:'buyer@example.test',eventId:r.id});await req('records/contacts','POST',{name:'Buyer D',email:'buyer@example.test',eventId:d.id});await stop();
  const candidates=localRecoveryCandidates(dir);assert.equal(candidates.length,1);assert.equal(candidates[0].events,2);
  const persistent=editionDevelopment({CRM5_DEV:'1'},project),file=join(persistent,'crm.sqlite');copyLocalDevelopment(candidates[0].file,file);assert.throws(()=>copyLocalDevelopment(candidates[0].file,file),/already exists/);
  for(let i=0;i<2;i++){cookie='';await start();await req('login','POST',{email:'local@example.test',password:'test-password-1234'});const b=await req('bootstrap');assert.equal(b.records.contacts.length,2);assert.equal(b.records.events.length,2);await stop();}
  assert.ok(existsSync(candidates[0].file));assert.ok(existsSync(file));assert.equal(existsSync(join(dir,'must-not-open')),false);
 }finally{await stop();rmSync(dir,{recursive:true,force:true});}
});
