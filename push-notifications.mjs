import {randomUUID,createHash,createECDH} from 'node:crypto';
const fail=(status,message)=>{throw Object.assign(Error(message),{status})};
const hour=3600000;
const hash=s=>createHash('sha256').update(s).digest('base64url');
export function validEndpoint(value){
 if(typeof value!=='string'||value.length>2048)return false;
 try{const u=new URL(value);return u.protocol==='https:'&&!u.username&&!u.password&&!u.port&&!u.hash&&(
 ['fcm.googleapis.com','updates.push.services.mozilla.com','push.services.mozilla.com','web.push.apple.com'].includes(u.hostname)||u.hostname.endsWith('.push.apple.com')||u.hostname.endsWith('.notify.windows.com'))&&u.pathname.length>1;}catch{return false;}
}
function key(s,n){if(typeof s!=='string'||! /^[A-Za-z0-9_-]+={0,2}$/.test(s))return false;return Buffer.from(s,'base64url').length===n;}
export function validateSubscription(s){if(!s||!validEndpoint(s.endpoint)||!key(s.keys?.p256dh,65)||Buffer.from(s.keys.p256dh,'base64url')[0]!==4||!key(s.keys?.auth,16))fail(400,'Unsupported or invalid browser push subscription');try{const e=createECDH('prime256v1');e.generateKeys();e.computeSecret(Buffer.from(s.keys.p256dh,'base64url'));}catch{fail(400,'Invalid browser encryption key');}return {endpoint:s.endpoint,keys:{p256dh:s.keys.p256dh,auth:s.keys.auth}};}
export function stablePushId(value){const h=createHash('sha256').update(value).digest('hex').slice(0,32);return [h.slice(0,8),h.slice(8,12),h.slice(12,16),h.slice(16,20),h.slice(20)].join('-');}
const titles={taskreminder:'Task due today',meeting:'Meeting reminder',meetingassignment:'Meeting assigned',reply:'Incoming email reply',website:'New website lead',registration:'New website registration',task:'Task assigned',lead:'Lead assigned',deal:'Deal won',payment:'Payment received',test:'Test notification'};
export function installPush(db,{enabled,eligible,describe,clock=Date.now,transport,subject='mailto:info@futuretechexpo.org'}){
 db.exec(`CREATE TABLE IF NOT EXISTS push_settings(id INTEGER PRIMARY KEY CHECK(id=1),public_key TEXT NOT NULL,private_key TEXT NOT NULL);
 CREATE TABLE IF NOT EXISTS push_devices(id TEXT PRIMARY KEY,user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,session_hash TEXT NOT NULL REFERENCES sessions(token) ON DELETE CASCADE,subscription TEXT NOT NULL,created INTEGER NOT NULL,last_test INTEGER NOT NULL DEFAULT 0);
 CREATE TABLE IF NOT EXISTS push_events(id TEXT PRIMARY KEY,kind TEXT NOT NULL,record_id TEXT NOT NULL,event_id TEXT NOT NULL,owner TEXT NOT NULL,assignment TEXT NOT NULL,created INTEGER NOT NULL);
 CREATE TABLE IF NOT EXISTS push_delivery(device_id TEXT NOT NULL REFERENCES push_devices(id) ON DELETE CASCADE,event_id TEXT NOT NULL REFERENCES push_events(id) ON DELETE CASCADE,state TEXT NOT NULL,attempts INTEGER NOT NULL,next_at INTEGER NOT NULL,PRIMARY KEY(device_id,event_id));
 CREATE INDEX IF NOT EXISTS push_due ON push_delivery(state,next_at); CREATE INDEX IF NOT EXISTS push_history ON push_events(created);`);
 function keys(){let k=db.prepare('SELECT * FROM push_settings WHERE id=1').get();if(!k){const e=createECDH('prime256v1');e.generateKeys();const priv=Buffer.alloc(32);const raw=e.getPrivateKey();raw.copy(priv,32-raw.length);db.prepare('INSERT OR IGNORE INTO push_settings VALUES(1,?,?)').run(e.getPublicKey().toString('base64url'),priv.toString('base64url'));k=db.prepare('SELECT * FROM push_settings WHERE id=1').get();}return k;}
 function assertEnabled(){if(!enabled)fail(409,'Device notifications are available on the hosted CRM');}
 function sessionDevice(u,session,endpoint){if(!validEndpoint(endpoint))fail(400,'Invalid device endpoint');return db.prepare('SELECT * FROM push_devices WHERE id=? AND user_id=? AND session_hash=?').get(hash(endpoint),u.id,session);}
 function status(u,session){assertEnabled();return {publicKey:keys().public_key,enabledDevices:db.prepare('SELECT count(*) AS n FROM push_devices WHERE user_id=? AND session_hash=?').get(u.id,session).n};}
 function subscribe(u,session,s){assertEnabled();s=validateSubscription(s);const id=hash(s.endpoint);const old=db.prepare('SELECT * FROM push_devices WHERE id=?').get(id);if(old&&(old.user_id!==u.id||old.session_hash!==session))db.prepare('DELETE FROM push_devices WHERE id=?').run(id);if(!db.prepare('SELECT 1 FROM push_devices WHERE id=?').get(id)&&db.prepare('SELECT count(*) AS n FROM push_devices WHERE user_id=?').get(u.id).n>=20)fail(409,'Device limit reached. Sign out on unused devices.');db.prepare('INSERT INTO push_devices VALUES(?,?,?,?,?,0) ON CONFLICT(id) DO UPDATE SET subscription=excluded.subscription').run(id,u.id,session,JSON.stringify(s),clock());return {ok:true};}
 function unsubscribe(u,session,endpoint){assertEnabled();const d=sessionDevice(u,session,endpoint);if(d)db.prepare('DELETE FROM push_devices WHERE id=?').run(d.id);return {ok:true};}
 function add(kind,record,event,owner='',assignment='',id=randomUUID()){
  if(!enabled||!titles[kind]||kind==='test')return;
  const t=clock(),e={id,kind,record_id:record,event_id:event,owner,assignment,created:t};
  if(!db.prepare('INSERT OR IGNORE INTO push_events VALUES(?,?,?,?,?,?,?)').run(id,kind,record,event||'',owner||'',assignment||'',t).changes)return;
  const put=db.prepare("INSERT OR IGNORE INTO push_delivery VALUES(?,?,'queued',0,?)");
  for(const d of db.prepare('SELECT d.* FROM push_devices d JOIN sessions s ON s.token=d.session_hash AND s.user_id=d.user_id WHERE s.expires>?').all(t))if(eligible(d.user_id,e))put.run(d.id,id,t);
 }
 function test(u,session,endpoint){assertEnabled();const d=sessionDevice(u,session,endpoint);if(!d)fail(409,'Enable notifications on this device first');const t=clock();if(d.last_test&&t-d.last_test<15000)fail(429,'Wait 15 seconds between test notifications');const id=randomUUID();db.prepare('UPDATE push_devices SET last_test=? WHERE id=?').run(t,d.id);db.prepare('INSERT INTO push_events VALUES(?,?,?,?,?,?,?)').run(id,'test','','',u.id,'',t);db.prepare("INSERT INTO push_delivery VALUES(?,?,'queued',0,?)").run(d.id,id,t);return {queued:true};}
 function history(u){if(!enabled)return [];return db.prepare("SELECT * FROM push_events WHERE kind<>'test' AND created>? ORDER BY created DESC LIMIT 500").all(clock()-30*24*hour).filter(e=>eligible(u.id,e)).slice(0,200).map(e=>({id:e.kind==='task'&&u.id===e.owner?'assigned:'+e.record_id+':'+e.owner+':'+e.assignment:e.kind==='lead'&&u.id===e.owner?'assigned:contacts:'+e.record_id+':'+e.owner+':'+e.assignment:e.kind==='taskreminder'?'task:'+e.record_id+':'+e.assignment+':'+e.owner:e.kind==='meetingassignment'&&u.id===e.owner?'meeting-assigned:'+e.record_id+':'+e.owner+':'+e.assignment:e.kind==='meeting'?'meeting:'+e.record_id+':'+e.assignment:'push:'+e.id,title:titles[e.kind],detail:describe(e),created:new Date(e.created).toISOString(),priority:0,...(['task','taskreminder','reply'].includes(e.kind)?{taskId:e.record_id}:['meeting','meetingassignment'].includes(e.kind)?{meetingId:e.record_id}:e.kind==='deal'?{dealId:e.record_id}:['website','registration','lead'].includes(e.kind)?{contactId:e.record_id}:e.kind==='payment'?{contactId:e.record_id}:{})}));}
 function open(u,id){const e=db.prepare('SELECT * FROM push_events WHERE id=?').get(id);if(!e||e.kind==='test'||!eligible(u.id,e))return {};return {eventId:e.event_id,kind:e.kind,recordId:e.record_id};}
 let busy=false;
 const pending=()=>enabled&&!!db.prepare("SELECT 1 FROM push_delivery WHERE (state='queued' OR state='sending') AND next_at<=? LIMIT 1").get(clock());
 async function dispatch(){if(!enabled||busy)return;busy=true;try{
  const t=clock();db.prepare('DELETE FROM push_events WHERE created<?').run(t-30*24*hour);db.prepare("DELETE FROM push_delivery WHERE event_id IN (SELECT id FROM push_events WHERE created<?)").run(t-24*hour);
  const rows=db.prepare(`SELECT d.id AS device_id,d.user_id,d.subscription,d.session_hash,e.*,q.attempts FROM push_delivery q JOIN push_devices d ON d.id=q.device_id JOIN push_events e ON e.id=q.event_id JOIN sessions s ON s.token=d.session_hash AND s.user_id=d.user_id WHERE q.state IN ('queued','sending') AND q.next_at<=? AND s.expires>? AND e.created>? ORDER BY q.next_at LIMIT 5`).all(t,t,t-24*hour);
  await Promise.all(rows.map(async r=>{
   const del=()=>db.prepare('DELETE FROM push_delivery WHERE device_id=? AND event_id=?').run(r.device_id,r.id);
   if(r.attempts>=3||!(eligible(r.user_id,r))){del();return;}
   if(!db.prepare("UPDATE push_delivery SET state='sending',attempts=attempts+1,next_at=? WHERE device_id=? AND event_id=? AND state IN ('queued','sending') AND next_at<=?").run(t+60000,r.device_id,r.id,t).changes)return;
   try{const sub=validateSubscription(JSON.parse(r.subscription));const payload=JSON.stringify({id:r.id,test:r.kind==='test'});const k=keys();const send=transport|| (async(...args)=>(await import('web-push')).default.sendNotification(...args));await send(sub,payload,{TTL:3600,urgency:'high',topic:hash(r.id).slice(0,32),timeout:4000,vapidDetails:{subject,publicKey:k.public_key,privateKey:k.private_key}});db.prepare("UPDATE push_delivery SET state='sent',next_at=0 WHERE device_id=? AND event_id=?").run(r.device_id,r.id);}
   catch(e){if([404,410].includes(e.statusCode)){db.prepare('DELETE FROM push_devices WHERE id=?').run(r.device_id);}else if(r.attempts>=2||e.statusCode>=400&&e.statusCode<500&&e.statusCode!==429){del();}else db.prepare("UPDATE push_delivery SET state='queued',next_at=? WHERE device_id=? AND event_id=?").run(clock()+30000*(r.attempts+1),r.device_id,r.id);}
  }));
 }finally{busy=false;}}
 return {status,subscribe,unsubscribe,test,add,history,open,pending,dispatch};
}
