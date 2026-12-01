// Only authenticated registration sources may reconcile their own Gateway Pro receipts.
export function installWebsitePayments(db,{get,list,save,atomic,log,now,today,fail,commercial,onPaid=()=>{}}){
 db.exec(`CREATE TABLE IF NOT EXISTS website_payment_receipts(source_id TEXT NOT NULL,external_id TEXT NOT NULL,gateway TEXT NOT NULL,transaction_id TEXT NOT NULL,amount INTEGER NOT NULL,currency TEXT NOT NULL,paid_date TEXT NOT NULL,registration_id TEXT NOT NULL,invoice_id TEXT NOT NULL,created TEXT NOT NULL,PRIMARY KEY(source_id,external_id),UNIQUE(gateway,transaction_id));`);
 const txt=(v,max)=>typeof v==='string'&&v.length>0&&v.length<=max&&!/[\x00-\x1f\x7f]/.test(v)&&v===v.trim();
 function accept(s,b){
  if(s.mode!=='Registration')fail(403,'Registration source required');
  if(!b||!txt(b.submissionId,200)||!/^gateway-[a-f0-9]{20}-[1-9]\d*$/.test(b.submissionId)||!['paypal','razorpay','stripe','promo'].includes(b.gateway)||!txt(b.transactionId,160)||!txt(b.reference,100)||!txt(b.package,200)||b.currency!=='USD'||!Number.isSafeInteger(b.amountMinor)||b.amountMinor<0||b.amountMinor>1e11||!txt(b.paidDate,10)||!/^\d{4}-\d{2}-\d{2}$/.test(b.paidDate)||!Number.isFinite(Date.parse(b.paidDate))||new Date(b.paidDate).toISOString().slice(0,10)!==b.paidDate||b.paidDate>today()||!txt(b.email,254))fail(400,'Invalid website payment');
  const promo=b.gateway==='promo';if(promo?(b.amountMinor!==0||b.transactionId!==b.submissionId):b.amountMinor<=0)fail(400,'Invalid settlement amount');
  return atomic(()=>{
   const old=db.prepare('SELECT * FROM website_payment_receipts WHERE source_id=? AND external_id=?').get(s.id,b.submissionId);
   if(old){if(old.gateway!==b.gateway||old.transaction_id!==b.transactionId||old.amount!==b.amountMinor||old.currency!==b.currency)fail(409,'Conflicting settlement for this submission');return {paymentSynced:true,duplicate:true};}
   if(db.prepare('SELECT 1 FROM website_payment_receipts WHERE gateway=? AND transaction_id=?').get(b.gateway,b.transactionId))fail(409,'Transaction belongs to another submission');
   const receipt=db.prepare('SELECT * FROM capture_receipts WHERE source_id=? AND external_id=?').get(s.id,b.submissionId);
   if(!receipt)fail(425,'Registration not yet received');
   const reg=get('registrations',receipt.registration_id),contact=get('contacts',receipt.contact_id);
   if(receipt.registration_id&&db.prepare("SELECT 1 FROM capture_receipts WHERE registration_id=? AND external_id LIKE 'gateway-%' AND (source_id<>? OR external_id<>?) LIMIT 1").get(receipt.registration_id,s.id,b.submissionId))fail(409,'Legacy registration is shared by multiple submissions; review manually');
   if(!reg||!contact||reg.eventId!==s.event_id||reg.category!==s.category||reg.contactId!==contact.id||reg.email?.toLowerCase()!==b.email.toLowerCase()||reg.status==='Cancelled')fail(409,'Registration does not match this payment');
   const actor='Website payment: '+s.name;let invoiceId='';
   if(!promo){
    // Do not duplicate a transaction already entered manually, even on another invoice.
    if(db.prepare('SELECT 1 FROM commercial_payments WHERE reference=?').get(b.transactionId))fail(409,'Transaction already recorded in ledger; review manually');
    const i=save('invoices',{name:'Website registration · '+b.reference,contactId:contact.id,eventId:s.event_id,amount:b.amountMinor/100,currency:b.currency,status:'Issued',issueDate:b.paidDate,billTo:contact.company||reg.name,billingEmail:reg.email,issuerName:'FutureTech Expo',issuerAddress:String(process.env.CRM_SMTP_POSTAL_ADDRESS||process.env.BREVO_POSTAL_ADDRESS||'').trim().slice(0,1000),serviceDescription:b.package,notes:'Gateway Pro '+b.gateway+' · '+b.reference+' · verified settlement (gross charged amount)'},actor,null,false);
    commercial.recordPayment({id:i.id,amount:b.amountMinor/100,date:b.paidDate,reference:b.transactionId,method:b.gateway==='paypal'?'PayPal':'Other'},actor,true);invoiceId=i.id;
   }
   if(reg.status==='Pending')save('registrations',{status:'Confirmed'},actor,reg.id,false);
   db.prepare('INSERT INTO website_payment_receipts VALUES(?,?,?,?,?,?,?,?,?,?)').run(s.id,b.submissionId,b.gateway,b.transactionId,b.amountMinor,b.currency,b.paidDate,reg.id,invoiceId,now());
   if(!promo)onPaid(contact,s);
   log(actor,promo?'Confirmed fully discounted registration':'Website payment reconciled',b.reference);
   return {paymentSynced:true,duplicate:false};
  });
 }
 return {accept};
}
