// Administrator-requested removal from the live CRM. A tombstone keeps the
// original record ID for payment reconciliation, audit and foreign-key history.
export function deleteAdminContacts(db,{ids,brand='',edition=false,brandOfEvent=()=>'',deleteLead=()=>{},now,log,actor}){
 if(!db.isTransaction)throw Error('Contact deletion requires a transaction');
 const selected=db.prepare("SELECT id,data FROM records WHERE kind='contacts' AND id=?");
 const live=db.prepare("SELECT data FROM records WHERE kind='contacts'");
 const archive=db.prepare("UPDATE records SET kind='deletedcontacts',data=json_set(data,'$.status','Inactive','$.consent','No'),updated=? WHERE kind='contacts' AND id=?");
 const stamp=now();let deleted=0,skipped=0;const removed=[];
 for(const id of ids){const row=selected.get(id);if(!row){skipped++;continue;}const c=JSON.parse(row.data),b=edition?brandOfEvent(c.eventId):'';if(edition&&brand&&b!==brand){skipped++;continue;}
  archive.run(stamp,id);removed.push({id,c,b});deleted++;
  // Preserve submission/consent receipts and submitted mail; never resend them.
  db.prepare("UPDATE acknowledgement_jobs SET state='Cancelled',error='Contact deleted by administrator' WHERE contact=? AND state='Queued'").run(id);
  db.prepare("UPDATE mail_jobs SET state='Cancelled',error='Contact deleted by administrator',updated=? WHERE contact_id=? AND state='Queued'").run(stamp,id);
  db.prepare("UPDATE sequence_members SET stopped=? WHERE contact=? AND stopped IS NULL").run(stamp,id);
  db.prepare('DELETE FROM audience_members WHERE contact_id=?').run(id);
  db.prepare('DELETE FROM audience_hidden WHERE contact_id=?').run(id);
  // Keep appointments, but unlink the removed live contact from the calendar.
  db.prepare('UPDATE calendar_meetings SET contact_id=NULL,updated=? WHERE contact_id=?').run(stamp,id);
  if(edition)deleteLead(b,id);
 }
 if(edition&&removed.length){
  const remaining=live.all().map(r=>JSON.parse(r.data));
  const emailKey=c=>String(c.email||'').trim().toLowerCase();
  for(const {c,b} of removed){const email=emailKey(c);if(!email)continue;
   const e=String(c.eventId||'');const other=remaining.filter(x=>emailKey(x)===email&&brandOfEvent(x.eventId)===b);
   const directory=db.prepare('SELECT id FROM v5_email_contacts WHERE brand_id=? AND email=?').get(b,email);if(!directory)continue;
   if(e&&!other.some(x=>String(x.eventId||'')===e))db.prepare('DELETE FROM v5_email_events WHERE brand_id=? AND contact_id=? AND event_id=?').run(b,directory.id,e);
   // A separate lead or audience event in the same brand is not part of this deletion.
   const anotherEvent=db.prepare('SELECT 1 FROM v5_email_events WHERE brand_id=? AND contact_id=? LIMIT 1').get(b,directory.id);
   if(!other.length&&!anotherEvent){
    // Pending marketing sends revalidate eligibility by directory ID. Removing
    // the ID prevents old queued campaigns from enrolling a future fresh lead.
    db.prepare("UPDATE sequence_members SET stopped=? WHERE contact=? AND stopped IS NULL").run(stamp,directory.id);
    db.prepare('DELETE FROM v5_email_contacts WHERE brand_id=? AND id=?').run(b,directory.id);
   }
  }
 }
 log(actor,'Administrator deleted contacts',`${deleted} removed from active workspace; ${skipped} unavailable or outside selected brand; historical references retained`);
 return {deleted,skipped};
}
