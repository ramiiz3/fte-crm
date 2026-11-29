import {test} from 'node:test';
import assert from 'node:assert/strict';
import {spawn} from 'node:child_process';
import {once} from 'node:events';
import {mkdtempSync,rmSync,readFileSync,readdirSync,existsSync,mkdirSync,copyFileSync} from 'node:fs';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import {DatabaseSync} from 'node:sqlite';
import {editionDevelopment} from './edition-v5.mjs';
import {preparePreview} from './preview-migration-v5.mjs';
import {preflight} from './release-preflight-v5.mjs';
import {migratePersistentDatabaseV5} from './production-migration-v5.mjs';
test('Existing CRM backup opens in isolated v5 UI/API without changing original, preserving categories and disabling live activity',async()=>{
 const dir=mkdtempSync(join(tmpdir(),'fte5-preview-test-'));let child,base,cookie='';
 const clean={...process.env};for(const k of Object.keys(clean))if(/^(CRM_|CRM5_|BREVO_|FTE_|INBOX_|MAIL_|OPENAI_|RESEND_|SMTP_)/.test(k)||k==='NODE_ENV')delete clean[k];
 async function start(extra){let errors='';child=spawn(process.execPath,['server.mjs'],{env:{...clean,TMPDIR:dir,PORT:'0',CRM_DATA_DIR:join(dir,'legacy'),...extra},stdio:['ignore','pipe','pipe']});child.stderr.on('data',d=>errors+=d);base=await new Promise((resolve,reject)=>{const t=setTimeout(()=>reject(Error('Startup timeout '+errors)),15000);child.stdout.on('data',d=>{const m=String(d).match(/http:\/\/127\.0\.0\.1:\d+/);if(m){clearTimeout(t);resolve(m[0]);}});child.once('exit',()=>{clearTimeout(t);reject(Error('Server exited '+errors));});});}
 async function stop(){if(child&&child.exitCode===null){const p=once(child,'exit');child.kill();await p;}}
 async function req(path,method='GET',body,token){const r=await fetch(base+'/api/'+path,{method,headers:{...(token?{Authorization:'Bearer '+token}:cookie?{Cookie:cookie}:{}),...(method==='GET'?{}:{'Content-Type':'application/json'})},...(body===undefined?{}:{body:JSON.stringify(body)})});return {status:r.status,data:await r.json(),cookie:r.headers.get('set-cookie')?.split(';')[0]};}
 async function ok(...args){const r=await req(...args);assert.ok(r.status<300,JSON.stringify(r));return r.data;}
 try{
  assert.throws(()=>editionDevelopment({CRM5_PREVIEW_BACKUP:'some-file'}),/requires CRM5_DEV/);
  await start({});cookie=(await req('setup','POST',{name:'Admin',email:'admin@example.test',password:'test-password-1234'})).cookie;assert.ok(cookie);
  const ev=await ok('records/events','POST',{name:'Riyadh February'});const cat=await ok('marketing/categories','POST',{name:'AI'});
  const lead=await ok('records/contacts','POST',{name:'Sponsor',email:'buyer@example.test',eventId:ev.id,audienceId:cat.id,consent:'Yes'});
  const src=await ok('capture/sources','POST',{name:'Website',eventId:ev.id,mode:'Lead',category:'Sponsor'});
  const camp=await ok('records/campaigns','POST',{name:'Test campaign',subject:'Hello',body:'Hello',eventId:ev.id,audienceIds:cat.id,audienceMode:'Categories',category:'All',deliveryProvider:'Hostinger SMTP'});
  const tpl=await ok('records/templates','POST',{name:'Test template',subject:'Hello',body:'Hello'});
  const flow=await ok('sequences','POST',{name:'Test workflow',eventId:ev.id,audienceIds:cat.id,trigger:'Manual',provider:'Hostinger SMTP',steps:[{type:'Email',delay:0,template:tpl.id}]});
  await stop();const file=join(dir,'legacy','crm.sqlite');const before=readFileSync(file);const readiness=preflight(file);assert.equal(readiness.rehearsal,'passed');assert.equal(readiness.productionReady,false);assert.equal(readiness.retained.users,1);assert.deepEqual(readFileSync(file),before);
  const staged=join(dir,'production-migration-fixture');mkdirSync(staged);copyFileSync(file,join(staged,'crm.sqlite'));
  const migrated=migratePersistentDatabaseV5(staged);assert.equal(migrated.events,1);assert.equal(migrated.contacts,1);assert.deepEqual(readFileSync(file),before);
  const migratedDb=new DatabaseSync(join(staged,'crm.sqlite'),{readOnly:true});const oldDb=new DatabaseSync(migrated.backup,{readOnly:true});
  try{for(const table of ['users','sessions','capture_sources','sequence_runs','smtp_attempts','commercial_payments'])assert.deepEqual(migratedDb.prepare(`SELECT * FROM ${table} ORDER BY rowid`).all(),oldDb.prepare(`SELECT * FROM ${table} ORDER BY rowid`).all());assert.equal(migratedDb.prepare('SELECT enabled FROM capture_sources WHERE id=?').get(src.id).enabled,1);assert.equal(migratedDb.prepare('SELECT count(*) n FROM v5_email_contacts').get().n,1);assert.equal(oldDb.prepare("SELECT count(*) n FROM sqlite_master WHERE name='v5_brands'").get().n,0);}finally{migratedDb.close();oldDb.close();}
  assert.deepEqual(migratePersistentDatabaseV5(staged),{alreadyMigrated:true});
  const broken=join(dir,'conflict-fixture');mkdirSync(broken);copyFileSync(file,join(broken,'crm.sqlite'));const conflict=new DatabaseSync(join(broken,'crm.sqlite'));conflict.prepare("UPDATE records SET data=json_set(data,'$.eventId','missing-event') WHERE id=?").run(lead.id);conflict.close();assert.throws(()=>migratePersistentDatabaseV5(broken),/conflicts require review/);const untouched=new DatabaseSync(join(broken,'crm.sqlite'),{readOnly:true});try{assert.equal(untouched.prepare("SELECT count(*) n FROM sqlite_master WHERE name='v5_brands'").get().n,0);assert.equal(untouched.prepare("SELECT json_extract(data,'$.eventId') e FROM records WHERE id=?").get(lead.id).e,'missing-event');}finally{untouched.close();}
  await start({CRM5_DEV:'1',CRM5_PREVIEW_BACKUP:file,CRM_DATA_DIR:join(dir,'must-not-open')});assert.equal((await ok('session')).user,null);cookie=(await req('login','POST',{email:'admin@example.test',password:'test-password-1234'})).cookie;assert.ok(cookie);
  const b=await ok('bootstrap?edition='+ev.id);assert.equal(b.crm5Development,true);assert.equal(b.records.contacts[0].id,lead.id);assert.ok(b.records.campaigns.some(c=>c.id===camp.id));assert.ok(b.sequences.some(r=>r.id===flow.id));
  const email=await ok('v5/email-contacts?event='+ev.id);assert.equal(email.contacts[0].email,'buyer@example.test');assert.ok(email.categories.some(c=>c.id===cat.id));
  assert.equal((await ok('marketing/audience','POST',{id:camp.id})).count,1);assert.equal((await ok('sequences/review','POST',{id:flow.id})).count,1);
  assert.equal((await req('marketing/schedule','POST',{id:camp.id})).status,409);assert.equal((await req('capture/submit','POST',{submissionId:'preview-token-test',name:'Test',email:'nobody@example.test'},src.token)).status,401);
  assert.equal(existsSync(join(dir,'must-not-open')),false);assert.deepEqual(readFileSync(file),before);
  const copy=readdirSync(dir).find(n=>n.startsWith('fte-crm5-dev-'));assert.ok(copy);await stop();assert.equal(existsSync(join(dir,copy)),false);assert.deepEqual(readFileSync(file),before);
  const snapshot=new DatabaseSync(file,{readOnly:true});assert.equal(snapshot.prepare('SELECT enabled FROM capture_sources WHERE id=?').get(src.id).enabled,1);snapshot.close();
  // Exercise the actual hosted startup path against another disposable copy, not a development database.
  const hosted=join(dir,'hosted-candidate');mkdirSync(hosted);copyFileSync(file,join(hosted,'crm.sqlite'));
  const config={NODE_ENV:'production',CRM5_HOSTED_CANDIDATE:'1',CRM_OUTBOUND_ENABLED:'0',CRM_DATA_DIR:hosted,CRM_PUBLIC_ORIGIN:'https://crm.example.test',CRM_CRON_TOKEN:'b'.repeat(64)};
  await start(config);assert.equal((await ok('health')).version,'5.0.0-hosted-candidate');
  cookie=(await req('login','POST',{email:'admin@example.test',password:'test-password-1234'})).cookie;assert.ok(cookie);
  const live=await ok('bootstrap?edition='+ev.id);assert.equal(live.crm5Development,true);assert.equal(live.records.contacts[0].id,lead.id);
  const brand=await ok('v5/brands','POST',{name:'GrowthX Expo'});const e2=await ok('records/events','POST',{name:'GrowthX test',brandId:brand.id});
  assert.equal((await ok('bootstrap?brand='+brand.id+'&edition='+e2.id)).records.contacts.length,0);
  assert.equal((await req('marketing/schedule','POST',{id:camp.id})).status,409);
  assert.equal((await req('capture/submit','POST',{submissionId:'hosted-test',name:'Test',email:'nobody@example.test'},src.token)).status,409);
  await stop();await start(config);cookie=(await req('login','POST',{email:'admin@example.test',password:'test-password-1234'})).cookie;assert.ok(cookie);assert.equal((await ok('bootstrap?brand='+brand.id+'&edition='+e2.id)).records.events[0].id,e2.id);await stop();
  const migratedHosted=new DatabaseSync(join(hosted,'crm.sqlite'),{readOnly:true});try{assert.ok(migratedHosted.prepare("SELECT value FROM v5_meta WHERE key='persistent-migration'").get());assert.equal(migratedHosted.prepare('SELECT enabled FROM capture_sources WHERE id=?').get(src.id).enabled,1);}finally{migratedHosted.close();}
  assert.deepEqual(readFileSync(file),before);
 }finally{await stop();rmSync(dir,{recursive:true,force:true});}
});
