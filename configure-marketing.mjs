import {readFileSync,existsSync,writeFileSync,chmodSync,renameSync} from 'node:fs';
import {createInterface} from 'node:readline/promises';
import {execFileSync} from 'node:child_process';
import {config} from './marketing.mjs';
if(!process.stdin.isTTY)throw Error('Run in your VS Code terminal.');
const rl=createInterface({input:process.stdin,output:process.stdout,terminal:false});
const ask=async(label,secret=false)=>{if(!secret)return (await rl.question(label+': ')).trim();execFileSync('stty',['-echo'],{stdio:['inherit','ignore','ignore']});try{return (await rl.question(label+' (hidden): ')).trim();}finally{execFileSync('stty',['echo'],{stdio:['inherit','ignore','ignore']});console.log();}};
try{const vals={};console.log('Configure FTE Mailer and Brevo. Enter newly rotated credentials, not old secrets.');for(const [key,label,secret] of [['FTE_SUPABASE_URL','Supabase project URL',false],['FTE_SUPABASE_ANON_KEY','Supabase public anon or publishable key (not service-role)',true],['BREVO_API_KEY','New Brevo REST API key (not SMTP key)',true],['BREVO_SENDER_EMAIL','Verified sender email',false],['BREVO_SENDER_NAME','Sender name',false]]){const v=await ask(label,secret);if(v)vals[key]=v;}
if(!config(vals).brevo)throw Error('Incomplete or invalid configuration. Nothing saved.');if(Object.values(vals).some(v=>/[\r\n"'\\]/.test(v)))throw Error('Unsupported character in configuration; edit .env manually.');
const old=existsSync('.env')?readFileSync('.env','utf8'):'';const preserved=old.split(/\r?\n/).filter(l=>!Object.keys(vals).some(k=>new RegExp('^\\s*(?:export\\s+)?'+k+'\\s*=').test(l))).join('\n');writeFileSync('.env.marketing.tmp',preserved.trimEnd()+'\n'+Object.entries(vals).map(([k,v])=>`${k}="${v}"`).join('\n')+'\n',{mode:0o600});chmodSync('.env.marketing.tmp',0o600);renameSync('.env.marketing.tmp','.env');console.log('Configuration saved locally. Restart CRM.');}finally{rl.close();}
