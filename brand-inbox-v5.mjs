import {createInbox,validateConfig} from './inbox.mjs';
import {DEFAULT_BRAND} from './workspace-v5.mjs';
import {brandSmtpEnv} from './brand-smtp-v5.mjs';
import {smtpSettings} from './smtp-marketing.mjs';
const norm=x=>String(x||'').trim().toLowerCase();
// Exact SMTP message correlation; never infer a brand or edition from an email address or subject alone.
export function stopBrandReplies(db,brand,sender,m,onMatch=()=>{}){
 if(!m.replyHeader||m.automatic||!sender||norm(m.address)===norm(sender))return 0;
 const refs=new Set([m.inReplyTo,...(Array.isArray(m.references)?m.references:[m.references])].flatMap(x=>String(x||'').match(/<[^<>\s]{1,298}>/g)||[]));
 if(!refs.size)return 0;
 const rows=db.prepare(`SELECT DISTINCT sm.run,sm.contact,r.filter,a.messageId FROM sequence_members sm JOIN sequence_runs r ON r.id=sm.run JOIN sequence_steps ss ON ss.run=r.id JOIN smtp_attempts a ON a.campaign=ss.campaign JOIN records c ON c.id=ss.campaign AND c.kind='campaigns' JOIN v5_email_contacts e ON e.id=sm.contact AND e.brand_id=? AND e.email=sm.email WHERE sm.email=? AND sm.stopped IS NULL AND r.state IN ('Active','Paused') AND coalesce(json_extract(r.filter,'$.brandId'),?)=? AND json_extract(r.filter,'$.sender')=? AND coalesce(json_extract(c.data,'$.brandId'),?)=? AND a.sender=? AND a.recipient=sm.email AND a.kind='Campaign' AND a.state='Submitted' AND a.created<=?`).all(brand,norm(m.address),DEFAULT_BRAND,brand,norm(sender),DEFAULT_BRAND,brand,norm(sender),m.received);
 let count=0;for(const r of rows){if(!refs.has(r.messageId))continue;const n=Number(db.prepare('UPDATE sequence_members SET stopped=? WHERE run=? AND contact=? AND stopped IS NULL').run(m.received,r.run,r.contact).changes);if(n){count+=n;onMatch({run:r.run,emailContact:r.contact,eventId:JSON.parse(r.filter).eventId||'',address:norm(m.address)});}}
 return count;
}
export function createBrandInboxes({db,atomic,contacts,users,env=process.env,legacyConfig=null,transport,onMatch=()=>{}}){
 const instances=new Map();
 const get=brand=>{
  if(!db.prepare('SELECT 1 FROM v5_brands WHERE id=?').get(brand))throw Object.assign(Error('Brand not found'),{status:404});
  const cfg=smtpSettings(brandSmtpEnv(db,brand,env));
  if(!cfg.configured&&!(brand===DEFAULT_BRAND&&legacyConfig))return createInbox({db,config:null,namespace:brand,contacts:()=>[],users:()=>[],atomic,transport});
  const config=brand===DEFAULT_BRAND&&legacyConfig?legacyConfig:validateConfig({email:cfg.user,user:cfg.user,password:cfg.pass,name:cfg.name,imapHost:'imap.hostinger.com',smtpHost:'smtp.hostinger.com',imapPort:993,smtpPort:465});
  const existing=instances.get(brand);if(existing?.sender===config.email)return existing.inbox;
  // Ambiguous addresses across editions are deliberately not linked to a random lead.
  const scoped=()=>contacts().filter(c=>(c.eventId?db.prepare('SELECT brand_id FROM v5_events WHERE id=?').get(c.eventId)?.brand_id:DEFAULT_BRAND)===brand);
  const inbox=createInbox({db,config,namespace:brand===DEFAULT_BRAND&&legacyConfig?'':brand,contacts:scoped,users:()=>users().filter(u=>u.role==='Admin'||db.prepare('SELECT 1 FROM v5_event_access a JOIN v5_events e ON e.id=a.event_id WHERE a.user_id=? AND e.brand_id=?').get(u.id,brand)),atomic,transport,uniqueContact:true,stopReplies:m=>stopBrandReplies(db,brand,config.email,m,r=>onMatch({...r,brandId:brand}))});
  instances.set(brand,{sender:config.email,inbox});return inbox;
 };
 return {get};
}
