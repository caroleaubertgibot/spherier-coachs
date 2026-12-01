// Read-only view adapter: opening examples never advances the audit bookmark.
document.addEventListener('DOMContentLoaded',()=>{
  function ready(){
    if(document.body.dataset.pret!=='oui'||!window.SpherierTour)return;
    observer.disconnect();
    const hidePanel=()=>{if(!elVoile.hidden){fermerPanneau();clearTimeout(minuteurFermeture);minuteurFermeture=null;elVoile.hidden=true;}};
    SpherierTour.register({
      page:'assessment',menu:()=>document.querySelector('.theme-toolbar'),
      canInvite:()=>!navigationSuiviEnCours&&!conflitSnapshot&&elVoile.hidden&&etat.vue==='ciel',
      travel:(tourStep,tourReveal)=>ouvrirSuivi('ensemble',{tourStep,tourReveal}),
      show(id){
        SpherierLexique.close();
        const c=etat.referentiel.competencies.find(c=>brouillon.current.includes(c.id))||etat.referentiel.competencies[0],d=dimensionDe(c);
        hidePanel();
        const evaluation=()=>ouvrirMeSituer({codes:codesDeTheme(c.theme),titre:themeParId(c.theme).name,depart:codesDeTheme(c.theme).indexOf(c.id),contexte:null});
        if(id==='repères'||id==='accueil'){allerAuCiel();return document.querySelector(id==='repères'?'.theme-toolbar':'#ciel');}
        if(id==='carte-accès'){allerAuCiel();return document.querySelector(`[data-explorer-categorie="${CSS.escape(d.category)}"]`);}
        if(id==='carte'){ouvrirCategorie(d.category);return document.querySelector('.categorie-dimensions');}
        if(id==='parcours-accès'){
          ouvrirCategorie(d.category);
          return document.querySelector(`.dimension-corps [data-situer="${CSS.escape(d.id)}"]`);
        }
        if(id==='suivi-accès'){allerAuCiel();return document.querySelector('[data-destination="ensemble"]');}
        if(id==='parcours'){ouvrirChoixTheme(d.id);return document.querySelector('.choix-ecran');}
        if(id==='réponse-accès'){ouvrirChoixTheme(d.id);return document.querySelector(`[data-evaluer-theme="${CSS.escape(c.theme)}"]`);}
        if(id==='réponse'){evaluation();return document.querySelector('#situer-reponses');}
        if(id==='note'){evaluation();return document.querySelector('#note-bloc');}
        if(id==='lexique-accès'){
          allerAuCiel();
          return document.querySelector('[data-open-lexique]');
        }
        if(id==='lexique'){SpherierLexique.open(etat.referentiel.lexique);return document.querySelector('.lexicon-search');}
        if(id.startsWith('résultat')){
          const preferred=themeParId(c.theme);
          const theme=etatTheme(preferred).complete?preferred:etat.referentiel.themes.find(t=>etatTheme(t).complete)||preferred;
          const dimension=etat.referentiel.dimensions.find(d=>d.name===theme.dimension);
          if(id==='résultat-dimension'){allerAuCiel();return document.querySelector(`.ciel-dimension[data-ouvrir="${CSS.escape(dimension.id)}"]`);}
          if(id==='résultat-thématique'){
            ouvrirCategorie(dimension.category);
            const zone=document.querySelector(`[data-constellation="${CSS.escape(dimension.id)}"]`);
            return zone.querySelector(`button[data-theme="${CSS.escape(theme.id)}"]`)||zone.querySelector(`[role="button"][data-theme="${CSS.escape(theme.id)}"]`);
          }
          ouvrirResultatTheme({dimensionId:dimension.id,themeId:theme.id});return document.querySelector('.resultat-mesures');
        }
        if(id==='synthèse-accès'){allerAuCiel();return document.querySelector('#btn-synthese');}
        if(id==='synthèse'){ouvrirSynthese(false);return document.querySelector('.syn-outils');}
      },
    });
  }
  const observer=new MutationObserver(ready);observer.observe(document.body,{attributes:true,attributeFilter:['data-pret']});ready();
},{once:true});
