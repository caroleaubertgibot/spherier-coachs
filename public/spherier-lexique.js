// Consultation commune aux deux espaces, sans remplacer l’écran ou sa saisie.
(() => {
  let dialog, returnFocus;
  const escape = value => String(value || '').replace(/[&<>"']/g, c => ({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[c]));
  const normalize = value => String(value || '').normalize('NFD').replace(/[\u0300-\u036f]/g, '').toLowerCase().trim();
  function close() {
    if (!dialog?.open) return;
    dialog.close();
    if (returnFocus?.isConnected) returnFocus.focus({preventScroll:true});
  }
  function open(lexique, opener = document.activeElement) {
    if (!Array.isArray(lexique?.termes)) return;
    if (!dialog) {
      dialog = document.createElement('dialog');
      dialog.id = 'spherier-lexique';
      dialog.setAttribute('aria-labelledby', 'lexicon-title');
      document.body.append(dialog);
      dialog.addEventListener('cancel', event => { event.preventDefault(); close(); });
      // Les raccourcis de l’évaluation et son piège de focus restent en dessous.
      dialog.addEventListener('keydown', event => {
        event.stopPropagation();
        if (event.key === 'Escape') { event.preventDefault(); close(); }
        if (event.key === 'Tab') {
          const first = dialog.querySelector('button'), last = dialog.querySelector('input');
          if (event.shiftKey && document.activeElement === first) { event.preventDefault(); last.focus(); }
          else if (!event.shiftKey && document.activeElement === last) { event.preventDefault(); first.focus(); }
        }
      });
      dialog.addEventListener('keyup', event => event.stopPropagation());
    }
    if (dialog.open) return;
    returnFocus = opener;
    const terms = [...lexique.termes].sort((a,b) => normalize(a.terme).localeCompare(normalize(b.terme), 'fr'));
    dialog.innerHTML = `<header class="lexicon-header"><h2 id="lexicon-title">${escape(lexique.titre || 'Lexique')}</h2><button type="button" class="lexicon-close">Fermer le lexique</button></header>
      <div class="lexicon-body"><p>${escape(lexique.intro)}</p><div class="lexicon-search"><label for="lexicon-query">Rechercher un mot</label><input type="search" id="lexicon-query" placeholder="Ex. : domino, bascule, fils" autocomplete="off"><p class="lexicon-count" role="status"></p></div>
      <dl>${terms.map(term => `<div class="lexicon-term" data-search="${escape(normalize(term.terme+' '+term.definition))}"><dt>${escape(term.terme)}</dt><dd>${escape(term.definition)}</dd></div>`).join('')}</dl><p class="lexicon-empty" hidden>Aucun terme ne correspond.</p></div>`;
    dialog.querySelector('.lexicon-close').onclick = close;
    const query = dialog.querySelector('input'), entries = [...dialog.querySelectorAll('.lexicon-term')];
    const filter = () => {
      const text = normalize(query.value);
      let count = 0;
      for (const entry of entries) { entry.hidden = !entry.dataset.search.includes(text); if (!entry.hidden) count++; }
      dialog.querySelector('.lexicon-count').textContent = `${count} terme${count > 1 ? 's' : ''}${text ? ' sur '+entries.length : ''}`;
      dialog.querySelector('.lexicon-empty').hidden = count > 0;
    };
    query.addEventListener('input', filter); filter();
    dialog.showModal(); query.focus({preventScroll:true});
    dialog.querySelector('.lexicon-body').scrollTop = 0;
  }
  window.SpherierLexique = {open, close};
})();
