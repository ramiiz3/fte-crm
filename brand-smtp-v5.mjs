import {DEFAULT_BRAND} from './workspace-v5.mjs';
import {smtpSettings} from './smtp-marketing.mjs';

// Credentials remain on the server, never in the workspace payload or SQLite.
// A non-default brand cannot inherit the FTE mailbox or any Brevo fallback.
export function brandSmtpEnv(db,brandId,env=process.env){
 const b=String(brandId||DEFAULT_BRAND);
 const brands=db.prepare('SELECT id FROM v5_brands').all().map(r=>r.id);
 const empty={CRM_PUBLIC_ORIGIN:env.CRM_PUBLIC_ORIGIN||''};
 if(!brands.includes(b))return empty;
 const forBrand=id=>{
  if(id===DEFAULT_BRAND)return env;
  if(!/^[a-z0-9-]{1,64}$/.test(id))return empty;
  const prefix='CRM_BRAND_'+id.toUpperCase().replaceAll('-','_')+'_';
  return {...empty,CRM_SMTP_USER:env[prefix+'SMTP_USER']||'',CRM_SMTP_PASSWORD:env[prefix+'SMTP_PASSWORD']||'',CRM_SMTP_SENDER_NAME:env[prefix+'SMTP_SENDER_NAME']||'',CRM_SMTP_POSTAL_ADDRESS:env[prefix+'SMTP_POSTAL_ADDRESS']||'',CRM_SMTP_DAILY_LIMIT:env[prefix+'SMTP_DAILY_LIMIT']||'80'};
 };
 const cfg=forBrand(b),sender=smtpSettings(cfg).user;
 if(!sender||brands.some(id=>id!==b&&smtpSettings(forBrand(id)).user===sender))return empty;
 if(b!==DEFAULT_BRAND&&!String(cfg.CRM_SMTP_SENDER_NAME||'').trim())return empty;
 return cfg;
}
