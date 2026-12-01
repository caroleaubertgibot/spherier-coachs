'use strict';
const fs=require('node:fs'),path=require('node:path'),assert=require('node:assert/strict'),{randomUUID}=require('node:crypto');
const {chromium,webkit}=require('playwright');
const old='https://spherier-coachs.netlify.app',dest='https://spherier-coachs-membres-pyxis.netlify.app';
const id=randomUUID(),key=`spherier-v2-note-${id}-FON-01-01`;
const sourceHtml='<html><head><script src="/member-drafts.js"></script><script src="/member-targets.js"></script><script src="/member-source-entry.js"></script></head><body>Ancien espace<script>SpherierSourceReady.then(()=>{document.body.dataset.booted="yes"})</script></body></html>';
(async()=>{
 const browser=await(process.env.BROWSER==='webkit'?webkit:chromium).launch({headless:true});
 try{
  for(const scenario of ['normal','storage-unavailable','prospect','invalid-destination']){
   const context=await browser.newContext();let writes=0,bridgeOpened=false;
   try{
    await context.addInitScript(({old,key,scenario})=>{
     if(location.origin===old){
      localStorage.setItem(key,'Ancien brouillon à conserver sur cet appareil');
      if(scenario==='storage-unavailable')Storage.prototype.getItem=function(){throw Error('Storage unavailable');};
     }
    },{old,key,scenario});
    await context.route('**/*',async route=>{
     const u=new URL(route.request().url());if(![old,dest].includes(u.origin))return route.abort();
     if(route.request().method()!=='GET')writes++;
     if(u.pathname==='/members-transfer.html')bridgeOpened=true;
     let body,type='text/html';
     if(u.pathname==='/api/member-route'){
      type='application/json';body=JSON.stringify({status:scenario==='prospect'?'legacy':'migrated',destination:(scenario==='invalid-destination'?'https://evil.example':dest)+'/?c='+id,draftPolicy:'server'});
     }else if(u.pathname==='/member-targets.js'){type='text/javascript';body='window.SpherierTransferDestinations='+JSON.stringify([dest]);}
     else if(['/member-drafts.js','/member-source-entry.js'].includes(u.pathname)){type='text/javascript';body=fs.readFileSync(path.join(__dirname,'../members/browser',u.pathname.replace('/member-','')),'utf8');}
     else body=u.origin===old?sourceHtml:'<html><body>Espace membres</body></html>';
     await route.fulfill({contentType:type+'; charset=utf-8',body});
    });
    const page=await context.newPage();await page.goto(old+'/?c='+id);
    if(scenario==='prospect'){await page.waitForFunction(()=>document.body.dataset.booted==='yes');assert.equal(new URL(page.url()).origin,old);}
    else if(scenario==='invalid-destination'){await page.getByText('Destination invalide',{exact:true}).waitFor();assert.equal(new URL(page.url()).origin,old);}
    else await page.waitForURL(dest+'/?c='+id);
    const state=await context.storageState();
    assert.equal(state.origins.find(o=>o.origin===old).localStorage.find(x=>x.name===key).value,'Ancien brouillon à conserver sur cet appareil');
    assert(!state.origins.find(o=>o.origin===dest)?.localStorage.some(x=>x.name===key));
    assert.equal(writes,0);assert.equal(bridgeOpened,false);assert.equal(context.pages().length,1);
   }finally{await context.close();}
  }
  console.log('Reprise archive : redirection sans réinjecter un brouillon, stockage refusé toléré, copie locale conservée, prospect inchangé, destination étrangère refusée : OK ('+(process.env.BROWSER||'chromium')+')');
 }finally{await browser.close();}
})().catch(error=>{console.error(error);process.exitCode=1;});
