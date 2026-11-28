// Provider requests are server-side only. No service-role credentials or SMTP secrets required.
export const escapeHtml=v=>String(v??'').replace(/[&<>"']/g,c=>({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[c]));
export function campaignHtml(c, address){
 const convert=s=>s.replace(/\{\{\s*name\s*\}\}/gi,'{{ contact.FIRSTNAME }}').replace(/\{\{\s*company\s*\}\}/gi,'{{ contact.COMPANY }}').replace(/\{\{\s*unsubscribe_url\s*\}\}/gi,'{{ unsubscribe }}');
 const content=c.format==='HTML'?convert(c.body):`<div style="font-family:Arial,sans-serif;line-height:1.6;white-space:pre-wrap">${convert(escapeHtml(c.body))}</div>`;
 const footer=`<p style="font-size:12px;color:#666">${address?escapeHtml(address)+' · ':''}<a href="{{ unsubscribe }}">Unsubscribe</a></p>`;
 return /<\/body\s*>/i.test(content)?content.replace(/<\/body\s*>/i,footer+'</body>'):content+footer;
}
export function missingBrevoSettings(env=process.env){
 return ['BREVO_API_KEY','BREVO_SENDER_EMAIL'].filter(k=>!String(env[k]||'').trim()||(k==='BREVO_SENDER_EMAIL'&&!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(String(env[k]).trim())));
}
export function config(env=process.env){
 const url=String(env.FTE_SUPABASE_URL||'').replace(/\/$/,'');
 const supabase=/^https:\/\/[a-z0-9-]+\.supabase\.co$/i.test(url)&&!!env.FTE_SUPABASE_ANON_KEY;
 const brevo=missingBrevoSettings(env).length===0;
 return {supabase,brevo,url};
}
export async function mailerSnapshot(email,password,env=process.env,request=fetch){
 const cfg=config(env);if(!cfg.supabase)throw Error('Supabase connection not configured.');
 const key=env.FTE_SUPABASE_ANON_KEY;
 const auth=await request(cfg.url+'/auth/v1/token?grant_type=password',{method:'POST',headers:{apikey:key,'Content-Type':'application/json'},body:JSON.stringify({email,password}),signal:AbortSignal.timeout(15000),redirect:'error'});
 if(!auth.ok)throw Error('Mailer sign-in failed. Check your existing account.');
 const token=await auth.json();if(!token.access_token||!token.user?.id)throw Error('Mailer sign-in did not return a user.');
 const results={};
 for(const [table,fields] of Object.entries({contacts:'id,name,email,company,status,category',email_templates:'id,name,subject,content',campaigns:'id,name,subject,status,recipients,scheduled_at,sent_at'})){
  const rows=[];for(let offset=0;offset<20000;offset+=500){
   const q=new URLSearchParams({select:fields,user_id:'eq.'+token.user.id,order:'id.asc',limit:'500',offset:String(offset)});
   const r=await request(cfg.url+'/rest/v1/'+table+'?'+q,{headers:{apikey:key,Authorization:'Bearer '+token.access_token},signal:AbortSignal.timeout(20000),redirect:'error'});
   if(!r.ok)throw Error('Cannot read Mailer '+table+'. Check account access and database policies.');
   const batch=await r.json();if(!Array.isArray(batch))throw Error('Unexpected Mailer response.');rows.push(...batch);if(batch.length<500)break;if(offset===19500)throw Error('Mailer import exceeds 20,000 records per table.');
  }results[table]=rows;
 }return {userId:token.user.id,...results};
}
export async function brevo(path,method='GET',body,env=process.env,request=fetch){
 const r=await request('https://api.brevo.com/v3/'+path,{method,headers:{'api-key':String(env.BREVO_API_KEY||'').trim(),'Content-Type':'application/json'},...(body===undefined?{}:{body:JSON.stringify(body)}),signal:AbortSignal.timeout(20000),redirect:'error'});
 if(!r.ok){
  // Expose only the provider's documented code/message, never request headers or a raw response.
  let detail;try{detail=await r.json();}catch{}
  const key=String(env.BREVO_API_KEY||'').trim();
  const clean=v=>{if(typeof v!=='string')return '';let t=v;if(key)t=t.split(key).join('[redacted]');return t.replace(/(?:xkeysib|xsmtpsib)-[a-z0-9_-]+/gi,'[redacted]').replace(/[\x00-\x1f\x7f<>]/g,' ').trim().slice(0,240);};
  const route=path.startsWith('emailCampaigns/')&&path.includes('/sendTest')?'emailCampaigns/:id/sendTest':path.split(/[/?]/)[0];
  const code=clean(detail?.code),message=clean(detail?.message);
  const hint={401:'Check API authentication and access.',403:'Check API permissions and authorized IP settings.',429:'Provider rate or credit limit reached.'}[r.status]||'Check the provider dashboard before retrying.';
  const e=Error('Brevo HTTP '+r.status+' ('+method+' '+route+'). '+([code,message].filter(Boolean).join(': ')||hint));e.providerStatus=r.status;throw e;
 }
 if(r.status===204)return {};return r.json();
}
const positiveId=v=>Number.isSafeInteger(Number(v))&&Number(v)>0;
export async function resolveCampaignAddress(env=process.env,request=fetch,{required=true}={}){
 const manual=String(env.BREVO_POSTAL_ADDRESS||'').trim();if(manual)return manual;
 const account=await brevo('account','GET',undefined,env,request),a=account.address||{};
 const address=[a.street,a.city,a.zipCode,a.country].map(v=>String(v||'').trim());
 if(address[0]&&address[1]&&address[3])return address.filter(Boolean).join(', ');
 if(required)throw Error('Add your business mailing address to your Brevo account profile before sending a marketing campaign.');
 return '';
}
export async function resolveCampaignFolder(env=process.env,request=fetch){
 const call=(p,m,b)=>brevo(p,m,b,env,request);
 if(positiveId(env.BREVO_FOLDER_ID))return Number(env.BREVO_FOLDER_ID);
 const name='FTE CRM Campaigns';
 for(let offset=0;offset<10000;offset+=50){
  const page=await call('contacts/folders?limit=50&offset='+offset);
  if(!Array.isArray(page.folders))throw Error('Brevo did not return its folders.');
  const found=page.folders.find(f=>f.name===name&&positiveId(f.id));if(found)return Number(found.id);
  if(page.folders.length<50){const made=await call('contacts/folders','POST',{name});if(!positiveId(made.id))throw Error('Brevo did not return the new folder ID.');return Number(made.id);}
 }
 throw Error('Could not resolve a campaign folder.');
}
export async function createDraft(c,contacts,env=process.env,request=fetch,progress=()=>{}){
 const call=(p,m,b)=>brevo(p,m,b,env,request);
 const address=await resolveCampaignAddress(env,request),folderId=await resolveCampaignFolder(env,request);
 const name='FTE CRM '+c.id+' '+Date.now();let l;
 try{l=await call('contacts/lists','POST',{name,folderId});}catch(e){if(!positiveId(env.BREVO_FOLDER_ID)||![400,404].includes(e.providerStatus))throw e;const automatic=await resolveCampaignFolder({...env,BREVO_FOLDER_ID:''},request);if(automatic===folderId)throw e;l=await call('contacts/lists','POST',{name,folderId:automatic});}
 if(!Number.isSafeInteger(l.id)||l.id<1)throw Error('Brevo list ID missing.');progress({listId:l.id});
 let included=0,blocked=0;
 for(const contact of contacts){
  const path='contacts/'+encodeURIComponent(contact.email)+'?identifierType=email_id';let existing;
  try{existing=await call(path,'GET');}catch(e){if(e.providerStatus!==404)throw e;}
  if(existing?.emailBlacklisted===true){blocked++;continue;}
  if(existing){await call('contacts/'+encodeURIComponent(contact.email)+'?identifierType=email_id','PUT',{listIds:[l.id]});}
  else{await call('contacts','POST',{email:contact.email,updateEnabled:false,listIds:[l.id]});}
  included++;
 }
 if(!included)throw Error('No eligible contacts after provider suppression checks.');
 const result=await call('emailCampaigns','POST',{name:c.name,subject:c.subject.replace(/\{\{\s*name\s*\}\}/gi,'{{ contact.FIRSTNAME }}').replace(/\{\{\s*company\s*\}\}/gi,'{{ contact.COMPANY }}'),sender:{name:env.BREVO_SENDER_NAME||'FutureTech Expo',email:String(env.BREVO_SENDER_EMAIL||'').trim()},htmlContent:campaignHtml(c,address),recipients:{listIds:[l.id]}});
 if(!Number.isSafeInteger(result.id)||result.id<1)throw Error('Brevo campaign ID missing.');return {listId:l.id,campaignId:result.id,included,blocked};
}

// A test-only provider draft has no marketing recipients and is never queued for dispatch.
export async function sendCampaignTest(c,email,env=process.env,request=fetch){
 // Testing does not require account-profile access or a mailing list. The final bulk campaign still validates its postal address.
 const address=String(env.BREVO_POSTAL_ADDRESS||'').trim();
 const subject=c.subject.replace(/\{\{\s*name\s*\}\}/gi,'{{ contact.FIRSTNAME }}').replace(/\{\{\s*company\s*\}\}/gi,'{{ contact.COMPANY }}');
 const draft=await brevo('emailCampaigns','POST',{name:('CRM TEST · '+c.name).slice(0,100),subject,sender:{name:env.BREVO_SENDER_NAME||'FutureTech Expo',email:String(env.BREVO_SENDER_EMAIL||'').trim()},htmlContent:campaignHtml(c,address)},env,request);
 if(!Number.isSafeInteger(draft.id)||draft.id<1)throw Error('Provider did not return a test draft ID');
 await brevo('emailCampaigns/'+draft.id+'/sendTest','POST',{emailTo:[email]},env,request);
 return {id:draft.id};
}
