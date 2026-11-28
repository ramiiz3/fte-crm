import {mkdtemp,writeFile,readFile,rm} from 'node:fs/promises';
import {existsSync} from 'node:fs';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import {pathToFileURL} from 'node:url';
import {execFile} from 'node:child_process';
import {promisify} from 'node:util';
import {createHash,randomUUID} from 'node:crypto';
import {brevo} from './marketing.mjs';
const run=promisify(execFile), fail=(status,message)=>{throw Object.assign(Error(message),{status});};
export async function invoicePDF(html,logo,{browser=process.env.FTE_CHROME_PATH, testNoSandbox=false}={}){
 const exe=browser||['/Applications/Google Chrome.app/Contents/MacOS/Google Chrome',join(process.env.HOME||'/','Applications/Google Chrome.app/Contents/MacOS/Google Chrome'),'/usr/bin/google-chrome','/usr/bin/chromium'].find(existsSync);
 if(!exe)fail(503,'Chrome not found. Install Chrome or configure FTE_CHROME_PATH.');
 const dir=await mkdtemp(join(tmpdir(),'fte-invoice-'));
 try{const src=join(dir,'invoice.html'),dest=join(dir,'invoice.pdf');const image='data:image/png;base64,'+(await readFile(logo)).toString('base64');const safe=html.replace(/<script\b[^>]*>[\s\S]*?<\/script>/gi,'').replace('<head>','<head><meta http-equiv="Content-Security-Policy" content="default-src \'none\'; img-src data:; style-src \'unsafe-inline\'; base-uri \'none\'; form-action \'none\'">').replace('src="/fte-logo-light.png"','src="'+image+'"');await writeFile(src,safe,{mode:0o600});
 await run(exe,['--headless','--disable-gpu','--disable-extensions','--disable-background-networking','--no-first-run','--no-default-browser-check','--no-pdf-header-footer','--user-data-dir='+join(dir,'profile'),'--print-to-pdf='+dest,...(testNoSandbox?['--no-sandbox']:[]),pathToFileURL(src).href],{timeout:45000,maxBuffer:1024*1024});const pdf=await readFile(dest);if(pdf.length>5e6||pdf.subarray(0,5).toString()!=='%PDF-')fail(500,'Invalid or oversized invoice PDF');return pdf;
 }catch(e){if(e.status)throw e;fail(503,'Could not generate invoice PDF with Chrome. Check that Chrome is installed and can run in headless mode.');}finally{await rm(dir,{recursive:true,force:true,maxRetries:3,retryDelay:100}).catch(()=>{});}
}
export async function sendInvoicePDF({email,number,pdf,client},env=process.env,request=fetch){return brevo('smtp/email','POST',{sender:{email:env.BREVO_SENDER_EMAIL,name:env.BREVO_SENDER_NAME||'FutureTech Expo'},to:[{email}],subject:'FutureTech Expo | Invoice '+number,textContent:'Dear '+(client||'Client')+',\n\nPlease find your FutureTech Expo invoice attached.\n\nKind regards,\nFutureTech Expo',attachment:[{name:number+'.pdf',content:pdf.toString('base64')}]},env,request);}
export function installInvoiceDelivery(db){db.exec('CREATE TABLE IF NOT EXISTS invoice_email_log(id TEXT PRIMARY KEY,invoice_id TEXT NOT NULL,email TEXT NOT NULL,digest TEXT NOT NULL,status TEXT NOT NULL,created TEXT NOT NULL,provider TEXT NOT NULL)');return {history:id=>db.prepare('SELECT email,status,created,provider FROM invoice_email_log WHERE invoice_id=? ORDER BY created DESC').all(String(id||'')),reserve(id,email,html,at){const digest=createHash('sha256').update(html).digest('hex');if(db.prepare("SELECT id FROM invoice_email_log WHERE invoice_id=? AND email=? AND digest=? AND status<>'Rejected'").get(id,email,digest))fail(409,'This invoice version was already submitted or is awaiting review. Check Brevo delivery history before resending.');const key=randomUUID();db.prepare('INSERT INTO invoice_email_log VALUES(?,?,?,?,?,?,?)').run(key,id,email,digest,'Submitting',at,'');return key;},finish(id,status,provider){db.prepare('UPDATE invoice_email_log SET status=?,provider=? WHERE id=?').run(status,provider,id);}};}
