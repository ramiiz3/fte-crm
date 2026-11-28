// Network-only PWA: do not put authenticated pages, API responses, invoices,
// attachments, or any other CRM data in Cache Storage.
self.addEventListener('install',()=>{self.skipWaiting();});
self.addEventListener('activate',event=>{event.waitUntil(self.clients.claim());});
self.addEventListener('fetch',event=>{
 const req=event.request;
 if(req.method!=='GET'||req.mode!=='navigate')return;
 const url=new URL(req.url);
 // Only the public app entry can show an offline message. Never intercept an API or document download.
 if(url.origin!==self.location.origin||url.pathname!=='/')return;
 event.respondWith(fetch(req,{cache:'no-store'}).catch(()=>new Response(`<!doctype html><html lang="en"><meta charset="utf-8"><meta name="viewport" content="width=device-width, initial-scale=1"><title>FTE CRM — Offline</title><h1>FTE CRM</h1><p>You are offline. Reconnect to the internet and reopen the CRM.</p><p>Business records are not available offline.</p><a href="/">Try again</a></html>`,{status:503,headers:{'Content-Type':'text/html; charset=utf-8','Cache-Control':'no-store','Content-Security-Policy':"default-src 'none'; base-uri 'none'; frame-ancestors 'none'"}})));
});
