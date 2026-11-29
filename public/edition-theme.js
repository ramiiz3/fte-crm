// Presentation only: branding is derived from the authorized workspace response.
export function editionTheme({brandId='fte',brandName='FutureTech Expo',edition}={}){
 const brand=String(brandName||'').trim()||'Event workspace';
 const title=String(edition?.name||brand);
 const base={title,brand,theme:'default',logo:'/fte-logo.png',lightLogo:'/fte-logo-light.png'};
 if(brandId!=='fte'){
  if(/^(growth\s*x\s*expo|gxe)$/i.test(brand))return {...base,theme:'growthx',logo:'/gxe-brand.png',lightLogo:'/gxe-brand.png'};
  return {...base,logo:null,lightLogo:null};
 }
 const location=String(edition?.city||'')+' '+String(edition?.name||'');
 for(const [pattern,theme,logo] of [[/\briyadh\b/i,'riyadh','/fte-riyadh.png'],[/\b(?:bengaluru|bangalore)\b/i,'bengaluru','/fte-bengaluru.png'],[/\bdubai\b/i,'dubai','/fte-dubai.png']]){
  if(pattern.test(location))return {...base,theme,logo,lightLogo:logo};
 }
 return base;
}
