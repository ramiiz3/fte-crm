import {createHash} from 'node:crypto';
import {createDraft,brevo} from './marketing.mjs';
export const MAX_AUDIENCE=5000;
export const fingerprint=(c,a)=>createHash('sha256').update(JSON.stringify([c.id,c.name,c.subject,c.body,c.format,c.category,c.eventId,...(c.brandId?[c.brandId]:[]),...(c.audienceIds?[c.audienceIds]:[]),...(c.deliveryProvider==='Hostinger SMTP'?['Hostinger SMTP']:[]),a.map(x=>[x.id,x.email]).sort((a,b)=>a[0].localeCompare(b[0]))])).digest('hex');
export function installStudio(db){db.exec(`CREATE TABLE IF NOT EXISTS studio_queue(campaign TEXT PRIMARY KEY,state TEXT NOT NULL,due TEXT NOT NULL,fingerprint TEXT NOT NULL,approved INTEGER NOT NULL,created TEXT NOT NULL,started TEXT,finished TEXT,error TEXT); CREATE TABLE IF NOT EXISTS studio_settings(key TEXT PRIMARY KEY,value TEXT NOT NULL); INSERT OR IGNORE INTO studio_settings VALUES('dailyLimit','300'); UPDATE studio_settings SET value='300' WHERE key='dailyLimit' AND CAST(value AS INTEGER)>300; CREATE TABLE IF NOT EXISTS studio_bulk(campaign TEXT PRIMARY KEY,snapshot TEXT NOT NULL,contentHash TEXT NOT NULL,cursor INTEGER NOT NULL DEFAULT 0,submitted INTEGER NOT NULL DEFAULT 0,skipped INTEGER NOT NULL DEFAULT 0); CREATE TABLE IF NOT EXISTS studio_batches(campaign TEXT NOT NULL,seq INTEGER NOT NULL,started TEXT NOT NULL,reserved INTEGER NOT NULL,state TEXT NOT NULL,listId INTEGER,campaignId INTEGER,included INTEGER,blocked INTEGER,error TEXT,PRIMARY KEY(campaign,seq)); UPDATE studio_batches SET state='Review',error='Interrupted dispatch. Inspect Brevo before retrying.' WHERE state='Dispatching'; UPDATE studio_queue SET state='Review',error='Interrupted dispatch. Inspect Brevo before taking any further action.' WHERE state='Dispatching';`);}
export const dailyLimit=db=>Number(db.prepare("SELECT value FROM studio_settings WHERE key='dailyLimit'").get().value);
export const queueRows=db=>db.prepare(`SELECT q.campaign,q.state,q.due,q.approved,q.created,q.started,q.finished,q.error,b.cursor,b.submitted,b.skipped,(SELECT COUNT(*) FROM studio_batches s WHERE s.campaign=q.campaign AND s.state='Submitted') AS batches FROM studio_queue q LEFT JOIN studio_bulk b ON b.campaign=q.campaign ORDER BY q.created DESC`).all();
export function validateSchedule(value,at=Date.now()) {if(typeof value!=='string'||!/^\d{4}-\d\d-\d\dT\d\d:\d\d:\d\d\.\d{3}Z$/.test(value))throw Error('Invalid schedule.');const n=Date.parse(value);if(!Number.isFinite(n)||n<at-60000||n>at+30*86400000)throw Error('Choose a time within the next 30 days.');return new Date(Math.max(n,at)).toISOString();}
export function approvedToday(db,at){const extra=db.prepare("SELECT name FROM sqlite_master WHERE type='table' AND name='invoice_email_log'").get()?db.prepare("SELECT COUNT(*) AS n FROM invoice_email_log WHERE created>=? AND created<=? AND status<>'Rejected'").get(at.slice(0,10)+'T00:00:00.000Z',at.slice(0,10)+'T23:59:59.999Z').n:0;return extra+db.prepare("SELECT COALESCE((SELECT SUM(approved) FROM studio_queue q WHERE started>=? AND started<=? AND NOT EXISTS(SELECT 1 FROM studio_bulk b WHERE b.campaign=q.campaign)),0)+COALESCE((SELECT SUM(reserved) FROM studio_batches WHERE started>=? AND started<=?),0) AS n").get(at.slice(0,10)+'T00:00:00.000Z',at.slice(0,10)+'T23:59:59.999Z',at.slice(0,10)+'T00:00:00.000Z',at.slice(0,10)+'T23:59:59.999Z').n;}
export function makeWorker({db,get,eligible,canRun=()=>true,env=process.env,request=fetch,clock=()=>new Date().toISOString()}){
 let busy=false;
 const mark=(q,state,error='')=>db.prepare('UPDATE studio_queue SET state=?,error=?,finished=? WHERE campaign=?').run(state,error,clock(),q.campaign);
 return async function tick(){if(busy)return;busy=true;try{
 const at=clock(),q=db.prepare("SELECT * FROM studio_queue WHERE state='Queued' AND due<=? ORDER BY due,created").all(at).find(x=>canRun(x.campaign));if(!q)return;
 const bulk=db.prepare('SELECT * FROM studio_bulk WHERE campaign=?').get(q.campaign);if(bulk){await runBulk({db,q,bulk,at,clock,get,eligible,env,request,mark});return;}
 if(Date.parse(at)-Date.parse(q.due)>86400000){mark(q,'Review','Schedule missed by more than 24 hours. Create a new campaign after review.');return;}
 const c=get(q.campaign),a=c?eligible(c):[];if(!c||!a.length||a.length>MAX_AUDIENCE||fingerprint(c,a)!==q.fingerprint){mark(q,'Review','Campaign or eligible recipients changed. Reapprove a new campaign.');return;}
 if(!env.BREVO_API_KEY){mark(q,'Review','Brevo is not configured.');return;}
 if(db.prepare('SELECT campaign FROM brevo_drafts WHERE campaign=?').get(c.id)){mark(q,'Review','A Brevo campaign already exists. Inspect it before sending.');return;}
 // Reserve the entire approved audience, even on provider failure, to prevent automatic duplicate sends.
 if(approvedToday(db,at)+a.length>dailyLimit(db)){mark(q,'Review','Daily CRM send limit reached. Reapprove a new campaign on a later day.');return;}
 const changed=db.prepare("UPDATE studio_queue SET state='Dispatching',started=? WHERE campaign=? AND state='Queued'").run(at,c.id);if(!changed.changes)return;
 db.prepare("INSERT INTO brevo_drafts(campaign,state) VALUES(?,'Creating')").run(c.id);
 try{const r=await createDraft(c,a,env,request,p=>db.prepare('UPDATE brevo_drafts SET listId=? WHERE campaign=?').run(p.listId,c.id));
 db.prepare("UPDATE brevo_drafts SET state='Draft',listId=?,campaignId=?,included=?,blocked=? WHERE campaign=?").run(r.listId,r.campaignId,r.included,r.blocked,c.id);
 const latest=get(c.id);if(!latest||fingerprint(latest,eligible(latest))!==q.fingerprint)throw Error('Audience changed during preparation. Do not send the provider draft before reviewing.');
 await brevo('emailCampaigns/'+r.campaignId+'/sendNow','POST',undefined,env,request);
 db.prepare("UPDATE brevo_drafts SET state='Submitted' WHERE campaign=?").run(c.id);mark(q,'Submitted');
 }catch(e){db.prepare("UPDATE brevo_drafts SET state='Review',error=? WHERE campaign=?").run(String(e.message).slice(0,250),c.id);mark(q,'Review','Provider operation needs review; no automatic retry. Check Brevo.');}
 }finally{busy=false;}};
}

// One reviewed CRM campaign, multiple separately tracked provider campaigns. Never retry an ambiguous submission.
export function enqueueBulk(db,c,a,due,created){
 if(!a.length||a.length>MAX_AUDIENCE)throw Error('Invalid audience');
 db.prepare("INSERT INTO studio_queue(campaign,state,due,fingerprint,approved,created) VALUES(?,'Queued',?,?,?,?)").run(c.id,due,fingerprint(c,a),a.length,created);
 db.prepare('INSERT INTO studio_bulk(campaign,snapshot,contentHash) VALUES(?,?,?)').run(c.id,JSON.stringify(a.map(x=>({id:x.id,email:x.email}))),fingerprint(c,[]));
}
const tomorrow=at=>new Date(Date.parse(at.slice(0,10)+'T00:00:00.000Z')+86400000).toISOString();
async function runBulk({db,q,bulk,at,clock,get,eligible,env,request,mark}){
 const c=get(q.campaign);if(!c||fingerprint(c,[])!==bulk.contentHash){mark(q,'Review','Campaign content changed. Review before continuing.');return;}
 if(!env.BREVO_API_KEY){mark(q,'Review','Brevo not configured.');return;}
 if(Date.parse(at)-Date.parse(q.due)>86400000){mark(q,'Review','Schedule missed by more than 24 hours. Inspect prior batches before continuing.');return;}
 const available=Math.min(300,dailyLimit(db))-approvedToday(db,at);
 if(available<=0){db.prepare('UPDATE studio_queue SET due=? WHERE campaign=?').run(tomorrow(at),q.campaign);return;}
 const snapshot=JSON.parse(bulk.snapshot),allowed=new Map(eligible(c).map(x=>[x.id,x]));
 let cursor=bulk.cursor,skipped=0;const a=[];
 while(cursor<snapshot.length&&a.length<available){const x=snapshot[cursor++],latest=allowed.get(x.id);if(latest&&latest.email===x.email)a.push(latest);else skipped++;}
 if(!a.length){db.prepare('UPDATE studio_bulk SET cursor=?,skipped=skipped+? WHERE campaign=?').run(cursor,skipped,q.campaign);mark(q,bulk.submitted?'Submitted':'Skipped','No remaining eligible recipients.');return;}
 const seq=db.prepare('SELECT COALESCE(MAX(seq),0)+1 AS n FROM studio_batches WHERE campaign=?').get(q.campaign).n;
 db.exec('BEGIN IMMEDIATE');try{
 if(approvedToday(db,at)+a.length>Math.min(300,dailyLimit(db))){db.exec('ROLLBACK');return;}
 const changed=db.prepare("UPDATE studio_queue SET state='Dispatching',started=COALESCE(started,?) WHERE campaign=? AND state='Queued'").run(at,q.campaign);if(!changed.changes){db.exec('ROLLBACK');return;}
 db.prepare("INSERT INTO studio_batches(campaign,seq,started,reserved,state) VALUES(?,?,?,?,'Dispatching')").run(q.campaign,seq,at,a.length);db.exec('COMMIT');}catch(e){db.exec('ROLLBACK');throw e;}
 try{
 const batch={...c,name:c.name.slice(0,80)+' · batch '+seq};
 const paced=request===fetch?async(...args)=>{await new Promise(r=>setTimeout(r,150));return request(...args);}:request;
 const r=await createDraft(batch,a,env,paced,p=>db.prepare('UPDATE studio_batches SET listId=? WHERE campaign=? AND seq=?').run(p.listId,q.campaign,seq));
 db.prepare('UPDATE studio_batches SET listId=?,campaignId=?,included=?,blocked=? WHERE campaign=? AND seq=?').run(r.listId,r.campaignId,r.included,r.blocked,q.campaign,seq);
 const latest=get(q.campaign),valid=new Map(latest?eligible(latest).map(x=>[x.id,x.email]):[]);
 if(!latest||fingerprint(latest,[])!==bulk.contentHash||a.some(x=>valid.get(x.id)!==x.email))throw Error('Audience changed during preparation; inspect unsent provider draft.');
 // If preparation crossed UTC midnight, the earlier reservation is no longer valid for the new day.
 if(clock().slice(0,10)!==at.slice(0,10))throw Error('UTC day changed during preparation. Inspect provider draft.');
 await brevo('emailCampaigns/'+r.campaignId+'/sendNow','POST',undefined,env,request);
 db.exec('BEGIN IMMEDIATE');try{
 db.prepare("UPDATE studio_batches SET state='Submitted' WHERE campaign=? AND seq=?").run(q.campaign,seq);
 db.prepare('UPDATE studio_bulk SET cursor=?,submitted=submitted+?,skipped=skipped+? WHERE campaign=?').run(cursor,r.included,skipped+r.blocked,q.campaign);
 if(cursor===snapshot.length)mark(q,'Submitted');else db.prepare("UPDATE studio_queue SET state='Queued',due=?,error=NULL WHERE campaign=?").run(tomorrow(at),q.campaign);
 db.exec('COMMIT');}catch(e){db.exec('ROLLBACK');throw e;}
 }catch(e){db.prepare("UPDATE studio_batches SET state='Review',error=? WHERE campaign=? AND seq=?").run(String(e.message).slice(0,250),q.campaign,seq);mark(q,'Review','Batch '+seq+' needs review; remaining batches paused. Inspect Brevo before sending again.');}
}
