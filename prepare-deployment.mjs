import fs from 'node:fs';
import path from 'node:path';
import os from 'node:os';
import {fileURLToPath} from 'node:url';
import {DatabaseSync} from 'node:sqlite';
import {checkDatabase,lockData,quarantineNewOutbound} from './security.mjs';
const root=path.dirname(fileURLToPath(import.meta.url));
if(fs.existsSync(path.join(root,'.env')))process.loadEnvFile(path.join(root,'.env'));
const dir=process.env.CRM_DATA_DIR||path.join(root,'data');const dbfile=path.join(dir,'crm.sqlite');
const output=path.resolve(process.argv[2]||path.join(os.homedir(),'Desktop','FTE-CRM-Deployment'));
if(output===root||output.startsWith(root+path.sep)||fs.existsSync(output))throw Error('Choose a NEW output folder outside the CRM project. Existing folders are never overwritten.');
if(!fs.existsSync(dbfile))throw Error('Existing database not found. Open and initialise your local CRM before migration.');
const release=lockData(dir);let created=false;
try{
 checkDatabase(dbfile);fs.mkdirSync(output,{mode:0o700});created=true;
 const privateDir=path.join(output,'private-data');fs.mkdirSync(privateDir,{mode:0o700});
 const out=path.join(privateDir,'crm.sqlite');const src=new DatabaseSync(dbfile,{readOnly:true});try{if(!src.prepare("SELECT 1 FROM users WHERE role='Admin' LIMIT 1").get())throw Error('Create an administrator account before migration.');src.prepare('VACUUM INTO ?').run(out);}finally{src.close();}
 fs.chmodSync(out,0o600);const dest=new DatabaseSync(out);try{dest.exec(`BEGIN IMMEDIATE; DELETE FROM sessions; UPDATE studio_queue SET state='Review',error='Deployment migration: reconcile with Brevo' WHERE state IN ('Queued','Dispatching'); UPDATE studio_batches SET state='Review',error='Deployment migration: reconcile with Brevo' WHERE state='Dispatching'; UPDATE sequence_runs SET state='Review',error='Deployment migration: reconcile with Brevo' WHERE state IN ('Active','Paused'); UPDATE capture_sources SET enabled=0; UPDATE brevo_drafts SET state='Review',error='Deployment migration: reconcile with Brevo' WHERE state IN ('Creating','Draft'); UPDATE mail_jobs SET state='Review' WHERE state IN ('Queued','Sending'); UPDATE invoice_email_log SET status='Review' WHERE status='Submitting';`);quarantineNewOutbound(dest);dest.exec('COMMIT');}finally{dest.close();}checkDatabase(out);
 const source=path.join(output,'source');fs.mkdirSync(source,{mode:0o700});
 const manifest=JSON.parse(fs.readFileSync(path.join(root,'deployment-files.json'),'utf8'));
 for(const name of manifest){const src=path.join(root,name),dest=path.join(source,name);if(!fs.lstatSync(src).isFile())throw Error('Unexpected source file: '+name);fs.mkdirSync(path.dirname(dest),{recursive:true});fs.copyFileSync(src,dest);}
 console.log('Deployment source: '+source);console.log('Private database snapshot: '+out);console.log('No .env, mailbox credentials, live database or source backups in source folder. Never upload private-data to GitHub. Keep the local CRM stopped during cutover.');
}catch(e){if(created)fs.rmSync(output,{recursive:true,force:true});throw e;}finally{release();}
