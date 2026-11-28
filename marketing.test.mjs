import {test} from 'node:test';import assert from 'node:assert/strict';import {config,campaignHtml,mailerSnapshot,createDraft} from './marketing.mjs';
const env={FTE_SUPABASE_URL:'https://test.supabase.co',FTE_SUPABASE_ANON_KEY:'fake-public-key',BREVO_API_KEY:'fake',BREVO_SENDER_EMAIL:'events@example.com',BREVO_FOLDER_ID:'2',BREVO_POSTAL_ADDRESS:'FTE & Co'};
const response=(data,status=200)=>new Response(status===204?null:JSON.stringify(data),{status});
test('Mailer import uses user access token and owner filter, never a service-role key',async()=>{const calls=[];const mock=async(url,options)=>{calls.push({url,options});if(url.includes('/auth/'))return response({access_token:'user-token',user:{id:'user-1'}});return response([{id:'row1'}]);};const result=await mailerSnapshot('test@example.com','fake-password',env,mock);assert.equal(result.contacts.length,1);assert.equal(calls.length,4);for(const call of calls.slice(1)){assert.equal(call.options.headers.Authorization,'Bearer user-token');assert.equal(new URL(call.url).searchParams.get('user_id'),'eq.user-1');assert.equal(call.options.method,undefined);}assert.equal(config({...env,FTE_SUPABASE_URL:'http://localhost'}).supabase,false);});
test('Draft creation never requests sending, skips provider-blocked contact and preserves existing suppression',async()=>{const calls=[];const mock=async(url,o)=>{calls.push({url,o});if(url.endsWith('contacts/lists'))return response({id:8},201);if(url.includes('blocked%40'))return response({emailBlacklisted:true});if(url.includes('old%40')&&o.method==='GET')return response({emailBlacklisted:false});if(url.includes('new%40'))return response({},404);if(o.method==='PUT')return response(null,204);if(url.endsWith('/contacts'))return response({id:9},201);if(url.endsWith('emailCampaigns'))return response({id:10},201);throw Error(url);};const result=await createDraft({id:'c',name:'Test',subject:'Hello',body:'<unsafe> {{name}}',format:'Text'},['blocked','old','new'].map(v=>({email:v+'@example.com'})),env,mock);assert.deepEqual(result,{listId:8,campaignId:10,included:2,blocked:1});const put=JSON.parse(calls.find(c=>c.o.method==='PUT').o.body);assert.deepEqual(put,{listIds:[8]});const draft=JSON.parse(calls.at(-1).o.body);assert.deepEqual(draft.recipients,{listIds:[8]});assert.ok(!('scheduledAt' in draft));assert.ok(draft.htmlContent.includes('{{ unsubscribe }}'));assert.ok(draft.htmlContent.includes('&lt;unsafe&gt;'));assert.ok(!calls.some(c=>c.url.includes('sendNow')));assert.ok(campaignHtml({format:'HTML',body:'<body><a href="{{unsubscribe_url}}">x</a></body>'},'Address').includes('href="{{ unsubscribe }}"'));});

test('Standalone campaign test targets only the entered test mailbox, not the marketing audience',async()=>{const {sendCampaignTest}=await import('./marketing.mjs');const calls=[];const request=async(url,o)=>{calls.push({url,method:o.method,body:JSON.parse(o.body)});if(url.endsWith('/emailCampaigns'))return response({id:41},201);if(url.endsWith('/41/sendTest'))return response(null,204);throw Error('Unexpected provider request');};const c={id:'c',name:'AI Partner',subject:'Real subject',body:'<p>Preview</p>',format:'HTML',audienceIds:'ai'};assert.deepEqual(await sendCampaignTest(c,'test@example.com',env,request),{id:41});assert.equal(calls.length,2);assert.equal(calls[0].body.subject,'Real subject');assert.ok(!('recipients' in calls[0].body));assert.ok(!('scheduledAt' in calls[0].body));assert.deepEqual(calls[1].body,{emailTo:['test@example.com']});assert.ok(!calls.some(x=>x.url.includes('sendNow')||x.url.includes('/contacts')));});

test('Minimal Brevo setup automatically creates and reuses folder; test sends to one mailbox',async()=>{
 const {resolveCampaignFolder,sendCampaignTest}=await import('./marketing.mjs');const minimal={BREVO_API_KEY:'fake',BREVO_SENDER_EMAIL:'info@example.com'};
 assert.equal(config(minimal).brevo,true);assert.equal(config({...minimal,BREVO_SENDER_EMAIL:'invalid'}).brevo,false);
 const calls=[];let folder=false;
 const request=async(url,o)=>{const body=o.body?JSON.parse(o.body):null;calls.push({url,method:o.method,body});
 if(url.endsWith('/account'))return response({address:{street:'1 Main Street',city:'Dubai',country:'UAE'}});
 if(url.includes('/contacts/folders?'))return response({folders:folder?[{name:'FTE CRM Campaigns',id:19}]:[{name:'Other',id:7}]});
 if(url.endsWith('/contacts/folders')&&o.method==='POST'){folder=true;return response({id:19},201);}
 if(url.endsWith('/contacts/lists')){if(body.folderId===999)return response({},404);assert.equal(body.folderId,19);return response({id:20},201);}
 if(url.includes('contacts/one%40')&&o.method==='GET')return response({},404);
 if(url.endsWith('/contacts'))return response({id:21},201);
 if(url.endsWith('/emailCampaigns'))return response({id:22},201);
 if(url.endsWith('/22/sendTest'))return response(null,204);throw Error(url);
 };
 const c={id:'c',name:'Campaign',subject:'Subject',body:'Hi',format:'Text'};
 await sendCampaignTest(c,'test@example.com',minimal,request);assert.equal(calls.length,2);assert.ok(!calls.some(x=>x.url.endsWith('/account')));assert.ok(!calls.some(x=>x.url.includes('/contacts')));assert.deepEqual(calls.at(-1).body,{emailTo:['test@example.com']});
 await createDraft(c,[{email:'one@example.com'}],{...minimal,BREVO_FOLDER_ID:'999'},request);assert.equal(await resolveCampaignFolder(minimal,request),19);assert.equal(calls.filter(x=>x.url.endsWith('/contacts/folders')&&x.method==='POST').length,1);
 const draft=calls.filter(x=>x.url.endsWith('/emailCampaigns')).at(-1).body;assert.deepEqual(draft.recipients,{listIds:[20]});assert.match(draft.htmlContent,/1 Main Street, Dubai, UAE/);assert.match(draft.htmlContent,/unsubscribe/);assert.ok(!calls.some(x=>x.url.endsWith('/sendNow')));
});
test('Missing postal address permits test but blocks bulk contact upload',async()=>{
 const {sendCampaignTest}=await import('./marketing.mjs');const minimal={BREVO_API_KEY:'fake',BREVO_SENDER_EMAIL:'info@example.com'};const calls=[];
 const request=async(url,o)=>{calls.push(url);if(url.endsWith('/account'))return response({});if(url.endsWith('/emailCampaigns'))return response({id:42},201);if(url.endsWith('/42/sendTest'))return response(null,204);throw Error(url);};
 const c={id:'c',name:'Campaign',subject:'Subject',body:'Hi',format:'Text'};
 await sendCampaignTest(c,'test@example.com',minimal,request);await assert.rejects(createDraft(c,[{email:'one@example.com'}],minimal,request),/business mailing address/);assert.ok(!calls.some(x=>x.includes('/contacts')));
});


test('Test works with a campaign-only key that cannot read the account profile',async()=>{
 const {sendCampaignTest}=await import('./marketing.mjs');const calls=[];
 const request=async(url,o)=>{calls.push(url);if(url.endsWith('/account'))return response({code:'unauthorized',message:'Access denied for resource account'},401);if(url.endsWith('/emailCampaigns'))return response({id:43},201);if(url.endsWith('/43/sendTest'))return response(null,204);throw Error('Unexpected provider request');};
 await sendCampaignTest({name:'Test',subject:'Subject',body:'Hi',format:'Text'},'test@example.com',{BREVO_API_KEY:'fake',BREVO_SENDER_EMAIL:'info@example.com'},request);
 assert.equal(calls.length,2);assert.ok(!calls.some(x=>x.endsWith('/account')));
});
test('Brevo failure identifies the rejected operation and redacts the key',async()=>{
 const {brevo}=await import('./marketing.mjs');const key='xkeysib-test-secret';
 await assert.rejects(brevo('emailCampaigns/43/sendTest','POST',{emailTo:['test@example.com']},{BREVO_API_KEY:key},async()=>response({code:'unauthorized',message:'Access denied for key '+key},401)),e=>{
  assert.equal(e.providerStatus,401);assert.match(e.message,/POST emailCampaigns\/:id\/sendTest/);assert.match(e.message,/unauthorized: Access denied/);assert.ok(!e.message.includes(key));return true;
 });
});
