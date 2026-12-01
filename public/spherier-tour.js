// Guided tour shared by the assessment and follow-up pages.
(() => {
  if(window.SpherierTour)return;
  const member=new URLSearchParams(location.search).get('c');
  if(!/^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i.test(member||''))return;
  const steps=[
    ['assessment','repères','Les trois espaces clés de ton sphérier','« Mon sphérier » pour t’évaluer, « Mon suivi » pour travailler tes priorités, « Mon journal » pour garder une trace de ton évolution. Dans « Affichage », choisis le thème clair ou sombre.'],
    ['assessment','carte','Explore ta carte de compétences','Explore les dimensions de cette catégorie, puis clique sur une thématique pour voir ses compétences.',{label:'Explorer cette catégorie',text:'Dans l’onglet « Mon sphérier », clique sur « Explorer cette catégorie » sous la constellation que tu souhaites découvrir.'}],
    ['assessment','parcours','Avance à ton rythme','Pour t’évaluer, choisis de faire simplement une thématique ou d’enchaîner sur toute la dimension. Tu peux t’arrêter et reprendre à la compétence où tu en étais en tout temps.',{label:'Choisir une thématique',text:'Dans la catégorie, repère la dimension qui t’intéresse et clique sur « {bouton} ».'}],
    ['assessment','réponse','Situe ta pratique','Pour chaque compétence, lis les marqueurs, choisis ta réponse, puis clique sur « Suivante ». Tu peux aussi passer une compétence et y revenir.',{label:'Ouvrir l’évaluation',text:'À côté de la thématique, clique sur « {bouton} » pour ouvrir ses compétences et t’évaluer.'}],
    ['assessment','note','Prends des notes','Ta note s’enregistre automatiquement. Tu la retrouves à la fois dans ta carte de compétences et dans ton onglet « Mon suivi ».'],
    ['assessment','lexique','Clarifie un mot','Les mots marqués d’un astérisque ouvrent une définition. L’onglet « Lexique » te permet aussi de rechercher un terme, puis de retrouver l’écran où tu en étais.',{label:'Ouvrir le lexique',text:'Clique sur l’onglet « Lexique » dans le menu en haut de l’écran. Tu le retrouves aussi dans « Mon suivi » et « Mon journal ».'}],
    ['assessment','résultat','Découvre ton score pour chaque thématique','Une thématique terminée s’ouvre directement sur son bilan. Ajoute les compétences à travailler à ton backlog. « Revoir mes réponses » permet de les réévaluer.',{path:[
      {id:'résultat-dimension',name:'Dimension',label:'Ouvrir cette dimension',text:'Pour retrouver le résultat d’une thématique, pars de « Mon sphérier ». Clique sur la dimension « {bouton} ».'},
      {id:'résultat-thématique',name:'Thématique → bilan',label:'Ouvrir le bilan de cette thématique',text:'Clique sur la thématique « {bouton} ». Si elle est terminée, son bilan s’ouvre directement. Sinon, tu accèdes à son évaluation.'},
    ]}],
    ['assessment','synthèse','Retrouve ton avancement global dans « Ma synthèse »','La synthèse rassemble tes réponses. Recherche une compétence, filtre les niveaux ou trie les priorités.',{label:'Ouvrir la synthèse',text:'Depuis l’accueil, clique sur « Ma synthèse » pour retrouver l’ensemble de tes réponses.'}],
    ['followup','suivi','Pilote-toi depuis « Mon suivi »','Depuis l’onglet « Mon suivi », retrouve tes priorités et tes prochaines actions. Une fois ton audit complété à plus de 70 %, cet espace devient l’endroit privilégié pour piloter ta progression.',{page:'assessment',label:'Ouvrir « Mon suivi »',text:'Depuis « Mon sphérier », clique sur l’onglet « Mon suivi » dans le menu en haut de l’écran.'}],
    ['followup','priorités','Organise tes priorités de travail','Dans une catégorie, déplie une dimension, puis une thématique. « Ajouter au backlog de travail » garde une compétence pour la suite ; « Activer comme priorité » la place parmi tes trois priorités. La recherche permet aussi de la retrouver directement.',{pathLabel:'Chemin dans les priorités',path:[
      {id:'priorités-accès',name:'Accès',label:'Ouvrir mes priorités',text:'Depuis l’onglet « Mon suivi », clique sur « {bouton} ». Tu retrouves ici toutes tes compétences à travailler.',emptyText:'Après tes premières réponses, le bouton « Choisir mes priorités » apparaîtra dans « Mon suivi ». Découvre cet espace.'},
      {id:'priorités-actives',name:'Mes priorités',label:'Ouvrir mon backlog',text:'« Mes priorités » rassemble tes trois focus du mois au maximum. Pour retrouver les compétences gardées pour la suite, clique sur « Mon backlog de travail ».'},
      {id:'priorités-backlog',name:'Backlog',label:'Voir les autres compétences',text:'Dans « Mon backlog de travail », tu peux choisir une compétence à activer. Pour élargir ton choix, clique sur « Autres compétences à travailler ».'},
      {id:'priorités-catalogue',name:'Autres compétences',label:'Explorer cette catégorie',text:'Ici, retrouve les compétences non maîtrisées ou à améliorer, hors priorités et backlog. Clique sur la catégorie « {bouton} » pour explorer son contenu.',emptyText:'Aucune autre compétence à travailler pour le moment. Après tes évaluations, cette liste se dépliera par catégorie, dimension et thématique.'},
    ]}],
    ['followup','pratique','Transforme une priorité en pratique','Pour chacune de tes priorités, détaille comment tu comptes progresser dans cet espace. Retrouve les notes prises sur cette compétence, ajoute une évolution et réévalue la compétence si tu juges avoir progressé.',{label:'Ouvrir cette priorité',text:'Dans « Mon suivi », clique sur « {bouton} » à côté de la compétence que tu veux travailler.',emptyText:'Quand tu auras choisi une priorité dans « Mon suivi », tu pourras ouvrir son espace de travail. Voici un exemple de fiche, sans ajouter de priorité.'}],
    ['followup','journal','Tiens à jour ton journal de progression','Ajoute une observation datée, avec ou sans compétence. Dans « Mon journal », la ligne verticale relie tes observations et tes bilans à leurs dates.',{label:'Ouvrir « Mon journal »',text:'Pour noter tes évolutions, clique sur l’onglet « Mon journal » dans le menu en haut de l’écran.'}],
    ['followup','bilan','À la fin de chaque mois, fais ton bilan','Note ce qui a évolué, réévalue tes priorités et choisis celles du mois suivant. Ton bilan sera conservé à sa date dans « Mon journal ».',{label:'Ouvrir mon bilan',text:'Dans « Mon suivi », clique sur « Faire mon bilan » pour prendre du recul sur le mois et préparer la suite.'}],
    ['followup','chronologie','Retrouve ton parcours dans « Mon journal »','Suis la ligne verticale : chaque date correspond à une observation ou à un bilan. Choisis la période à relire. « Lire mon bilan » retrouve tes observations, tes priorités et tes progrès des trois derniers mois.',{label:'Retrouver « Mon journal »',text:'Pour retrouver ton bilan et tes observations précédentes, clique sur l’onglet « Mon journal » dans le menu en haut de l’écran.'}],
  ];
  const key=`spherier-tour:2026-10:${member.toLowerCase()}`;
  // Separate from a device-local dismissal and from all member work data.
  const completionKey=`spherier-tour-completed:${member.toLowerCase()}`;
  const stores=[];for(const name of ['localStorage','sessionStorage'])try{stores.push(window[name]);}catch{}
  const storedCompletion=()=>{
    const values=stores.map(s=>{try{return s.getItem(completionKey);}catch{return null;}});
    return values.includes('done')?'done':values.includes('pending')?'pending':null;
  };
  let completion=storedCompletion(),checked=false,syncing=null,automaticWelcome=false;
  let seenInPage=false;
  const seen=()=>!!completion||seenInPage||stores.some(s=>{try{return s.getItem(key)==='seen';}catch{return false;}});
  const remember=()=>{seenInPage=true;for(const s of stores)try{s.setItem(key,'seen');}catch{}};
  let adapter,dialog,card,spot,hotspot,trigger,index=-1,busy=false,target,returnFocus,frame,started=false,resizeObserver,clickable=false,pathIndex=0,contentShown=false;
  const initialVisit=new URLSearchParams(location.search).get('visite');
  const initialReveal=new URLSearchParams(location.search).get('visiteVue')==='contenu';
  const initialPath=Number(new URLSearchParams(location.search).get('visiteAcces')||0);
  const initialStep=Number(initialVisit);
  const resume=Number.isInteger(initialStep)&&initialStep>=1&&initialStep<=steps.length?initialStep-1:null;
  const escape=value=>String(value).replace(/[&<>"']/g,c=>({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[c]));
  const api=window.SpherierTour={get active(){return started;},register};
  function rememberCompletion(value){
    if(completion==='done'&&value==='pending')return;
    completion=value;remember();
    for(const s of stores)try{s.setItem(completionKey,value);}catch{}
    if(trigger)trigger.textContent='Revoir la visite';
  }
  async function requestCompletion(method){
    const controller=new AbortController(),timer=setTimeout(()=>controller.abort(),5000);
    try{
      const response=await fetch(`/api/tour${method==='GET'?`?uuid=${encodeURIComponent(member)}`:''}`,{
        method,cache:'no-store',signal:controller.signal,
        ...(method==='POST'?{headers:{'Content-Type':'application/json'},body:JSON.stringify({uuid:member})}:{}),
      });
      if(!response.ok)throw Error('Confirmation indisponible');
      const data=await response.json();
      if(typeof data.completed!=='boolean'||(method==='POST'&&!data.completed))throw Error('Confirmation invalide');
      return data.completed;
    }finally{clearTimeout(timer);}
  }
  function invite(){
    // If reading the account fails, keep manual access and avoid a false welcome.
    if(checked&&adapter&&!seen()&&!started&&adapter.canInvite()&&!dialog.open)welcome(true);
  }
  function syncCompletion(){
    if(completion==='done')return Promise.resolve();
    if(syncing)return syncing;
    syncing=(async()=>{
      try{
        const method=completion==='pending'?'POST':'GET';
        if(await requestCompletion(method))rememberCompletion('done');
        checked=true;
        if(completion&&automaticWelcome&&dialog?.open&&!started)finish();
        invite();
      }catch{/* A pending completion stays on this device until retry succeeds. */}
    })().finally(()=>{syncing=null;});
    return syncing;
  }
  function register(value){
    if(adapter)return;adapter=value;
    trigger=document.createElement('button');trigger.type='button';trigger.className='tour-launch';trigger.textContent=seen()?'Revoir la visite':'Visite guidée';
    trigger.addEventListener('click',()=>welcome());adapter.menu().append(trigger);
    dialog=document.createElement('dialog');dialog.id='spherier-tour';dialog.setAttribute('aria-labelledby','tour-title');dialog.setAttribute('aria-describedby','tour-description');
    dialog.innerHTML='<div class="tour-spot" aria-hidden="true" hidden></div><button type="button" class="tour-target" data-tour="open" hidden></button><section class="tour-card"></section>';
    document.body.append(dialog);card=dialog.querySelector('.tour-card');spot=dialog.querySelector('.tour-spot');hotspot=dialog.querySelector('.tour-target');
    resizeObserver=new ResizeObserver(()=>{revealTarget();position();});
    dialog.addEventListener('cancel',event=>{event.preventDefault();finish();});
    dialog.addEventListener('click',event=>{
      const action=event.target.closest('[data-tour]')?.dataset.tour;if(!action)return;
      if(['quit','later'].includes(action)){finish();return;}if(busy||event.detail>1)return;
      const access=steps[index]?.[4],path=access?.path;
      if(action==='start')void go(0);
      else if(action==='open')void(path&&pathIndex<path.length-1?go(index,false,pathIndex+1):go(index,true));
      else if(action==='next')void go(index+1);
      else if(action==='back'){
        // Reverse each visible screen, including access -> content transitions.
        if(contentShown&&access)void go(index,false,path?path.length-1:0);
        else if(path&&pathIndex>0)void go(index,false,pathIndex-1);
        else void go(index-1,true);
      }
    });
    // Existing screen shortcuts must not answer a competency beneath the tour.
    for(const name of ['keydown','keyup'])window.addEventListener(name,event=>{
      if(!dialog.open)return;event.stopImmediatePropagation();
      if(name==='keydown'&&event.key==='Escape'){event.preventDefault();finish();}
    },true);
    window.addEventListener('resize',position);window.addEventListener('scroll',position,true);window.visualViewport?.addEventListener('resize',position);
    window.addEventListener('online',()=>void syncCompletion());
    window.addEventListener('focus',()=>void syncCompletion());
    window.addEventListener('pageshow',()=>void syncCompletion());
    document.addEventListener('visibilitychange',()=>{if(!document.hidden)void syncCompletion();});
    window.addEventListener('storage',event=>{
      if(event.key!==completionKey||!['done','pending'].includes(event.newValue))return;
      rememberCompletion(event.newValue);
      if(automaticWelcome&&dialog.open&&!started)finish();
    });
    void syncCompletion();
    if(initialVisit==='terminee'){finish();adapter.show('accueil');return;}
    if(resume!==null){void go(resume,initialReveal,initialPath);return;}
    invite();new MutationObserver(invite).observe(document.body,{attributes:true,attributeFilter:['data-panneau','data-pret','data-vue']});
  }
  function show(){
    // Reopen last so the coachmark stays above a native competency/bilan dialog.
    if(dialog.open)dialog.close();dialog.showModal();
    card.querySelector('#tour-title')?.focus({preventScroll:true});
  }
  function welcome(automatic=false){
    automaticWelcome=automatic;
    returnFocus=document.activeElement;index=-1;spot.hidden=true;hotspot.hidden=true;target?.removeAttribute('data-tour-anchor');target=null;
    dialog.classList.add('tour-welcome');
    card.innerHTML='<p class="tour-kicker">Découvrir le Sphérier</p><h2 id="tour-title" tabindex="-1">Fais la visite guidée du sphérier !</h2><p id="tour-description">Une visite en 14 étapes courtes, de l’évaluation au suivi de tes progrès. Tu peux la quitter à tout moment.</p><div class="tour-actions"><button type="button" data-tour="later">Plus tard</button><button type="button" data-tour="start" class="tour-primary">Commencer la visite</button></div>';
    show();
  }
  async function go(next,reveal=false,routeIndex=0){
    if(next>=steps.length){await complete();return;}
    if(next<0){finish();return;}
    busy=true;started=true;automaticWelcome=false;remember();index=next;target?.removeAttribute('data-tour-anchor');target=null;hotspot.hidden=true;clickable=false;resizeObserver.disconnect();
    const [page,id,title,text,access]=steps[index],path=access?.path;
    pathIndex=path&&Number.isInteger(routeIndex)?Math.max(0,Math.min(routeIndex,path.length-1)):0;contentShown=reveal;
    const entry=path?path[pathIndex]:access,showEntry=!!entry&&!reveal,pageToShow=showEntry?(entry.page||page):page;
    document.body.dataset.tourView=showEntry?'accès':id;
    document.body.dataset.tourActive='true';dialog.classList.remove('tour-welcome');
    const route=path?`<ol class="tour-route" aria-label="${escape(access.pathLabel||'Chemin vers le résultat')}">${path.map((part,i)=>`<li${i===(reveal?path.length-1:pathIndex)?' aria-current="step"':''}>${escape(part.name)}</li>`).join('')}</ol>`:'';
    card.innerHTML=`<header class="tour-head"><p class="tour-kicker">${index+1} / ${steps.length}</p><button type="button" data-tour="quit" class="tour-quit">Quitter</button></header><h2 id="tour-title" tabindex="-1">${escape(title)}</h2>${route}<p id="tour-description">${escape(showEntry?entry.text:text)}</p><p class="tour-error" role="status"></p><div class="tour-actions"><button type="button" data-tour="back" ${index===0?'disabled':''}>Précédent</button><button type="button" data-tour="${showEntry?'open':'next'}" class="tour-primary">${showEntry?escape(entry.label):index===steps.length-1?'Terminer et revenir à l’accueil':'Suivant'}</button></div>`;
    show();document.body.style.setProperty('--tour-space',`${card.getBoundingClientRect().height+34}px`);
    if(pageToShow!==adapter.page){
      spot.hidden=true;
      try{if(await adapter.travel(index+1,reveal))return;}catch{}
      if(!started)return;
      card.querySelector('.tour-error').textContent='Le changement d’écran attend la sauvegarde de ton travail. Quitte la visite, vérifie ta connexion et les messages de sauvegarde, puis réessaie.';
      busy=false;return;
    }
    try{
      target=await adapter.show(showEntry?(entry.id||id+'-accès'):id);
      if(!started)return;
      target?.setAttribute('data-tour-anchor','');
      if(showEntry&&!target&&entry.emptyText){card.querySelector('#tour-description').textContent=entry.emptyText;card.querySelector('[data-tour=open]').textContent=entry.id==='priorités-catalogue'?'Comprendre les actions':'Voir un exemple';}
      if(!showEntry&&id==='priorités'&&target?.dataset.tourEmpty==='true')card.querySelector('#tour-description').textContent='Après tes évaluations, déplie une catégorie, puis une dimension et une thématique. Tu pourras ajouter une compétence au backlog ou l’activer comme priorité. La recherche permet aussi de la retrouver directement.';
      const labelElement=target?.querySelector(path?'.ciel-dimension-nom':'[data-entree]');
      const targetLabel=target?(target.dataset.tourLabel||labelElement?.textContent||(path&&target.getAttribute('aria-label'))||target.textContent).trim().replace(/\s+/g,' '):'';
      if(showEntry&&target)card.querySelector('#tour-description').textContent=entry.text.replace('{bouton}',targetLabel);
      clickable=showEntry&&!!target?.matches('button,a[href],summary,[role="button"]');
      if(clickable)hotspot.setAttribute('aria-label',`Cliquer sur « ${targetLabel} »`);
      resizeObserver.disconnect();resizeObserver.observe(card);if(target)resizeObserver.observe(target);
      const url=new URL(location.href);url.searchParams.set('visite',String(index+1));if(reveal&&entry)url.searchParams.set('visiteVue','contenu');else url.searchParams.delete('visiteVue');
      if(path&&showEntry)url.searchParams.set('visiteAcces',String(pathIndex));else url.searchParams.delete('visiteAcces');
      history.replaceState(history.state,'',url.href);
      show();
      await new Promise(requestAnimationFrame);
      revealTarget();
      position();
    }catch{
      spot.hidden=true;
      card.querySelector('.tour-error').textContent='Cet écran ne peut pas être présenté pour le moment. Tu peux continuer ou quitter la visite.';
    }finally{busy=false;}
  }
  function revealTarget(){
    if(!started||!target?.isConnected)return;
    // The resolved button name can wrap the guide text and resize the panel.
    // Apply that height before scrolling, so mobile targets remain fully visible.
    document.body.style.setProperty('--tour-space',`${card.getBoundingClientRect().height+34}px`);
    if(target.closest('#panneau,#dialog,#spherier-lexique')){target.scrollIntoView({block:clickable?'end':'start',inline:'nearest',behavior:'instant'});return;}
    // Center the containing slide before its target: scroll snapping otherwise
    // brings the previous category back and leaves the highlighted circle clipped.
    target.closest('.ciel-categorie,.amas-mobile')?.scrollIntoView({block:'nearest',inline:'center',behavior:'instant'});
    target.scrollIntoView({block:'nearest',inline:'nearest',behavior:'instant'});
    const menu=document.querySelector('.sitebar,.theme-toolbar');
    const rect=target.getBoundingClientRect();
    const menuHeight=menu?.getBoundingClientRect().height||0;
    const offset=clickable&&!target.closest('.sitebar,.theme-toolbar')
      ? Math.max(menuHeight+16,card.getBoundingClientRect().top-rect.height-28)
      : menuHeight+16;
    const top=target===menu?0:scrollY+rect.top-offset;
    window.scrollTo({top:Math.max(0,top),behavior:'instant'});
  }
  function position(){
    cancelAnimationFrame(frame);frame=requestAnimationFrame(()=>{
      if(!started||!dialog.open||!target?.isConnected){spot.hidden=true;hotspot.hidden=true;return;}
      document.body.style.setProperty('--tour-space',`${card.getBoundingClientRect().height+34}px`);
      const rect=target.getBoundingClientRect(),limit=card.getBoundingClientRect().top-12;
      let left=Math.max(6,rect.left-5),top=Math.max(6,rect.top-5),right=Math.min(innerWidth-6,rect.right+5),bottom=Math.min(limit,rect.bottom+5);
      // Clip the highlight to the visible part of scrollable screen panels.
      for(let parent=target.parentElement;parent&&parent!==document.body;parent=parent.parentElement){
        const style=getComputedStyle(parent),bounds=parent.getBoundingClientRect();
        if(/auto|scroll|hidden|clip/.test(style.overflowY)){top=Math.max(top,bounds.top+2);bottom=Math.min(bottom,bounds.bottom-2);}
        if(/auto|scroll|hidden|clip/.test(style.overflowX)){left=Math.max(left,bounds.left+2);right=Math.min(right,bounds.right-2);}
      }
      spot.hidden=right<=left||bottom<=top;
      hotspot.hidden=spot.hidden||!clickable;
      Object.assign(hotspot.style,{left:`${left}px`,top:`${top}px`,width:`${Math.max(0,right-left)}px`,height:`${Math.max(0,bottom-top)}px`});
      Object.assign(spot.style,{left:`${left}px`,top:`${top}px`,width:`${Math.max(0,right-left)}px`,height:`${Math.max(0,bottom-top)}px`});
    });
  }
  async function complete(){
    busy=true;
    // Finish the account check before recording completion, so its response cannot
    // overwrite the pending write. Both requests have a bounded timeout.
    rememberCompletion('pending');
    if(syncing)await syncing;
    await syncCompletion();
    if(!started)return;
    if(adapter.page==='assessment'){finish();adapter.show('accueil');return;}
    try{if(await adapter.travel('terminee'))return;}catch{}
    if(started)card.querySelector('.tour-error').textContent='Le retour à l’accueil attend la sauvegarde de ton travail. Tu peux réessayer ou quitter la visite.';
    busy=false;
  }
  function finish(){
    remember();started=false;busy=false;target?.removeAttribute('data-tour-anchor');target=null;spot.hidden=true;hotspot.hidden=true;clickable=false;
    resizeObserver.disconnect();
    delete document.body.dataset.tourActive;delete document.body.dataset.tourView;document.body.style.removeProperty('--tour-space');
    const url=new URL(location.href);url.searchParams.delete('visite');url.searchParams.delete('visiteVue');url.searchParams.delete('visiteAcces');history.replaceState(history.state,'',url.href);
    dialog.close();
    adapter.finish?.();
    trigger.textContent='Revoir la visite';
    const screenTitle=document.querySelector('#spherier-lexique[open] #lexicon-title, #dialog[open] #dialog-title, body[data-panneau] #panneau-titre');
    if(screenTitle){screenTitle.tabIndex=-1;screenTitle.focus({preventScroll:true});}
    else if(returnFocus?.isConnected)returnFocus.focus({preventScroll:true});else trigger.focus({preventScroll:true});
  }
})();
