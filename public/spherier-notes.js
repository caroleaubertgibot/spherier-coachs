// Existing assessment view, connected to the same queue as Mon suivi.
const sauvegardesNotes=new Map();
let fileNotes;
function moteurNotes(){
  if(!fileNotes)fileNotes=SpherierNoteStore.create({
    clientId:CLIENT_ID,notes:()=>etat.notes,fetcher:(...args)=>apiFetch(...args),delay:NOTE_DELAI_MS,
    conservation:messageConservation,jobs:sauvegardesNotes,
    storage:{read:memoLire,write:memoEcrire,remove:memoRetirer,key:cleParOnglet,keys:()=>Object.keys(localStorage),warn:signalerStockageIndisponible},
  });
  return fileNotes;
}
function notesEnAttente(){return fileNotes?.pending()||false;}
function actualiserNote(code){return moteurNotes().refresh(code);}
function actualiserNoteAffichee(){
  const code=document.getElementById('note-bloc')?.dataset.noteCode;
  if(code)void actualiserNote(code);
}
window.addEventListener('focus',actualiserNoteAffichee);
window.addEventListener('online',()=>{void fileNotes?.flush();actualiserNoteAffichee();});
document.addEventListener('visibilitychange',()=>{if(document.visibilityState==='visible')actualiserNoteAffichee();});
function brancherNoteFiable(competence){
  const bloc=document.getElementById('note-bloc'),champ=document.getElementById('note-champ');
  const bouton=document.getElementById('note-btn'),compteur=document.getElementById('note-compteur');
  if(!bloc||!champ)return;
  const code=competence.id,engine=moteurNotes(),job=engine.open(code);
  bloc.dataset.noteCode=code;champ.value=job.pendingText;
  if(champ.value.trim()||job.pendingText!==job.text){bloc.classList.add('ouverte');document.getElementById('note-entete').setAttribute('aria-expanded','true');}
  job.render=()=>{
    if(document.getElementById('note-champ')!==champ||bloc.dataset.noteCode!==code)return;
    if(champ.value!==job.pendingText)champ.value=job.pendingText;
    const dirty=job.pendingText.trim()!==job.text.trim();
    bouton.disabled=!dirty||job.inFlight;bouton.hidden=job.variant!=='echec'||!dirty||job.inFlight;
    bouton.textContent='Réessayer';compteur.textContent=`${champ.value.length} / ${NOTE_MAX}`;
    etatNote(job.message||(job.text?'Enregistrée':'Enregistrement automatique'),job.variant);
  };
  document.getElementById('note-entete').onclick=()=>{
    const open=bloc.classList.toggle('ouverte');document.getElementById('note-entete').setAttribute('aria-expanded',String(open));if(open)champ.focus();
  };
  champ.addEventListener('input',()=>engine.edit(code,champ.value));
  champ.addEventListener('blur',()=>void engine.save(code));bouton.onclick=()=>void engine.save(code);
  job.render();void engine.refresh(code);
}
