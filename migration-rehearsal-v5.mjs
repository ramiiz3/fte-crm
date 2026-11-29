// Non-destructive CRM 5 migration rehearsal. Runs only against a temporary copy.
import {DatabaseSync} from 'node:sqlite';
import {mkdtempSync,rmSync,chmodSync,statSync} from 'node:fs';
import {tmpdir} from 'node:os';
import {join,resolve} from 'node:path';
import {pathToFileURL} from 'node:url';
import {inspectLegacy,openWorkspaceFoundation,DEFAULT_BRAND} from './workspace-v5.mjs';
import {checkDatabase} from './security.mjs';
const count=(db,table)=>db.prepare(`SELECT COUNT(*) n FROM ${table}`).get().n;
export function rehearseMigration(file){
 if(typeof file!=='string'||!file||!statSync(file).isFile())throw Error('Select a verified CRM SQLite backup file');
 checkDatabase(file);
 const folder=mkdtempSync(join(tmpdir(),'fte5-migration-rehearsal-'));chmodSync(folder,0o700);
 const copy=join(folder,'rehearsal.sqlite');let source,db;
 try{
  source=new DatabaseSync(file,{readOnly:true});source.prepare('VACUUM INTO ?').run(copy);source.close();source=null;chmodSync(copy,0o600);
  db=new DatabaseSync(copy);db.exec('PRAGMA foreign_keys=ON');
  if(db.prepare("SELECT 1 FROM sqlite_master WHERE type='table' AND name='v5_brands'").get())throw Error('Use a pre-CRM5 backup for migration rehearsal');
  const report=inspectLegacy(db),issues={};for(const i of report.issues)issues[i.type]=(issues[i.type]||0)+1;
  const result={source:'read-only backup',legacyEvents:report.events,legacyContacts:report.contacts,unassignedContacts:report.unassigned,marketingSourceRecords:report.marketingSourceRecords,issueCounts:issues,foundationMigrated:false,productionReady:false};
  if(report.issues.length)return result;
  const w=openWorkspaceFoundation(db);w.migrateLegacy();
  const fk=db.prepare('PRAGMA foreign_key_check').all();if(fk.length)throw Error('Foreign key validation failed in rehearsal copy');
  if(db.prepare('PRAGMA quick_check').get().quick_check!=='ok')throw Error('Migration copy integrity check failed');
  return {...result,foundationMigrated:true,brands:count(db,'v5_brands'),events:count(db,'v5_events'),leadSnapshots:count(db,'v5_leads'),emailContacts:count(db,'v5_email_contacts'),emailCategories:count(db,'v5_email_categories'),eligibleEmailContacts:w.audience(DEFAULT_BRAND).length};
 }finally{source?.close();db?.close();rmSync(folder,{recursive:true,force:true});}
}
if(process.argv[1]&&pathToFileURL(resolve(process.argv[1])).href===import.meta.url){try{if(process.argv.length!==3)throw Error('Usage: node migration-rehearsal-v5.mjs /path/to/verified-backup.sqlite');const r=rehearseMigration(process.argv[2]);console.log(JSON.stringify(r,null,2));if(!r.foundationMigrated)process.exitCode=2;}catch(e){console.error(e.message);process.exitCode=1;}}
