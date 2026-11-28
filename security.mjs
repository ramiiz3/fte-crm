import {DatabaseSync} from 'node:sqlite';
import fs from 'node:fs';
import path from 'node:path';
import {randomUUID,createHash} from 'node:crypto';
export const tokenHash=t=>createHash('sha256').update(t).digest('hex');
export const stamp=()=>new Date().toISOString();
const bad=(status,message)=>{throw Object.assign(Error(message),{status})};
export function lockData(dir){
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
export function checkDatabase(file){
 const d=new DatabaseSync(file,{readOnly:true});try{
 const result=d.prepare('PRAGMA quick_check').all();if(result.length!==1||Object.values(result[0])[0]!=='ok')throw Error('Database integrity check failed');
 const tables=['users','sessions','records','activity','studio_queue','sequence_runs','capture_sources','invoice_email_log','mailer_suppression','security_meta','security_audit'];
 for(const t of tables)if(!d.prepare("SELECT 1 FROM sqlite_master WHERE type='table' AND name=?").get(t))throw Error('Not a compatible FTE CRM v3.4 database');
 if(d.prepare("SELECT value FROM security_meta WHERE key='schema'").get()?.value!=='3.4')throw Error('Incompatible backup schema version');
 return true;
 }finally{d.close();}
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
