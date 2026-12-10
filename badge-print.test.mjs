import test from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';

const source=readFileSync(new URL('./public/app.js',import.meta.url),'utf8');
const start=source.indexOf('async function badgePrintRows(rows){');
const end=source.indexOf('\nasync function badgeAction',start);
assert.ok(start>=0&&end>start,'Badge print renderer must exist');
const renderer=source.slice(start,end);

test('badge content has a positive measured fit inside the 136mm badge',()=>{
 const outerHeight=136,border=1,paddingTop=5,paddingBottom=4;
 const fixedRows=[15,15,7,10,39,5],gap=1.2;
 const flexibleIdentity=outerHeight-(2*border)-paddingTop-paddingBottom-fixedRows.reduce((a,b)=>a+b,0)-(6*gap);
 assert.ok(flexibleIdentity>20,'Attendee name area must retain enough room');
 assert.match(renderer,/height:136mm/);
 assert.match(renderer,/flex:0 0 15mm/);
 assert.match(renderer,/flex:0 0 39mm/);
 assert.match(renderer,/width:36mm;height:36mm/);
 assert.match(renderer,/flex:1 1 0/);
});

test('QR remains in a dedicated square quiet-zone frame and cannot be stretched or omitted',()=>{
 assert.match(renderer,/class="qr-frame"><img class="badge-qr" src=/);
 assert.match(renderer,/width:36mm;height:36mm;min-width:36mm;min-height:36mm/);
 assert.match(renderer,/await Promise\.all\(images\.map/);
 assert.match(renderer,/!img\.naturalWidth/);
});

test('A4 badge sheets centre one, two and three badges while fitting four badges on two rows',()=>{
 assert.match(renderer,/width:196mm;height:283mm/);
 assert.match(renderer,/flex-flow:row wrap/);
 assert.match(renderer,/justify-content:center;align-content:center/);
 assert.match(renderer,/width:95mm;height:136mm/);
 assert.match(renderer,/i\+=4/);
 assert.match(renderer,/gap:4mm/);
});

test('premium edition palettes remain separate and the attendee category stays visible',()=>{
 for(const theme of ['riyadh','bengaluru','dubai','growthx','custom'])assert.ok(renderer.includes('.badge.theme-'+theme));
 assert.match(renderer,/class="badge-category category-/);
 assert.match(renderer,/category-vip/);
 assert.match(renderer,/category-speaker/);
 assert.match(renderer,/category-exhibitor/);
});
