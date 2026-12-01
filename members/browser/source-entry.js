(function(){
 'use strict';
 const targetOrigins=window.SpherierTransferDestinations||['https://spherier.astraliscoaching.com'];
 const transfer=window.SpherierDraftTransfer;
 const id=new URL(location.href).searchParams.get('c');
 let resolve;window.SpherierSourceReady=new Promise(r=>{resolve=r;});
 if(!id||!transfer.UUID.test(id)){resolve();return;}
 async function panel(text,button,action){
  if(document.readyState==='loading')await new Promise(r=>document.addEventListener('DOMContentLoaded',r,{once:true}));
  let main=document.getElementById('member-transition');
  if(!main){document.body.replaceChildren();main=document.createElement('main');main.id='member-transition';main.style.cssText='max-width:640px;margin:12vh auto;padding:24px;font:18px/1.6 system-ui;color:#233328;background:#f4efeb;border-radius:12px';document.body.append(main);}
  main.replaceChildren();const h=document.createElement('h1');h.textContent='Ton espace membre';main.append(h);
  const p=document.createElement('p');p.textContent=text;main.append(p);
  if(button){const b=document.createElement('button');b.textContent=button;b.style.cssText='padding:14px 20px;font:inherit;cursor:pointer';b.onclick=action;main.append(b);}
 }
 async function start(){
  try{
   const response=await fetch('/api/member-route?uuid='+encodeURIComponent(id),{cache:'no-store',signal:AbortSignal.timeout(15000)});
   if(!response.ok)throw Error('La vérification de ton espace est indisponible. Tes brouillons restent sur cet appareil.');
   const data=await response.json();
   if(data.status==='legacy'){
    // A temporary transition screen replaced the original DOM. If the transfer
    // was cancelled, reload the source page before allowing its app to start.
    if(document.getElementById('member-transition'))location.reload();
    else resolve();
    return;
   }
   if(data.status==='migrating')return panel('Ton espace est en cours de transfert. Tes données sont conservées. Réessaie dans quelques instants.','Réessayer',start);
   const destination=new URL(data.destination);
   if(data.status!=='migrated'||!Array.isArray(targetOrigins)||!targetOrigins.includes(destination.origin)||destination.username||destination.password||destination.pathname!=='/'||!transfer.UUID.test(destination.searchParams.get('c')||''))throw Error('Destination invalide');
   // The accepted export is authoritative for this cutover. Keep any local
   // draft untouched, and never inject it over the member's saved destination.
   if(data.draftPolicy==='server'){location.replace(destination.href);return;}
   let records;try{records=transfer.collect(localStorage,id.toLowerCase());}catch(e){throw Error(e.message||'Impossible de vérifier les brouillons sur cet appareil.');}
   if(!records.length){location.replace(destination.href);return;}
   await panel('Du travail reste enregistré sur cet appareil. Reprends-le dans ton nouvel espace avant de continuer.','Reprendre mon travail dans mon nouvel espace',()=>openTransfer(destination,records));
  }catch(e){await panel(e.message||'Vérification impossible. Tes brouillons sont conservés.','Réessayer',start);}
 }
 function openTransfer(destination,records){
  const targetOrigin=destination.origin;
  const nonce=crypto.randomUUID();
  const url=new URL('/members-transfer.html',targetOrigin);url.searchParams.set('c',destination.searchParams.get('c'));url.searchParams.set('from',location.origin);url.hash=nonce;
  const child=window.open(url.href,'spherier-transfer-'+nonce);
  if(!child){panel('Autorise l’ouverture du nouvel onglet pour reprendre tes brouillons. Ils restent conservés ici.','Réessayer',start);return;}
  const handler=event=>{
   if(event.source!==child||event.origin!==targetOrigin||event.data?.nonce!==nonce)return;
   if(event.data.type==='spherier-ready')child.postMessage({type:'spherier-drafts',nonce,sourceId:id.toLowerCase(),targetId:destination.searchParams.get('c'),records},targetOrigin);
   if(event.data.type==='spherier-received'){
    try{
     transfer.acknowledge(localStorage,records);
     if(transfer.collect(localStorage,id.toLowerCase()).length)panel('De nouveaux changements restent ici depuis le début du transfert. Reprends-les aussi avant de continuer.','Reprendre les derniers changements',start);
     else panel('Ton travail a été repris dans le nouvel onglet. Tu peux y continuer ton Sphérier.','Ouvrir mon espace',()=>location.assign(destination.href));
    }
    catch{panel('Le nouvel espace a reçu tes brouillons. La copie sur cet appareil reste conservée.','Ouvrir mon espace',()=>location.assign(destination.href));}
    cleanup();
   }
  };
  const timer=setTimeout(()=>{cleanup();panel('Le transfert n’a pas été confirmé. Tes brouillons restent conservés ici.','Réessayer',start);},120000);
  const cleanup=()=>{clearTimeout(timer);window.removeEventListener('message',handler);};
  window.addEventListener('message',handler);
 }
 void start();
})();
