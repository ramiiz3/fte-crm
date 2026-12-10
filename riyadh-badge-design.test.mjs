import test from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';

const app=readFileSync(new URL('./public/app.js',import.meta.url),'utf8');
const s=app.indexOf('async function badgePrintRows(rows){');
const e=app.indexOf('async function badgeAction(',s);
assert.ok(s>=0&&e>s,'Badge print renderer exists');
const r=app.slice(s,e);

test('Riyadh badge uses the supplied skyline artwork and dynamic attendee identity',()=>{
  for(const value of [
    '/riyadh-badge-header.webp','a.name','a.company','a.category',
    'riyadhDateLabel(e.start)','Hilton Riyadh','futuretechexpo.org',
    'badge-divider','badge-category','badge-meta','badge-qr-frame'
  ]) assert.ok(r.includes(value),value);
  assert.ok(r.includes("(a.company?'<p>'+esc(a.company)+'</p>':'')"));
});

test('Riyadh badge uses the original 2:3 reference proportions',()=>{
  assert.ok(r.includes('width:90.67mm;height:136mm'));
  assert.ok(r.includes('height:48.2mm'));
  assert.ok(r.includes('grid-template-columns:90.67mm 90.67mm'));
  assert.equal(90.67/136,0.6666911764705882);
});

test('attendee name and company have the large reference hierarchy',()=>{
  assert.ok(r.includes('font-size:31pt'));
  assert.ok(r.includes('font-size:16.5pt'));
  assert.ok(r.includes('flex:0 0 22.5mm'));
});

test('category is a full-width emerald band with reference scale',()=>{
  assert.ok(r.includes('flex:0 0 12.5mm;width:100%'));
  assert.ok(r.includes('font-size:20pt'));
  assert.ok(r.includes('border-radius:3.8mm'));
});

test('date and venue row uses full-size icons and dividers without tiny labels',()=>{
  assert.ok(r.includes('badge-meta-sep'));
  assert.ok(r.includes('grid-template-columns:5.2mm .28mm minmax(0,1.18fr)'));
  assert.ok(r.includes('font-size:10.8pt'));
  assert.ok(!r.includes('<small>DATE</small>'));
  assert.ok(!r.includes('<small>VENUE</small>'));
});

test('QR is centred at the reference scale and is not cropped',()=>{
  assert.ok(r.includes('width:19.5mm;height:19.5mm'));
  assert.ok(r.includes('object-fit:contain'));
});

test('footer has layered curved emerald waves and centered website branding',()=>{
  assert.ok(r.includes('badge-footer-wave'));
  assert.ok(r.includes('M0 10 C155 105 300 145 475 150'));
  assert.ok(r.includes('footer-content'));
  assert.ok(r.includes('futuretechexpo.org'));
});

test('A4 print sheets fit four 2:3 badges and centre partial batches',()=>{
  for(const value of [
    'grid-template-columns:90.67mm 90.67mm',
    'grid-auto-rows:136mm','width:196mm!important;height:283mm!important',
    'justify-content:center!important','align-content:center!important',
    'for(let i=0;i<cardHtml.length;i+=4)'
  ]) assert.ok(r.includes(value),value);
});

test('print waits for QR and skyline assets before opening the dialog',()=>{
  assert.ok(r.includes('if(imgs.some(img=>!img.naturalWidth))'));
});
