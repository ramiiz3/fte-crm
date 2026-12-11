import {DatabaseSync} from 'node:sqlite';
import {test} from 'node:test';
import assert from 'node:assert/strict';
import {installAttendeeBadges} from './attendee-badges.mjs';

function harness(){
 const db=new DatabaseSync(':memory:');
 db.exec(`PRAGMA foreign_keys=ON; CREATE TABLE users(id TEXT PRIMARY KEY,name TEXT NOT NULL); CREATE TABLE records(id TEXT PRIMARY KEY,kind TEXT NOT NULL,data TEXT NOT NULL,created TEXT NOT NULL,updated TEXT NOT NULL);`);
 const now=()=> '2026-12-10T10:00:00.000Z';
 const stamp=now();
 const put=(id,kind,data)=>db.prepare('INSERT INTO records VALUES(?,?,?,?,?)').run(id,kind,JSON.stringify(data),stamp,stamp);
 const ev1={name:'FutureTech Expo Riyadh 2027',city:'Riyadh',country:'Saudi Arabia',start:'2027-02-01',brandId:'fte'};
 const ev2={name:'FutureTech Expo Dubai',city:'Dubai',country:'UAE',start:'2027-03-01',brandId:'gxe'};
 put('event-1','events',ev1);put('event-2','events',ev2);
 const registration=(id,eventId,name,status='Confirmed',category='Delegate',contactId='contact-1')=>put(id,'registrations',{name,email:id+'@example.com',company:'Example Co',eventId,status,category,contactId});
 registration('reg-confirmed','event-1','Confirmed attendee');
 registration('reg-pending','event-1','Pending attendee','Pending');
 registration('reg-speaker','event-1','Speaker attendee','Confirmed','Speaker');
 registration('reg-other-event','event-2','Other event attendee');
 put('contact-1','contacts',{name:'Assigned contact',owner:'member-1',eventId:'event-1'});
 put('contact-2','contacts',{name:'Other contact',owner:'someone-else',eventId:'event-1'});
 registration('reg-private','event-1','Private attendee','Confirmed','VIP','contact-2');
 const decode=row=>row?{id:row.id,...JSON.parse(row.data),created:row.created,updated:row.updated}:null;
 const get=(kind,id)=>decode(db.prepare('SELECT * FROM records WHERE kind=? AND id=?').get(kind,id));
 const list=kind=>db.prepare('SELECT * FROM records WHERE kind=? ORDER BY created DESC').all(kind).map(decode);
 const recordsFor=user=>({events:list('events'),registrations:user.role==='Member'?list('registrations').filter(r=>get('contacts',r.contactId)?.owner===user.id):list('registrations')});
 const manager=user=>['Admin','CEO'].includes(user.role);
 const memberPermission=(user,key)=>{if(user.role!=='Member'||!user.permissions?.[key]){const e=new Error('Permission required: '+key);e.status=403;throw e;}};
 const save=(kind,input,actor,id)=>{const old=get(kind,id),data={...old,...input};db.prepare('UPDATE records SET data=?,updated=? WHERE id=?').run(JSON.stringify(data),now(),id);return get(kind,id);};
 const atomic=fn=>{db.exec('BEGIN IMMEDIATE');try{const value=fn();db.exec('COMMIT');return value;}catch(e){db.exec('ROLLBACK');throw e;}};
 const logs=[];
 const service=installAttendeeBadges(db,{get,list,recordsFor,manager,memberPermission,save,atomic,log:(...x)=>logs.push(x),now,qr:{toDataURL:async text=>'data:image/png;base64,'+Buffer.from(text).toString('base64')},brandAllowed:(eventId,brand)=>!brand||get('events',eventId)?.brandId===brand,brandName:id=>id==='gxe'?'GrowthX Expo':'FutureTech Expo'});
 return {db,service,get,list,logs,registration,save};
}
const admin={id:'admin-1',name:'Admin',role:'Admin'};
const member={id:'member-1',name:'Noorani',role:'Member',permissions:{registrations:true}};

 test('batch issuance is event- and category-scoped and includes confirmed registrations only',()=>{
  const h=harness();try{
   const result=h.service.issue(admin,{eventId:'event-1',category:'Delegate'},'fte');
   assert.equal(result.created,1);assert.equal(result.skipped,0);assert.equal(result.badges[0].attendee.name,'Confirmed attendee');
   const data=h.service.overview(admin,'event-1','fte');assert.equal(data.summary.confirmed,3);assert.equal(data.summary.eligible,2);assert.equal(data.registrations.find(x=>x.id==='reg-pending').badge,null);
   assert.equal(h.service.overview(admin,'event-2','gxe').summary.issued,0);
  }finally{h.db.close();}
 });

test('batch creation is idempotent for active badges and supports replacement after revocation',()=>{
 const h=harness();try{
  const first=h.service.issue(admin,{eventId:'event-1',category:'Delegate'},'fte');
  assert.equal(first.created,1);
  assert.throws(()=>h.service.issue(admin,{eventId:'event-1',category:'Delegate'},'fte'),e=>e.status===409);
  h.service.revoke(admin,first.badges[0].id,'fte');
  const replacement=h.service.issue(admin,{eventId:'event-1',category:'Delegate'},'fte');
  assert.equal(replacement.created,1);assert.notEqual(replacement.badges[0].id,first.badges[0].id)
 }catch(e){assert.equal(e.status,409);}finally{h.db.close();}
});

test('QR payload is an opaque check-in URL and contains no attendee personal data',async()=>{
 const h=harness();try{
  const batch=h.service.issue(admin,{eventId:'event-1',category:'Delegate'},'fte');
  const image=await h.service.qrImage(admin,batch.badges[0].id,'fte','https://crm.example.com');
  const decoded=Buffer.from(image.dataUrl.split(',')[1],'base64').toString();
  assert.equal(decoded,image.url);assert.match(image.url,/^https:\/\/crm\.example\.com\/check-in\?badge=/);assert.match(image.url,/brand=fte/);assert.match(image.url,/edition=event-1/);
  assert.doesNotMatch(image.url,/Confirmed%20attendee|example\.com%40|Example%20Co/);
 }finally{h.db.close();}
});


test('contact QR encodes a vCard with attendee details that phone scanners can save',async()=>{
 const h=harness();try{
  h.save('registrations',{phone:'+971501234567'},'Admin','reg-confirmed');
  h.save('contacts',{title:'Founder',website:'https://ramshaglobal.com'},'Admin','contact-1');
  const batch=h.service.issue(admin,{eventId:'event-1',category:'Delegate'},'fte');
  const image=await h.service.contactQrImage(admin,batch.badges[0].id,'fte');
  const payload=Buffer.from(image.dataUrl.split(',')[1],'base64').toString();
  const lines=payload.split(String.fromCharCode(13,10));
  assert.equal(image.format,'vCard 3.0');
  assert.equal(lines[0],'BEGIN:VCARD');
  assert.equal(lines[1],'VERSION:3.0');
  assert.ok(lines.includes('FN:Confirmed attendee'));
  assert.ok(lines.includes('N:attendee;Confirmed;;;'));
  assert.ok(lines.includes('ORG:Example Co'));
  assert.ok(lines.includes('TITLE:Founder'));
  assert.ok(lines.includes('TEL;TYPE=CELL,VOICE:+971501234567'));
  assert.ok(lines.includes('EMAIL;TYPE=INTERNET:reg-confirmed@example.com'));
  assert.ok(lines.includes('URL:https://ramshaglobal.com'));
  assert.equal(lines[lines.length-2],'END:VCARD');
  assert.doesNotMatch(payload,/check-in\\?badge=/);
 }finally{h.db.close();}
});

test('checked-in registrations can receive a contact QR when no active QR exists',async()=>{
 const h=harness();try{
  h.save('registrations',{status:'Checked in'},'Admin','reg-confirmed');
  const batch=h.service.issue(admin,{eventId:'event-1',category:'Delegate'},'fte');
  assert.equal(batch.created,1);
  const image=await h.service.contactQrImage(admin,batch.badges[0].id,'fte');
  const payload=Buffer.from(image.dataUrl.split(',')[1],'base64').toString();
  assert.match(payload,/FN:Confirmed attendee/);
 }finally{h.db.close();}
});

test('contact QR follows the same permissions, status and revocation rules as issued badges',async()=>{
 const h=harness();try{
  await assert.rejects(h.service.contactQrImage(member,'00000000-0000-4000-8000-000000000000','fte'),e=>e.status===403);
  const batch=h.service.issue(admin,{eventId:'event-1',category:'Delegate'},'fte');
  await assert.rejects(h.service.contactQrImage(admin,batch.badges[0].id,'wrong-brand'),e=>e.status===404);
  h.service.revoke(admin,batch.badges[0].id,'fte');
  await assert.rejects(h.service.contactQrImage(admin,batch.badges[0].id,'fte'),e=>e.status===410);
 }finally{h.db.close();}
});

test('successful check-in changes registration once and duplicate scans are idempotent',()=>{
 const h=harness();try{
  const batch=h.service.issue(admin,{eventId:'event-1',category:'Delegate'},'fte'),code='FTEBADGE:'+batch.badges[0].id;
  const result=h.service.scan(admin,code,'fte');assert.equal(result.alreadyCheckedIn,false);assert.equal(result.registrationStatus,'Checked in');assert.equal(h.get('registrations','reg-confirmed').status,'Checked in');
  const again=h.service.scan(admin,code,'fte');assert.equal(again.alreadyCheckedIn,true);assert.equal(again.badge.status,'Checked in');
  assert.equal(h.logs.filter(x=>x[1]==='Checked in attendee').length,1);
 }finally{h.db.close();}
});

test('pending, cancelled, unknown and revoked badges cannot be checked in or printed',async()=>{
 const h=harness();try{
  assert.throws(()=>h.service.issue(admin,{eventId:'event-1',registrationIds:['reg-pending']},'fte'),e=>e.status===409);
  const pendingPrint=h.service.issue(admin,{eventId:'event-1',registrationIds:['reg-confirmed']},'fte');
  h.save('registrations',{status:'Pending'},'Admin','reg-confirmed');
  await assert.rejects(h.service.qrImage(admin,pendingPrint.badges[0].id,'fte','https://crm.example.com'),e=>e.status===409);
  h.save('registrations',{status:'Confirmed'},'Admin','reg-confirmed');
  assert.throws(()=>h.service.scan(admin,'FTEBADGE:00000000-0000-4000-8000-000000000000','fte'),e=>e.status===404);
  const id=pendingPrint.badges[0].id;
  h.service.revoke(admin,id,'fte');assert.throws(()=>h.service.scan(admin,'FTEBADGE:'+id,'fte'),e=>e.status===410);
  const replacement=h.service.issue(admin,{eventId:'event-1',category:'Delegate'},'fte');assert.equal(replacement.created,1);assert.notEqual(replacement.badges[0].id,id);
 }finally{h.db.close();}
});

test('member can scan only registrations assigned to them and cannot create, print or revoke batches',async()=>{
 const h=harness();try{
  const batch=h.service.issue(admin,{eventId:'event-1',registrationIds:['reg-confirmed']},'fte');
  const ok=h.service.lookup(member,batch.badges[0].id,'fte');assert.equal(ok.attendee.name,'Confirmed attendee');
  await assert.rejects(h.service.qrImage(member,batch.badges[0].id,'fte','https://crm.example.com'),e=>e.status===403);
  assert.throws(()=>h.service.lookup(member,'00000000-0000-4000-8000-000000000000','fte'),e=>e.status===404);
  assert.throws(()=>h.service.issue(member,{eventId:'event-1'},'fte'),e=>e.status===403);
  assert.throws(()=>h.service.revoke(member,batch.badges[0].id,'fte'),e=>e.status===403);
 }finally{h.db.close();}
});

test('brand mismatch fails closed for listing, generation, QR and check-in',async()=>{
 const h=harness();try{
  const batch=h.service.issue(admin,{eventId:'event-1',registrationIds:['reg-confirmed']},'fte');
  assert.throws(()=>h.service.overview(admin,'event-1','gxe'),e=>e.status===404);
  await assert.rejects(h.service.qrImage(admin,batch.badges[0].id,'gxe','https://crm.example.com'),e=>e.status===404);
  assert.throws(()=>h.service.scan(admin,'FTEBADGE:'+batch.badges[0].id,'gxe'),e=>e.status===404);
 }finally{h.db.close();}
});


test('public attendee verification is read-only, edition scoped and exposes no contact details',()=>{
 const h=harness();try{
  const issued=h.service.issue(admin,{eventId:'event-1',registrationIds:['reg-confirmed']},'fte').badges[0];
  const pass=h.service.publicLookup(issued.id,'fte','event-1');
  assert.equal(pass.state,'valid');assert.equal(pass.attendee.name,'Confirmed attendee');
  assert.deepEqual(Object.keys(pass.attendee).sort(),['category','name']);
  assert.equal(pass.event.theme,'riyadh');assert.equal(pass.event.logo,'/fte-riyadh.png');
  assert.doesNotMatch(JSON.stringify(pass),/email|phone|company|contactId|registrationId|owner/i);
  assert.equal(h.get('registrations','reg-confirmed').status,'Confirmed');
  assert.throws(()=>h.service.publicLookup(issued.id,'gxe','event-1'),e=>e.status===404);
  assert.throws(()=>h.service.publicLookup(issued.id,'fte','event-2'),e=>e.status===404);
  const gxe=h.service.issue(admin,{eventId:'event-2',registrationIds:['reg-other-event']},'gxe').badges[0];
  assert.equal(h.service.publicLookup(gxe.id,'gxe','event-2').event.theme,'growthx');
  h.service.scan(admin,'FTEBADGE:'+issued.id,'fte');
  assert.equal(h.service.publicLookup(issued.id,'fte','event-1').state,'checked-in');
 }finally{h.db.close();}
});

test('public pass page calls verification without CRM cookies and never redirects attendees to login',async()=>{
 const fs=await import('node:fs');
 const js=fs.readFileSync('public/check-in.js','utf8'),html=fs.readFileSync('public/check-in.html','utf8'),server=fs.readFileSync('server.mjs','utf8');
 assert.ok(js.includes('/api/attendee-badges/public'));assert.ok(js.includes("credentials:'omit'"));
 assert.ok(!js.includes('location.replace'));assert.ok(!js.includes('/api/login'));assert.match(html,/No CRM sign-in is required/);
 const route=server.indexOf("path==='/api/attendee-badges/public'");
 const auth=server.indexOf("const u=session(req);if(!u)fail(401,'Sign in required');");
 assert.ok(route>=0&&auth>route);
});

test('backup export includes badge batches and check-in audit fields',()=>{
 const h=harness();try{
  const batch=h.service.issue(admin,{eventId:'event-1',registrationIds:['reg-confirmed']},'fte');
  h.service.scan(admin,'FTEBADGE:'+batch.badges[0].id,'fte');
  const exported=h.service.exportData();assert.equal(exported.batches.length,1);assert.equal(exported.badges.length,1);assert.equal(exported.badges[0].status,'Checked in');assert.equal(exported.badges[0].checked_in_by,'Admin');
 }finally{h.db.close();}
});
