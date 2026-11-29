// Reconcile only unambiguous legacy event relationships on a private migration copy.
const kinds=new Set(['contacts','deals','tasks','registrations','invoices','interactions','contactevents','targets','campaigns']);
const has=(db,t)=>!!db.prepare("SELECT 1 FROM sqlite_master WHERE type='table' AND name=?").get(t);
export function reconcileEditionLinks(db){
 if(!db.isTransaction)throw Error('Edition reconciliation requires a migration transaction');
 const records=db.prepare('SELECT id,kind,data FROM records').all().map(r=>({...r,data:JSON.parse(r.data)}));
 const events=new Set(records.filter(r=>r.kind==='events').map(r=>r.id));
 const nodes=new Map();
 for(const r of records)if(kinds.has(r.kind))nodes.set('record:'+r.id,{...r,key:'record:'+r.id,scope:r.data.eventId||'',links:[]});
 if(has(db,'commercial_docs'))for(const r of db.prepare('SELECT id,data,invoice_id FROM commercial_docs').all()){
  const data=JSON.parse(r.data);nodes.set('document:'+r.id,{...r,kind:'document',key:'document:'+r.id,data,scope:data.eventId||'',links:[]});
 }
 if(has(db,'calendar_meetings'))for(const r of db.prepare('SELECT id,event_id,contact_id FROM calendar_meetings').all())nodes.set('meeting:'+r.id,{...r,kind:'meeting',key:'meeting:'+r.id,data:{contactId:r.contact_id},scope:r.event_id||'',links:[]});
 const issues={};const issue=k=>issues[k]=(issues[k]||0)+1;
 const link=(a,id,kind)=>{if(!id)return;const b=nodes.get('record:'+id);if(!b||b.kind!==kind){issue('missing-'+kind+'-link');return;}a.links.push(b);b.links.push(a);};
 for(const n of nodes.values()){
  if(n.scope&&!events.has(n.scope))issue('unknown-event');
  link(n,n.data.contactId,'contacts');link(n,n.data.dealId,'deals');
  if(n.kind==='document')link(n,n.invoice_id,'invoices');
 }
 if(Object.keys(issues).length)throw Error('Legacy event links require review: '+JSON.stringify(issues));
 const seen=new Set(),changes=[];let unassigned=0;
 for(const n of nodes.values()){
  if(seen.has(n.key))continue;
  const stack=[n],component=[],scopes=new Set();seen.add(n.key);
  while(stack.length){const v=stack.pop();component.push(v);if(v.scope)scopes.add(v.scope);for(const b of v.links)if(!seen.has(b.key)){seen.add(b.key);stack.push(b);}}
  if(scopes.size>1){issue('conflicting-linked-editions');continue;}
  const [scope]=scopes;
  for(const v of component)if(!v.scope){if(scope)changes.push([v,scope]);else if(v.kind!=='campaigns')unassigned++;}
 }
 if(Object.keys(issues).length)throw Error('Legacy event links require review: '+JSON.stringify(issues));
 for(const [n,scope] of changes){
  if(n.kind==='meeting')db.prepare('UPDATE calendar_meetings SET event_id=? WHERE id=?').run(scope,n.id);
  else if(n.kind==='document')db.prepare("UPDATE commercial_docs SET data=json_set(data,'$.eventId',?) WHERE id=?").run(scope,n.id);
  else db.prepare("UPDATE records SET data=json_set(data,'$.eventId',?) WHERE id=?").run(scope,n.id);
 }
 return {linkedRecordsMapped:changes.length,unassignedBusinessRecords:unassigned};
}
