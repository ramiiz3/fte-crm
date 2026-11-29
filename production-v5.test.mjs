import {test} from 'node:test';
import assert from 'node:assert/strict';
import {spawn} from 'node:child_process';
import {once} from 'node:events';
import {mkdtempSync,rmSync,writeFileSync,readFileSync,readdirSync} from 'node:fs';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
const origin='https://crm.example.test', token='a'.repeat(64);
test('Production 5 automatically migrates real-format legacy database, accepts existing website token and sends only approved brand SMTP recipients (mock)',async()=>{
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
 await stop();await start(config);assert.equal((await ok('bootstrap?brand='+other.id)).brandId,other.id);assert.equal((await ok('bootstrap?edition='+e.id)).records.contacts.length,1);await stop();
 }finally{await stop();rmSync(dir,{recursive:true,force:true});}
});
