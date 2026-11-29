import fs from 'node:fs';import path from 'node:path';import {DatabaseSync} from 'node:sqlite';import {checkDatabase,installSecurity,lockData,quarantineNewOutbound,preserveSmtpRecovery} from './security.mjs';
import {fileURLToPath} from 'node:url';
const root=path.dirname(fileURLToPath(import.meta.url));if(fs.existsSync(path.join(root,'.env')))process.loadEnvFile(path.join(root,'.env'));
const dir=process.env.CRM_DATA_DIR||path.join(root,'data'),live=path.join(dir,'crm.sqlite');
const [source,flag]=process.argv.slice(2);if(!source||flag!=='--confirm-restore')throw Error('Usage: npm run restore -- /path/to/backup.sqlite --confirm-restore (CRM must be stopped)');
if(!fs.existsSync(live))throw Error('Existing CRM database missing');const release=lockData(dir);let old,staged;
const tmp=path.join(dir,'.restore-'+process.pid+'.sqlite');
try{
 const input=path.resolve(source);if(input===path.resolve(live))throw Error('Choose a separate backup file');checkDatabase(input);
 // Copy a consistent backup and validate before touching live data.
 const src=new DatabaseSync(input,{readOnly:true});try{src.prepare('VACUUM INTO ?').run(tmp);}finally{src.close();}
 fs.chmodSync(tmp,0o600);staged=new DatabaseSync(tmp);staged.exec('PRAGMA journal_mode=DELETE;');
 old=new DatabaseSync(live);old.exec('PRAGMA busy_timeout=5000;');
 const security=installSecurity(old,dir);const saved=security.backup('recovery','offline-restore');
 // Never reactivate old outbound jobs, sessions or website tokens after rollback.
 staged.exec("BEGIN IMMEDIATE; DELETE FROM sessions; UPDATE studio_queue SET state='Review',error='Restored database: reconcile with Brevo before resending' WHERE state IN ('Queued','Dispatching'); UPDATE studio_batches SET state='Review',error='Restored database: reconcile with Brevo' WHERE state='Dispatching'; UPDATE sequence_runs SET state='Review',error='Restored database: verify previous sends before restarting' WHERE state IN ('Active','Paused'); UPDATE capture_sources SET enabled=0; UPDATE brevo_drafts SET state='Review',error='Restored database: reconcile with Brevo' WHERE state IN ('Creating','Draft'); UPDATE mail_jobs SET state='Review' WHERE state IN ('Queued','Sending'); UPDATE invoice_email_log SET status='Review' WHERE status='Submitting';");
 quarantineNewOutbound(staged);preserveSmtpRecovery(old,staged);
 // Preserve unsubscribe records learned since the backup was created.
 const suppress=staged.prepare('INSERT OR IGNORE INTO mailer_suppression VALUES(?)');for(const r of old.prepare('SELECT email FROM mailer_suppression').all())suppress.run(r.email);
 staged.prepare("INSERT INTO security_audit(created,actor,method,route,status) VALUES(?, 'offline-restore','SYSTEM','backup/restore',200)").run(new Date().toISOString());staged.exec('COMMIT');staged.close();staged=null;checkDatabase(tmp);
 const checkpoint=old.prepare('PRAGMA wal_checkpoint(TRUNCATE)').get();if(checkpoint.busy)throw Error('Database is busy; stop CRM first');old.close();old=null;
 // A verified pre-restore copy already exists. Replace only after all checks pass.
 fs.rmSync(live+'-wal',{force:true});fs.rmSync(live+'-shm',{force:true});fs.renameSync(tmp,live);
 console.log('Restore complete. Pre-restore backup: '+saved.name);console.log('Sign in again. All pending sends and website connections require review. Reconcile any later payments and provider activity before sending.');
}finally{if(staged)staged.close();if(old)old.close();fs.rmSync(tmp,{force:true});release();}
