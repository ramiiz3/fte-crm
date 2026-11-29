// Invoked inside the inbox ingestion transaction after an exact message-ID match.
export function createReplyFollowup({db,save,ownerAllowed,today}){
 return ({brandId,eventId,address})=>{
  const email=String(address||'').trim().toLowerCase();
  if(!email||!brandId)return null;
  if(eventId&&!db.prepare('SELECT 1 FROM v5_events WHERE id=? AND brand_id=?').get(eventId,brandId))return null;
  const leads=db.prepare(`SELECT r.id,r.data FROM records r JOIN v5_events e ON e.id=json_extract(r.data,'$.eventId') WHERE r.kind='contacts' AND e.brand_id=? AND lower(json_extract(r.data,'$.email'))=? AND (?='' OR e.id=?)`).all(brandId,email,eventId||'',eventId||'').map(r=>({...JSON.parse(r.data),id:r.id}));
  // Brand-wide replies without a unique event are deliberately not assigned.
  const lead=leads.length===1?leads[0]:null,edition=eventId||lead?.eventId;
  if(!edition)return null;
  const owner=lead?.owner&&ownerAllowed(lead.owner,edition)?lead.owner:'';
  return save('tasks',{name:('Reply received: '+(lead?.name||email)).slice(0,1000),contactId:lead?.id||'',eventId:edition,owner,due:today(),priority:'High',notes:'Workflow stopped after a matching reply. Review Unified Inbox.'},'Email automation',null,false);
 };
}
// Existing notification records must be restricted to the currently accessible workspace.
export function scopeNotifications(rows,records,meetings){
 const ids=k=>new Set((records[k]||[]).map(r=>r.id));
 const tasks=ids('tasks'),contacts=ids('contacts'),deals=ids('deals'),events=ids('events'),meetingIds=new Set(meetings.map(m=>m.id));
 return rows.filter(n=>n.taskId?tasks.has(n.taskId):n.contactId?contacts.has(n.contactId):n.dealId?deals.has(n.dealId):n.meetingId?meetingIds.has(n.meetingId):n.id.startsWith('event:')?events.has(n.id.split(':')[1]):false);
}
