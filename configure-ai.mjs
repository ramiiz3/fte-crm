// Mac-only local configuration. No network calls or changes to CRM data.
import fs from 'node:fs';
import {execFileSync} from 'node:child_process';
import {randomUUID} from 'node:crypto';
import net from 'node:net';
const running=await new Promise(resolve=>{const s=net.createConnection({host:'127.0.0.1',port:3000});s.once('connect',()=>{s.destroy();resolve(true)});s.once('error',()=>resolve(false));s.setTimeout(1000,()=>{s.destroy();resolve(false)});});
if(running)throw Error('Stop FTE CRM with Control+C before configuring.');
if(!fs.existsSync('server.mjs')||!fs.existsSync('intelligence-ai.mjs'))throw Error('Run from your FTE-CRM project folder.');
let key;try{key=execFileSync('osascript',['-e','text returned of (display dialog "Paste your OpenAI API key (not a Brevo key)" default answer "" with hidden answer)'],{encoding:'utf8',stdio:['ignore','pipe','ignore']}).trim();}catch{console.error('Configuration cancelled. Nothing changed.');process.exit(1);}
if(!/^sk-[A-Za-z0-9_-]{15,}$/.test(key))throw Error('Invalid OpenAI key format. Nothing changed.');
const file='.env';const existing=fs.existsSync(file)?fs.readFileSync(file,'utf8'):'';const keep=existing.split(/\r?\n/).filter(l=>!/^\s*(?:export\s+)?OPENAI_API_KEY\s*=/.test(l)).join('\n').trimEnd();const temp='.env.ai-'+randomUUID()+'.tmp';try{fs.writeFileSync(temp,(keep?keep+'\n':'')+'OPENAI_API_KEY="'+key+'"\n',{mode:0o600,flag:'wx'});fs.renameSync(temp,file);}finally{fs.rmSync(temp,{force:true});}console.log('OpenAI API key saved locally. Existing Brevo settings retained. Live AI connection is not yet verified. Restart with npm start.');
