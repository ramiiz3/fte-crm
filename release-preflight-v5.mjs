// Local, offline release rehearsal. Never alters the input backup or live CRM.
import {DatabaseSync} from 'node:sqlite';
import {mkdtempSync,rmSync,chmodSync} from 'node:fs';
import {tmpdir} from 'node:os';
import {join,resolve} from 'node:path';
import {pathToFileURL} from 'node:url';
import {preparePreview} from './preview-migration-v5.mjs';
const tables=['users','records','commercial_docs','commercial_payments','event_expenses','capture_sources','capture_receipts','audience_categories','sequence_runs','mailer_suppression','smtp_attempts','smtp_unsubscribe'];
const has=(db,t)=>!!db.prepare("SELECT 1 FROM sqlite_master WHERE type='table' AND name=?").get(t);
function inventory(db){return Object.fromEntries(tables.filter(t=>has(db,t)).map(t=>[t,db.prepare(`SELECT count(*) n FROM ${t}`).get().n]));}
function ledger(db){return has(db,'commercial_payments')?db.prepare('SELECT * FROM commercial_payments ORDER BY id').all():[];}
export function preflight(file){
 const folder=mkdtempSync(join(tmpdir(),'fte5-release-rehearsal-'));chmodSync(folder,0o700);const copy=join(folder,'crm.sqlite');let before,after;
 try{
  const report=preparePreview(file,copy);
  before=new DatabaseSync(file,{readOnly:true});after=new DatabaseSync(copy,{readOnly:true});
  const original=inventory(before),migrated=inventory(after);
  if(JSON.stringify(original)!==JSON.stringify(migrated)||JSON.stringify(ledger(before))!==JSON.stringify(ledger(after)))throw Error('Migration changed protected record counts or payment history');
  if(after.prepare('SELECT count(*) n FROM sessions').get().n!==0||after.prepare('SELECT count(*) n FROM capture_sources WHERE enabled<>0').get().n!==0)throw Error('Preview isolation failed');
  const n=t=>after.prepare(`SELECT count(*) n FROM ${t}`).get().n;
  return {rehearsal:'passed',...report,retained:original,emailContacts:n('v5_email_contacts'),emailCategories:n('v5_email_categories'),productionReady:false,remaining:['Live email scheduling and mailbox synchronisation','Complete scoped API permissions and production cutover','Classify legacy marketing-only records and verify employee event grants']};
 }finally{before?.close();after?.close();rmSync(folder,{recursive:true,force:true});}
}
if(process.argv[1]&&pathToFileURL(resolve(process.argv[1])).href===import.meta.url){try{if(process.argv.length!==3)throw Error('Usage: node release-preflight-v5.mjs /path/to/CRM4-backup.sqlite');console.log(JSON.stringify(preflight(process.argv[2]),null,2));}catch(e){console.error(e.message);process.exitCode=1;}}
