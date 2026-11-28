// Run from the hosting cron service. Never put the token in the URL or logs.
const url=new URL(process.env.CRM_PUBLIC_ORIGIN||'');const token=process.env.CRM_CRON_TOKEN||'';
if(url.protocol!=='https:'||url.origin!==process.env.CRM_PUBLIC_ORIGIN||! /^[a-f0-9]{64}$/i.test(token))throw Error('Missing valid CRM_PUBLIC_ORIGIN or CRM_CRON_TOKEN');
try{const r=await fetch(url.origin+'/api/system/tick',{method:'POST',headers:{Authorization:'Bearer '+token,'Content-Type':'application/json'},body:'{}',redirect:'error',signal:AbortSignal.timeout(240000)});if(!r.ok)throw Error('CRM job HTTP '+r.status);const result=await r.json();console.log('CRM scheduler:',result.state);}catch(e){console.error('CRM scheduler failed:',e.message);process.exitCode=1;}
