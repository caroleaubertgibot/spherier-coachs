  // Inserted into the historical client by lead-magnet-scores.js.
  // Assessment completion and answer levels keep their historical meaning.
  function scoreCodes(codes) {
    return SpherierCore.score(codes, brouillon.levels, brouillon.passees || []);
  }

  function scoreTexte(score, suite = 'de maîtrise') {
    return score === null ? 'Non évalué' : `${score} % ${suite}`;
  }

  function scoreHtml(score, suite = 'de maîtrise') {
    return score === null ? pctHtml(null) : `${pctHtml(score)} ${suite}`;
  }

  function progressionCodes(codes) {
    const mesure = scoreCodes(codes);
    return { maitrisees: mesure.mastered, total: mesure.total, evaluees: mesure.evaluated,
      passees: mesure.skipped, pourcentage: mesure.percent };
  }

  function etatTheme(theme) {
    const codes = codesDeTheme(theme.id);
    const evaluees = codes.filter(estEvaluee);
    const passees = codes.filter(estPassee);
    const aFaire = codes.filter(estAFaire);
    return { theme, codes, evaluees, passees, aFaire, complete: aFaire.length === 0,
      score: scoreCodes(codes).percent };
  }

  function etatDimension(dimension) {
    const themes = themesDeDimension(dimension).map(etatTheme);
    const codes = themes.flatMap(item => item.codes);
    const mesure = scoreCodes(codes);
    return { dimension, themes, codes, evaluees: mesure.evaluated,
      complete: themes.length > 0 && themes.every(item => item.complete), score: mesure.percent };
  }

  function mentionScoreCiel(codes, themes) {
    const mesure = scoreCodes(codes), pct = mesure.percent;
    const couverture = mesure.total ? Math.round(mesure.evaluated * 100 / mesure.total) : 0;
    const comptes = `${couverture} % évaluées`;
    return { pct, texte: scoreTexte(pct, 'maîtrisées'), comptes, compte: comptes,
      score: pct === null ? 'Non évalué · ' : `<b class="ciel-score">${pct} %</b> maîtrisées sur ` };
  }

  function scoreGlobalPartiel() {
    const mesure = scoreCodes(etat.referentiel.competencies.map(competence => competence.id));
    return { total: mesure.total, evaluees: mesure.evaluated, pct: mesure.percent };
  }

  function scoreThemeAudit(theme) {
    const competences = etat.referentiel.competencies.filter(competence => competence.theme === theme.id);
    const score = scoreCodes(competences.map(competence => competence.id)).percent;
    const decouverte = competences.filter(competence => brouillon.levels[competence.id] === 1).length;
    return { theme, competences, score, decouverte };
  }

  function pctHtml(pct) {
    if (pct === null) return '<span class="syn-pct">Non évalué</span>';
    const classe = pct >= 80 ? 'haut' : (pct >= 50 ? 'moyen' : 'bas');
    return `<b class="syn-pct ${classe}">${pct} %</b>`;
  }

  function contenuNiveauxAccueil(interactif = true) {
    const contenu = DIFFICULTES_ORDRE.map(d => {
      const comps = etat.referentiel.competencies.filter(competence => competence.difficulty === d.nom);
      const mesure = scoreCodes(comps.map(competence => competence.id));
      const score = scoreTexte(mesure.percent, 'maîtrisées');
      return `<button type="button" class="niveau-accueil" data-niveau-accueil="${echapper(d.nom)}" style="--dc:${echapper(d.couleur)}"${interactif ? '' : ' tabindex="-1"'}>
        <span class="niveau-accueil-nom">${echapper(d.nom)}</span>
        <span class="niveau-accueil-score">${score}</span>
        <span class="niveau-accueil-meta">${mesure.evaluated}/${mesure.total} évaluées${mesure.skipped ? ` · ${mesure.skipped} passées` : ''}${mesure.evaluated ? ' · ouvrir le détail' : ''}</span>
      </button>`;
    }).join('');
    return `<p class="niveaux-accueil-repere">Progression par niveau de compétence</p><div class="niveaux-accueil-grille">${contenu}</div>`;
  }
