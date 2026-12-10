import {randomUUID} from 'node:crypto';

const UUID=/^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;
const CATEGORIES=new Set(['Delegate','Speaker','Exhibitor','VIP','Media','Other']);
const fail=(status,message)=>{const e=new Error(message);e.status=status;throw e;};
const text=(value,max=200)=>typeof value==='string'&&value.length<=max&&!/[\x00-\x1f\x7f]/.test(value);

export function installAttendeeBadges(db,{get,list,recordsFor,manager,memberPermission,save,atomic,log,now,qr,brandAllowed=()=>true,brandName=()=>''}){
 if(!db||typeof qr?.toDataURL!=='function')throw new TypeError('QR code generator is required');
 db.exec(`
 CREATE TABLE IF NOT EXISTS attendee_badge_batches(
  id TEXT PRIMARY KEY,event_id TEXT NOT NULL REFERENCES records(id) ON DELETE CASCADE,
  category TEXT NOT NULL,created_by TEXT NOT NULL,created_at TEXT NOT NULL,badge_count INTEGER NOT NULL DEFAULT 0
 );
 CREATE TABLE IF NOT EXISTS attendee_badges(
  id TEXT PRIMARY KEY,registration_id TEXT NOT NULL REFERENCES records(id) ON DELETE CASCADE,
  event_id TEXT NOT NULL REFERENCES records(id) ON DELETE CASCADE,
  batch_id TEXT NOT NULL REFERENCES attendee_badge_batches(id) ON DELETE CASCADE,
  status TEXT NOT NULL CHECK(status IN ('Issued','Checked in','Revoked')),
  created_at TEXT NOT NULL,checked_in_at TEXT NOT NULL DEFAULT '',checked_in_by TEXT NOT NULL DEFAULT '',
  revoked_at TEXT NOT NULL DEFAULT '',revoked_by TEXT NOT NULL DEFAULT ''
 );
 CREATE UNIQUE INDEX IF NOT EXISTS attendee_one_active_badge ON attendee_badges(registration_id) WHERE status IN ('Issued','Checked in');
 CREATE INDEX IF NOT EXISTS attendee_badge_event ON attendee_badges(event_id,status,created_at);
 CREATE INDEX IF NOT EXISTS attendee_badge_batch ON attendee_badges(batch_id,created_at);
 `);

 const badgeRow=id=>db.prepare('SELECT * FROM attendee_badges WHERE id=?').get(id)||null;
 const activeFor=registrationId=>db.prepare("SELECT * FROM attendee_badges WHERE registration_id=? AND status IN ('Issued','Checked in') ORDER BY created_at DESC LIMIT 1").get(registrationId)||null;
 const latestFor=registrationId=>db.prepare('SELECT * FROM attendee_badges WHERE registration_id=? ORDER BY created_at DESC LIMIT 1').get(registrationId)||null;
 const badgeView=b=>b?({id:b.id,batchId:b.batch_id,status:b.status,createdAt:b.created_at,checkedInAt:b.checked_in_at||'',checkedInBy:b.checked_in_by||'',revokedAt:b.revoked_at||''}):null;
 const attendeeView=r=>({id:r.id,name:r.name,company:r.company||'',category:r.category||'Delegate',status:r.status||'Pending'});

 function requireEvent(user,eventId,brandId){
  if(!text(eventId,100)||!eventId)fail(400,'Select an event');
  const event=get('events',eventId);if(!event)fail(404,'Event not found');
  if(!brandAllowed(eventId,brandId))fail(404,'Event not found in the selected workspace');
  if(!manager(user)){
   if(user.role!=='Member')fail(403,'Registration access required');
   memberPermission(user,'registrations');
   const visible=recordsFor(user)||{};
   const hasEvent=(visible.events||[]).some(x=>x.id===eventId);
   const hasRegistration=(visible.registrations||[]).some(x=>x.eventId===eventId);
   if(!hasEvent&&!hasRegistration)fail(404,'Event is not assigned to your workspace');
  }
  return event;
 }
 function requireRegistration(user,registration,brandId){
  if(!registration)fail(404,'Registration not found');
  requireEvent(user,registration.eventId,brandId);
  if(!manager(user)){
   const visible=(recordsFor(user)||{}).registrations||[];
   if(!visible.some(x=>x.id===registration.id))fail(404,'Registration not found or not assigned to you');
  }
 }
 function requireBadge(user,id,brandId){
  if(!UUID.test(String(id||'')))fail(400,'Invalid badge code');
  const b=badgeRow(id);if(!b)fail(404,'Badge not found');
  const registration=get('registrations',b.registration_id);if(!registration)fail(404,'Registration not found');
  requireRegistration(user,registration,brandId);
  return {badge:b,registration,event:get('events',b.event_id)};
 }
 function exportData(){return {batches:db.prepare('SELECT * FROM attendee_badge_batches ORDER BY created_at').all(),badges:db.prepare('SELECT * FROM attendee_badges ORDER BY created_at').all()};}

 function overview(user,eventId,brandId){
  const event=requireEvent(user,eventId,brandId);
  const visible=manager(user)?list('registrations'):(recordsFor(user)?.registrations||[]);
  const regs=visible.filter(r=>r.eventId===eventId);
  const rows=regs.map(r=>({ ...attendeeView(r),badge:badgeView(activeFor(r.id)||latestFor(r.id)) }));
  const batches=manager(user)?db.prepare('SELECT id,event_id,category,created_by,created_at,badge_count FROM attendee_badge_batches WHERE event_id=? ORDER BY created_at DESC LIMIT 100').all(eventId).map(b=>({id:b.id,eventId:b.event_id,category:b.category,createdBy:b.created_by,createdAt:b.created_at,count:b.badge_count})):[];
  const confirmed=rows.filter(r=>r.status==='Confirmed').length;
  const checkedIn=rows.filter(r=>r.status==='Checked in'||r.badge?.status==='Checked in').length;
  const issued=rows.filter(r=>r.badge?.status==='Issued').length;
  const eligible=rows.filter(r=>['Confirmed','Checked in'].includes(r.status)&&!r.badge?.status?.match(/^(Issued|Checked in)$/)).length;
  return {event:{id:event.id,name:event.name,city:event.city||'',country:event.country||'',start:event.start||'',end:event.end||''},registrations:rows,batches,summary:{total:rows.length,confirmed,checkedIn,issued,eligible}};
 }

 function issue(user,input,brandId){
  if(!manager(user))fail(403,'Only Admin or CEO can generate attendee badge batches');
  const eventId=String(input?.eventId||'');const event=requireEvent(user,eventId,brandId);
  const category=input?.category||'All';if(category!=='All'&&!CATEGORIES.has(category))fail(400,'Invalid attendee category');
  const requested=input?.registrationIds??[];if(!Array.isArray(requested)||requested.length>1000||requested.some(x=>!text(x,100)||!x)||new Set(requested).size!==requested.length)fail(400,'Select up to 1,000 unique registrations');
  return atomic(()=>{
   let candidates=list('registrations').filter(r=>r.eventId===eventId&&['Confirmed','Checked in'].includes(r.status)&&(category==='All'||r.category===category));
   if(requested.length){const byId=new Map(candidates.map(r=>[r.id,r]));if(requested.some(id=>!byId.has(id)))fail(409,'Only confirmed or checked-in attendees for this event can receive contact QR codes');candidates=requested.map(id=>byId.get(id));}
   if(candidates.length>1000)fail(400,'Generate up to 1,000 badges per batch');
   const eligible=candidates.filter(r=>!activeFor(r.id));
   const skipped=candidates.length-eligible.length;
   if(!eligible.length)fail(409,'No new contact QR codes to generate. Only confirmed or checked-in attendees without an active QR are eligible.');
   const stamp=now(),batchId=randomUUID();
   db.prepare('INSERT INTO attendee_badge_batches(id,event_id,category,created_by,created_at,badge_count) VALUES(?,?,?,?,?,?)').run(batchId,eventId,category,user.id,stamp,eligible.length);
   const insert=db.prepare("INSERT INTO attendee_badges(id,registration_id,event_id,batch_id,status,created_at) VALUES(?,?,?,?,'Issued',?)");
   const badges=[];
   for(const r of eligible){const id=randomUUID();insert.run(id,r.id,eventId,batchId,stamp);badges.push({id,registrationId:r.id,batchId,attendee:attendeeView(r),status:'Issued',createdAt:stamp});}
   log(user.name,'Generated attendee QR badge batch',`${event.name} · ${eligible.length} badge(s) · ${category}`);
   return {batch:{id:batchId,eventId,category,createdAt:stamp,count:eligible.length},created:eligible.length,skipped,badges};
  });
 }


 function vcardEscape(value){
  return String(value??'').replace(/\\/g,'\\\\').replace(/\r\n|\n|\r/g,'\\n').replace(/,/g,'\\,').replace(/;/g,'\\;');
 }
function vcardName(value){
  const parts=String(value||'Event attendee').trim().split(/\\s+/).filter(Boolean);
  if(parts.length<2)return ';'+vcardEscape(parts[0]||'Event attendee')+';;;';
  const family=parts.pop(),given=parts.join(' ');
  return vcardEscape(family)+';'+vcardEscape(given)+';;;';
 }
  function foldVcardLine(line){
  const parts=[];let current='';
  for(const ch of String(line)){
   if(current&&Buffer.byteLength(current+ch,'utf8')>75){parts.push(current);current=' '+ch;}
   else current+=ch;
  }
  parts.push(current);return parts.join('\r\n');
 }
 async function contactQrImage(user,id,brandId){
  if(!manager(user))fail(403,'Only Admin or CEO can generate attendee contact QR codes');
  const {badge,registration,event}=requireBadge(user,id,brandId);
  if(badge.status==='Revoked')fail(410,'This attendee QR has been revoked');
  if(!['Confirmed','Checked in'].includes(registration.status))fail(409,'Only confirmed attendees can have a contact QR');
  const linked=registration.contactId?get('contacts',registration.contactId):null;
  const linkedAllowed=linked&&(!linked.eventId||brandAllowed(linked.eventId,brandId));
  const profile=linkedAllowed?linked:{};
  const name=registration.name||profile.name||'Event attendee';
  const email=registration.email||profile.email||'';
  const phone=registration.phone||profile.phone||'';
  const company=registration.company||profile.company||'';
  const title=registration.title||profile.title||profile.jobTitle||'';
  const website=profile.website||profile.linkedin||registration.website||'';
  const category=registration.category||'Delegate';
  const lines=[
   'BEGIN:VCARD','VERSION:3.0','PRODID:-//FutureTech Expo//Attendee Contact QR//EN',
   'FN:'+vcardEscape(name),'N:'+vcardName(name),
   ...(company?['ORG:'+vcardEscape(company)]:[]),
   ...(title?['TITLE:'+vcardEscape(title)]:[]),
   ...(phone?['TEL;TYPE=CELL,VOICE:'+vcardEscape(phone)]:[]),
   ...(email?['EMAIL;TYPE=INTERNET:'+vcardEscape(email)]:[]),
   ...(website?['URL:'+vcardEscape(website)]:[]),
   'NOTE:'+vcardEscape('FutureTech Expo · '+event.name+' · '+category),
   'END:VCARD'
  ];
  const payload=lines.map(foldVcardLine).join('\r\n')+'\r\n';
  if(Buffer.byteLength(payload,'utf8')>1400)fail(400,'The attendee contact details are too long for a reliable QR code. Shorten the contact fields and retry.');
  const dataUrl=await qr.toDataURL(payload,{errorCorrectionLevel:'Q',margin:4,width:720});
  return {id:badge.id,format:'vCard 3.0',dataUrl,attendee:attendeeView(registration),status:badge.status};
 }
 async function qrImage(user,id,brandId,baseUrl){
  if(!manager(user))fail(403,'Only Admin or CEO can print attendee badges');
  const {badge,registration,event}=requireBadge(user,id,brandId);
  if(badge.status==='Revoked')fail(410,'This badge has been revoked');
  if(!['Confirmed','Checked in'].includes(registration.status))fail(409,'Only confirmed attendees can have a printable badge');
  let origin;try{const u=new URL(baseUrl);if(!['https:','http:'].includes(u.protocol))throw Error();origin=u.origin;}catch{fail(400,'Invalid CRM address');}
  const url=new URL('/check-in',origin);url.searchParams.set('badge',badge.id);if(brandId)url.searchParams.set('brand',brandId);url.searchParams.set('edition',event.id);
  const dataUrl=await qr.toDataURL(url.toString(),{errorCorrectionLevel:'H',margin:2,width:360});
  const theme=publicTheme(event,brandId);const logo=({riyadh:'/fte-riyadh.png',bengaluru:'/fte-bengaluru.png',dubai:'/fte-dubai.png',growthx:'/gxe-brand.png',custom:'/fte-logo-original.png',default:'/fte-logo-original.png'})[theme];return {id:badge.id,url:url.toString(),dataUrl,attendee:attendeeView(registration),event:{id:event.id,name:event.name,city:event.city||'',country:event.country||'',start:event.start||'',theme,logo},status:badge.status};
 }

 function parseCode(value){
  if(!text(value,2048))fail(400,'Enter a valid QR value');
  let s=value.trim();if(!s)fail(400,'Scan or enter an attendee QR code');
  try{if(/^https?:\/\//i.test(s)){const u=new URL(s);s=u.searchParams.get('badge')||'';}}catch{fail(400,'Invalid attendee QR URL');}
  if(/^FTEBADGE:/i.test(s))s=s.slice(9);
  if(!UUID.test(s))fail(400,'QR code is not a recognised FTE attendee badge');
  return s;
 }

 function publicTheme(event,brandId){
  const brand=String(brandName(brandId)||'').toLowerCase();
  const location=String((event?.city||'')+' '+(event?.name||'')).toLowerCase();
  if(String(brandId||'').toLowerCase()==='gxe'||/growth\s*x/.test(brand)||/growth\s*x/.test(location))return 'growthx';
  if(/\briyadh\b/.test(location))return 'riyadh';
  if(/\b(?:bengaluru|bangalore)\b/.test(location))return 'bengaluru';
  if(/\bdubai\b/.test(location))return 'dubai';
  return brandId&&brandId!=='fte'?'custom':'default';
 }
 function publicLookup(code,brandId='fte',editionId=''){
  const id=parseCode(code),badge=badgeRow(id);
  if(!badge)fail(404,'Badge not found');
  const registration=get('registrations',badge.registration_id),event=get('events',badge.event_id);
  if(!registration||!event||registration.eventId!==event.id)fail(404,'Badge not found');
  const scope=brandId||'fte';
  if(!brandAllowed(event.id,scope)||(editionId&&editionId!==event.id))fail(404,'Badge not found');
  if(badge.status==='Revoked'||registration.status==='Cancelled'||registration.status==='Pending')return {state:'invalid',valid:false,alreadyCheckedIn:false};
  const alreadyCheckedIn=badge.status==='Checked in'||registration.status==='Checked in';
  if(!alreadyCheckedIn&&!(badge.status==='Issued'&&registration.status==='Confirmed'))return {state:'invalid',valid:false,alreadyCheckedIn:false};
  const theme=publicTheme(event,scope);
  const logo=({riyadh:'/fte-riyadh.png',bengaluru:'/fte-bengaluru.png',dubai:'/fte-dubai.png',growthx:'/gxe-brand.png',custom:'/fte-logo-original.png',default:'/fte-logo-original.png'})[theme];
  const prefix=({riyadh:'RIY',bengaluru:'BLR',dubai:'DXB',growthx:'GXE',custom:'FTE',default:'FTE'})[theme]||'FTE';
  return {
   state:alreadyCheckedIn?'checked-in':'valid',
   valid:!alreadyCheckedIn,
   alreadyCheckedIn,
   attendee:{name:String(registration.name||'Attendee').slice(0,120),category:String(registration.category||'Delegate').slice(0,40)},
   event:{name:String(event.name||'FutureTech Expo').slice(0,180),city:String(event.city||'').slice(0,100),country:String(event.country||'').slice(0,100),start:String(event.start||'').slice(0,20),theme,logo},
   reference:prefix+'-'+id.replace(/-/g,'').slice(0,8).toUpperCase()
  };
 }
 function lookup(user,code,brandId){
  const id=parseCode(code),{badge,registration,event}=requireBadge(user,id,brandId);
  const canCheckIn=badge.status==='Issued'&&registration.status==='Confirmed';
  let message='Ready for check-in';if(badge.status==='Revoked')message='Badge has been revoked';else if(registration.status==='Cancelled')message='Registration is cancelled';else if(registration.status==='Pending')message='Registration is not confirmed';else if(registration.status==='Checked in'||badge.status==='Checked in')message='Already checked in';
  return {badge:{id:badge.id,status:badge.status,createdAt:badge.created_at,checkedInAt:badge.checked_in_at||''},attendee:attendeeView(registration),event:{id:event.id,name:event.name,city:event.city||'',country:event.country||'',start:event.start||''},registrationStatus:registration.status,canCheckIn,message};
 }
 function scan(user,code,brandId){
  const id=parseCode(code);
  const before=lookup(user,id,brandId);
  if(before.badge.status==='Revoked')fail(410,'This badge has been revoked');
  if(before.registrationStatus==='Cancelled')fail(409,'This registration has been cancelled');
  if(before.registrationStatus==='Pending')fail(409,'This attendee is not confirmed');
  return atomic(()=>{
   const {badge:current,registration}=requireBadge(user,id,brandId);
   if(registration.status==='Cancelled')fail(409,'This registration has been cancelled');
   if(registration.status==='Pending')fail(409,'This attendee is not confirmed');
   if(current.status==='Revoked')fail(410,'This badge has been revoked');
   if(registration.status==='Checked in'||current.status==='Checked in'){
    if(current.status!=='Checked in')db.prepare("UPDATE attendee_badges SET status='Checked in',checked_in_at=?,checked_in_by=? WHERE id=? AND status='Issued'").run(now(),user.name,id);
    if(registration.status==='Confirmed')save('registrations',{status:'Checked in'},user.name,registration.id,false);
    return {...lookup(user,id,brandId),alreadyCheckedIn:true,message:'This attendee was already checked in'};
   }
   const stamp=now();db.prepare("UPDATE attendee_badges SET status='Checked in',checked_in_at=?,checked_in_by=? WHERE id=? AND status='Issued'").run(stamp,user.name,id);
   save('registrations',{status:'Checked in'},user.name,registration.id,false);
   log(user.name,'Checked in attendee',`${registration.name} · ${eventName(registration.eventId)}`);
   return {...lookup(user,id,brandId),alreadyCheckedIn:false,message:'Attendee checked in successfully'};
  });
 }
 function eventName(id){return get('events',id)?.name||'Event';}
 function revoke(user,id,brandId){
  if(!manager(user))fail(403,'Only Admin or CEO can revoke attendee badges');
  return atomic(()=>{
   const {badge,registration}=requireBadge(user,id,brandId);
   if(badge.status!=='Issued')fail(409,'Only an unused issued badge can be revoked');
   const stamp=now();db.prepare("UPDATE attendee_badges SET status='Revoked',revoked_at=?,revoked_by=? WHERE id=? AND status='Issued'").run(stamp,user.name,id);
   log(user.name,'Revoked attendee badge',`${registration.name} · ${id.slice(0,8).toUpperCase()}`);
   return {ok:true,id,status:'Revoked'};
  });
 }
 return {overview,issue,qrImage,contactQrImage,lookup,publicLookup,scan,revoke,exportData};
}
