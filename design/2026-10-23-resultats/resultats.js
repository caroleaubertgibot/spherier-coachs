// Isolated review of the theme result. Shared calculations come from the working app.
(() => {
  const originalTheme = etatTheme;
  const originalDimension = etatDimension;
  const originalAudit = scoreThemeAudit;
  const originalGlobal = scoreGlobalPartiel;
  const originalResult = ouvrirResultatTheme;
  const originalSynthesis = ouvrirSynthese;
  const originalBody = ecrireCorps;
  let ready = false;

  const measure = codes => SpherierCore.score(codes, brouillon.levels, brouillon.passees || []);
  etatTheme = theme => { const info = originalTheme(theme); return {...info, score:measure(info.codes).percent}; };
  etatDimension = dimension => { const info = originalDimension(dimension); return {...info, score:measure(info.codes).percent}; };
  scoreThemeAudit = theme => { const info = originalAudit(theme); return {...info, score:measure(info.competences.map(c=>c.id)).percent}; };
  scoreGlobalPartiel = () => ({...originalGlobal(), pct:measure(etat.referentiel.competencies.map(c=>c.id)).percent});
  progressionCodes = codes => {
    const s = measure(codes);
    return {maitrisees:s.mastered, total:s.total, evaluees:s.evaluated, passees:s.skipped, pourcentage:s.percent};
  };
  mentionScoreCiel = (codes, themes) => {
    const s = measure(codes), comptes = `${s.evaluated}/${s.total} évaluées`;
    return {pct:s.percent, comptes, compte:comptes,
      texte:s.percent === null ? 'Non évalué' : `${s.percent} % maîtrisées parmi les compétences évaluées`,
      score:s.percent === null ? '' : `<b class="ciel-score">${s.percent} %</b> maîtrisées parmi les compétences évaluées · `};
  };
  const originalPercent = pctHtml;
  pctHtml = percent => percent === null ? '<span class="score-non-evalue">Non évalué</span>' : originalPercent(percent);
  ecrireCorps = html => {
    elPanneau.classList.remove('resultats-preview');
    originalBody(html.replaceAll('<span class="score-non-evalue">Non évalué</span> maîtrisées','<span class="score-non-evalue">Non évalué</span>'));
  };

  // Preserve the existing synthesis layout while replacing its older denominator.
  ouvrirSynthese = (...args) => {
    originalSynthesis(...args);
    elPanneauCorps.querySelectorAll('.syn-maitrise-item,.syn-categorie-item').forEach(item=>{
      const difficulty = item.dataset.scopeDifficulte;
      const codes = difficulty ? etat.referentiel.competencies.filter(c=>c.difficulty === difficulty).map(c=>c.id) : codesDeCategorie(item.dataset.scopeCategorie);
      const s = measure(codes);
      const label = item.querySelector('.syn-maitrise-score,.syn-categorie-score');
      label.innerHTML = s.percent === null ? 'Non évalué' : `${pctHtml(s.percent)} maîtrisées`;
      if (!difficulty) label.append(` · ${s.evaluated}/${s.total} évaluées`);
      const bar = item.querySelector('[role="progressbar"]');
      bar.setAttribute('aria-label',s.percent === null ? 'Non évalué' : `${s.percent} % maîtrisées parmi les compétences évaluées`);
      if (s.percent === null) { bar.removeAttribute('aria-valuenow'); bar.setAttribute('aria-valuetext','Non évalué'); }
      else { bar.setAttribute('aria-valuenow',String(s.percent)); bar.removeAttribute('aria-valuetext'); }
      bar.querySelector('i').style.width = `${s.percent ?? 0}%`;
    });
  };

  function summary(codes) {
    const s = measure(codes);
    const remaining = s.total - s.evaluated;
    const unvisited = remaining - s.skipped;
    const mastered = `${s.mastered} maîtrisée${s.mastered > 1 ? 's' : ''} sur ${s.evaluated} compétence${s.evaluated > 1 ? 's' : ''} évaluée${s.evaluated > 1 ? 's' : ''}.`;
    const remainingLabel = `${remaining} compétence${remaining > 1 ? 's' : ''} restante${remaining > 1 ? 's' : ''} à évaluer.`;
    const counts = [3,2,1].map(level=>codes.filter(code=>brouillon.levels[code] === level).length);
    return `<section class="resultat-mesures" aria-label="Maîtrise et avancement">
      <dl class="resultat-indicateurs">
        <div><dt>Maîtrise déclarée</dt><dd data-resultat="maitrise">${s.percent === null ? 'Non évalué' : `${s.percent} <span>%</span>`}</dd><dd class="resultat-detail">${s.evaluated ? mastered : 'Une première réponse permettra de calculer ce taux.'}</dd></div>
        <div><dt>Compétences évaluées</dt><dd data-resultat="couverture">${s.evaluated} <span>sur ${s.total}</span></dd>${remaining > 0 ? `<dd class="resultat-detail" data-resultat="restantes">${remainingLabel}</dd>` : ''}</div>
      </dl>
      <p class="resultat-regle">Le taux de maîtrise porte uniquement sur tes réponses. Les compétences passées restent hors du calcul.</p>
      <details class="resultat-repartition"><summary>Voir la répartition de mes réponses</summary><dl>
        ${counts.map((count,index)=>`<div><dt>${['Je maîtrise','Je dois m’améliorer','Je ne maîtrise pas du tout'][index]}</dt><dd>${count}</dd></div>`).join('')}
        <div><dt>Passées pour l’instant</dt><dd>${s.skipped}</dd></div>
        ${unvisited ? `<div><dt>Pas encore parcourues</dt><dd>${unvisited}</dd></div>` : ''}
      </dl></details>
    </section>`;
  }

  ouvrirResultatTheme = options => {
    originalResult(options);
    const theme = themeParId(options.themeId);
    if (!theme) return;
    elPanneau.classList.add('resultats-preview');
    const codes = codesDeTheme(theme.id);
    const head = elPanneauCorps.querySelector('.audit-bilan-tete');
    head.querySelector('.audit-bilan-score')?.remove();
    head.insertAdjacentHTML('afterend',summary(codes));
    elPanneauCorps.querySelector('.audit-bilan-chiffres')?.remove();
    elPanneauCorps.querySelector('.syn-repartition')?.remove();
    elPanneauCorps.querySelectorAll('.audit-bilan-aide').forEach(node=>{
      if (node.textContent.includes('comptent comme non maîtrisées')) node.textContent = 'Tu les as mises de côté. Elles restent disponibles pour une prochaine évaluation et ne font pas baisser ton taux de maîtrise.';
      if (node.textContent.startsWith('Rien à travailler ici') || node.textContent === 'Tout est maîtrisé ici, rien à prioriser.') node.textContent = 'Tu as indiqué maîtriser toutes les compétences évaluées.';
    });
    const progress = elPanneauCorps.querySelector('.encourage-progression');
    if (progress) progress.textContent = progress.textContent.replace(/évaluée/g,'parcourue');
    const synthesisLink = elPanneauCorps.querySelector('[data-suite="synthese"]');
    if (synthesisLink) synthesisLink.textContent = synthesisLink.textContent.replace(/évaluée/g,'parcourue');
    const title = document.getElementById('panneau-titre');
    title.textContent = 'Bilan de la thématique'; title.tabIndex = -1;
    title.focus({preventScroll:true});
  };

  function show(example='mixte') {
    const first = competenceParCode('FON-01-01');
    const theme = themeParId(first.theme);
    const dimension = dimensionDe(first);
    const codes = codesDeTheme(theme.id);
    const levels = {mixte:[3,3,2,1],ameliorer:[2,2,2,2],partiel:[3,0,0,0],passees:[0,0,0,0]}[example];
    // Only fictional, in-memory answers are changed. No member data or API write.
    codes.forEach((code,index)=>{ brouillon.levels[code] = levels[index]; });
    const outside = (brouillon.passees || []).filter(code=>!codes.includes(code));
    brouillon.passees = [...outside,...codes.filter((code,index)=>levels[index] === 0)];
    ouvrirResultatTheme({dimensionId:dimension.id,themeId:theme.id});
  }
  window.addEventListener('message',event=>{
    if (event.source !== parent || event.origin !== location.origin || !ready) return;
    if (['mixte','ameliorer','partiel','passees'].includes(event.data?.previewResultats)) show(event.data.previewResultats);
  });
  const observer = new MutationObserver(()=>{
    if (ready || !etat.referentiel || !document.querySelector('.ciel-dimension[data-ouvrir="COM"]')) return;
    ready = true; observer.disconnect();
    if (new URLSearchParams(location.search).get('atelier') === 'resultats') show();
  });
  observer.observe(document.body,{childList:true,subtree:true});
})();
