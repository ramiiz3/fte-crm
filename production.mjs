import fs from 'node:fs';
import path from 'node:path';
import { timingSafeEqual } from 'node:crypto';
export function deploymentConfig(env,root){
 const production=env.CRM_DEPLOYMENT==='hostinger'||env.NODE_ENV==='production';
 if(!production)return {production:false,host:'127.0.0.1',dir:env.CRM_DATA_DIR||path.join(root,'data'),outbound:true};
 const origin=String(env.CRM_PUBLIC_ORIGIN||'');let u;try{u=new URL(origin)}catch{throw Error('Set CRM_PUBLIC_ORIGIN to the exact HTTPS CRM origin');}
 if(u.protocol!=='https:'||u.origin!==origin||u.username||u.password)throw Error('CRM_PUBLIC_ORIGIN must be an exact HTTPS origin without a trailing slash');
 const token=String(env.CRM_CRON_TOKEN||'');if(!/^[a-f0-9]{64}$/i.test(token))throw Error('Set CRM_CRON_TOKEN to a private 64-character random hex value');
 const dir=env.CRM_DATA_DIR;if(!dir||!path.isAbsolute(dir)||!fs.existsSync(dir))throw Error('Set CRM_DATA_DIR to an existing private persistent directory');
 const actual=fs.realpathSync(dir), app=fs.realpathSync(root);
 if(actual===app||actual.startsWith(app+path.sep)||actual.split(path.sep).some(x=>['public_html','hbuilds'].includes(x)))throw Error('CRM_DATA_DIR must be outside the deployment tree and public web root');
 const file=path.join(actual,'crm.sqlite');if(!fs.existsSync(file)||!fs.lstatSync(file).isFile())throw Error('Production database is missing. Import the private migration snapshot first. No empty database will be created.');
 return {production:true,host:'0.0.0.0',dir:actual,origin,token,outbound:env.CRM_OUTBOUND_ENABLED==='1'};
}
export function cronAuthorized(header,config){const expected=Buffer.from('Bearer '+config.token);const supplied=Buffer.from(String(header||''));return config.production&&supplied.length===expected.length&&timingSafeEqual(supplied,expected);}
