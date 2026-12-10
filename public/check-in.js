(()=>{
'use strict';
const $=id=>document.getElementById(id),params=new URLSearchParams(location.search);
const badge=params.get('badge')||'',brand=params.get('brand')||'fte',edition=params.get('edition')||'';
const card=$('pass-card'),details=$('pass-details');
const logos={riyadh:'/fte-riyadh.png',bengaluru:'/fte-bengaluru.png',dubai:'/fte-dubai.png',growthx:'/gxe-brand.png',custom:'/fte-logo-original.png',default:'/fte-logo-original.png'};
const set=(id,value)=>{const el=$(id);if(el)el.textContent=String(value||'—')};
const date=value=>{if(!value)return 'As per event schedule';const d=new Date(value+'T00:00:00');return Number.isNaN(d.getTime())?value:new Intl.DateTimeFormat('en-GB',{day:'numeric',month:'long',year:'numeric'}).format(d)};
function invalid(message){card.dataset.state='invalid';details.hidden=true;set('checkin-status','PASS NOT VERIFIED');set('checkin-title','Please visit the registration desk');set('checkin-note',message||'This pass could not be verified. Event staff can assist you.');set('pass-footer-note','Do not share your QR code. Contact details are never displayed on this public verification page.')}
if(!/^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i.test(badge)){invalid('This QR code is incomplete or invalid. Please ask the registration desk for assistance.');return}
const query=new URLSearchParams({badge,brand});if(edition)query.set('edition',edition);
fetch('/api/attendee-badges/public?'+query.toString(),{method:'GET',credentials:'omit',cache:'no-store',headers:{Accept:'application/json'}})
.then(async r=>{let data;try{data=await r.json()}catch{throw Error('Verification service returned an invalid response')}if(!r.ok)throw Error(data.error||data.message||'This pass could not be verified');return data})
.then(data=>{
 const event=data.event||{},theme=Object.hasOwn(logos,event.theme)?event.theme:'default';document.body.dataset.theme=theme;
 const logo=$('pass-logo');logo.src=logos[theme];logo.onerror=()=>{logo.onerror=null;logo.src=logos.default};
 if(data.state==='valid'){card.dataset.state='valid';set('checkin-status','VALID ATTENDEE PASS');set('checkin-title','Your pass is verified');set('checkin-note','This is a valid attendee credential. Present your printed badge to event staff. Staff will complete entry check-in.')}
 else if(data.state==='checked-in'){card.dataset.state='checked-in';set('checkin-status','ALREADY CHECKED IN');set('checkin-title','This pass has already been used');set('checkin-note','The event system shows that this attendee has already checked in. Please speak to the registration desk if you need help.')}
 else{invalid('This pass is not active. Please visit the event registration desk.');return}
 set('attendee-name',data.attendee?.name);set('attendee-category',data.attendee?.category);set('event-name',event.name);set('event-location',[event.city,event.country].filter(Boolean).join(', '));set('event-date',date(event.start));set('pass-reference',data.reference);details.hidden=false;
}).catch(()=>invalid('We could not verify this pass right now. Please show your printed badge to the registration team.'));
})();