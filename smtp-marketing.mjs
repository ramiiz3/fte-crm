// Authenticated Hostinger SMTP delivery. Never send through a fallback provider.
import {createHash,randomBytes,randomUUID} from 'node:crypto';
import {escapeHtml} from './marketing.mjs';
import {fingerprint} from './studio.mjs';
const WINDOW=86400000;
const EMAIL=/^[A-Za-z0-9.!#$%&'*+/=?^_`{|}~-]+@[A-Za-z0-9.-]+\.[A-Za-z]{2,63}$/;
const norm=v=>String(v||'').trim().toLowerCase();
const validEmail=v=>v.length<=254&&EMAIL.test(v);
const sha=v=>createHash('sha256').update(v).digest('hex');
const tx=(db,fn)=>{db.exec('BEGIN IMMEDIATE');try{const r=fn();db.exec('COMMIT');return r;}catch(e){db.exec('ROLLBACK');throw e;}};
export const isSmtp=c=>c?.deliveryProvider==='Hostinger SMTP';
export function smtpSettings(env=process.env){
 const user=norm(env.CRM_SMTP_USER||env.BREVO_SENDER_EMAIL),pass=String(env.CRM_SMTP_PASSWORD||''),name=String(env.CRM_SMTP_SENDER_NAME||env.BREVO_SENDER_NAME||'FutureTech Expo').trim();
 const limit=Number(env.CRM_SMTP_DAILY_LIMIT||80),address=String(env.CRM_SMTP_POSTAL_ADDRESS||env.BREVO_POSTAL_ADDRESS||'').trim(),origin=String(env.CRM_PUBLIC_ORIGIN||'');
 const missing=[];if(!validEmail(user))missing.push('CRM_SMTP_USER');if(!pass)missing.push('CRM_SMTP_PASSWORD');if(!Number.isInteger(limit)||limit<1||limit>3000)missing.push('CRM_SMTP_DAILY_LIMIT (1–3000)');
 let https=false;try{const url=new URL(origin);https=url.protocol==='https:'&&url.origin===origin&&!url.username&&!url.password;}catch{}
 return {user,pass,name,limit,address,origin,https,missing,configured:missing.length===0};
}
export function installSmtpMarketing(db){
 db.exec(`CREATE TABLE IF NOT EXISTS smtp_campaigns(campaign TEXT PRIMARY KEY,sender TEXT NOT NULL);
 CREATE TABLE IF NOT EXISTS smtp_tests(campaign TEXT PRIMARY KEY,sender TEXT NOT NULL,contentHash TEXT NOT NULL);
 CREATE TABLE IF NOT EXISTS smtp_attempts(id TEXT PRIMARY KEY,campaign TEXT NOT NULL,recipient TEXT NOT NULL,sender TEXT NOT NULL,created TEXT NOT NULL,state TEXT NOT NULL,kind TEXT NOT NULL,messageId TEXT,error TEXT);
 CREATE INDEX IF NOT EXISTS smtp_attempts_quota ON smtp_attempts(sender,created);
 CREATE TABLE IF NOT EXISTS smtp_unsubscribe(tokenHash TEXT PRIMARY KEY,email TEXT NOT NULL,created TEXT NOT NULL);
 UPDATE smtp_attempts SET state='Review',error='Interrupted submission. Review SMTP delivery logs before retrying.' WHERE state='Sending';`);
}
export function smtpRemaining(db,cfg,at){
 const cutoff=new Date(Date.parse(at)-WINDOW).toISOString();
 return Math.max(0,cfg.limit-db.prepare('SELECT COUNT(*) n FROM smtp_attempts WHERE sender=? AND created>?').get(cfg.user,cutoff).n);
}
export function smtpStatus(db,env=process.env,outbound=true,at=new Date().toISOString()){
 const cfg=smtpSettings(env);return {configured:outbound&&cfg.configured,sender:cfg.user,missing:cfg.missing,dailyLimit:Number.isInteger(cfg.limit)?cfg.limit:0,remaining:cfg.configured?smtpRemaining(db,cfg,at):0,bulkReady:outbound&&cfg.configured&&cfg.https&&!!cfg.address};
}
export function smtpTestValid(db,c,env=process.env){const t=db.prepare('SELECT * FROM smtp_tests WHERE campaign=?').get(c.id);return !!t&&t.sender===smtpSettings(env).user&&t.contentHash===fingerprint(c,[]);}
export function smtpBulkReady(cfg){if(!cfg.configured)throw Error('Hostinger SMTP is not configured: '+cfg.missing.join(', '));if(!cfg.https)throw Error('Configure the HTTPS CRM public origin for unsubscribe links.');if(!cfg.address)throw Error('Set a valid business postal address in CRM_SMTP_POSTAL_ADDRESS or reuse BREVO_POSTAL_ADDRESS before bulk sending.');}
export function smtpMessage(c,contact,cfg,unsubscribe='',test=false){
 const email=norm(contact.email);if(!validEmail(email))throw Error('Invalid recipient email address');
 const replace=(s,html=false)=>String(s??'').replace(/\{\{\s*(name|company|unsubscribe_url|unsubscribe)\s*\}\}/gi,(_,key)=>{const v=key.toLowerCase()==='name'?contact.name||'':key.toLowerCase()==='company'?contact.company||'':unsubscribe||'';return html?escapeHtml(v):v;});
 const subject=(test?'TEST - ':'')+replace(c.subject).replace(/[\r\n\x00]/g,' ').slice(0,1000);
 let html=c.format==='HTML'?replace(c.body,true):`<div style="font-family:Arial,sans-serif;line-height:1.6;white-space:pre-wrap">${replace(escapeHtml(c.body),true)}</div>`;
 const footer=`<p style="font:12px Arial,sans-serif;color:#666">${escapeHtml(cfg.address)}${cfg.address&&unsubscribe?' · ':''}${unsubscribe?`<a href="${escapeHtml(unsubscribe)}">Unsubscribe</a>`:''}</p>`;
 if(cfg.address||unsubscribe)html=/<\/body\s*>/i.test(html)?html.replace(/<\/body\s*>/i,()=>footer+'</body>'):html+footer;
 const text=c.format==='Text'?replace(c.body)+(cfg.address?'\n\n'+cfg.address:'')+(unsubscribe?'\nUnsubscribe: '+unsubscribe:''):undefined;
 return {from:{name:cfg.name,address:cfg.user},to:{address:email},subject,html,...(text?{text}:{}),...(unsubscribe?{headers:{'List-Unsubscribe':`<${unsubscribe}>`,'List-Unsubscribe-Post':'List-Unsubscribe=One-Click'}}:{})};
}
export async function smtpTransport(cfg,message){
 // This is a fixed Hostinger TLS endpoint, not an arbitrary user-supplied host.
 const {default:nodemailer}=await import('nodemailer');
 const transport=nodemailer.createTransport({host:'smtp.hostinger.com',port:465,secure:true,auth:{user:cfg.user,pass:cfg.pass},connectionTimeout:8000,greetingTimeout:8000,socketTimeout:12000,disableFileAccess:true,disableUrlAccess:true,tls:{minVersion:'TLSv1.2'}});
 try{const r=await transport.sendMail(message);if(r.accepted?.length!==1||r.rejected?.length)throw Error('SMTP did not accept the single recipient');return r;}finally{transport.close();}
}
const safeError=e=>{const code=String(e?.code||'').replace(/[^A-Z0-9_]/g,'').slice(0,30),n=Number(e?.responseCode);return `SMTP submission needs review${code?' ('+code+')':''}${Number.isInteger(n)&&n>=400&&n<=599?' — SMTP '+n:''}. Check Hostinger Email Logs before retrying.`;};
function tokenFor(db,email,at,cfg){if(!cfg.https)return '';const token=randomBytes(32).toString('hex');db.prepare('INSERT INTO smtp_unsubscribe VALUES(?,?,?)').run(sha(token),email,at);return cfg.origin+'/api/marketing/unsubscribe?t='+token;}
export function unsubscribeEmail(db,token){if(!/^[a-f0-9]{64}$/.test(String(token)))return '';return db.prepare('SELECT email FROM smtp_unsubscribe WHERE tokenHash=?').get(sha(token))?.email||'';}
export function applyUnsubscribe(db,token){const email=unsubscribeEmail(db,token);if(!email)return false;db.prepare('INSERT OR IGNORE INTO mailer_suppression VALUES(?)').run(email);return true;}
function reserve(db,c,contact,cfg,at,kind){
 if(!smtpRemaining(db,cfg,at))throw Error('SMTP rolling 24-hour CRM quota reached. Try after the allowance resets.');
 const email=norm(contact.email);if(!validEmail(email))throw Error('Invalid recipient email address');
 if(db.prepare('SELECT 1 FROM mailer_suppression WHERE email=?').get(email))throw Error('Recipient is suppressed; use a different, consenting test address.');
 const id=randomUUID(),unsubscribe=tokenFor(db,email,at,cfg);db.prepare("INSERT INTO smtp_attempts(id,campaign,recipient,sender,created,state,kind) VALUES(?,?,?,?,?,'Sending',?)").run(id,c.id,email,cfg.user,at,kind);return {id,unsubscribe};
}
export async function sendSmtpTest(db,c,contact,{env=process.env,send=smtpTransport,clock=()=>new Date().toISOString()}={}){
 const cfg=smtpSettings(env);if(!cfg.configured)throw Error('Hostinger SMTP is not configured: '+cfg.missing.join(', '));
 const at=clock(),r=tx(db,()=>reserve(db,c,contact,cfg,at,'Test'));
 try{const result=await send(cfg,smtpMessage(c,contact,cfg,r.unsubscribe,true));tx(db,()=>{db.prepare("UPDATE smtp_attempts SET state='Submitted',messageId=? WHERE id=?").run(String(result.messageId||'').slice(0,300),r.id);db.prepare('INSERT INTO smtp_tests VALUES(?,?,?) ON CONFLICT(campaign) DO UPDATE SET sender=excluded.sender,contentHash=excluded.contentHash').run(c.id,cfg.user,fingerprint(c,[]));});return {id:r.id};}
 catch(e){const error=safeError(e);db.prepare("UPDATE smtp_attempts SET state='Review',error=? WHERE id=?").run(error,r.id);throw Error(error);}
}
export function registerSmtpCampaign(db,c,env=process.env){const cfg=smtpSettings(env);smtpBulkReady(cfg);db.prepare('INSERT INTO smtp_campaigns VALUES(?,?)').run(c.id,cfg.user);}
export function smtpCampaign(db,id){return db.prepare('SELECT * FROM smtp_campaigns WHERE campaign=?').get(id);}
export function smtpReports(db,id){return db.prepare("SELECT recipient,state,created,messageId,error FROM smtp_attempts WHERE campaign=? AND kind='Campaign' ORDER BY created DESC LIMIT 200").all(id);}
// At most one recipient per scheduler invocation: never hold the hosted operation lock for a large batch.
export function makeSmtpWorker({db,get,eligible,canRun=()=>true,env=process.env,envFor=()=>env,send=smtpTransport,clock=()=>new Date().toISOString()}){
 let busy=false;
 const mark=(id,state,error='')=>db.prepare('UPDATE studio_queue SET state=?,error=?,finished=? WHERE campaign=?').run(state,error,clock(),id);
 return async function tick(){if(busy)return;busy=true;try{
 const at=clock(),q=db.prepare("SELECT q.*,s.sender FROM studio_queue q JOIN smtp_campaigns s ON s.campaign=q.campaign WHERE q.state='Queued' AND q.due<=? ORDER BY q.due,q.created").all(at).find(q=>canRun(q.campaign));if(!q)return;
 const c=get(q.campaign),bulk=db.prepare('SELECT * FROM studio_bulk WHERE campaign=?').get(q.campaign),cfg=smtpSettings(c?envFor(c):{});
 if(!isSmtp(c)||!bulk||fingerprint(c,[])!==bulk.contentHash){mark(q.campaign,'Review','Campaign changed; review before sending.');return;}
 if(!cfg.configured||q.sender!==cfg.user||!cfg.https||!cfg.address){mark(q.campaign,'Review','SMTP settings changed or are incomplete. Review before sending.');return;}
 if(Date.parse(at)-Date.parse(q.due)>WINDOW){mark(q.campaign,'Review','Schedule missed by more than 24 hours. Review prior submissions before continuing.');return;}
 const snapshot=JSON.parse(bulk.snapshot),allowed=new Map(eligible(c).map(x=>[x.id,x]));let cursor=bulk.cursor,skipped=0,contact;
 while(cursor<snapshot.length){const x=snapshot[cursor++],current=allowed.get(x.id);if(current&&norm(current.email)===norm(x.email)&&validEmail(norm(current.email))&&!db.prepare('SELECT 1 FROM mailer_suppression WHERE email=?').get(norm(current.email))){contact=current;break;}skipped++;}
 if(!contact){tx(db,()=>{db.prepare('UPDATE studio_bulk SET cursor=?,skipped=skipped+? WHERE campaign=?').run(cursor,skipped,q.campaign);mark(q.campaign,bulk.submitted?'Submitted':'Skipped');});return;}
 if(!smtpRemaining(db,cfg,at)){const first=db.prepare('SELECT MIN(created) at FROM smtp_attempts WHERE sender=? AND created>?').get(cfg.user,new Date(Date.parse(at)-WINDOW).toISOString()).at;db.prepare('UPDATE studio_queue SET due=? WHERE campaign=?').run(new Date(Math.max(Date.parse(at)+60000,Date.parse(first)+WINDOW+1000)).toISOString(),q.campaign);return;}
 const r=tx(db,()=>{const changed=db.prepare("UPDATE studio_queue SET state='Dispatching',started=COALESCE(started,?) WHERE campaign=? AND state='Queued'").run(at,q.campaign);if(!changed.changes)return null;return reserve(db,c,contact,cfg,at,'Campaign');});if(!r)return;
 try{const result=await send(cfg,smtpMessage(c,contact,cfg,r.unsubscribe));tx(db,()=>{db.prepare("UPDATE smtp_attempts SET state='Submitted',messageId=? WHERE id=?").run(String(result.messageId||'').slice(0,300),r.id);db.prepare('UPDATE studio_bulk SET cursor=?,submitted=submitted+1,skipped=skipped+? WHERE campaign=?').run(cursor,skipped,q.campaign);if(cursor===snapshot.length)mark(q.campaign,'Submitted');else db.prepare("UPDATE studio_queue SET state='Queued',due=?,error=NULL WHERE campaign=?").run(new Date(Date.parse(clock())+1000).toISOString(),q.campaign);});}
 catch(e){const error=safeError(e);tx(db,()=>{db.prepare("UPDATE smtp_attempts SET state='Review',error=? WHERE id=?").run(error,r.id);mark(q.campaign,'Review',error+' Remaining recipients paused.');});}
 }finally{busy=false;}};
}
