// The actual public pages, with fictional accounts and in-memory APIs only.
import fs from 'node:fs/promises';
import {randomUUID} from 'node:crypto';
import {fileURLToPath} from 'node:url';
import fixtureModule from '../tests/progression-fixture.js';
import tourHelpers from '../tests/tour-helpers.js';
import markersModule from '../markers-first-person.js';
export const member='00000000-0000-4000-8000-000000000096';
export const beginner='00000000-0000-4000-8000-000000000097';
export async function startJourney(port=0,{releasePreview=false,tourPreview=false}={}){
  const reference=JSON.parse(await fs.readFile(new URL('./2026-10-23-couleurs/reference.json',import.meta.url),'utf8'));
  reference.competencies.forEach(c=>{c.markers=markersModule.markersFirstPerson(c.id,c.markers);});
  reference.bookingUrl='/reservation-apercu';
  const instance=await fixtureModule.startFixture(reference,{port,serve:async(req,res,url)=>{
    if(releasePreview&&(url.pathname==='/suivi'||url.pathname==='/')){
      let html=await fs.readFile(new URL(url.pathname==='/suivi'?'../public/suivi.html':'../public/spherier-v2.html',import.meta.url),'utf8');
      // Preserve the retired announcement prototype only on its explicit preview.
      html=tourHelpers.withoutTour(html).replace('</head>','<link rel="stylesheet" href="/spherier-release.css"><script src="/spherier-release.js" defer></script></head>');
      res.writeHead(200,{'Content-Type':'text/html; charset=utf-8','Cache-Control':'no-store'});res.end(html);return true;
    }
    if(url.pathname==='/reservation-apercu'){
      res.writeHead(200,{'Content-Type':'text/html; charset=utf-8'});res.end('<!doctype html><html lang="fr"><meta charset="utf-8"><title>Aperçu</title><p>Essai local : aucune réservation réelle.</p></html>');return true;
    }
    if(req.method==='POST'&&!['/api/note','/api/snapshot','/api/journal','/api/tour'].includes(url.pathname)){
      res.writeHead(200,{'Content-Type':'application/json'});res.end('{"ok":true}');return true;
    }
    return false;
  }});
  const current=['COM-02-01','COM-03-01','FON-01-03'],later=['FON-01-01'];
  const codes=[...new Set([...current,...later,'COM-01-01',...reference.competencies.map(c=>c.id)])];
  instance.snapshots.set(member,[{id:randomUUID(),cree_le:'2026-09-14T09:00:00Z',libelle:'Ancien compte fictif',blob:{
    referential_version:reference.version,levels:Object.fromEntries(codes.slice(0,135).map((code,i)=>[code,i%3+1])),
    selections:{current,later},priorites:{themes:{[reference.competencies.find(c=>c.id==='COM-01-01').theme]:['COM-01-01']},dimensions:{},classement:[]},
    practice:{'COM-02-01':{action:'Poser une seule question à la fois.',situation:'Lors de ma prochaine séance individuelle.',evidence:'Laisser le client finir sa réponse.',observation:'J’ai laissé davantage de temps au client. Cette observation existait avant le nouveau journal.'}},
    audit:{passees:[codes[135]],derniere:null},
  }}]);
  instance.notes.set(member,{'COM-02-01':{texte:'Ma note existante : je veux raccourcir mes questions.\n\nPrendre le temps d’écouter la réponse avant de relancer.',revision:4,maj_le:'2026-09-14T09:05:00Z'}});
  if(tourPreview){
    // Fictional timeline examples belong only to this isolated preview fixture.
    const ago=days=>{const date=new Date();date.setUTCDate(date.getUTCDate()-days);return date.toISOString();};
    const observationDate=ago(2),bilanDate=ago(1),reflectionDate=ago(3);
    const previous=instance.snapshots.get(member)[0],bilan=structuredClone(previous);
    bilan.id=randomUUID();bilan.cree_le=bilanDate;bilan.libelle='Mon bilan du mois';
    bilan.blob.kind='checkpoint';bilan.blob.levels['COM-02-01']=2;
    bilan.blob.checkpoint={id:randomUUID(),observation:'Je laisse plus de place au silence. Je veux continuer à poser des questions courtes.',scale:reference.scale};
    instance.snapshots.get(member).push(bilan);
    instance.journal.set(member,[
      {id:randomUUID(),client_id:member,date_observation:observationDate.slice(0,10),code:'COM-02-01',texte:'J’ai posé une seule question, puis laissé le client réfléchir.',competence_nom:reference.competencies.find(c=>c.id==='COM-02-01').name,referential_version:reference.version,cree_le:observationDate},
      {id:randomUUID(),client_id:member,date_observation:reflectionDate.slice(0,10),code:null,texte:'Je suis plus à l’aise quand je prends le temps avant de relancer.',competence_nom:null,referential_version:reference.version,cree_le:reflectionDate},
    ]);
  }
  return instance;
}
if(process.argv[1]===fileURLToPath(import.meta.url)){
  const instance=await startJourney(Number(process.env.SPHERIER_JOURNEY_PORT||49816));
  console.log(`Parcours complet, données fictives : ${instance.url}/?c=${member}`);
  console.log(`Début d’évaluation, compte fictif vierge : ${instance.url}/?c=${beginner}`);
}
