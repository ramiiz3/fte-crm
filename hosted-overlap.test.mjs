import {test} from 'node:test';
import assert from 'node:assert/strict';
import {spawn} from 'node:child_process';
import {once} from 'node:events';
import fs from 'node:fs';
import {join} from 'node:path';
import {tmpdir} from 'node:os';
import {lockData,hostedGate} from './security.mjs';
const origin='https://crm.example.test',pw='strong-password-12345',token='b'.repeat(64);
test('Hosted overlapping deployments share data, coordinate requests, recover after process death and block offline restore',async()=>{
 const dir=fs.mkdtempSync(join(tmpdir(),'fte-overlap-'));const clean={...process.env};for(const k of Object.keys(clean))if(/^(CRM_|BREVO_|FTE_|INBOX_|MAIL_|OPENAI_|RESEND_|SMTP_)/.test(k)||k==='NODE_ENV')delete clean[k];const children=[];
 async function start(hosted=false){const child=spawn(process.execPath,['server.mjs'],{env:{...clean,PORT:'0',CRM_DATA_DIR:dir,...(hosted?{NODE_ENV:'production',CRM_PUBLIC_ORIGIN:origin,CRM_CRON_TOKEN:token,CRM_OUTBOUND_ENABLED:'0'}:{})},stdio:['ignore','pipe','pipe']});children.push(child);const url=await new Promise((resolve,reject)=>{let stderr='',stdout='';const timeout=setTimeout(()=>reject(Error('Startup timeout '+stderr)),15000);child.stderr.on('data',c=>stderr+=c);child.stdout.on('data',c=>{stdout+=c;const m=stdout.match(/http:\/\/127\.0\.0\.1:\d+/);if(m){clearTimeout(timeout);resolve(m[0]);}});child.once('exit',()=>{clearTimeout(timeout);reject(Error('Startup exit '+stderr));});});return {child,url};}
 async function stop(c,s='SIGTERM'){if(c&&c.exitCode===null&&c.signalCode===null){const done=once(c,'exit');c.kill(s);await done;}}
 async function call(s,route,method='GET',b,cookie=''){const r=await fetch(s.url+'/api/'+route,{method,headers:{...(cookie?{Cookie:cookie}:{}),...(method==='GET'?{}:{'Content-Type':'application/json'})},...(b===undefined?{}:{body:JSON.stringify(b)})});return {status:r.status,data:await r.json(),cookie:r.headers.get('set-cookie')?.split(';')[0]};}
 try{const local=await start();assert.equal((await call(local,'setup','POST',{name:'Admin',email:'admin@example.test',password:pw})).status,201);await stop(local.child);
 const a=await start(true),b=await start(true);assert.equal((await call(a,'health')).data.version,'4.0.7');assert.equal((await call(b,'health')).status,200);assert.throws(()=>lockData(dir),/running process/);
 const login=await call(a,'login','POST',{email:'admin@example.test',password:pw});assert.equal(login.status,200);const c=login.cookie;
 // A held operation gate prevents a second process from entering an API operation, without blocking health.
 const release=await hostedGate(dir);let finished=false;const delayed=call(b,'bootstrap','GET',undefined,c).then(x=>{finished=true;return x;});try{await new Promise(r=>setTimeout(r,200));assert.equal(finished,false);assert.equal((await call(b,'health')).status,200);}finally{release();}assert.equal((await delayed).status,200);
 const holder=spawn(process.execPath,['--input-type=module','-e',"import {hostedGate} from './security.mjs'; await hostedGate(process.env.DIR); console.log('locked'); setInterval(()=>{},1000);"],{env:{...clean,DIR:dir},stdio:['ignore','pipe','pipe']});children.push(holder);
 await new Promise((resolve,reject)=>{const timer=setTimeout(()=>reject(Error('Lock holder timeout')),5000);holder.stdout.on('data',x=>{if(String(x).includes('locked')){clearTimeout(timer);resolve();}});holder.once('exit',()=>{clearTimeout(timer);reject(Error('Lock holder exited'));});});await stop(holder,'SIGKILL');const afterCrash=await hostedGate(dir,1000);afterCrash();
 const result=await Promise.all([call(a,'records/contacts','POST',{name:'One',email:'one@example.test'},c),call(b,'records/contacts','POST',{name:'Two',email:'two@example.test'},c)]);assert.deepEqual(result.map(x=>x.status),[201,201]);assert.equal((await call(a,'bootstrap','GET',undefined,c)).data.records.contacts.length,2);
 await stop(a.child,'SIGKILL');const replacement=await start(true);assert.equal((await call(replacement,'bootstrap','GET',undefined,c)).data.records.contacts.length,2);await stop(b.child);assert.throws(()=>lockData(dir),/running process/);await stop(replacement.child);const offline=lockData(dir);offline();
 }finally{for(const ch of children)await stop(ch,'SIGKILL');fs.rmSync(dir,{recursive:true,force:true});}
});
