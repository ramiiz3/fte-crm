(()=> {
'use strict';
const $=id=>document.getElementById(id);
const params=new URLSearchParams(location.search);
const token=params.get('token')||'';
const card=$('contact-card'),details=$('contact-details');
const logos={riyadh:'/fte-riyadh.png',bengaluru:'/fte-bengaluru.png',dubai:'/fte-dubai.png',growthx:'/gxe-brand.png',custom:'/fte-logo-original.png',default:'/fte-logo-original.png'};
const set=(id,value)=>{const el=$(id);if(el)el.textContent=String(value||'');};
const row=(rowId,valueId,value,href)=>{
 const container=$(rowId),field=$(valueId);
 if(!value){container.hidden=true;return;}
 field.textContent=String(value);if(href)field.href=href;container.hidden=false;
};
function invalid(message){
 card.dataset.state='invalid';details.hidden=true;$('save-contact').hidden=true;
 set('contact-status','CONTACT CARD UNAVAILABLE');set('contact-name','Contact details cannot be displayed');
 set('contact-role','');set('contact-company','');set('contact-help',message||'This contact card is no longer available. Please ask the attendee for their details.');
}
if(!/^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i.test(token)){
 invalid('This QR link is incomplete or invalid. Please scan the QR code on the attendee badge again.');return;
}
fetch('/api/attendee-contact-qr/public?token='+encodeURIComponent(token),{method:'GET',credentials:'omit',cache:'no-store',headers:{Accept:'application/json'}})
.then(async response=>{
 let data;try{data=await response.json();}catch{throw Error('The contact service returned an invalid response.');}
 if(!response.ok)throw Error(data.error||'This contact card is not available.');
 return data;
})
.then(data=>{
 if(!data.valid||!data.contact){invalid('This contact card is no longer available.');return;}
 const contact=data.contact,event=data.event||{},theme=Object.hasOwn(logos,event.theme)?event.theme:'default';
 document.body.dataset.theme=theme;
 const logo=$('contact-logo');logo.src=logos[theme];logo.onerror=()=>{logo.onerror=null;logo.src=logos.default;};
 document.title=(contact.name||'Attendee')+' · Contact';
 set('contact-status','ATTENDEE CONTACT');
 set('contact-name',contact.name);
 set('contact-role',contact.title);
 set('contact-company',contact.company);
 set('contact-category',contact.category);
 if(!contact.title)$('contact-role').hidden=true;
 if(!contact.company)$('contact-company').hidden=true;
 row('phone-row','contact-phone',contact.phone,contact.phone?'tel:'+contact.phone:'');
 row('email-row','contact-email',contact.email,contact.email?'mailto:'+contact.email:'');
 let linkedin='';
 try{const url=new URL(contact.linkedin);if(['https:','http:'].includes(url.protocol))linkedin=url.href;}catch{}
 row('linkedin-row','contact-linkedin',linkedin?'Open LinkedIn profile':'',linkedin);
 row('country-row','contact-country',contact.country,'');
 set('contact-event-name',event.name||contact.eventName||'FutureTech Expo');
 set('contact-event-location',[event.city,event.country].filter(Boolean).join(', '));
 $('save-contact').href=data.vcardUrl;
 $('save-contact').hidden=false;
 details.hidden=false;
 set('contact-help','Tap Save contact to phone. Open the downloaded .vcf file and choose Add to Contacts. No CRM sign-in is required.');
 card.dataset.state='ready';
}).catch(error=>invalid(error.message));
})();