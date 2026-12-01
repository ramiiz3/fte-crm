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

// Web Push works when no CRM window is open. Do not store or display private records.
self.addEventListener('push',event=>{let data={};try{data=event.data?.json()||{};}catch{}const id=typeof data.id==='string'&&/^[a-f0-9-]{36}$/.test(data.id)?data.id:'';event.waitUntil(self.registration.showNotification('FTE CRM',{body:data.test?'Your device notifications are working.':'New CRM activity. Open your workspace to view.',icon:'/pwa-192.png',badge:'/pwa-192.png',tag:id?'fte-'+id:'fte-activity',renotify:false,data:{id}}));});
self.addEventListener('notificationclick',event=>{event.notification.close();const id=event.notification.data?.id||'';const target=new URL('/?notification='+encodeURIComponent(id),self.location.origin).href;event.waitUntil((async()=>{const clients=await self.clients.matchAll({type:'window',includeUncontrolled:true});const existing=clients.find(c=>c.url===target);if(existing)return existing.focus();return self.clients.openWindow(target);})());});
