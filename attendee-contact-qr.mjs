import {randomUUID} from 'node:crypto';

const ACTIVE=new Set(['Confirmed','Checked in']);
const CATEGORIES=new Set(['Delegate','Speaker','Exhibitor','VIP','Media','Other']);
const fail=(status,message)=>{const error=new Error(message);error.status=status;throw error;};
const clean=(value,max=240)=>String(value??'').replace(/\r\n?/g,'\n').replace(/[\u0000-\u0008\u000b\u000c\u000e-\u001f\u007f]/g,'').trim().slice(0,max);
const escapeVCard=value=>clean(value,500).replace(/\\/g,'\\\\').replace(/\n/g,'\\n').replace(/,/g,'\\,').replace(/;/g,'\\;');
const foldLine=line=>{
 let output='',part='',bytes=0;
 for(const character of line){
  const size=Buffer.byteLength(character,'utf8');
  if(bytes+size>74){output+=part+'\r\n ';part=character;bytes=size;}
  else{part+=character;bytes+=size;}
 }
 return output+part;
};
const filenamePart=value=>{
 const name=clean(value,120).normalize('NFKD').replace(/\p{M}/gu,'').replace(/[^\p{L}\p{N}._-]+/gu,'_').replace(/_+/g,'_').replace(/^[._-]+|[._-]+$/g,'').slice(0,70);
 return name||'Attendee';
};
const recordSuffix=id=>String(id||'').replace(/[^a-z0-9]/gi,'').slice(-8).toLowerCase()||'attendee';
const validToken=value=>typeof value==='string'&&/^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i.test(value);
const PNG_SIGNATURE=Buffer.from([137,80,78,71,13,10,26,10]);

function crc32(buffer){
 let crc=0xffffffff;
 for(const byte of buffer){
  crc^=byte;
  for(let bit=0;bit<8;bit++)crc=(crc>>>1)^((crc&1)?0xedb88320:0);
 }
 return (crc^0xffffffff)>>>0;
}
function zipStored(entries){
 const local=[],central=[];let offset=0;
 for(const entry of entries){
  const name=Buffer.from(entry.name,'utf8'),data=Buffer.from(entry.data),crc=crc32(data);
  const localHeader=Buffer.alloc(30);
  localHeader.writeUInt32LE(0x04034b50,0);localHeader.writeUInt16LE(20,4);localHeader.writeUInt16LE(0x0800,6);
  localHeader.writeUInt16LE(0,8);localHeader.writeUInt16LE(0,10);localHeader.writeUInt16LE(0x21,12);
  localHeader.writeUInt32LE(crc,14);localHeader.writeUInt32LE(data.length,18);localHeader.writeUInt32LE(data.length,22);
  localHeader.writeUInt16LE(name.length,26);localHeader.writeUInt16LE(0,28);
  const localRecord=Buffer.concat([localHeader,name,data]);local.push(localRecord);

  const centralHeader=Buffer.alloc(46);
  centralHeader.writeUInt32LE(0x02014b50,0);centralHeader.writeUInt16LE(20,4);centralHeader.writeUInt16LE(20,6);
  centralHeader.writeUInt16LE(0x0800,8);centralHeader.writeUInt16LE(0,10);centralHeader.writeUInt16LE(0,12);
  centralHeader.writeUInt16LE(0x21,14);centralHeader.writeUInt32LE(crc,16);
  centralHeader.writeUInt32LE(data.length,20);centralHeader.writeUInt32LE(data.length,24);
  centralHeader.writeUInt16LE(name.length,28);centralHeader.writeUInt16LE(0,30);centralHeader.writeUInt16LE(0,32);
  centralHeader.writeUInt16LE(0,34);centralHeader.writeUInt16LE(0,36);centralHeader.writeUInt32LE(0,38);
  centralHeader.writeUInt32LE(offset,42);
  central.push(Buffer.concat([centralHeader,name]));offset+=localRecord.length;
 }
 const centralSize=central.reduce((sum,item)=>sum+item.length,0),centralOffset=offset;
 const end=Buffer.alloc(22);end.writeUInt32LE(0x06054b50,0);end.writeUInt16LE(0,4);end.writeUInt16LE(0,6);
 end.writeUInt16LE(entries.length,8);end.writeUInt16LE(entries.length,10);end.writeUInt32LE(centralSize,12);
 end.writeUInt32LE(centralOffset,16);end.writeUInt16LE(0,20);
 return Buffer.concat([...local,...central,end]);
}

export function installAttendeeContactQr(db,{get,list,manager,atomic,now,qr,brandAllowed=()=>true,brandName=()=>''}){
 if(!db||typeof qr?.toBuffer!=='function')throw new TypeError('PNG QR code generator is required');
 if(typeof atomic!=='function'||typeof manager!=='function')throw new TypeError('CRM access helpers are required');
 db.exec('CREATE TABLE IF NOT EXISTS attendee_contact_qrs(token TEXT PRIMARY KEY,registration_id TEXT NOT NULL UNIQUE REFERENCES records(id) ON DELETE CASCADE,event_id TEXT NOT NULL REFERENCES records(id) ON DELETE CASCADE,brand_id TEXT NOT NULL,created_at TEXT NOT NULL,created_by TEXT NOT NULL); CREATE INDEX IF NOT EXISTS attendee_contact_qr_event ON attendee_contact_qrs(event_id,brand_id);');

 function requireManager(user){if(!manager(user))fail(403,'Only Admin or CEO can generate attendee contact QR codes');}
 function registrationContext(user,registrationId,brandId){
  requireManager(user);
  if(typeof registrationId!=='string'||!registrationId.trim()||registrationId.length>200)fail(400,'Select an attendee');
  const registration=get('registrations',registrationId);
  if(!registration)fail(404,'Registration not found');
  const event=get('events',registration.eventId);
  if(!event||!brandAllowed(event.id,brandId))fail(404,'Registration not found in the selected event workspace');
  if(!ACTIVE.has(registration.status))fail(409,'Only confirmed or checked-in attendees can have contact QR codes');
  const linked=registration.contactId?get('contacts',registration.contactId):null;
  return {registration,event,linked,brandId:String(brandId||'fte')};
 }
 function contactDetails(registration,event,linked){
  const choose=(primary,secondary,max)=>clean(primary||secondary||'',max);
  return {
   name:choose(registration.name,linked?.name,120)||'Attendee',
   company:choose(registration.company,linked?.company,160),
   title:choose(registration.title,linked?.title,120),
   phone:choose(registration.phone,linked?.phone,80),
   email:choose(registration.email,linked?.email,180),
   linkedin:choose(registration.linkedin,linked?.linkedin,300),
   country:choose(registration.country,linked?.country,100),
   category:clean(registration.category||'Delegate',40),
   eventName:clean(event.name||'FutureTech Expo',180)
  };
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
 function getOrCreateToken(registration,event,brandId,user){
  const old=db.prepare('SELECT token,event_id,brand_id FROM attendee_contact_qrs WHERE registration_id=?').get(registration.id);
  if(old&&old.event_id===event.id&&old.brand_id===brandId)return old.token;
  const token=randomUUID(),stamp=now();
  db.prepare('INSERT INTO attendee_contact_qrs(token,registration_id,event_id,brand_id,created_at,created_by) VALUES(?,?,?,?,?,?) ON CONFLICT(registration_id) DO UPDATE SET token=excluded.token,event_id=excluded.event_id,brand_id=excluded.brand_id,created_at=excluded.created_at,created_by=excluded.created_by')
   .run(token,registration.id,event.id,brandId,stamp,user.id);
  return token;
 }
 function contactUrl(token,baseUrl){
  let origin;
  try{const parsed=new URL(baseUrl);if(!['https:','http:'].includes(parsed.protocol)||parsed.username||parsed.password)throw Error();origin=parsed.origin;}
  catch{fail(400,'Invalid CRM address for contact QR generation');}
  const url=new URL('/contact-card',origin);url.searchParams.set('token',token);return url.toString();
 }
 function pngOptions(){
  return {type:'png',errorCorrectionLevel:'Q',margin:4,width:1000,color:{dark:'#000000FF',light:'#00000000'}};
 }
 async function generatePng(url){
  const buffer=Buffer.from(await qr.toBuffer(url,pngOptions()));
  if(buffer.length<32||!buffer.subarray(0,8).equals(PNG_SIGNATURE))fail(500,'QR generator did not return a valid PNG image');
  return buffer;
 }
 async function png(user,registrationId,brandId,baseUrl){
  const context=registrationContext(user,registrationId,brandId);
  const token=atomic(()=>getOrCreateToken(context.registration,context.event,context.brandId,user));
  const url=contactUrl(token,baseUrl),buffer=await generatePng(url);
  return {buffer,filename:filenamePart(context.registration.name)+'-'+recordSuffix(context.registration.id)+'.png',attendee:contactDetails(context.registration,context.event,context.linked),url};
 }
 function publicContext(token){
  if(!validToken(token))fail(404,'Contact card not found');
  const row=db.prepare('SELECT * FROM attendee_contact_qrs WHERE token=?').get(token);
  if(!row)fail(404,'Contact card not found');
  const registration=get('registrations',row.registration_id),event=get('events',row.event_id);
  if(!registration||!event||registration.eventId!==event.id||!ACTIVE.has(registration.status)||!brandAllowed(event.id,row.brand_id))fail(404,'Contact card is no longer available');
  const linked=registration.contactId?get('contacts',registration.contactId):null;
  const contact=contactDetails(registration,event,linked);
  return {contact,event:{name:clean(event.name||'FutureTech Expo',180),city:clean(event.city,100),country:clean(event.country,100),start:clean(event.start,24),theme:publicTheme(event,row.brand_id)},token};
 }
 function publicLookup(token){
  const data=publicContext(token);
  return {valid:true,contact:data.contact,event:data.event,vcardUrl:'/api/attendee-contact-qr/vcard?token='+encodeURIComponent(token)};
 }
 function vcardForToken(token){
  const {contact,event}=publicContext(token);
  const parts=contact.name.trim().split(/\s+/),family=parts.length>1?parts.pop():'',given=parts.join(' ');
  const lines=['BEGIN:VCARD','VERSION:3.0','N:'+escapeVCard(family)+';'+escapeVCard(given)+';;;','FN:'+escapeVCard(contact.name)];
  if(contact.company)lines.push('ORG:'+escapeVCard(contact.company));
  if(contact.title)lines.push('TITLE:'+escapeVCard(contact.title));
  if(contact.phone)lines.push('TEL;TYPE=CELL,VOICE:'+escapeVCard(contact.phone));
  if(contact.email)lines.push('EMAIL;TYPE=INTERNET:'+escapeVCard(contact.email));
  if(/^https?:\/\//i.test(contact.linkedin))lines.push('URL:'+escapeVCard(contact.linkedin));
  if(contact.country)lines.push('ADR;TYPE=WORK:;;;;;'+escapeVCard(contact.country)+';');
  lines.push('NOTE:'+escapeVCard('FutureTech Expo attendee · '+event.name),'END:VCARD');
  return {body:lines.map(foldLine).join('\r\n')+'\r\n',filename:filenamePart(contact.name)+'.vcf',contact};
 }
 async function zip(user,eventId,category,brandId,baseUrl){
  requireManager(user);
  if(typeof eventId!=='string'||!eventId.trim()||eventId.length>200)fail(400,'Choose an event before downloading attendee QR codes');
  const event=get('events',eventId);
  if(!event||!brandAllowed(event.id,brandId))fail(404,'Event not found in the selected workspace');
  const selectedCategory=category||'All';
  if(selectedCategory!=='All'&&!CATEGORIES.has(selectedCategory))fail(400,'Invalid attendee category');
  const registrations=list('registrations').filter(r=>r.eventId===eventId&&ACTIVE.has(r.status)&&(selectedCategory==='All'||r.category===selectedCategory));
  if(!registrations.length)fail(409,'No confirmed or checked-in attendees match this event and category');
  if(registrations.length>5000)fail(413,'This ZIP would contain more than 5,000 QR codes. Download one attendee category at a time.');
  const brand=String(brandId||'fte');
  const prepared=atomic(()=>registrations.map(registration=>({registration,token:getOrCreateToken(registration,event,brand,user)})));
  const entries=[];
  for(let start=0;start<prepared.length;start+=8){
   const batch=await Promise.all(prepared.slice(start,start+8).map(async item=>{
    const url=contactUrl(item.token,baseUrl),buffer=await generatePng(url);
    const name=filenamePart(item.registration.name)+'-'+recordSuffix(item.registration.id)+'.png';
    return {name:'Contact-QRs/'+name,data:buffer};
   }));
   entries.push(...batch);
  }
  const buffer=zipStored(entries);
  return {buffer,filename:filenamePart(event.name)+'-Contact-QRs.zip',count:entries.length};
 }
 function exportData(){return db.prepare('SELECT token,registration_id,event_id,brand_id,created_at,created_by FROM attendee_contact_qrs ORDER BY created_at').all();}
 return {png,zip,publicLookup,vcardForToken,exportData};
}