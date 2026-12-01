// Prepared announcement. Loaded only by the local preview until its copy is approved.
(() => {
  const release = 'progression-2026-10';
  const member = new URLSearchParams(location.search).get('c');
  if (!/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(member || '')) return;
  const key = `spherier-release-read:${release}:${member.toLowerCase()}`;
  const stores = [];
  for (const name of ['localStorage', 'sessionStorage']) {
    try { stores.push(window[name]); } catch {}
  }
  const read = () => stores.some(store => { try { return store.getItem(key) === 'yes'; } catch { return false; } });
  let closed = read(), notice;

  function dismiss(remember) {
    if (remember) {
      for (const store of stores) { try { store.setItem(key, 'yes'); } catch {} }
    }
    closed = true;
    const restoreFocus = notice?.contains(document.activeElement);
    notice?.remove();
    if (restoreFocus) {
      const heading = document.querySelector('#page-title, #spherier-titre h1');
      if (heading) { heading.tabIndex = -1; heading.focus({ preventScroll: true }); }
    }
  }

  function mount() {
    if (closed || notice || document.body.dataset.pret !== 'oui') return;
    const anchor = document.querySelector('.page-heading, #spherier-titre');
    if (!anchor) return;
    notice = document.createElement('section');
    notice.id = 'release-notice';
    notice.className = 'release-notice';
    notice.setAttribute('aria-labelledby', 'release-title');
    notice.innerHTML = `
      <div class="release-intro">
        <div class="release-top"><p class="release-label">Nouveautés</p><button type="button" class="release-dismiss">J’ai compris</button></div>
        <h2 id="release-title">Ton Sphérier évolue</h2>
        <p>Tu retrouves tes réponses, tes notes et les compétences que tu avais sélectionnées.</p>
      </div>
      <div class="release-content">
        <ul>
          <li><strong>Un affichage plus lisible.</strong> Texte plus grand, contrastes renforcés et choix clair ou sombre dans « Affichage ».</li>
          <li><strong>Tes notes à portée de main.</strong> Écris sur chaque compétence : la note s’enregistre automatiquement et se retrouve dans « Mon suivi ».</li>
          <li><strong>Mon suivi pour avancer.</strong> Travaille jusqu’à trois priorités, garde les suivantes pour plus tard et note tes progrès dans le journal et tes bilans.</li>
        </ul>
      </div>`;
    notice.querySelector('button').addEventListener('click', () => dismiss(true));
    anchor.after(notice);
    // This inline information never takes focus from a restored draft or a dialog.
  }

  function start() {
    mount();
    const observer = new MutationObserver(() => {
      mount();
      if (notice || closed) observer.disconnect();
    });
    if (!notice && !closed) observer.observe(document.body, { attributes: true, attributeFilter: ['data-pret'] });
  }
  window.addEventListener('storage', event => { if (event.key === key && event.newValue === 'yes') dismiss(false); });
  window.addEventListener('pageshow', () => { if (read()) dismiss(false); });
  if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', start, { once: true });
  else start();
})();
