// Forecasts are estimates, never collected revenue. Keep currencies separate.
export const stageProbability={New:10,Contacted:25,Qualified:50,Proposal:65,Negotiation:80,Won:100,Lost:0};
export const isOpen=d=>!['Won','Lost'].includes(d.stage);
export function probability(d){if(!isOpen(d))return stageProbability[d.stage]??0;return d.probability!==undefined&&d.probability!==null&&d.probability!==''?Number(d.probability):stageProbability[d.stage]??0;}
export const weighted=d=>({...d,amount:Number(d.amount||0)*probability(d)/100});
export function forecastRows(deals){const groups=new Map();for(const d of deals.filter(isOpen)){const month=d.closeDate?d.closeDate.slice(0,7):'Unscheduled',currency=d.currency||'USD',key=month+'|'+currency;const g=groups.get(key)||{month,currency,count:0,amount:0,weighted:0};g.count++;g.amount+=Number(d.amount||0);g.weighted+=weighted(d).amount;groups.set(key,g);}return [...groups.values()].sort((a,b)=>a.month.localeCompare(b.month)||a.currency.localeCompare(b.currency));}
