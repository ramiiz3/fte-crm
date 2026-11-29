import {DatabaseSync} from 'node:sqlite';
import fs from 'node:fs';
import path from 'node:path';
import {randomUUID,createHash} from 'node:crypto';
export const tokenHash=t=>createHash('sha256').update(t).digest('hex');
export const stamp=()=>new Date().toISOString();
const bad=(status,message)=>{throw Object.assign(Error(message),{status})};
function legacyLockData(dir){
 fs.mkdirSync(dir,{recursive:true,mode:0o700});fs.chmodSync(dir,0o700);
 const p=path.join(dir,'.fte-running.lock');
 // Serialize lock acquisition and stale-lock recovery. Never remove a live PID's lock.
 const guard=p+'.acquire';
 try{fs.mkdirSync(guard,{mode:0o700});}catch(e){if(e.code==='EEXIST')throw Error('CRM lock acquisition is busy. If interrupted, verify no CRM process is starting before removing '+guard);throw e;}
 try{
  if(fs.existsSync(p)){
   const raw=fs.readFileSync(p,'utf8').trim(),pid=Number(raw);
   if(!/^\d+$/.test(raw)||!Number.isSafeInteger(pid)||pid<=1)throw Error('Invalid CRM lock PID; inspect '+p);
   let stale=false;try{process.kill(pid,0);}catch(e){if(e.code==='ESRCH')stale=true;else if(e.code!=='EPERM')throw e;}
   if(!stale)throw Error('CRM data is locked by a running process (PID '+pid+'). Stop it first.');
   fs.unlinkSync(p);console.log('Recovered stale CRM database lock (PID '+pid+').');
  }
  fs.writeFileSync(p,String(process.pid)+'\n',{flag:'wx',mode:0o600});
 }finally{fs.rmdirSync(guard);}
 const release=()=>{try{if(fs.readFileSync(p,'utf8').trim()===String(process.pid))fs.unlinkSync(p)}catch{}};
 process.once('exit',release);return release;
}
// Hosted instances share a private SQLite coordination store. Offline tools take
// the original exclusive lock only after checking every registered hosted PID.
function registry(dir,fn){
 fs.mkdirSync(dir,{recursive:true,mode:0o700});fs.chmodSync(dir,0o700);
 const file=path.join(dir,'.fte-hosted-presence.sqlite');const d=new DatabaseSync(file);
 try{fs.chmodSync(file,0o600);d.exec('PRAGMA busy_timeout=5000; CREATE TABLE IF NOT EXISTS instances(pid INTEGER PRIMARY KEY); BEGIN IMMEDIATE;');
  for(const {pid} of d.prepare('SELECT pid FROM instances').all())if(!pidAlive(pid))d.prepare('DELETE FROM instances WHERE pid=?').run(pid);
  const result=fn(d);d.exec('COMMIT');return result;
 }catch(e){try{d.exec('ROLLBACK')}catch{}throw e;}finally{d.close();}
}
function pidAlive(pid){if(!Number.isSafeInteger(pid)||pid<=1)throw Error('Invalid CRM lock PID');try{process.kill(pid,0);return true;}catch(e){if(e.code==='ESRCH')return false;if(e.code==='EPERM')return true;throw e;}}
export function lockData(dir){return registry(dir,d=>{const p=d.prepare('SELECT pid FROM instances LIMIT 1').get();if(p)throw Error('CRM data is locked by a running process (PID '+p.pid+'). Stop all hosted instances before offline maintenance.');return legacyLockData(dir);});}
export function registerHosted(dir){
 registry(dir,d=>{
  const p=path.join(dir,'.fte-running.lock');
  if(fs.existsSync(p)){const raw=fs.readFileSync(p,'utf8').trim();if(!/^\d+$/.test(raw))throw Error('Invalid legacy CRM lock PID');const pid=Number(raw);if(pidAlive(pid))throw Error('Legacy CRM process still running (PID '+pid+'). Stop the previous deployment once before starting v4.0.3.');fs.unlinkSync(p);}
  if(fs.existsSync(p+'.acquire'))throw Error('Legacy CRM lock acquisition marker exists; verify all older processes have stopped.');
  d.prepare('INSERT OR IGNORE INTO instances VALUES(?)').run(process.pid);
 });
 const release=()=>{try{registry(dir,d=>d.prepare('DELETE FROM instances WHERE pid=?').run(process.pid));}catch{}};
 process.once('exit',release);return release;
}
// SQLite releases an OS-backed write lock if its owner crashes. Each hosted
// operation owns a separate connection, so awaiting network I/O never permits
// another request in this or another process to enter the critical section.
export async function hostedGate(dir,waitMs=30000){
 const file=path.join(dir,'.fte-hosted-operations.sqlite'),d=new DatabaseSync(file);let locked=false;
 try{fs.chmodSync(file,0o600);d.exec('PRAGMA busy_timeout=0;');const until=Date.now()+waitMs;
  for(;;){try{d.exec('BEGIN IMMEDIATE');locked=true;break;}catch(e){if(!/locked|busy/i.test(e.message))throw e;if(Date.now()>=until)bad(503,'CRM is busy; retry shortly. No operation was started.');await new Promise(r=>setTimeout(r,40+Math.floor(Math.random()*40)));}}
  let closed=false;return ()=>{if(closed)return;closed=true;try{d.exec('ROLLBACK');}finally{d.close();}};
 }catch(e){if(locked)try{d.exec('ROLLBACK')}catch{}d.close();throw e;}
}
export function checkDatabase(file){
 const d=new DatabaseSync(file,{readOnly:true});try{
 const result=d.prepare('PRAGMA quick_check').all();if(result.length!==1||Object.values(result[0])[0]!=='ok')throw Error('Database integrity check failed');
 const tables=['users','sessions','records','activity','studio_queue','sequence_runs','capture_sources','invoice_email_log','mailer_suppression','security_meta','security_audit'];
 for(const t of tables)if(!d.prepare("SELECT 1 FROM sqlite_master WHERE type='table' AND name=?").get(t))throw Error('Not a compatible FTE CRM v3.4 database');
 if(d.prepare("SELECT value FROM security_meta WHERE key='schema'").get()?.value!=='3.4')throw Error('Incompatible backup schema version');
 return true;
 }finally{d.close();}
}
// Recovery/migration must quarantine newer automation tables too; older snapshots may not contain them.
export function quarantineNewOutbound(db){
 const has=t=>!!db.prepare("SELECT 1 FROM sqlite_master WHERE type='table' AND name=?").get(t);
 db.exec("UPDATE sequence_runs SET state='Review',error='Recovered database: reconcile website enrolments and prior sends before restarting' WHERE state='Listening'");
 if(has('acknowledgement_rules'))db.exec("UPDATE acknowledgement_rules SET state='Paused',tested='' WHERE state='Active'");
 if(has('acknowledgement_jobs'))db.exec("UPDATE acknowledgement_jobs SET state='Review',error='Recovered database: reconcile prior sends before restarting' WHERE state IN ('Queued','Sending')");
 if(has('smtp_attempts'))db.exec("UPDATE smtp_attempts SET state='Review',error='Recovered database: reconcile SMTP delivery logs' WHERE state='Sending'");
}
// Previously delivered unsubscribe links must survive rollback, along with the rolling SMTP quota.
export function preserveSmtpRecovery(old,staged){
 const has=(d,t)=>!!d.prepare("SELECT 1 FROM sqlite_master WHERE type='table' AND name=?").get(t);
 if(has(old,'smtp_unsubscribe')){
  staged.exec('CREATE TABLE IF NOT EXISTS smtp_unsubscribe(tokenHash TEXT PRIMARY KEY,email TEXT NOT NULL,created TEXT NOT NULL)');
  const add=staged.prepare('INSERT OR IGNORE INTO smtp_unsubscribe(tokenHash,email,created) VALUES(?,?,?)');
  for(const r of old.prepare('SELECT tokenHash,email,created FROM smtp_unsubscribe').iterate())add.run(r.tokenHash,r.email,r.created);
 }
 if(has(old,'smtp_attempts')){
  staged.exec('CREATE TABLE IF NOT EXISTS smtp_attempts(id TEXT PRIMARY KEY,campaign TEXT NOT NULL,recipient TEXT NOT NULL,sender TEXT NOT NULL,created TEXT NOT NULL,state TEXT NOT NULL,kind TEXT NOT NULL,messageId TEXT,error TEXT)');
  const add=staged.prepare('INSERT OR IGNORE INTO smtp_attempts(id,campaign,recipient,sender,created,state,kind,messageId,error) VALUES(?,?,?,?,?,?,?,?,?)');
  const cutoff=new Date(Date.now()-86400000).toISOString();
  for(const r of old.prepare('SELECT * FROM smtp_attempts WHERE created>?').iterate(cutoff))add.run(r.id,r.campaign,r.recipient,r.sender,r.created,'Review',r.kind,r.messageId,'Preserved SMTP quota after recovery; reconcile provider logs');
 }
}
export function installSecurity(db,dir){
 db.exec(`CREATE TABLE IF NOT EXISTS security_meta(key TEXT PRIMARY KEY,value TEXT NOT NULL); CREATE TABLE IF NOT EXISTS security_audit(id INTEGER PRIMARY KEY,created TEXT NOT NULL,actor TEXT NOT NULL,method TEXT NOT NULL,route TEXT NOT NULL,status INTEGER NOT NULL);`);
 if(!db.prepare("SELECT value FROM security_meta WHERE key='schema'").get()){
 db.exec("BEGIN IMMEDIATE; DELETE FROM sessions; INSERT INTO security_meta VALUES('schema','3.4'); COMMIT;");
 }
 const folder=path.join(dir,'backups');fs.mkdirSync(folder,{recursive:true,mode:0o700});fs.chmodSync(folder,0o700);
 const audit=(actor,method,route,status)=>db.prepare('INSERT INTO security_audit(created,actor,method,route,status) VALUES(?,?,?,?,?)').run(stamp(),String(actor||'anonymous').slice(0,100),method,route,status);
 const pattern=/^fte-(auto|manual|recovery)-[0-9TZ-]+-[a-f0-9]{8}\.sqlite$/;
 const files=()=>fs.readdirSync(folder).filter(n=>pattern.test(n)).flatMap(name=>{const s=fs.lstatSync(path.join(folder,name));return s.isFile()?[{name,bytes:s.size,created:s.mtime.toISOString(),type:name.split('-')[1]}]:[]}).sort((a,b)=>b.created.localeCompare(a.created)||b.name.localeCompare(a.name));
 const filePath=name=>{if(typeof name!=='string'||!pattern.test(name))bad(400,'Invalid backup name');const p=path.join(folder,name);if(!files().some(f=>f.name===name))bad(404,'Backup not found');return p;};
 function backup(type='manual',actor='system'){
  if(!['manual','auto','recovery'].includes(type))throw Error('Invalid backup type');
  const name=`fte-${type}-${stamp().replace(/[:.]/g,'-')}-${randomUUID().slice(0,8)}.sqlite`, dest=path.join(folder,name), tmp=dest+'.partial';
  try{db.prepare('VACUUM INTO ?').run(tmp);fs.chmodSync(tmp,0o600);checkDatabase(tmp);fs.renameSync(tmp,dest);}catch(e){fs.rmSync(tmp,{force:true});throw e;}
  audit(actor,'SYSTEM','backup/'+type,200);
  if(type==='auto')for(const f of files().filter(x=>x.type==='auto').slice(14))fs.unlinkSync(filePath(f.name));
  return files().find(x=>x.name===name);
 }
 function daily(){if(!db.prepare('SELECT 1 FROM users LIMIT 1').get())return;const last=files().find(x=>x.type==='auto');if(!last||Date.now()-Date.parse(last.created)>=86400000)backup('auto');}
 function status(){return {backups:files(),audit:db.prepare('SELECT * FROM security_audit ORDER BY id DESC LIMIT 200').all(),automaticRetention:14,integrity:'Use Verify on a backup to check its SQLite integrity',storage:'Local disk only'};}
 return {backup,daily,status,audit,filePath,verify:name=>checkDatabase(filePath(name))};
}
