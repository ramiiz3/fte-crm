import test from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';

const app=readFileSync(new URL('./public/app.js',import.meta.url),'utf8');
const start=app.indexOf('async function badgePrintRows(rows){');
const end=app.indexOf('\\nasync function badgeAction',start);
assert.ok(start>=0&&end>start,'Badge print function must be present');
const source=app.slice(start,end);

test('badge layout dimensions reserve the complete QR row and footer',()=>{
 const outer=136, borders=2, padding=9;
 const rows=[14,15,7.2,18,11,37,5.5], gaps=6*1.1;
 assert.ok(outer-borders-padding-rows.reduce((a,b)=>a+b,0)-gaps>=0,'Minimum grid rows must fit inside the badge');
 assert.ok(source.includes('grid-template-rows:14mm 15mm 7.2mm minmax(18mm,1fr) 11mm 37mm 5.5mm'));
 assert.ok(source.includes('width:35mm;height:35mm;min-width:35mm;min-height:35mm'));
});

test('QR stays inside a white quiet-zone frame and is checked before printing',()=>{
 assert.ok(source.includes('class="qr-frame"><img class="badge-qr"'));
 assert.ok(source.includes('object-fit:contain'));
 assert.ok(source.includes("if(images.some(img=>!img.naturalWidth))"));
 assert.ok(source.includes('await Promise.all(images.map(imageReady))'));
});

test('single and partial attendee batches are centred on an A4 sheet',()=>{
 assert.ok(source.includes('width:196mm;height:283mm'));
 assert.ok(source.includes('display:flex;flex-flow:row wrap;justify-content:center;align-content:center;gap:4mm'));
 assert.ok(source.includes('for(let i=0;i<cardHtml.length;i+=4)'));
});

test('premium event themes and category treatments are retained',()=>{
 for(const theme of ['riyadh','bengaluru','dubai','growthx','custom'])assert.ok(source.includes('.badge.theme-'+theme));
 for(const category of ['vip','speaker','exhibitor'])assert.ok(source.includes('category-'+category));
});
