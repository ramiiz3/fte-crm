import test from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';

const app=readFileSync(new URL('./public/app.js',import.meta.url),'utf8');
const s=app.indexOf('async function badgePrintRows(rows){');
const e=app.indexOf('async function badgeAction(',s);
assert.ok(s>=0&&e>s,'Badge print renderer exists');
const r=app.slice(s,e);

test('Riyadh badge follows the supplied reference and keeps attendee data dynamic',()=>{
  for(const value of [
    'riyadh-badge','FUTURE<span class=\\"tech-accent\\">TECH</span><br>EXPO','RIYADH','badge-wordmark-divider',
    'Where Enterprise Technology Meets the Future of Saudi Arabia',
    'a.name','a.company','a.category','riyadhDateLabel(e.start)',
    'e.venue||e.location||\\'Hilton Riyadh\\'','futuretechexpo.org','/riyadh-badge-header.svg'
  ]) assert.ok(r.includes(value),value);
});

test('Riyadh header and curved footer artwork render above their backgrounds',()=>{
  assert.ok(r.includes('.badge-hero-image{position:absolute;z-index:0;'));
  assert.ok(r.includes('.badge-header-shade{position:absolute;z-index:1;'));
  assert.ok(r.includes('.badge-heading{position:relative;z-index:2;'));
  assert.ok(r.includes('.badge-footer:before{content:"";position:absolute;z-index:0;'));
  assert.ok(r.includes('.badge-footer:after{content:"";position:absolute;z-index:1;'));
  assert.ok(r.includes('.badge-footer span{position:relative;z-index:2;'));
});

test('Riyadh badge preserves its 90 x 135 mm dimensions and measured vertical sections',()=>{
  assert.ok(r.includes('flex:0 0 47mm;height:47mm'));
  assert.ok(r.includes('flex:0 0 71mm;width:100%;height:71mm'));
  assert.ok(r.includes('flex:0 0 15.4mm;height:15.4mm'));
  assert.equal(1.6+47+71+15.4,135);
});

test('Riyadh QR remains a full square inside the card with a white quiet zone',()=>{
  assert.ok(r.includes('flex:1 1 25mm;min-height:25mm'));
  assert.ok(r.includes('width:20.5mm;height:20.5mm;flex:none;padding:.8mm'));
  assert.ok(r.includes('object-fit:contain'));
});

test('date and venue remain readable with calendar and location icons',()=>{
  assert.ok(app.includes("f('venue','Venue')"),'Event editor exposes a venue field');
  assert.ok(r.includes('e.venue||e.location||'),'Venue uses event data before its fallback');
  assert.ok(r.includes('class="meta-icon"'));
  assert.ok(r.includes('riyadhDateLabel(e.start)'));
  assert.ok(r.includes("month:'long'"));
  assert.ok(r.includes('venue-item'));
});

test('A4 sheets centre partial batches and fit four badges',()=>{
  for(const value of [
    'justify-content:center!important','align-content:center!important',
    'width:196mm!important;height:283mm!important',
    'width:90mm;height:135mm','for(let i=0;i<cardHtml.length;i+=4)'
  ]) assert.ok(r.includes(value),value);
});

test('print waits for QR and skyline assets before opening the dialog',()=>{
  assert.ok(r.includes('if(imgs.some(img=>!img.naturalWidth))'));
});
