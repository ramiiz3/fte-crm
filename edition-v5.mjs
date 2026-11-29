// Development runtime for the first edition-scoped API cutover. No live migration.
import {join} from 'node:path';
import {tmpdir} from 'node:os';
import {mkdtempSync,mkdirSync,lstatSync,readdirSync,existsSync,chmodSync} from 'node:fs';
import {DatabaseSync} from 'node:sqlite';
import {createInterface} from 'node:readline/promises';
export function editionDevelopment(env,root){
 if(env.CRM5_DEV!=='1'){if(env.CRM5_PREVIEW_BACKUP||env.CRM5_RECOVER)throw Error('Local preview option requires CRM5_DEV=1');return null;}
 if(env.NODE_ENV==='production'||env.CRM_DEPLOYMENT==='hostinger')throw Error('CRM 5 development cannot run on production');
 // Backup rehearsals and test runners remain disposable. Regular local previews persist.
 if(env.CRM5_PREVIEW_BACKUP||env.CRM5_EPHEMERAL==='1'||!root)return mkdtempSync(join(tmpdir(),'fte-crm5-dev-'));
 const dir=join(root,'.fte-crm5-local');mkdirSync(dir,{mode:0o700,recursive:true});
 if(!lstatSync(dir).isDirectory())throw Error('Local preview directory must not be a symbolic link');
 chmodSync(dir,0o700);return dir;
}
export function localRecoveryCandidates(parent=tmpdir()){
 const candidates=[];
 for(const entry of readdirSync(parent,{withFileTypes:true})){
  if(!entry.isDirectory()||!entry.name.startsWith('fte-crm5-dev-'))continue;
  const file=join(parent,entry.name,'crm.sqlite');let db;
  try{
   const st=lstatSync(file);if(!st.isFile()||(process.getuid&&st.uid!==process.getuid()))continue;
   db=new DatabaseSync(file,{readOnly:true});
   if(!db.prepare("SELECT 1 FROM sqlite_master WHERE type='table' AND name='v5_brands'").get())continue;
   const users=db.prepare('SELECT count(*) AS n FROM users').get().n;
   if(!users)continue;
   const events=db.prepare("SELECT count(*) AS n FROM records WHERE kind='events'").get().n;
   candidates.push({file,users,events,modified:st.mtimeMs});
  }catch{}finally{db?.close();}
 }
 return candidates.sort((a,b)=>b.modified-a.modified);
}
export function copyLocalDevelopment(source,destination){
 if(existsSync(destination))throw Error('Local database already exists; recovery never overwrites it');
 const db=new DatabaseSync(source,{readOnly:true});try{
  if(!db.prepare("SELECT 1 FROM sqlite_master WHERE type='table' AND name='v5_brands'").get()||!db.prepare('SELECT 1 FROM users LIMIT 1').get())throw Error('Not an initialized CRM 5 local database');
  if(db.prepare('PRAGMA quick_check').get().quick_check!=='ok')throw Error('Local database integrity check failed');
  db.prepare('VACUUM INTO ?').run(destination);chmodSync(destination,0o600);
 }finally{db.close();}
}
export async function recoverLocalDevelopment(dir){
 const destination=join(dir,'crm.sqlite');if(existsSync(destination))return false;
 const choices=localRecoveryCandidates();
 if(!choices.length){console.log('No earlier local database found. Create a local administrator once; subsequent restarts keep it.');return false;}
 if(!process.stdin.isTTY)throw Error('Run recovery in your interactive VS Code terminal');
 console.log('Earlier local CRM databases (originals will not be modified):');
 choices.forEach((c,i)=>console.log(`  ${i+1}. ${new Date(c.modified).toLocaleString()} — ${c.users} account(s), ${c.events} event(s)`));
 const rl=createInterface({input:process.stdin,output:process.stdout});let answer;
 try{answer=(await rl.question('Choose database number to recover (0 = create fresh): ')).trim();}finally{rl.close();}
 if(answer==='0')return false;
 const n=Number(answer);if(!/^\d+$/.test(answer)||!Number.isInteger(n)||n<1||n>choices.length)throw Error('Invalid database selection; restart and choose a listed number');
 copyLocalDevelopment(choices[n-1].file,destination);console.log('Earlier local CRM database recovered.');return true;
}
export function installEditionScope(db){
 db.exec(`DROP INDEX IF EXISTS contact_email_unique; CREATE UNIQUE INDEX IF NOT EXISTS contact_email_edition_unique ON records(coalesce(json_extract(data,'$.eventId'),''),lower(json_extract(data,'$.email'))) WHERE kind='contacts' AND coalesce(json_extract(data,'$.email'),'')<>'';`);
}
export const scopedKey=(event,value)=>JSON.stringify([String(event||''),String(value||'').trim().toLowerCase()]);
export function assertEditionLinks(kind,data,old,get,fail){
 const scoped=['contacts','deals','tasks','registrations','invoices','interactions','contactevents','targets','commercial'];
 if(!scoped.includes(kind))return data;
 const scope=String(data.eventId||'');
 for(const [field,k] of [['contactId','contacts'],['dealId','deals']]){
  if(!data[field])continue;
  const r=get(k,data[field]);if(!r)fail(400,'Invalid '+field);
  if(String(r.eventId||'')!==scope)fail(409,'Linked records must belong to the same event edition');
  if(k==='deals'&&data.contactId&&r.contactId&&r.contactId!==data.contactId)fail(409,'Linked deal belongs to another lead');
 }
 if(old&&String(old.eventId||'')!==scope)fail(409,'Create a separate record in the other edition rather than moving existing history');
 return data;
}
