import {DatabaseSync} from 'node:sqlite';
import {test} from 'node:test';
import assert from 'node:assert/strict';
import QRCode from 'qrcode';
import {installAttendeeContactQr} from './attendee-contact-qr.mjs';

function harness(){
 const db=new DatabaseSync(':memory:');
 db.exec('PRAGMA foreign_keys=ON; CREATE TABLE records(id TEXT PRIMARY KEY,kind TEXT NOT NULL,data TEXT NOT NULL,created TEXT NOT NULL,updated TEXT NOT NULL);');
 const stamp='2026-12-11T05:00:00.000Z',now=()=>stamp;
 const put=(id,kind,data)=>db.prepare('INSERT INTO records VALUES(?,?,?,?,?)').run(id,kind,JSON.stringify(data),stamp,stamp);
 put('event-riyadh','events',{name:'FutureTech Expo Riyadh 2027',city:'Riyadh',country:'Saudi Arabia',start:'2027-02-01'});
 put('contact-1','contacts',{name:'Aisha Khan',email:'aisha@example.com',phone:'+966 55 123 4567',company:'Example Technologies',title:'Chief Technology Officer',linkedin:'https://www.linkedin.com/in/aisha-khan',country:'Saudi Arabia'});
 put('reg-1','registrations',{name:'Aisha Khan',email:'',phone:'',company:'',eventId:'event-riyadh',contactId:'contact-1',category:'Speaker',status:'Confirmed'});
 put('reg-2','registrations',{name:'Bilal Ahmed',email:'bilal@example.com',phone:'+966 50 111 2222',company:'Bilal Systems',eventId:'event-riyadh',category:'Delegate',status:'Checked in'});
 put('reg-pending','registrations',{name:'Pending Guest',email:'pending@example.com',eventId:'event-riyadh',category:'Delegate',status:'Pending'});
 const get=(kind,id)=>{const row=db.prepare('SELECT * FROM records WHERE kind=? AND id=?').get(kind,id);return row?{id:row.id,...JSON.parse(row.data)}:null;};
 const list=kind=>db.prepare('SELECT * FROM records WHERE kind=?').all(kind).map(row=>({id:row.id,...JSON.parse(row.data)}));
 const manager=user=>['Admin','CEO'].includes(user.role);
 const atomic=fn=>{db.exec('BEGIN IMMEDIATE');try{const result=fn();db.exec('COMMIT');return result;}catch(error){db.exec('ROLLBACK');throw error;}};
 const options=[],payloads=[];
 const qr={toBuffer:async(payload,opts)=>{payloads.push(payload);options.push(opts);return QRCode.toBuffer(payload,opts);}};
 const service=installAttendeeContactQr(db,{get,list,manager,atomic,now,qr,brandAllowed:(eventId,brand)=>brand==='fte',brandName:()=> 'FutureTech Expo'});
 return {db,service,get,list,options,payloads};
}
const admin={id:'admin-1',name:'Admin',role:'Admin'};
const member={id:'member-1',name:'Member',role:'Member'};

test('individual contact QR is a valid transparent PNG with an opaque HTTPS contact link',async()=>{
 const h=harness();try{
  const result=await h.service.png(admin,'reg-1','fte','https://crm.example.com');
  assert.equal(result.buffer.subarray(0,8).toString('hex'),'89504e470d0a1a0a');
  assert.match(result.filename,/Aisha_Khan-reg1\.png$/);
  assert.match(result.url,/^https:\/\/crm\.example\.com\/contact-card\?token=/);
  assert.doesNotMatch(result.url,/Aisha|aisha@example\.com|966|Example/);
  assert.equal(h.options[0].color.dark,'#000000FF');
  assert.equal(h.options[0].color.light,'#00000000');
  assert.equal(h.options[0].errorCorrectionLevel,'Q');
  assert.equal(h.options[0].width,1000);
  const encoded=QRCode.create(result.url,{errorCorrectionLevel:'Q'});
  assert.ok(encoded.modules.size>=21);
  const token=new URL(result.url).searchParams.get('token');
  assert.equal(h.service.publicLookup(token).contact.name,'Aisha Khan');
  assert.equal(h.service.publicLookup(token).contact.email,'aisha@example.com');
  assert.equal(h.service.publicLookup(token).contact.phone,'+966 55 123 4567');
 }finally{h.db.close();}
});

test('vCard includes linked CRM details and imports with correct vCard 3.0 fields',async()=>{
 const h=harness();try{
  const qr=await h.service.png(admin,'reg-1','fte','https://crm.example.com');
  const token=new URL(qr.url).searchParams.get('token');
  const card=h.service.vcardForToken(token);
  assert.equal(card.filename,'Aisha_Khan.vcf');
  assert.match(card.body,/BEGIN:VCARD\r\nVERSION:3\.0/);
  assert.match(card.body,/FN:Aisha Khan/);
  assert.match(card.body,/ORG:Example Technologies/);
  assert.match(card.body,/TITLE:Chief Technology Officer/);
  assert.match(card.body,/TEL;TYPE=CELL,VOICE:\+966 55 123 4567/);
  assert.match(card.body,/EMAIL;TYPE=INTERNET:aisha@example\.com/);
  assert.match(card.body,/URL:https:\/\/www\.linkedin\.com\/in\/aisha-khan/);
  assert.match(card.body,/END:VCARD\r\n$/);
 }finally{h.db.close();}
});

test('vCard escapes commas, semicolons and line breaks in attendee fields',async()=>{
 const h=harness();try{
  const contact=h.get('contacts','contact-1');
  const updated={...contact,company:'Example, Inc.; North\nTower'};
  h.db.prepare("UPDATE records SET data=? WHERE id='contact-1'").run(JSON.stringify(updated));
  const png=await h.service.png(admin,'reg-1','fte','https://crm.example.com');
  const card=h.service.vcardForToken(new URL(png.url).searchParams.get('token'));
  assert.match(card.body,/ORG:Example\\, Inc\\.\\; North\\nTower/);
 }finally{h.db.close();}
});

test('bulk ZIP contains individually named transparent PNG files and a valid stored ZIP index',async()=>{
 const h=harness();try{
  const result=await h.service.zip(admin,'event-riyadh','All','fte','https://crm.example.com');
  assert.equal(result.count,2);
  assert.match(result.filename,/FutureTech_Expo_Riyadh_2027-Contact-QRs\.zip/);
  const zip=result.buffer;
  assert.equal(zip.readUInt32LE(0),0x04034b50);
  const firstNameLength=zip.readUInt16LE(26),firstDataLength=zip.readUInt32LE(22);
  const firstName=zip.subarray(30,30+firstNameLength).toString('utf8');
  assert.match(firstName,/Contact-QRs\/Aisha_Khan-reg1\.png/);
  const secondOffset=30+firstNameLength+firstDataLength;
  assert.equal(zip.readUInt32LE(secondOffset),0x04034b50);
  assert.match(zip.toString('utf8'),/Bilal_Ahmed-reg2\.png/);
  assert.equal(zip.readUInt32LE(zip.length-22),0x06054b50);
  assert.equal(zip.readUInt16LE(zip.length-22+10),2);
 }finally{h.db.close();}
});

test('bulk QR export is event/category scoped, stable across downloads, and excludes pending registrations',async()=>{
 const h=harness();try{
  const first=await h.service.zip(admin,'event-riyadh','Speaker','fte','https://crm.example.com');
  const second=await h.service.zip(admin,'event-riyadh','Speaker','fte','https://crm.example.com');
  assert.equal(first.count,1);assert.equal(second.count,1);
  assert.equal(h.payloads[0],h.payloads[1]);
  assert.throws(()=>h.service.publicLookup('00000000-0000-4000-8000-000000000000'),e=>e.status===404);
  assert.throws(()=>h.service.publicLookup('bad-token'),e=>e.status===404);
  await assert.rejects(h.service.zip(admin,'event-riyadh','Other','fte','https://crm.example.com'),e=>e.status===400);
  await assert.rejects(h.service.png(admin,'reg-pending','fte','https://crm.example.com'),e=>e.status===409);
 }finally{h.db.close();}
});

test('public lookup rejects inactive registrations and enforces manager and brand scope',async()=>{
 const h=harness();try{
  const first=await h.service.png(admin,'reg-1','fte','https://crm.example.com');
  const token=new URL(first.url).searchParams.get('token');
  assert.equal(h.service.publicLookup(token).valid,true);
  assert.throws(()=>h.service.publicLookup('00000000-0000-4000-8000-000000000000'),e=>e.status===404);
  await assert.rejects(h.service.png(member,'reg-1','fte','https://crm.example.com'),e=>e.status===403);
  await assert.rejects(h.service.png(admin,'reg-1','other','https://crm.example.com'),e=>e.status===404);
  const changed={...h.get('registrations','reg-1'),status:'Cancelled'};
  h.db.prepare("UPDATE records SET data=? WHERE id='reg-1'").run(JSON.stringify(changed));
  assert.throws(()=>h.service.publicLookup(token),e=>e.status===404);
 }finally{h.db.close();}
});

test('public contact page and vCard endpoints are mounted without CRM authentication',async()=>{
 const fs=await import('node:fs');
 const server=fs.readFileSync('server.mjs','utf8');
 const html=fs.readFileSync('public/contact-card.html','utf8');
 const js=fs.readFileSync('public/contact-card.js','utf8');
 const publicRoute=server.indexOf("path==='/api/attendee-contact-qr/public'");
 const vcardRoute=server.indexOf("path==='/api/attendee-contact-qr/vcard'");
 const authRoute=server.indexOf("const u=session(req);if(!u)fail(401,'Sign in required');");
 assert.ok(publicRoute>=0&&authRoute>publicRoute);
 assert.ok(vcardRoute>publicRoute&&authRoute>vcardRoute);
 assert.match(server,/attendee-contact-qr\.mjs/);
 assert.match(server,/contact-card\.html/);
 assert.ok(html.includes('Save contact to phone'));
 assert.ok(js.includes('/api/attendee-contact-qr/public'));
});
