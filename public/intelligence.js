import {isOpen,weighted} from './sales.js';
const dayMs=86400000;
const day=v=>typeof v==='string'&&/^\d{4}-\d{2}-\d{2}/.test(v)?v.slice(0,10):'';
const numeric=v=>Number.isFinite(Number(v))?Number(v):0;
const counts=(rows,key,allowed)=>Object.fromEntries(allowed.map(v=>[v,rows.filter(r=>r[key]===v).length]));
export function intelligence(records={},eventId='',today=new Date().toISOString().slice(0,10),priorityLimit=30){
 const all=k=>Array.isArray(records[k])?records[k]:[];
 const scope=k=>all(k).filter(x=>!eventId||x.eventId===eventId);
 const linked=new Set(all('contactevents').filter(x=>x.eventId===eventId).map(x=>x.contactId));
 const contacts=all('contacts').filter(x=>!eventId||x.eventId===eventId||linked.has(x.id));
 const deals=scope('deals'), tasks=scope('tasks'), invoices=scope('invoices');
 const active=contacts.filter(c=>c.status!=='Inactive'),open=deals.filter(isOpen),pending=tasks.filter(t=>t.status!=='Done');
 const overdue=pending.filter(t=>day(t.due)&&day(t.due)<today),dueToday=pending.filter(t=>day(t.due)===today);
 const staleDate=new Date(Date.parse(today+'T00:00:00Z')-14*dayMs).toISOString().slice(0,10);
 const last=new Map();for(const x of all('interactions')){if(x.channel==='Change')continue;if(eventId&&x.eventId&&x.eventId!==eventId)continue;const d=day(x.date);if(d&&d<=today&&d>(last.get(x.contactId)||''))last.set(x.contactId,d);}
 const overdueIds=new Set(overdue.map(t=>t.contactId));const openIds=new Set(open.map(d=>d.contactId));
 const priorities=active.map(c=>{let score=0;const reasons=[];const add=(n,r)=>{score+=n;reasons.push(r)};if(c.temperature==='Hot')add(35,'Hot lead');else if(c.temperature==='Warm')add(15,'Warm lead');if(c.status==='Qualified')add(20,'Qualified');if(openIds.has(c.id))add(15,'Open opportunity');if(overdueIds.has(c.id))add(20,'Overdue follow-up');const d=last.get(c.id);if(!d)add(10,'No logged interaction');else if(d<=staleDate)add(10,'No interaction in 14+ days');return {id:c.id,name:c.name,company:c.company,score:Math.min(100,score),reasons,lastInteraction:d||''};}).filter(c=>c.score>0).sort((a,b)=>b.score-a.score||String(a.name).localeCompare(String(b.name))||String(a.id).localeCompare(String(b.id)));
 const currencies=new Map();const group=c=>{const key=c||'USD';if(!currencies.has(key))currencies.set(key,{currency:key,pipeline:0,weighted:0,won:0,outstanding:0,paid:0});return currencies.get(key);};
 for(const d of deals){if(isOpen(d)){const g=group(d.currency);g.pipeline+=numeric(d.amount);g.weighted+=numeric(weighted(d).amount);}else if(d.stage==='Won')group(d.currency).won+=numeric(d.amount);}
 for(const i of invoices){if(i.status==='Paid')group(i.currency).paid+=numeric(i.amount);else if(i.status==='Issued')group(i.currency).outstanding+=numeric(i.amount);}
 const lateDeals=open.filter(d=>day(d.closeDate)&&day(d.closeDate)<today);const missingNext=open.filter(d=>!String(d.nextStep||'').trim());
 const upcoming=all('events').filter(e=>(!eventId||e.id===eventId)&&['Planning','Confirmed'].includes(e.status)&&day(e.start)>=today&&day(e.start)<=new Date(Date.parse(today+'T00:00:00Z')+30*dayMs).toISOString().slice(0,10)).sort((a,b)=>a.start.localeCompare(b.start));
 const summary={date:today,scope:eventId?'Selected event':'All events',contacts:contacts.length,activeContacts:active.length,unassigned:active.filter(c=>!c.owner).length,hot:active.filter(c=>c.temperature==='Hot').length,noInteraction:active.filter(c=>!last.has(c.id)).length,priorityContacts:priorities.filter(c=>c.score>=50).length,contactStages:counts(contacts,'status',['New','Contacted','Qualified','Inactive']),openDeals:open.length,lateDeals:lateDeals.length,missingNext:missingNext.length,dealStages:counts(deals,'stage',['New','Contacted','Qualified','Proposal','Negotiation','Won','Lost']),openTasks:pending.length,overdueTasks:overdue.length,dueToday:dueToday.length,upcomingEvents:upcoming.length,currencies:[...currencies.values()].sort((a,b)=>a.currency.localeCompare(b.currency))};
 const recommendations=[];if(overdue.length)recommendations.push(`${overdue.length} overdue task(s): review priorities with owners.`);if(lateDeals.length)recommendations.push(`${lateDeals.length} open deal(s) past expected close: confirm dates or revise forecast.`);if(missingNext.length)recommendations.push(`${missingNext.length} open deal(s) without a next action: define next steps.`);if(summary.unassigned)recommendations.push(`${summary.unassigned} active contact(s) unassigned: allocate ownership.`);if(summary.noInteraction)recommendations.push(`${summary.noInteraction} active contact(s) without a recorded interaction: review before outreach.`);if(upcoming.length)recommendations.push(`${upcoming.length} planned or confirmed event(s) in the next 30 days: check readiness.`);if(!recommendations.length)recommendations.push(contacts.length||deals.length||tasks.length?'No flagged issues under these rules. Review your pipeline regularly.':'Add contacts, tasks and opportunities to unlock live insights.');
 return {summary,priorities:priorities.slice(0,priorityLimit),recommendations,lateDeals:lateDeals.slice(0,10).map(d=>({id:d.id,name:d.name,closeDate:d.closeDate})),upcoming:upcoming.slice(0,10).map(e=>({id:e.id,name:e.name,start:e.start}))};
}

// Free deterministic analysis. No provider, network calls, or generative model.
export function localInsight(records,eventId='',mode='brief'){
 const {summary:s,recommendations,priorities}=intelligence(records,eventId);
 const lines=['FTE LOCAL INTELLIGENCE · rule-based, no external AI','Scope: '+s.scope+' · '+s.date,''];
 if(mode==='email')return [...lines,'Example outreach draft (edit before sending)','Subject: Explore partnership opportunities with FutureTech Expo','','Dear {{name}},','','We would like to explore whether {{company}} would be interested in partnering with FutureTech Expo. Could we arrange a brief call to discuss your objectives and the opportunities available?','','Kind regards,','FutureTech Expo','','Review the recipient, event and permission to contact before using this draft.'].join('\n');
 lines.push(`Active leads: ${s.activeContacts} | Hot leads: ${s.hot} | Unassigned: ${s.unassigned}`,`Open opportunities: ${s.openDeals} | Overdue tasks: ${s.overdueTasks}`,'');
 if(mode==='sales')lines.push('Sales priorities:',...priorities.slice(0,5).map(x=>`• ${x.name}: ${x.score}/100 — ${x.reasons.join(', ')}`),'');
 if(mode==='tasks')lines.push(`Review ${s.dueToday} tasks due today and ${s.overdueTasks} overdue tasks. Review unassigned leads and upcoming event deadlines. Assign next actions to the responsible owner.`,'');
 lines.push('Recommended actions:',...recommendations.map(x=>'• '+x));
 if(mode==='brief'||mode==='sales')lines.push('','Currency-separated figures:',...s.currencies.map(c=>`${c.currency}: open ${c.pipeline}; weighted ${c.weighted}; won ${c.won}; recorded paid invoices ${c.paid}; outstanding ${c.outstanding}`));
 return lines.join('\n');
}
