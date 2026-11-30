// UTC reporting. Historical snapshots are captured on transitions, not inferred.
export function targetProgress(target,deals){const matches=deals.filter(d=>d.stage==='Won'&&d.wonAt?.slice(0,7)===target.month&&d.wonOwner===target.owner&&d.wonCurrency===target.currency&&(!target.eventId||d.wonEvent===target.eventId));const actual=matches.reduce((n,d)=>n+Number(d.wonAmount||0),0);return {actual,count:matches.length,remaining:Math.max(0,target.amount-actual),percent:actual/target.amount*100};}
export function employeeStats(records,owner,month,eventId='',today=new Date().toISOString().slice(0,10)){
 const scope=r=>!eventId||r.eventId===eventId, own=r=>r.owner===owner&&scope(r), contacts=records.contacts.filter(r=>r.owner===owner&&(!eventId||r.eventId===eventId||records.contactevents.some(l=>l.contactId===r.id&&l.eventId===eventId))), tasks=records.tasks.filter(own), deals=records.deals.filter(own), open=tasks.filter(t=>t.status!=='Done');
 return {contacts:contacts.length,openDeals:deals.filter(d=>!['Won','Lost'].includes(d.stage)).length,openTasks:open.length,overdue:open.filter(t=>t.due&&t.due<today).length,dueToday:open.filter(t=>t.due===today).length,completed:records.tasks.filter(t=>t.status==='Done'&&t.completedOwner===owner&&t.completedAt?.slice(0,7)===month&&(!eventId||t.completedEvent===eventId)).length,interactions:records.interactions.filter(i=>i.actorId===owner&&i.channel!=='Change'&&i.date?.slice(0,7)===month&&(!eventId||i.eventId===eventId)).length,won:records.deals.filter(d=>d.stage==='Won'&&d.wonOwner===owner&&d.wonAt?.slice(0,7)===month&&(!eventId||d.wonEvent===eventId)).map(d=>({amount:d.wonAmount,currency:d.wonCurrency})),tasks:open.sort((a,b)=>(a.due||'9999').localeCompare(b.due||'9999'))};
}

// Order only the records already visible in the selected workspace. Ownership and IDs never change.
export function orderLeadRows(rows,users=[],currentUserId=''){
 const collator=new Intl.Collator('en',{numeric:true,sensitivity:'base'});
 const people=new Map(users.map(u=>[String(u.id),String(u.name||'')]));
 const profileNames=new Map();for(const r of rows)if(r.outreachProfileId){const id=String(r.outreachProfileId),name=String(r.outreachProfileName||'');if(!profileNames.has(id)||collator.compare(name,profileNames.get(id))<0)profileNames.set(id,name);}
 const owner=r=>String(r.owner||'');
 const rank=id=>!id?3:id===currentUserId?0:people.has(id)?1:2;
 const text=(a,b)=>collator.compare(String(a||''),String(b||''));
 const exact=(a,b)=>a<b?-1:a>b?1:0;
 return [...rows].sort((a,b)=>{
  const x=owner(a),y=owner(b);
  if(x!==y)return rank(x)-rank(y)||text(people.get(x),people.get(y))||exact(x,y);
  const ap=String(a.outreachProfileId||''),bp=String(b.outreachProfileId||'');const profileOrder=Number(!!ap)-Number(!!bp)||text(profileNames.get(ap),profileNames.get(bp))||exact(ap,bp);if(profileOrder)return profileOrder;
  const ai=String(a.leadId||''),bi=String(b.leadId||'');
  return Number(!ai)-Number(!bi)||text(ai,bi)||text(a.created,b.created)||exact(String(a.id||''),String(b.id||''));
 });
}
