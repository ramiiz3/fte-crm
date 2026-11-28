// Keep the installation action independent of the CRM router and account data.
let installPrompt=null;
const standalone=()=>window.matchMedia('(display-mode: standalone)').matches||navigator.standalone===true;
function markInstalled(){document.documentElement.classList.toggle('pwa-installed',standalone());}
markInstalled();
window.matchMedia('(display-mode: standalone)').addEventListener?.('change',markInstalled);
window.addEventListener('beforeinstallprompt',event=>{event.preventDefault();installPrompt=event;});
window.addEventListener('appinstalled',()=>{installPrompt=null;document.documentElement.classList.add('pwa-installed');});
function help(){
 const iOS=/iPad|iPhone|iPod/.test(navigator.userAgent)||(navigator.platform==='MacIntel'&&navigator.maxTouchPoints>1);
 const android=/Android/i.test(navigator.userAgent);
 const safari=/Safari/.test(navigator.userAgent)&&!/Chrome|Chromium|Edg|CriOS|FxiOS|OPR/.test(navigator.userAgent);
 const text=!window.isSecureContext?'Open this CRM over HTTPS (or localhost) before installing.':iOS?'Open this site in Safari, tap Share, then Add to Home Screen. On supported iOS versions, enable Open as Web App if offered.':android?'Open the Chrome menu (⋮), then Install app or Add to Home screen.':safari?'In Safari on supported macOS versions, select File → Add to Dock.':'In Chrome or Edge, use the install icon in the address bar, or the browser menu’s Install app option. If unavailable, reload after the first visit and check that you are using a supported browser.';
 document.getElementById('pwa-instructions').textContent=text;
 const dialog=document.getElementById('pwa-help');if(!dialog.open)dialog.showModal();
}
let prompting=false;
document.addEventListener('click',async event=>{
 const button=event.target.closest?.('[data-pwa-install]');if(!button||prompting)return;event.preventDefault();
 if(!installPrompt){help();return;}
 const prompt=installPrompt;installPrompt=null;prompting=true;
 try{await prompt.prompt();await prompt.userChoice;}catch{help();}finally{prompting=false;}
});
if(window.isSecureContext&&'serviceWorker' in navigator){navigator.serviceWorker.register('/sw.js',{scope:'/',updateViaCache:'none'}).catch(()=>console.warn('FTE CRM app installation registration unavailable.'));}
