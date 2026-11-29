// Private, offline rehearsal of a v4 backup in the v5 development application.
import {DatabaseSync} from 'node:sqlite';
import {chmodSync,statSync} from 'node:fs';
import {checkDatabase,quarantineNewOutbound} from './security.mjs';
import {inspectLegacy,openWorkspaceFoundation,DEFAULT_BRAND} from './workspace-v5.mjs';
import {installEditionScope} from './edition-v5.mjs';
import {reconcileEditionLinks} from './migration-links-v5.mjs';
const has=(db,t)=>!!db.prepare("SELECT 1 FROM sqlite_master WHERE type='table' AND name=?").get(t);
export function preparePreview(source,destination){
 if(!statSync(source).isFile())throw Error('Choose a downloaded SQLite backup');
 checkDatabase(source);
 let src,db;
 try{
  src=new DatabaseSync(source,{readOnly:true});src.prepare('VACUUM INTO ?').run(destination);src.close();src=null;chmodSync(destination,0o600);
  db=new DatabaseSync(destination);db.exec('PRAGMA foreign_keys=ON; BEGIN IMMEDIATE');
  if(has(db,'v5_brands'))throw Error('Choose a backup from CRM 4, not a previous preview');
  const report=inspectLegacy(db);if(report.issues.length){const kinds={};for(const i of report.issues)kinds[i.type]=(kinds[i.type]||0)+1;throw Error('Legacy event conflicts require review: '+JSON.stringify(kinds));}
  // Existing records are authoritative. Use the inferred edition only where there is one unambiguous association.
  for(const r of report.assigned)if(r.eventId)db.prepare("UPDATE records SET data=json_set(data,'$.eventId',?) WHERE id=? AND kind='contacts' AND coalesce(json_extract(data,'$.eventId'),'')=''").run(r.eventId,r.contactId);
  const links=reconcileEditionLinks(db);
  const foundation=openWorkspaceFoundation(db);foundation.migrateLegacy({preserveCategoryIds:true});
  db.prepare("UPDATE records SET data=json_set(data,'$.brandId',?) WHERE kind IN ('events','campaigns','templates')").run(DEFAULT_BRAND);
  // Remove migration-only lead snapshots; actual CRM leads remain in records, independent marketing directory remains intact.
  db.exec('DELETE FROM v5_leads');installEditionScope(db);
  // All side effects disabled, even if the preview contains a previously active workflow or website source.
  db.exec('DELETE FROM sessions');
  if(has(db,'capture_sources'))db.exec('UPDATE capture_sources SET enabled=0');
  for(const [table,sql] of [
   ['studio_queue',"UPDATE studio_queue SET state='Review',error='Offline CRM5 preview' WHERE state IN ('Queued','Dispatching')"],
   ['studio_batches',"UPDATE studio_batches SET state='Review',error='Offline CRM5 preview' WHERE state='Dispatching'"],
   ['sequence_runs',"UPDATE sequence_runs SET state='Review',error='Offline CRM5 preview' WHERE state IN ('Active','Paused')"],
   ['mail_jobs',"UPDATE mail_jobs SET state='Review' WHERE state IN ('Queued','Sending')"],
   ['invoice_email_log',"UPDATE invoice_email_log SET status='Review' WHERE status='Submitting'"],
   ['brevo_drafts',"UPDATE brevo_drafts SET state='Review',error='Offline CRM5 preview' WHERE state IN ('Creating','Draft')"]
  ])if(has(db,table))db.exec(sql);
  quarantineNewOutbound(db);
  if(db.prepare('PRAGMA foreign_key_check').all().length)throw Error('Preview database failed foreign key validation');
  if(db.prepare('PRAGMA quick_check').get().quick_check!=='ok')throw Error('Preview database failed integrity validation');
  db.exec('COMMIT');return {events:report.events,contacts:report.contacts,legacyMarketingContacts:report.marketingSourceRecords,...links};
 }catch(e){if(db?.isTransaction)db.exec('ROLLBACK');throw e;}finally{src?.close();db?.close();}
}
