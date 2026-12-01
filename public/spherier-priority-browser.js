// Shared, read-only presentation of the three priority lists. Persistence stays
// in the existing assessment/follow-up controllers.
(function(root,factory){
  if(typeof module==='object'&&module.exports)module.exports=factory();
  else root.SpherierPriorityBrowser=factory();
})(typeof globalThis!=='undefined'?globalThis:this,function(){
  const labels={active:'Mes priorités',backlog:'Mon backlog de travail',other:'Autres compétences à travailler'};
  const explanations={
    active:'Tes priorités de travail : jusqu’à trois compétences sur lesquelles te concentrer ce mois-ci.',
    backlog:'Les compétences que tu souhaites travailler, sans les avoir encore choisies comme priorités actives.',
    other:'Les compétences évaluées comme non maîtrisées ou à améliorer, qui ne sont encore ni actives ni dans ton backlog.',
  };
  const esc=v=>String(v??'').replace(/[&<>"']/g,c=>({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[c]));
  const norm=v=>String(v||'').normalize('NFD').replace(/\p{Diacritic}/gu,'').toLocaleLowerCase('fr');
  function lists(reference,selected,levels){
    const known=new Set(reference.competencies.map(c=>c.id));
    const active=selected.current.filter(c=>known.has(c)),backlog=selected.later.filter(c=>known.has(c)&&!active.includes(c));
    const other=reference.competencies.filter(c=>[1,2].includes(levels[c.id])&&!active.includes(c.id)&&!backlog.includes(c.id)).map(c=>c.id);
    return {active,backlog,other};
  }
  function create({reference,selection,levels,row,bindActions,prefix='priority'}){
    let tab='active';
    const prefs={backlog:{query:'',level:'all',expanded:new Set()},other:{query:'',level:'all',expanded:new Set()}};
    const ref=()=>typeof reference==='function'?reference():reference;
    const all=()=>lists(ref(),selection(),levels());
    function results(){
      const r=ref(),byCode=new Map(r.competencies.map(c=>[c.id,c])),byTheme=new Map(r.themes.map(t=>[t.id,t]));
      const items=all()[tab];
      if(tab==='active')return items.length?`<ol class="priority-browser-list">${items.map((c,i)=>row(c,i,'active')).join('')}</ol>`:'<p class="priority-browser-empty">Aucune priorité active. Choisis une compétence dans ton backlog ou dans « Autres compétences à travailler ».</p>';
      const p=prefs[tab],matches=items.filter(code=>{
        const c=byCode.get(code),t=byTheme.get(c.theme),d=r.dimensions.find(d=>d.name===t?.dimension),category=r.categories?.find(cat=>cat.id===d?.category);
        return (p.level==='all'||levels()[code]===Number(p.level))&&norm([c.name,c.statement,t?.name,d?.name,category?.name].join(' ')).includes(norm(p.query));
      });
      const expanded=p.query.trim()!==''||p.level!=='all';
      const group=(key,label,codes,content,depth)=>`<details class="priority-group priority-group-${depth}" data-priority-group="${esc(key)}" ${expanded||p.expanded.has(key)?'open':''}><summary>${esc(label)} <span>${codes.length}</span></summary>${content}</details>`;
      const categories=[...(r.categories||[]),{id:'other',name:'Autres compétences'}];
      const dimensionOf=code=>r.dimensions.find(d=>d.name===byTheme.get(byCode.get(code)?.theme)?.dimension);
      let tree='';
      for(const category of categories){
        const categoryCodes=matches.filter(code=>(dimensionOf(code)?.category||'other')===category.id);if(!categoryCodes.length)continue;
        let dimensions='';
        for(const d of [...r.dimensions,{id:'other',name:'Autres dimensions',category:'other'}].filter(d=>d.category===category.id)){
          const dimensionCodes=categoryCodes.filter(code=>(dimensionOf(code)?.id||'other')===d.id);if(!dimensionCodes.length)continue;
          let themes='';
          for(const theme of [...r.themes,{id:null,name:'Autres thématiques'}].sort((a,b)=>(a.order??0)-(b.order??0))){
            const themeCodes=dimensionCodes.filter(code=>(byCode.get(code)?.theme||null)===theme.id).sort((a,b)=>(byCode.get(a).order??0)-(byCode.get(b).order??0));
            if(themeCodes.length)themes+=group('theme:'+theme.id,theme.name,themeCodes,`<ul class="priority-browser-list">${themeCodes.map((c,i)=>row(c,i,tab)).join('')}</ul>`,3);
          }
          dimensions+=group('dimension:'+d.id,d.name,dimensionCodes,themes,2);
        }
        tree+=group('category:'+category.id,category.name,categoryCodes,dimensions,1);
      }
      return `<p class="priority-browser-count" role="status">${matches.length} compétence${matches.length===1?'':'s'}${p.query||p.level!=='all'?' trouvée'+(matches.length===1?'':'s'):''}</p>${tree||`<p class="priority-browser-empty">${items.length?'Aucune compétence ne correspond à ces filtres.':tab==='backlog'?'Ton backlog est vide. Ajoute des compétences depuis l’onglet « Autres compétences à travailler » ou depuis un bilan de thématique.':'Aucune autre compétence à travailler parmi tes réponses actuelles. Les compétences non évaluées ne figurent pas dans cette liste.'}</p>`}`;
    }
    function html(){
      const counts=all(),p=prefs[tab];
      return `<section class="priority-browser" data-priority-browser><div class="priority-tabs" role="tablist" aria-label="Organiser mes compétences">${Object.keys(labels).map(key=>`<button type="button" role="tab" id="${prefix}-tab-${key}" aria-selected="${key===tab}" aria-controls="${prefix}-panel" tabindex="${key===tab?0:-1}" data-priority-tab="${key}">${labels[key]} <span>${counts[key].length}${key==='active'?'/3':''}</span></button>`).join('')}</div><section role="tabpanel" id="${prefix}-panel" aria-labelledby="${prefix}-tab-${tab}" tabindex="0"><p class="priority-browser-help">${explanations[tab]}</p>${tab!=='active'?`<div class="priority-filters"><label for="${prefix}-query">Rechercher une compétence<input type="search" id="${prefix}-query" data-priority-query value="${esc(p.query)}" placeholder="Compétence, thématique ou dimension…"></label>${tab==='other'?`<label for="${prefix}-level">Ma réponse<select id="${prefix}-level" data-priority-level><option value="all" ${p.level==='all'?'selected':''}>Les deux niveaux</option><option value="1" ${p.level==='1'?'selected':''}>Je ne maîtrise pas du tout</option><option value="2" ${p.level==='2'?'selected':''}>Je dois m’améliorer</option></select></label>`:''}</div>`:''}<div data-priority-results>${results()}</div></section></section>`;
    }
    function bind(host){
      const root=host.matches?.('[data-priority-browser]')?host:host.querySelector('[data-priority-browser]');if(!root)return;
      const remember=()=>{const p=prefs[tab];root.querySelectorAll('[data-priority-group]').forEach(el=>el.ontoggle=()=>{if(!p||p.query||p.level!=='all')return;el.open?p.expanded.add(el.dataset.priorityGroup):p.expanded.delete(el.dataset.priorityGroup);});};
      const refreshResults=()=>{root.querySelector('[data-priority-results]').innerHTML=results();remember();bindActions(root);};
      root.querySelectorAll('[data-priority-tab]').forEach(button=>{
        button.onclick=()=>{tab=button.dataset.priorityTab;root.outerHTML=html();bind(host);host.querySelector(`[data-priority-tab="${tab}"]`)?.focus({preventScroll:true});};
        button.onkeydown=event=>{const keys=Object.keys(labels),index=keys.indexOf(tab);let next;if(event.key==='ArrowRight')next=(index+1)%3;if(event.key==='ArrowLeft')next=(index+2)%3;if(event.key==='Home')next=0;if(event.key==='End')next=2;if(next!==undefined){event.preventDefault();root.querySelector(`[data-priority-tab="${keys[next]}"]`).click();}};
      });
      const query=root.querySelector('[data-priority-query]');if(query)query.oninput=()=>{prefs[tab].query=query.value;refreshResults();};
      const level=root.querySelector('[data-priority-level]');if(level)level.onchange=()=>{prefs[tab].level=level.value;refreshResults();};
      remember();bindActions(root);
    }
    return {html,bind,select:key=>{if(labels[key])tab=key;},get tab(){return tab;}};
  }
  return {create,lists,explanations};
});
