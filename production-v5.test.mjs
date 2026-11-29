import {test} from 'node:test';
import assert from 'node:assert/strict';
import {spawn} from 'node:child_process';
import {once} from 'node:events';
import {mkdtempSync,rmSync,writeFileSync,readFileSync,readdirSync} from 'node:fs';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
const origin='https://crm.example.test', token='a'.repeat(64);
test('Production 5 automatically migrates real-format legacy database, accepts existing website token sends only approved brand SMTP recipients (mock), and enforces mandatory staff data boundaries',async()=>{
 const dir=mkdtempSync(join(tmpdir(),'fte5-hosted-release-')),mock=join(dir,'smtp.mjs'),imap=join(dir,'imap.mjs'),hook=join(dir,'hook.mjs'),calls=join(dir,'calls.log');
 writeFileSync(mock,`import {appendFileSync} from 'node:fs';export default {createTransport(c){return {async sendMail(m){appendFileSync(${JSON.stringify(calls)},JSON.stringify({sender:c.auth.user,to:m.to,subject:m.subject})+'\\n');return {accepted:[m.to.address],rejected:[],messageId:'<mock@test>'};},close(){}};}}`);
 writeFileSync(imap,`export class ImapFlow {constructor(){this.mailbox={uidValidity:1,uidNext:1}} on(){} async connect(){} async getMailboxLock(){return {release(){}}} async logout(){} }`);
 const parser=join(dir,'parser.mjs');writeFileSync(parser,'export const simpleParser=()=>({});');
 writeFileSync(hook,`import {registerHooks} from 'node:module';import {pathToFileURL} from 'node:url';const modules=${JSON.stringify({nodemailer:mock,imapflow:imap,mailparser:parser})};registerHooks({resolve(s,c,n){return modules[s]?{url:pathToFileURL(modules[s]).href,shortCircuit:true}:n(s,c);}});`);
 const clean={...process.env};for(const k of Object.keys(clean))if(/^(CRM_|CRM5_|BREVO_|FTE_|INBOX_|MAIL_|OPENAI_|RESEND_|SMTP_)/.test(k)||k==='NODE_ENV')delete clean[k];let child,base,cookie='';
 async function start(extra={}){let err='';child=spawn(process.execPath,['--import',hook,'server.mjs'],{env:{...clean,CRM_DATA_DIR:dir,PORT:'0',...extra},stdio:['ignore','pipe','pipe']});child.stderr.on('data',c=>err+=c);base=await new Promise((resolve,reject)=>{const t=setTimeout(()=>reject(Error(err||'Startup timeout')),12000);child.stdout.on('data',d=>{const m=String(d).match(/http:\/\/127\.0\.0\.1:\d+/);if(m){clearTimeout(t);resolve(m[0]);}});child.once('exit',()=>{clearTimeout(t);reject(Error(err));});});}
 async function stop(){if(child&&child.exitCode===null&&child.signalCode===null){const p=once(child,'exit');child.kill('SIGTERM');await p;}}
 async function req(path,method='GET',data,headers={}){const res=await fetch(base+'/api/'+path,{method,headers:{...(cookie?{Cookie:cookie}:{}),...(method==='GET'?{}:{'Content-Type':'application/json'}),...headers},...(data===undefined?{}:{body:JSON.stringify(data)})});return {status:res.status,data:await res.json(),cookie:res.headers.get('set-cookie')?.split(';')[0]};}
 async function ok(...args){const r=await req(...args);assert.ok(r.status<300,JSON.stringify(r));return r.data;}
 try{await start();cookie=(await req('setup','POST',{name:'Admin',email:'admin@example.test',password:'password-123456'})).cookie;assert.ok(cookie);const e=await ok('records/events','POST',{name:'FTE Riyadh'});const source=await ok('capture/sources','POST',{name:'Website',eventId:e.id,mode:'Lead',category:'Sponsor'});await stop();
 const config={NODE_ENV:'production',CRM_PUBLIC_ORIGIN:origin,CRM_CRON_TOKEN:token,CRM_OUTBOUND_ENABLED:'1',CRM_SMTP_USER:'fte@example.test',CRM_SMTP_PASSWORD:'mock',CRM_SMTP_POSTAL_ADDRESS:'1 Street, Riyadh',CRM_SMTP_SENDER_NAME:'FTE'};
 await start(config);assert.equal((await ok('health')).version,'5.0.0');cookie=(await req('login','POST',{email:'admin@example.test',password:'password-123456'})).cookie;assert.ok(cookie);
 assert.equal((await ok('bootstrap')).crm5Hosted,true);assert.equal((await ok('bootstrap')).records.events[0].id,e.id);
 assert.ok(readdirSync(join(dir,'backups')).some(x=>x.startsWith('fte-manual-')));
 const sub=await ok('capture/submit','POST',{submissionId:'production-1',name:'Buyer',email:'buyer@example.test',marketingConsent:true,consentVersion:'fte-marketing-v1'},{Authorization:'Bearer '+source.token});assert.equal(sub.contactCreated,true);
 const b=await ok('bootstrap?edition='+e.id);assert.equal(b.records.contacts.length,1);const list=await ok('v5/email-contacts?event='+e.id);assert.equal(list.contacts[0].consent,1);
 const category=list.categories.find(x=>x.name==='Sponsor');assert.ok(category);
 const c=await ok('records/campaigns','POST',{name:'Test',subject:'Hello',body:'Hello',eventId:e.id,audienceIds:category.id,audienceMode:'Categories',deliveryProvider:'Hostinger SMTP',category:'All'});
 const other=await ok('v5/brands','POST',{name:'GrowthX Expo'});assert.equal((await req('marketing/send-test','POST',{id:c.id,email:'test@example.test',confirm:true},{'X-CRM-Brand':other.id})).status,404);
 assert.equal((await ok('bootstrap?brand='+other.id)).records.contacts.length,0);
 await ok('marketing/send-test','POST',{id:c.id,email:'test@example.test',confirm:true});const a=await ok('marketing/audience','POST',{id:c.id});assert.equal(a.count,1);await ok('marketing/schedule','POST',{id:c.id,confirm:true,fingerprint:a.fingerprint,due:new Date().toISOString()});
 await ok('system/tick','POST',{}, {Authorization:'Bearer '+token});const messages=readFileSync(calls,'utf8').trim().split('\n').map(JSON.parse);assert.deepEqual(messages.map(m=>[m.sender,m.to.address]),[['fte@example.test','test@example.test'],['fte@example.test','buyer@example.test']]);assert.equal((await ok('inbox/status')).caughtUp,true);
 // Global brand administration uses the same live database and preserves IDs.
 const empty=await ok('v5/brands','POST',{name:'Temporary brand'});
 const blocked=await ok('v5/brands','POST',{name:'Email only'});
 await ok('v5/email-import','POST',{brandId:blocked.id,rows:[{email:'import@example.test'}]});
 const event=await ok('records/events','POST',{name:'GXE Dubai',brandId:other.id},{'X-CRM-Brand':other.id});
 const brands=(await ok('v5/brand-management','GET',undefined,{'X-CRM-Brand':other.id})).brands;
 assert.equal(brands.find(b=>b.id===empty.id).canDelete,true);
 assert.equal(brands.find(b=>b.id===other.id).events,1);
 assert.equal(brands.find(b=>b.id===blocked.id).canDelete,false);
 for(const id of ['fte',other.id,blocked.id])assert.equal((await req('v5/brand-management','POST',{action:'delete',id,confirm:true})).status,409);
 assert.equal((await req('v5/brand-management','POST',{action:'delete',id:empty.id})).status,400);
 assert.equal((await req('v5/brand-management','POST',{action:'rename',id:empty.id,name:' growthx expo '})).status,409);
 assert.equal((await req('v5/brand-management','POST',{action:'rename',id:empty.id,name:' '})).status,400);
 assert.equal((await ok('v5/brand-management','POST',{action:'rename',id:other.id,name:'GrowthX Expo Updated'})).id,other.id);
 assert.equal((await ok('bootstrap?brand='+other.id)).records.events[0].id,event.id);
 const staff=await ok('users','POST',{name:'Member',email:'staff@example.test',password:'password-123456',role:'Member'});
 const adminCookie=cookie;cookie=(await req('login','POST',{email:staff.email,password:'password-123456'})).cookie;assert.ok(cookie);
 assert.equal((await req('v5/brand-management')).status,403);
 assert.equal((await req('v5/brand-management','POST',{action:'delete',id:empty.id,confirm:true})).status,403);cookie=adminCookie;
 // Mandatory data security: staff can submit their own leads, never export or read other accounts' records.
 const privateLead=b.records.contacts[0];
 await ok('v5/event-access','POST',{userId:staff.id,eventIds:[e.id]});
 const second=await ok('users','POST',{name:'Other staff',email:'other-staff@example.test',password:'password-123456',role:'Member'});
 await ok('v5/event-access','POST',{userId:second.id,eventIds:[e.id]});
 const otherLead=await ok('records/contacts','POST',{name:'Other employee lead',email:'private@example.test',eventId:e.id,owner:second.id});
 const ceo=await ok('users','POST',{name:'CEO',email:'ceo@example.test',password:'password-123456',role:'CEO'});
 await ok('v5/event-access','POST',{userId:ceo.id,eventIds:[e.id]});
 cookie=(await req('login','POST',{email:staff.email,password:'password-123456'})).cookie;const staffCookie=cookie;
 const init=await ok('bootstrap?edition='+e.id);assert.equal(init.records.contacts.length,0);assert.equal(init.users.length,1);assert.equal(init.audience.categories.length,0);
 assert.equal((await req('bootstrap?brand='+other.id)).status,404);
 const lead={name:'My new lead',email:'mine@example.test',eventId:e.id,category:'Sponsor'};
 for(const malicious of [{...lead,owner:second.id},{...lead,consent:'Yes'},{...lead,eventId:event.id},{...lead,eventId:''},{...lead,audienceId:'x'}])assert.ok((await req('v5/member-create','POST',{brandId:'fte',lead:malicious})).status>=400);
 const mine=await ok('v5/member-create','POST',{brandId:'fte',lead});assert.equal(mine.owner,staff.id);assert.equal(mine.consent,'No');
 assert.equal((await req('v5/member-create','POST',{brandId:'fte',lead:{...lead,email:otherLead.email}})).status,409);
 const patch={kind:'contacts',brandId:'fte',eventId:e.id,id:mine.id,patch:{phone:'123456',status:'Contacted'}};
 assert.equal((await ok('v5/member-update','POST',patch)).phone,'123456');
 for(const id of [otherLead.id,privateLead.id])assert.equal((await req('v5/member-update','POST',{...patch,id})).status,404);
 assert.equal((await req('v5/member-update','POST',{...patch,patch:{owner:second.id}})).status,400);
 assert.equal((await req('v5/member-update','POST',{...patch,patch:{email:otherLead.email}})).status,409);
 const result=await ok('v5/member-import','POST',{brandId:'fte',mode:'fill',rows:[{name:'Imported',email:'imported-staff@example.test',eventId:e.id},{...lead,company:'My company'},{name:'Duplicate private',email:otherLead.email,eventId:e.id},{name:'Wrong event',eventId:event.id},{name:'Forged owner',eventId:e.id,owner:second.id}]});
 assert.deepEqual([result.created,result.updated,result.errors.length],[1,1,3]);
 const own=await ok('bootstrap?edition='+e.id);assert.equal(own.records.contacts.length,2);assert.ok(own.records.contacts.every(x=>x.owner===staff.id));assert.equal(own.records.contacts.find(x=>x.id===mine.id).company,'My company');assert.ok(!JSON.stringify(own).includes(otherLead.email));
 for(const endpoint of ['backup','security/status','security/download?name=x','marketing/contacts-export','v5/email-contacts','commercial/pdf?id=x','inbox/attachment?id=x','inbox/list','users','v5/event-access','capture/sources'])assert.equal((await req(endpoint)).status,403,endpoint);
 for(const [endpoint,method,data] of [['records/contacts/'+mine.id,'DELETE',undefined],['contact/delete-bulk','POST',{ids:[mine.id],confirm:true}],['records/contacts/'+otherLead.id,'PUT',{phone:'1'}],['contact/sheet','POST',{rows:[]}],['import/contacts','POST',{rows:[]}],['v5/email-import','POST',{rows:[]}],['marketing/audience','POST',{id:c.id}]])assert.equal((await req(endpoint,method,data)).status,403,endpoint);
 cookie=(await req('login','POST',{email:ceo.email,password:'password-123456'})).cookie;assert.equal((await ok('bootstrap?edition='+e.id)).records.contacts.length,0);assert.equal((await req('backup')).status,403);assert.equal((await req('commercial/pdf?id=x')).status,403);
 cookie=adminCookie;assert.ok((await ok('bootstrap?edition='+e.id)).records.contacts.some(x=>x.id===otherLead.id));assert.ok((await ok('backup')).records.contacts.some(x=>x.id===mine.id));
 const audit=(await ok('security/status')).audit;assert.ok(audit.some(x=>x.actor===staff.id&&x.status===403&&x.route==='marketing/contacts-export'));assert.ok(audit.some(x=>x.actor===staff.id&&x.route==='v5/member-import'&&x.status===200));
 await ok('users/manage','POST',{id:staff.id,role:'Member',active:true,permissions:{contacts:true,import:false}});
 cookie=staffCookie;assert.equal((await req('bootstrap')).status,401);
 cookie=(await req('login','POST',{email:staff.email,password:'password-123456'})).cookie;assert.equal((await req('v5/member-import','POST',{brandId:'fte',mode:'skip',rows:[lead]})).status,403);
 const liveStaffCookie=cookie;cookie=adminCookie;await ok('v5/event-access','POST',{userId:staff.id,eventIds:[]});cookie=liveStaffCookie;assert.equal((await req('v5/member-update','POST',patch)).status,404);assert.equal((await req('v5/member-create','POST',{brandId:'fte',lead})).status,404);assert.equal((await ok('bootstrap')).records.contacts.length,0);
 cookie=adminCookie;await ok('users/manage','POST',{id:staff.id,role:'Member',active:false});cookie=liveStaffCookie;assert.equal((await req('bootstrap')).status,401);cookie=adminCookie;

 await ok('v5/brand-management','POST',{action:'delete',id:empty.id,confirm:true},{'X-CRM-Brand':empty.id});
 assert.equal((await req('bootstrap?brand='+empty.id)).status,404);
 assert.ok(!(await ok('v5/brands')).brands.some(b=>b.id===empty.id));
 await stop();await start(config);assert.equal((await ok('bootstrap?brand='+other.id)).brandName,'GrowthX Expo Updated');assert.equal((await req('bootstrap?brand='+empty.id)).status,404);assert.equal((await ok('bootstrap?edition='+e.id)).records.contacts.length,4);await stop();
 }finally{await stop();rmSync(dir,{recursive:true,force:true});}
});
