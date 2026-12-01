// Local rehearsal: actual UI and snapshot normalizer, fictional in-memory data.
// The previously approved visual layers stay separate until their integration review.
import fs from 'node:fs/promises';
import {randomUUID} from 'node:crypto';
import fixtureModule from '../tests/progression-fixture.js';
const {startFixture}=fixtureModule;
const port=Number(process.env.SPHERIER_INTEGRATION_PORT || 49807);
const user='00000000-0000-4000-8000-000000000092';
const reference=JSON.parse(await fs.readFile(new URL('./2026-10-23-couleurs/reference.json',import.meta.url),'utf8'));
reference.bookingUrl=`http://127.0.0.1:${port}/reservation-apercu`;
const files=new Map([
  ['/clair.css','2026-10-23-couleurs/clair.css'],
  ['/theme-menu.css','2026-10-23-themes/menu.css'],
  ['/theme-menu.js','2026-10-23-themes/menu.js'],
  ['/preview-runtime.js','2026-10-23-couleurs/preview-runtime.js'],
  ['/fiche.css','2026-10-23-fiche/fiche.css'],
  ['/fiche-preview.js','2026-10-23-fiche/fiche-preview.js'],
  ['/evaluation.css','2026-10-23-evaluation/evaluation.css'],
  ['/evaluation.js','2026-10-23-evaluation/evaluation.js'],
  ['/resultats.css','2026-10-23-resultats/resultats.css'],
  ['/resultats.js','2026-10-23-resultats/resultats.js'],
]);
const send=(res,text,type='text/html')=>{res.writeHead(200,{'Content-Type':type+'; charset=utf-8','Cache-Control':'no-store'});res.end(text);};
const instance=await startFixture(reference,{port,serve:async(req,res,url)=>{
  if (files.has(url.pathname)) {
    let text=await fs.readFile(new URL(files.get(url.pathname),import.meta.url),'utf8');
    if (url.pathname==='/preview-runtime.js') {
      // Unlike isolated design mockups, this rehearsal tests real local draft storage.
      const start=text.indexOf('  // Preserve the original storage calls');
      const end=text.indexOf('  // Preview-only geometry:',start);
      text=text.slice(0,start)+text.slice(end);
    }
    send(res,text,url.pathname.endsWith('.css')?'text/css':'text/javascript');return true;
  }
  if (url.pathname==='/reservation-apercu') {
    send(res,'<!doctype html><html lang="fr"><meta charset="utf-8"><title>Aperçu</title><p>Essai local : aucune réservation réelle.</p></html>');return true;
  }
  if (url.pathname==='/app') {
    let html=await fs.readFile(new URL('../public/spherier-v2.html',import.meta.url),'utf8');
    html=html.replace('</body>',`      <script>
        function openReview(view) {
          if (view==='accueil') {fermerPanneau();allerAuCiel();return;}
          if (view==='bilan') {const c=competenceParCode('FON-01-01');ouvrirResultatTheme({themeId:c.theme,dimensionId:dimensionDe(c).id});return;}
          PrioritesUI.open({label:'Mon sphérier',run:()=>{fermerPanneau();allerAuCiel();}});
        }
        window.addEventListener('message',e=>{if(e.origin===location.origin&&e.source===parent&&['accueil','bilan','priorites'].includes(e.data?.review))openReview(e.data.review);});
        const ready=new MutationObserver(()=>{if(document.body.dataset.pret==='oui'){ready.disconnect();openReview('priorites');}});
        ready.observe(document.body,{attributes:true,attributeFilter:['data-pret']});
      </script></body>`);
    send(res,html);return true;
  }
  if (url.pathname==='/' || url.pathname==='/priorites') {
    send(res,`<!doctype html><html lang="fr"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><title>Sphérier · Priorités intégrées</title>
      <style>*{box-sizing:border-box}html,body{margin:0;height:100%;font-family:Arial,sans-serif;background:#f4efeb;color:#2d3a2e}body{display:flex;flex-direction:column}header{display:flex;gap:12px;align-items:center;justify-content:space-between;flex-wrap:wrap;padding:10px 20px;border-bottom:1px solid #827c76}p{margin:0;font-size:15px}p small{display:block;font-size:13px;margin-top:4px}nav{display:flex;gap:8px;flex-wrap:wrap}button{font:inherit;font-size:14px;min-height:44px;padding:8px 12px;color:inherit;border:1px solid #827c76;border-radius:5px;background:transparent;cursor:pointer}iframe{border:0;flex:1;min-height:0;width:100%}:focus-visible{outline:3px solid #2d3a2e;outline-offset:3px}@media(max-width:640px){header{padding:8px 12px}nav{gap:6px}button{padding:7px 9px}}</style></head>
      <body><header><p><strong>Priorités · Parcours reliés</strong><small>Essai local sur compte fictif · Production inchangée</small></p><nav aria-label="Parcours de l’essai"><button data-view="accueil">Accueil</button><button data-view="bilan">Bilan de thématique</button><button data-view="priorites">Mes priorités</button></nav></header>
      <iframe id="preview" title="Sphérier de démonstration" src="/app?c=${user}"></iframe>
      <script>document.querySelectorAll('[data-view]').forEach(b=>b.onclick=()=>document.getElementById('preview').contentWindow.postMessage({review:b.dataset.view},location.origin));</script></body></html>`);return true;
  }
  return false;
}});
const current=['COM-02-01','COM-03-01','FON-01-03'];
instance.snapshots.set(user,[{id:randomUUID(),cree_le:'2026-10-23T09:00:00Z',libelle:'Ancien compte fictif',blob:{
  referential_version:reference.version,levels:{'FON-01-01':2,'FON-01-02':1,'FON-01-03':3,'FON-01-04':2,'COM-02-01':2,'COM-03-01':1},
  selections:{current,later:[]},priorites:{themes:{},dimensions:{},classement:[]},
  practice:{'COM-02-01':{action:'Poser une seule question à la fois.',observation:'Je laisse davantage de temps au client.'}},audit:{passees:[],derniere:null},
}}]);
instance.notes.set(user,{'COM-02-01':{texte:'J’ai tendance à expliquer ma question avant de laisser le client répondre.\n\nÀ essayer : poser une seule question, puis laisser un temps de silence.',revision:1,maj_le:'2026-10-23T09:00:00Z'}});
console.log(`Essai fonctionnel local : ${instance.url}/priorites`);
export {instance};
