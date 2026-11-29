// Transactional v5 foundation migration, protected by an exclusive process lock.
import {DatabaseSync} from 'node:sqlite';
import {chmodSync,existsSync,lstatSync,mkdirSync,renameSync,rmSync,readFileSync} from 'node:fs';
import {join} from 'node:path';
import {randomUUID} from 'node:crypto';
import {checkDatabase,lockData} from './security.mjs';
import {inspectLegacy,openWorkspaceFoundation,DEFAULT_BRAND} from './workspace-v5.mjs';
import {installEditionScope} from './edition-v5.mjs';
import {reconcileEditionLinks} from './migration-links-v5.mjs';
const has=(db,t)=>!!db.prepare("SELECT 1 FROM sqlite_master WHERE type='table' AND name=?").get(t);
export function migrateFoundationV5(db){
 if(!db.isTransaction||!db.prepare('PRAGMA foreign_keys').get().foreign_keys)throw Error('Migration requires a foreign-key-enabled transaction');
  if(has(db,'v5_brands'))throw Error('Database already has a CRM 5 foundation');
  const report=inspectLegacy(db);if(report.issues.length){const kinds={};for(const i of report.issues)kinds[i.type]=(kinds[i.type]||0)+1;throw Error('Legacy event conflicts require review: '+JSON.stringify(kinds));}
  // Existing records are authoritative. Use the inferred edition only where there is one unambiguous association.
  for(const r of report.assigned)if(r.eventId)db.prepare("UPDATE records SET data=json_set(data,'$.eventId',?) WHERE id=? AND kind='contacts' AND coalesce(json_extract(data,'$.eventId'),'')=''").run(r.eventId,r.contactId);
  const links=reconcileEditionLinks(db);
  const foundation=openWorkspaceFoundation(db);foundation.migrateLegacy({preserveCategoryIds:true});
  db.prepare("UPDATE records SET data=json_set(data,'$.brandId',?) WHERE kind IN ('events','campaigns','templates')").run(DEFAULT_BRAND);
  // Remove migration-only lead snapshots; actual CRM leads remain in records, independent marketing directory remains intact.
  db.exec('DELETE FROM v5_leads');installEditionScope(db);
  db.exec(`CREATE TABLE IF NOT EXISTS v5_event_access(user_id TEXT NOT NULL REFERENCES users(id),event_id TEXT NOT NULL REFERENCES v5_events(id),PRIMARY KEY(user_id,event_id))`);
  // Existing employee assignments remain visible; preserve the former management access for existing FTE editions.
  db.exec(`INSERT OR IGNORE INTO v5_event_access SELECT u.id,e.id FROM users u CROSS JOIN v5_events e WHERE u.role IN ('CEO','Accountant');
  INSERT OR IGNORE INTO v5_event_access SELECT u.id,e.id FROM records r JOIN users u ON u.id=json_extract(r.data,'$.owner') JOIN v5_events e ON e.id=json_extract(r.data,'$.eventId') WHERE u.role<>'Admin';`);
  // An old approval references legacy audience IDs and hashes. Never resend automatically after converting recipients.
  db.exec("UPDATE studio_queue SET state='Review',error='CRM 5 migration: review legacy approval before sending' WHERE state IN ('Queued','Dispatching'); UPDATE sequence_runs SET state='Review',error='CRM 5 migration: recreate legacy workflow with the new email directory before activating' WHERE state IN ('Active','Listening','Paused');");
  return {events:report.events,contacts:report.contacts,legacyMarketingContacts:report.marketingSourceRecords,...links};
}
// Called only in a future coordinated cutover, with all old server processes stopped.
// Existing credentials, capture sources and original queue history are not modified here.
// No live dispatch or old-runtime restart may follow this schema change.
export function migratePersistentDatabaseV5(dir){
 const unlock=lockData(dir);try{return migrateLockedDatabaseV5(dir);}finally{unlock();}
}
// The hosted release candidate holds the exclusive data lock for its whole lifetime.
export function migrateLockedDatabaseV5(dir){
 const lock=join(dir,'.fte-running.lock');if(!existsSync(lock)||readFileSync(lock,'utf8').trim()!==String(process.pid))throw Error('Exclusive CRM data lock required for migration');
 const file=join(dir,'crm.sqlite');if(!existsSync(file)||!lstatSync(file).isFile())throw Error('Existing private CRM database required');
 let db,backup,partial;
 try{
  checkDatabase(file);db=new DatabaseSync(file);db.exec('PRAGMA foreign_keys=ON; PRAGMA busy_timeout=5000');
  if(has(db,'v5_brands')){
   if(has(db,'v5_meta')&&db.prepare("SELECT value FROM v5_meta WHERE key='persistent-migration'").get())return {alreadyMigrated:true};
   throw Error('Existing unverified CRM 5 foundation; refusing to overwrite');
  }
  const folder=join(dir,'backups');mkdirSync(folder,{mode:0o700,recursive:true});if(!lstatSync(folder).isDirectory())throw Error('Private backup directory required');chmodSync(folder,0o700);
  backup=join(folder,`fte-manual-${new Date().toISOString().replace(/[:.]/g,'-')}-${randomUUID().slice(0,8)}.sqlite`);partial=backup+'.partial';
  db.prepare('VACUUM INTO ?').run(partial);chmodSync(partial,0o600);checkDatabase(partial);renameSync(partial,backup);partial=null;
  db.exec('BEGIN IMMEDIATE');
  const report=migrateFoundationV5(db);
  if(db.prepare('PRAGMA foreign_key_check').all().length||db.prepare('PRAGMA quick_check').get().quick_check!=='ok')throw Error('Migration integrity validation failed');
  db.prepare("INSERT INTO v5_meta VALUES('persistent-migration',?)").run(new Date().toISOString());db.exec('COMMIT');
  return {...report,backup,alreadyMigrated:false};
 }catch(e){if(db?.isTransaction)db.exec('ROLLBACK');throw e;}finally{try{db?.close();}finally{if(partial)rmSync(partial,{force:true});}}
}
