import {test} from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync,existsSync} from 'node:fs';
import {editionTheme} from './public/edition-theme.js';
test('edition branding follows authorized brand and event with default fallback',()=>{
 for(const [city,theme,logo] of [['Riyadh','riyadh','fte-riyadh.png'],['Dubai','dubai','fte-dubai.png'],['Bengaluru','bengaluru','fte-bengaluru.png'],['Bangalore','bengaluru','fte-bengaluru.png']]){
  const a=editionTheme({edition:{name:'FTE '+city,city}});assert.equal(a.theme,theme);assert.equal(a.logo,'/'+logo);assert.equal(a.lightLogo,a.logo);
 }
 assert.equal(editionTheme().theme,'default');assert.equal(editionTheme({edition:{name:'Unknown'}}).logo,'/fte-logo.png');
 const a=editionTheme({brandId:'gxe-1',brandName:'GrowthX Expo',edition:{city:'Riyadh'}});assert.equal(a.theme,'growthx');assert.equal(a.logo,'/gxe-brand.png');
 for(const city of ['Dubai','Riyadh','Bengaluru','']){
  const other=editionTheme({brandId:'new',brandName:'9Times',edition:city?{city}:undefined});
  assert.equal(other.theme,'default');assert.equal(other.logo,null);assert.equal(other.lightLogo,null);assert.equal(other.brand,'9Times');
 }
});
test('transparent brand assets are included in the deployment manifest and static routes',()=>{
 const manifest=JSON.parse(readFileSync('deployment-files.json','utf8')),server=readFileSync('server.mjs','utf8');
 for(const f of ['edition-theme.js','fte-riyadh.png','fte-bengaluru.png','fte-dubai.png','gxe-brand.png']){assert.ok(existsSync('public/'+f));assert.ok(manifest.includes('public/'+f));assert.ok(server.includes("'/"+f+"'"));if(f.endsWith('.png')){const b=readFileSync('public/'+f);assert.equal(b[25],6,'RGBA PNG expected');}}
});

test('automatic workspace colour and both logos follow the same authorized edition',()=>{
 const app=readFileSync('public/app.js','utf8'),html=readFileSync('public/index.html','utf8');
 assert.match(app,/edition:R\('events'\)\.find\(e=>e.id===state.edition\)/);
 assert.match(app,/dataset\.editionTheme=appearance\.theme/);
 assert.match(app,/workspaceLogo\(appearance\)/);assert.match(app,/src="\$\{esc\(appearance.logo\)\}"/);
 assert.doesNotMatch(app,/workspace-colour|saveWorkspaceColour|getWorkspaceColour|colourControl/);
 assert.match(html,/style\.css\?v=5\.0-default-blue14/);
});
test('whole workspace uses edition surfaces in both modes; blue remains original',()=>{
 const css=readFileSync('public/style.css','utf8');
 for(const edition of ['riyadh','bengaluru','growthx','custom'])for(const prefix of ['body','body.light']){
  const marker=prefix+'[data-edition-theme="'+edition+'"]{';
  const declarations=css.split(marker).slice(1).map(x=>x.split('}')[0]);
  assert.ok(declarations.some(x=>['--bg:','--sidebar:','--panel:','--panel2:','--surface:','--line:','--text:','--muted:'].every(key=>x.includes(key))),edition+' '+prefix);
 }
 assert.doesNotMatch(css,/workspace-colour|body(?:\.light)?\[data-edition-theme="dubai"\]\{/);
 assert.match(css,/\.sidebar \.fte-logo\{background:transparent;border-radius:0;padding:0/);
 assert.doesNotMatch(css,/\.sidebar \.fte-logo\{background:#101b2b/);
});
