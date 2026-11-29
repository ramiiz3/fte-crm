// One-time administrator cleanup for a workspace containing only test business data.
// Preserve configuration, mailbox, suppression, audit and replay/sending-limit safeguards.
const kinds=['contacts','companies','contactevents','interactions','deals','dealhistory','tasks','registrations','invoices','campaigns','targets'];
const counts=['commercial_docs','calendar_meetings','event_expenses','lead_routing_history','capture_marketing_consent'];
const count=(db,sql)=>Number(db.prepare(sql).get().n);
const reject=(message,status=409)=>{throw Object.assign(Error(message),{status});};
export function resetPreview(db){
 const records=Object.fromEntries(kinds.map(k=>[k,Number(db.prepare('SELECT COUNT(*) n FROM records WHERE kind=?').get(k).n)]));
 const related=Object.fromEntries(counts.map(t=>[t,count(db,`SELECT COUNT(*) n FROM ${t}`)]));
 const paid=count(db,'SELECT COUNT(*) n FROM commercial_payments WHERE amount>0')+count(db,'SELECT COUNT(*) n FROM website_payment_receipts WHERE amount>0')+count(db,"SELECT COUNT(*) n FROM records WHERE kind='invoices' AND json_extract(data,'$.status')='Paid' AND CAST(json_extract(data,'$.amount') AS REAL)>0")+count(db,"SELECT COUNT(*) n FROM event_expenses WHERE status='Paid'");
 const busy=count(db,"SELECT COUNT(*) n FROM studio_queue WHERE state='Dispatching'")+count(db,"SELECT COUNT(*) n FROM studio_batches WHERE state='Dispatching'")+count(db,"SELECT COUNT(*) n FROM smtp_attempts WHERE state='Sending'")+count(db,"SELECT COUNT(*) n FROM acknowledgement_jobs WHERE state='Sending'")+count(db,"SELECT COUNT(*) n FROM invoice_email_log WHERE status='Submitting'")+count(db,"SELECT COUNT(*) n FROM inbox_messages WHERE status='Submitting'")+count(db,"SELECT COUNT(*) n FROM brevo_drafts WHERE state='Creating'");
 return {records,related,paid,busy,done:!!db.prepare("SELECT 1 FROM security_meta WHERE key='test-workspace-reset'").get()};
}
export function resetTestWorkspace(db,{atomic,backup,actor,now,log,confirmation}){
 if(confirmation!=='DELETE TEST DATA')reject('Type DELETE TEST DATA to confirm.',400);
 const guard=()=>{const p=resetPreview(db);if(p.done)reject('The one-time cleanup has already been completed.');if(p.paid)reject('Recorded monetary payments or paid expenses exist. Review them before resetting; no data was deleted.');if(p.busy)reject('An email operation is in progress. Retry after it finishes.');return p;};
 guard();const snapshot=backup('manual',actor);if(!snapshot?.name)reject('Could not verify the pre-cleanup backup.');
 return atomic(()=>{const before=guard();const at=now();
  // Prevent any further local delivery to the old audience, without losing quota reservations.
  db.prepare("UPDATE studio_queue SET state='Cancelled',finished=?,error='Test data reset' WHERE state IN ('Queued','Review')").run(at);
  db.exec("UPDATE studio_bulk SET snapshot='[]'; DELETE FROM mail_jobs; DELETE FROM studio_tests; DELETE FROM brevo_drafts; DELETE FROM smtp_campaigns; DELETE FROM acknowledgement_jobs; UPDATE acknowledgement_rules SET state='Paused' WHERE state='Active';");
  // Keep user-created website workflow definitions, remove individual enrolments, and reset manual runs to drafts.
  db.exec("DELETE FROM sequence_steps; DELETE FROM sequence_members; DELETE FROM sequence_runs WHERE id IN (SELECT run FROM sequence_enrolments) OR state='Cancelled' OR id IN (SELECT run FROM sequence_deleted); DELETE FROM sequence_enrolments; DELETE FROM sequence_deleted; UPDATE sequence_runs SET idx=0,due=NULL,campaign=NULL,error=NULL,state=CASE WHEN json_extract(filter,'$.trigger')='Website' AND state IN ('Listening','Paused') THEN state ELSE 'Draft' END; ");
  // Preserve the original receipt keys so an old WordPress retry cannot recreate removed test data.
  db.exec("UPDATE capture_receipts SET contact_id='',registration_id=''; UPDATE website_payment_receipts SET registration_id='',invoice_id=''; DELETE FROM capture_marketing_consent; DELETE FROM lead_routing_history; UPDATE lead_routing_rules SET cursor=0; DELETE FROM calendar_meetings; DELETE FROM calendar_read; DELETE FROM event_expenses; DELETE FROM commercial_docs; DELETE FROM commercial_payments; DELETE FROM audience_members; DELETE FROM audience_hidden; DELETE FROM mailer_archive; UPDATE inbox_messages SET contact_id='',stopped=0; DELETE FROM notices; DELETE FROM activity;");
  const remove=db.prepare('DELETE FROM records WHERE kind=?');for(const k of kinds)remove.run(k);
  db.prepare("INSERT INTO security_meta(key,value) VALUES('test-workspace-reset',?)").run(at);log(actor,'Test workspace cleaned','Backup: '+snapshot.name);return {ok:true,backup:snapshot.name,removed:before.records,related:before.related};
 });
}
