import {test} from 'node:test';
import assert from 'node:assert/strict';
import {spawn,spawnSync} from 'node:child_process';
import {mkdtempSync,rmSync} from 'node:fs';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import {once} from 'node:events';
import {DatabaseSync} from 'node:sqlite';
import {tokenHash} from './security.mjs';
test('Security: restricted snapshots, hash sessions, audit, password, offline recovery',async()=>{
 const dir=mkdtempSync(join(tmpdir(),'fte-security-'));let child,base,cookie;
 const env={...process.env,PORT:'0',CRM_DATA_DIR:dir,BREVO_API_KEY:'',OPENAI_API_KEY:''};
 async function start(){child=spawn(process.execPath,['server.mjs'],{env,stdio:['ignore','pipe','pipe']});let err='';child.stderr.on('data',x=>err+=x);base=await new Promise((resolve,reject)=>{const timer=setTimeout(()=>reject(Error('Startup timeout '+err)),10000);child.stdout.on('data',x=>{const m=String(x).match(/http:\/\/127\.0\.0\.1:\d+/);if(m){clearTimeout(timer);resolve(m[0])}});child.once('exit',()=>{clearTimeout(timer);reject(Error('Server exited '+err))});});}
 async function stop(){if(child&&child.exitCode===null){const done=once(child,'exit');child.kill();await done;}}
 async function req(p,m='GET',b,c=cookie){const r=await fetch(base+'/api/'+p,{method:m,headers:{...(c?{Cookie:c}:{}),...(m==='GET'?{}:{'Content-Type':'application/json'})},...(b===undefined?{}:{body:JSON.stringify(b)})});return {status:r.status,data:await r.json(),cookie:r.headers.get('set-cookie')?.split(';')[0]};}
 async function ok(...args){const r=await req(...args);assert.ok(r.status<300,JSON.stringify(r));return r.data;}
 const pass='password-123456',next='updated-password-123456';
 try{await start();cookie=(await req('setup','POST',{name:'Admin',email:'admin@example.test',password:pass},'')).cookie;assert.ok(cookie);const db=new DatabaseSync(join(dir,'crm.sqlite'),{readOnly:true});assert.equal(db.prepare('SELECT token FROM sessions').get().token,tokenHash(cookie.split('=')[1]));db.close();
 assert.ok((await ok('security/status')).backups.some(b=>b.type==='auto'));await ok('users','POST',{name:'Member',email:'member@example.test',password:pass,role:'Member'});const member=(await req('login','POST',{email:'member@example.test',password:pass},'')).cookie;assert.equal((await req('security/status','GET',undefined,member)).status,403);assert.equal((await req('security/backup','POST',{},member)).status,403);assert.equal((await req('security/status','GET',undefined,'')).status,401);
 const e=await ok('records/events','POST',{name:'Test event'});const source=await ok('capture/sources','POST',{name:'Website',eventId:e.id,mode:'Lead',category:'Sponsor'});const snap=await ok('security/backup','POST',{});assert.ok((await ok('security/verify','POST',{name:snap.name})).ok);assert.equal((await req('security/verify','POST',{name:'../crm.sqlite'})).status,400);const dl=await fetch(base+'/api/security/download?name='+encodeURIComponent(snap.name),{headers:{Cookie:cookie}});assert.equal(dl.status,200);assert.equal(Buffer.from(await dl.arrayBuffer()).subarray(0,15).toString(),'SQLite format 3');
 await ok('records/events','POST',{name:'After snapshot'});await ok('marketing/suppress','POST',{email:'suppressed@example.test'});assert.ok((await ok('security/status')).audit.some(a=>a.route==='security/backup'&&a.status===403));assert.equal((await req('security/password','POST',{current:'wrong',next})).status,403);await ok('security/password','POST',{current:pass,next});assert.equal((await req('bootstrap')).status,401);cookie=(await req('login','POST',{email:'admin@example.test',password:next},'')).cookie;assert.ok(cookie);await ok('security/revoke-sessions','POST',{confirm:true});assert.equal((await req('bootstrap','GET',undefined,member)).status,401);
 const path=join(dir,'backups',snap.name);const blocked=spawnSync(process.execPath,['restore-backup.mjs',path,'--confirm-restore'],{env,encoding:'utf8'});assert.notEqual(blocked.status,0);await stop();const restored=spawnSync(process.execPath,['restore-backup.mjs',path,'--confirm-restore'],{env,encoding:'utf8'});assert.equal(restored.status,0,restored.stderr);await start();cookie=(await req('login','POST',{email:'admin@example.test',password:pass},'')).cookie;assert.ok(cookie);const b=await ok('bootstrap');assert.equal(b.records.events.length,1);assert.ok(b.audience.suppressed.includes('suppressed@example.test'));assert.equal((await ok('capture/sources')).sources.find(s=>s.id===source.id).enabled,0);assert.ok((await ok('security/status')).backups.some(b=>b.type==='recovery'));
 }finally{await stop();rmSync(dir,{recursive:true,force:true});}
});
