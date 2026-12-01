const assert=require('node:assert/strict'),fs=require('node:fs'),path=require('node:path');
const {randomUUID}=require('node:crypto'),{chromium,webkit}=require('playwright');
const root=path.resolve(__dirname,'..'),old=process.env.BRIDGE_SOURCE==='members'?'https://spherier.astraliscoaching.com':'https://spherier-coachs.netlify.app',dest=process.env.BRIDGE_TARGET==='netlify'?'https://spherier-coachs-membres-tests.netlify.app':'https://spherier.astraliscoaching.com';
assert.notEqual(old,dest,'Deux domaines distincts sont requis pour tester le transfert');
const id=randomUUID(),target=randomUUID(),key=`spherier-v2-note-${id}-FON-01-01`;
const sourceHtml='<html><head><meta charset="utf-8"><script src="/member-drafts.js"></script><script src="/member-targets.js"></script><script src="/member-source-entry.js"></script></head><body><p>Ancien Sphérier</p><script>SpherierSourceReady.then(()=>{document.body.dataset.booted="yes"})</script></body></html>';
const receiveHtml='<html><head><meta charset="utf-8"></head><body><main><h1>Reprendre mon travail</h1><p id="status"></p></main><script src="/member-drafts.js"></script><script src="/member-origins.js"></script><script src="/member-receive.js"></script></body></html>';
(async()=>{
 const browser=await(process.env.BROWSER==='webkit'?webkit:chromium).launch({headless:true});
 try{
  async function scenario({status='migrated',draft='Texte local',failStorage=false,failState=false,localConflict=false}={}){
   const context=await browser.newContext();
   await context.addInitScript(({old,dest,key,draft,failStorage,localConflict,target,id})=>{
    if(location.origin===old&&draft!==null)localStorage.setItem(key,draft);
    if(location.origin===dest&&localConflict)localStorage.setItem(key.replace(id,target),'Déjà sur le nouvel appareil');
    if(location.origin===dest&&failStorage)Storage.prototype.setItem=function(){throw Error('Stockage indisponible');};
   },{old,dest,key,draft,failStorage,localConflict,target,id});
   await context.route('**/*',async route=>{
    const u=new URL(route.request().url());let body,type='text/html';
    if(![old,dest].includes(u.origin))return route.abort();
    if(u.pathname==='/api/member-route'){type='application/json';body=JSON.stringify({status,destination:dest+'/?c='+target});}
    else if(u.pathname==='/api/state'){if(failState)return route.fulfill({status:503,body:'{}'});type='application/json';body=JSON.stringify({notes:{'FON-01-01':{texte:'Texte du serveur'}},snapshot:null});}
    else if(u.pathname==='/member-targets.js'){type='text/javascript';body='window.SpherierTransferDestinations='+JSON.stringify([dest]);}
    else if(u.pathname==='/member-origins.js'){type='text/javascript';body='window.SpherierTransferOrigins='+JSON.stringify([old]);}
    else if(['/member-drafts.js','/member-source-entry.js','/member-receive.js'].includes(u.pathname)){type='text/javascript';body=fs.readFileSync(path.join(root,'members/browser',u.pathname.replace('/member-','')),'utf8');}
    else body=u.origin===old?sourceHtml:u.pathname==='/members-transfer.html'?receiveHtml:'<p>Espace membre</p>';
    return route.fulfill({contentType:type+'; charset=utf-8',body});
   });
   const page=await context.newPage();await page.goto(old+'/?c='+id);return {context,page};
  }
  let {context,page}=await scenario({status:'legacy'});
  await page.waitForFunction(()=>document.body.dataset.booted==='yes');assert.equal(await page.locator('#member-transition').count(),0);await context.close();
  ({context,page}=await scenario({status:'migrating'}));await page.getByText('Ton espace est en cours de transfert.',{exact:false}).waitFor();assert.equal(await page.getAttribute('body','data-booted'),null);await context.close();
  ({context,page}=await scenario({draft:null}));await page.waitForURL(dest+'/?c='+target);await context.close();
  for(const options of [{},{failStorage:true},{failState:true},{localConflict:true}]){
   ({context,page}=await scenario(options));
   const popupPromise=page.waitForEvent('popup');await page.getByRole('button',{name:'Reprendre mon travail dans mon nouvel espace'}).click();const popup=await popupPromise;
   if(options.failState){await popup.getByText('Ton espace membre doit être actif',{exact:false}).waitFor();assert.equal(await page.evaluate(k=>localStorage.getItem(k),key),'Texte local');await context.close();continue;}
   await popup.getByText('Dans ton espace : Texte du serveur').waitFor();await popup.getByText('Brouillon sur cet appareil : Texte local').waitFor();
   await popup.evaluate(origin=>opener.postMessage({type:'spherier-received',nonce:crypto.randomUUID()},origin),old);
   assert.equal(await page.evaluate(k=>localStorage.getItem(k),key),'Texte local','un faux accusé ne supprime rien');
   await popup.getByRole('button',{name:'Reprendre ces brouillons'}).click();
   if(options.failStorage||options.localConflict){await popup.locator('#status').filter({hasText:options.failStorage?'Stockage indisponible':'Un autre brouillon'}).waitFor();assert.equal(await page.evaluate(k=>localStorage.getItem(k),key),'Texte local');}
   else{await page.getByText('Ton travail a été repris dans le nouvel onglet.',{exact:false}).waitFor({timeout:5000}).catch(async e=>{console.error({source:await page.locator('body').innerText(),receiver:await popup.locator('body').innerText()});throw e;});assert.equal(await page.evaluate(k=>localStorage.getItem(k),key),null);assert.equal(await popup.evaluate(k=>localStorage.getItem(k),key.replace(id,target)),'Texte local');}
   await context.close();
  }
  console.log('Passage entre domaines : prospect inchangé, transfert en cours, redirection, accord explicite, faux accusé refusé, panne et stockage indisponible conservés : OK ('+(process.env.BROWSER||'chromium')+')');
 }finally{await browser.close();}
})().catch(e=>{console.error(e);process.exitCode=1;});
