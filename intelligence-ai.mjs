// No CRM record details, credentials, or notes are included in the model context.
export const aiModes={brief:'Write a concise management brief with priorities and risks.',sales:'Suggest a practical sales action plan based on aggregate pipeline metrics.',email:'Draft an event outreach email using placeholders for the recipient, event, and unverified details. Do not assume dates, pricing, audience size or permission to email.',tasks:'Suggest a short prioritized team action list.'};
export function aiContext(summary){
 const n=v=>Number.isFinite(Number(v))?Number(v):0;
 const result={date:summary.date,scope:summary.scope==='Selected event'?'Selected event':'All events'};
 for(const k of ['contacts','activeContacts','unassigned','hot','noInteraction','priorityContacts','openDeals','lateDeals','missingNext','openTasks','overdueTasks','dueToday','upcomingEvents'])result[k]=n(summary[k]);
 for(const [key,fields] of [['contactStages',['New','Contacted','Qualified','Inactive']],['dealStages',['New','Contacted','Qualified','Proposal','Negotiation','Won','Lost']]])result[key]=Object.fromEntries(fields.map(k=>[k,n(summary[key]?.[k])]));
 result.currencies=(summary.currencies||[]).filter(x=>['USD','AED','SAR','INR','EUR','GBP'].includes(x.currency)).map(x=>({currency:x.currency,...Object.fromEntries(['pipeline','weighted','won','outstanding','paid'].map(k=>[k,n(x[k])]))}));return result;
}
export async function generateInsight({summary,mode,key,model='gpt-4.1-mini',fetcher=fetch}){
 if(!Object.hasOwn(aiModes,mode))throw Object.assign(Error('Select a valid assistant mode.'),{status:400});
 if(!key)throw Object.assign(Error('OpenAI API key not configured.'),{status:409});
 let r;try{r=await fetcher('https://api.openai.com/v1/responses',{method:'POST',headers:{Authorization:'Bearer '+key,'Content-Type':'application/json'},signal:AbortSignal.timeout(45000),body:JSON.stringify({model,store:false,max_output_tokens:1200,instructions:'You are a business analysis assistant for FutureTech Expo. Use only supplied aggregate metrics. Do not invent numbers, event specifics or contact details. Do not merge currencies. Weighted forecasts are estimates, paid invoices are recorded amounts. Never claim a message was sent or a record changed. Output plain text. '+aiModes[mode],input:JSON.stringify(aiContext(summary))})});}catch{throw Object.assign(Error('AI provider connection failed. Try again later.'),{status:502});}
 if(!r.ok)throw Object.assign(Error('AI provider returned HTTP '+r.status+'. Check API key, billing and model access.'),{status:502});
 let data;try{data=await r.json();}catch{throw Object.assign(Error('Invalid AI provider response.'),{status:502});}
 const text=(data.output||[]).flatMap(x=>x.type==='message'?(x.content||[]).filter(c=>c.type==='output_text').map(c=>c.text):[]).join('\n').trim();if(!text)throw Object.assign(Error('No AI text returned.'),{status:502});return {text:text.slice(0,20000),incomplete:data.status==='incomplete'};
}
