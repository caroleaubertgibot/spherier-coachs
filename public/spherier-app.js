// Navigation between the assessment and the member's ongoing follow-up.
let retourDashboard=false;
let navigationSuiviEnCours=false;
function initialiserProgression(){
  window.addEventListener('online',()=>fileReponses?.retry());
  window.addEventListener('focus',()=>fileReponses?.retry());
  document.addEventListener('visibilitychange',()=>{if(document.visibilityState==='visible')fileReponses?.retry();});
  document.getElementById('spherier-titre')?.after(document.getElementById('audit-depart'));
  document.getElementById('panneau').addEventListener('focusin',event=>{
    const word=event.target.closest('.lex-mot');
    if(word&&!retourFocusLexique)ouvrirBulleLexique(word,{focus:false});
    else if(!word&&!event.target.closest('.lex-bulle'))fermerBulleLexique({rendreFocus:false});
  });
  document.getElementById('panneau').addEventListener('keydown',event=>{
    const word=event.target.closest('.lex-mot');
    if(word&&['Enter',' '].includes(event.key)){event.preventDefault();event.stopPropagation();ouvrirBulleLexique(word);}
  });
  window.addEventListener('beforeunload',event=>{if(conflitSnapshot||passeesDivergent()){event.preventDefault();event.returnValue='';}});
  // A restored back/forward document must read the version saved on the other page.
  window.addEventListener('pageshow',event=>{if(event.persisted)location.reload();});
}
function messageNavigationSuivi(text){
  let notice=document.getElementById('navigation-status');
  if(!notice){notice=document.createElement('p');notice.id='navigation-status';notice.setAttribute('role','status');}
  const host=!elVoile.hidden?elPanneau:document.querySelector('.theme-home');
  host.append(notice);notice.textContent=text;
}
function sauvegardeNavigationNecessaire(){
  return !!snapshotEnAttente||estModifie()||passeesDivergent()||JSON.stringify(brouillon.derniere||null)!==JSON.stringify(etat.snapshot?.blob?.audit?.derniere||null);
}
async function ouvrirSuivi(view='ensemble',{automatic=false,tourStep=null,tourReveal=false}={}){
  if(navigationSuiviEnCours||!CLIENT_ID||!etat.referentiel||document.body.dataset.pret!=='oui')return;
  if(conflitSnapshot){ouvrirConflit();return;}
  navigationSuiviEnCours=true;
  if(!automatic)messageNavigationSuivi('Enregistrement avant de changer d’écran…');
  try{
    // Wait even if the earlier request predates this navigation. Serial saves
    // preserve answers typed while that request was in flight.
    await chaineEnregistrement;
    const savedNotes=await moteurNotes().drain();
    while(sauvegardeNavigationNecessaire()){
      if(!await enregistrer(null,'autosave',{silent:true})){
        messageNavigationSuivi('Le changement d’écran attend la sauvegarde de tes réponses. Vérifie ta connexion, puis réessaie.');return;
      }
    }
    if(!savedNotes||notesEnAttente()||conflitSnapshot){
      messageNavigationSuivi('Ta note attend encore sa sauvegarde. Garde cette page ouverte et réessaie après la confirmation.');return;
    }
    const url=new URL('/suivi',location.origin);url.searchParams.set('c',CLIENT_ID);url.searchParams.set('vue',view==='journal'?'journal':'ensemble');
    if(view==='priorites')url.searchParams.set('action','priorites');
    if(tourStep!==null&&!window.SpherierTour?.active)return false;
    if(Number.isInteger(tourStep)&&tourStep>=1&&tourStep<=14)url.searchParams.set('visite',String(tourStep));
    if(tourReveal&&url.searchParams.has('visite'))url.searchParams.set('visiteVue','contenu');
    location.assign(url.href);
    return true;
  }catch{messageNavigationSuivi('La sauvegarde n’a pas pu être confirmée. Ton travail reste sur cet écran. Réessaie.');}
  finally{navigationSuiviEnCours=false;}
}
function afficherDashboard(){void ouvrirSuivi();}
function orienterArrivee(){
  const params=new URLSearchParams(location.search);
  const action=params.get('action');
  if(action==='audit'||action==='reponses'){
    // Consommer le raccourci pour que les rechargements gardent leur comportement habituel.
    const url=new URL(location.href);url.searchParams.delete('action');history.replaceState(history.state,'',url.href);
    if(conflitSnapshot)ouvrirConflit();
    else if(action==='reponses')ouvrirMesReponses();
    else reprendreAudit();
    return;
  }
  const requested=params.get('vue');
  const desired=SpherierArrival.resolveView({requested,levels:brouillon.levels,competencies:etat.referentiel.competencies});
  // A restored draft deserves attention before any automatic page change.
  if(desired==='spherier'||estModifie()||passeesDivergent()||conflitSnapshot)return;
  void ouvrirSuivi(desired,{automatic:true});
}
