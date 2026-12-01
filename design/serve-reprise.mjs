// Isolated read rehearsal: the existing state composer, real reference, fake member.
import fs from 'node:fs/promises';
import {randomUUID} from 'node:crypto';
import fixtureModule from '../tests/progression-fixture.js';
const {startFixture}=fixtureModule;
export const member='00000000-0000-4000-8000-000000000093';
export async function startReprisePreview(port=Number(process.env.SPHERIER_REPRISE_PORT||49809),{editable=false,pilotage=false,journal=false,bilans=false,timeline=false,progress=false}={}){
  const reference=JSON.parse(await fs.readFile(new URL('./2026-10-23-couleurs/reference.json',import.meta.url),'utf8'));
  const control={failRead:false};
  const routes=new Map([
    ['/','2026-10-23-mois/index.html'],['/suivi','2026-10-23-mois/index.html'],['/mois','2026-10-23-mois/index.html'],
    ['/mois.css','2026-10-23-mois/mois.css'],['/mois.js','2026-10-23-mois/mois.js'],['/arrival.js','2026-10-23-mois/arrival.js'],
    ['/reprise-source.js','2026-10-23-mois/reprise-source.js'],['/followup-state.js','../public/spherier-followup-state.js'],
    ['/spherier-journal-core.js','../public/spherier-journal-core.js'],['/spherier-journal-store.js','../public/spherier-journal-store.js'],
    ['/spherier-timeline-store.js','../public/spherier-timeline-store.js'],
    ['/spherier-bilan-store.js','../public/spherier-bilan-store.js'],['/spherier-bilans-ui.js','../public/spherier-bilans-ui.js'],
    ['/suivi-source.js','2026-10-24-sauvegarde/suivi-source.js'],['/spherier-core.js','../public/spherier-core.js'],
    ['/spherier-note-store.js','../public/spherier-note-store.js'],['/spherier-practice-store.js','../public/spherier-practice-store.js'],
    ['/priorities-core.js','../public/spherier-priorities-core.js'],['/reference.json','2026-10-23-couleurs/reference.json'],
  ]);
  const instance=await startFixture(reference,{port,serve:async(req,res,url)=>{
    const send=(status,text,type='text/plain')=>{res.writeHead(status,{'Content-Type':type+'; charset=utf-8','Cache-Control':'no-store','X-Content-Type-Options':'nosniff'});res.end(text);};
    // Enforced server-side even if a UI control is mistakenly enabled.
    if(req.method!=='GET'){
      if(editable&&req.method==='POST'&&['/api/note','/api/snapshot',...(journal?['/api/journal']:[])].includes(url.pathname))return false;
      send(405,'Écriture indisponible dans cet essai.');return true;
    }
    if(url.pathname==='/api/state'||journal&&url.pathname==='/api/journal'||bilans&&url.pathname==='/api/history'||timeline&&url.pathname==='/api/timeline'){
      if(url.searchParams.get('uuid')!==member){send(400,'Compte fictif requis.');return true;}
      if(control.failRead){send(503,'Lecture indisponible pour la recette.');return true;}
      return false;
    }
    if(!routes.has(url.pathname)){send(404,'Introuvable');return true;}
    const file=routes.get(url.pathname);let content=await fs.readFile(new URL(file,import.meta.url),'utf8');
    if(file.endsWith('index.html')){
      content=content.replace('<html lang="fr"','<html data-progress="'+progress+'" data-timeline="'+timeline+'" data-bilans="'+bilans+'" data-journal="'+journal+'" data-pilotage="'+pilotage+'" data-reprise-member="'+member+'" lang="fr"');
      const scripts=editable?['/followup-state.js','/spherier-core.js','/spherier-note-store.js','/spherier-practice-store.js',...(journal?['/spherier-journal-core.js','/spherier-journal-store.js']:[]),...(bilans?['/spherier-bilan-store.js','/spherier-bilans-ui.js']:[]),...(timeline?['/spherier-timeline-store.js']:[]),'/suivi-source.js']:['/followup-state.js','/reprise-source.js'];
      content=content.replace('<script src="/mois.js"',scripts.map(src=>`<script src="${src}" defer></script>`).join('')+'<script src="/mois.js"');
    }
    send(200,content,file.endsWith('.js')?'text/javascript':file.endsWith('.css')?'text/css':file.endsWith('.json')?'application/json':'text/html');return true;
  }});
  const current=['COM-02-01','COM-03-01','FON-01-03'],later=['FON-01-01'];
  const ranked=[...new Set([...current,...later,'COM-01-01',...reference.competencies.map(c=>c.id)])];
  instance.snapshots.set(member,[{id:randomUUID(),cree_le:'2026-09-14T09:00:00Z',libelle:'Ancien compte fictif',blob:{
    referential_version:reference.version,
    levels:Object.fromEntries(ranked.slice(0,135).map((code,i)=>[code,i%3+1])),
    selections:{current,later},
    priorites:{themes:{[reference.competencies.find(c=>c.id==='COM-01-01').theme]:['COM-01-01']},dimensions:{},classement:[]},
    practice:{'COM-02-01':{action:'Poser une seule question à la fois.',situation:'Lors de ma prochaine séance individuelle.',evidence:'Laisser le client finir sa réponse.',observation:'J’ai laissé davantage de temps au client. Cette observation existait avant le nouveau journal.'}},
    audit:{passees:[ranked[135]],derniere:null},
  }}]);
  instance.notes.set(member,{'COM-02-01':{texte:'Ma note existante : je veux raccourcir mes questions.\n\nPrendre le temps d’écouter la réponse avant de relancer.',revision:4,maj_le:'2026-09-14T09:05:00Z'}});
  return {...instance,repriseControl:control};
}
if(process.argv[1]&&new URL(import.meta.url).pathname===process.argv[1]){
  const instance=await startReprisePreview();console.log(`Reprise en lecture seule : ${instance.url}/suivi`);
}
