// A single appearance preference shared by the assessment and follow-up.
(() => {
  const root = document.documentElement;
  const key = 'spherier-theme';
  let storage;
  try { storage = window.localStorage; } catch {}
  let choice;
  try { choice = ({light:'clair',dark:'sombre'})[storage?.getItem(key)]; } catch {}
  if (!['clair', 'sombre'].includes(choice)) choice = 'clair';
  root.dataset.previewTheme = choice;
      root.dataset.theme = choice === 'sombre' ? 'dark' : 'light';

  document.addEventListener('DOMContentLoaded', () => {
    // A redirect may already have detached this document when WebKit delivers
    // the event. The destination will initialize its own appearance control.
    const body = document.body;
    if (!body) return;
    const home = document.createElement('div');
    home.className = 'theme-home';
    const toolbar = document.createElement('div');
    toolbar.className = 'theme-toolbar';
    toolbar.innerHTML = `<nav class="app-navigation" aria-label="Navigation du Sphérier">
      <button type="button" data-destination="ensemble">Mon suivi</button>
      <button type="button" data-destination="journal">Mon journal</button>
      <button type="button" data-destination="spherier" aria-current="page">Mon sphérier</button>
      <button type="button" data-open-lexique aria-haspopup="dialog" aria-controls="spherier-lexique">Lexique</button>
    </nav><div class="theme-control">
      <button type="button" id="theme-menu-button" aria-expanded="false" aria-controls="theme-menu-options">
        <svg width="18" height="18" viewBox="0 0 24 24" aria-hidden="true"><circle cx="12" cy="12" r="8" fill="none" stroke="currentColor" stroke-width="1.5"/><path d="M12 4a8 8 0 0 1 0 16Z" fill="currentColor"/></svg>
        <span>Affichage</span><span class="theme-current"></span><span aria-hidden="true">⌄</span>
      </button>
      <div id="theme-menu-options" class="theme-options" hidden>
        <p id="theme-menu-label">Thème du Sphérier</p>
        <div role="group" aria-labelledby="theme-menu-label">
          <button type="button" data-theme-choice="clair" aria-pressed="false">Clair<span aria-hidden="true">✓</span></button>
          <button type="button" data-theme-choice="sombre" aria-pressed="false">Sombre<span aria-hidden="true">✓</span></button>
        </div>
        <p class="theme-help">Choix mémorisé sur cet appareil.</p>
      </div>
    </div>`;
    toolbar.querySelectorAll('[data-destination]').forEach(button=>button.onclick=()=>{
      if(button.dataset.destination==='spherier'){fermerPanneau();allerAuCiel();}
      else void ouvrirSuivi(button.dataset.destination);
    });
    home.append(toolbar);
    body.prepend(home);
    const trigger = toolbar.querySelector('#theme-menu-button');
    const options = toolbar.querySelector('.theme-options');
    const help = toolbar.querySelector('.theme-help');
    const buttons = [...toolbar.querySelectorAll('[data-theme-choice]')];
    const close = () => { options.hidden = true; trigger.setAttribute('aria-expanded', 'false'); };
    toolbar.querySelector('[data-open-lexique]').onclick = event => { close(); SpherierLexique.open(etat.referentiel?.lexique, event.currentTarget); };
    const render = () => {
      root.dataset.previewTheme = choice;
      root.dataset.theme = choice === 'sombre' ? 'dark' : 'light';
      toolbar.querySelector('.theme-current').textContent = choice === 'clair' ? 'Clair' : 'Sombre';
      buttons.forEach(button => button.setAttribute('aria-pressed', String(button.dataset.themeChoice === choice)));
    };
    trigger.addEventListener('click', () => {
      const opening = options.hidden;
      options.hidden = !opening;
      trigger.setAttribute('aria-expanded', String(opening));
    });
    buttons.forEach(button => button.addEventListener('click', () => {
      choice = button.dataset.themeChoice;
      try {
        if (!storage) throw new Error('Stockage indisponible');
        storage.setItem(key, choice === 'sombre' ? 'dark' : 'light');
        help.textContent = 'Choix mémorisé sur cet appareil.';
      } catch { help.textContent = 'Choix valable pour cette page. La mémorisation est indisponible.'; }
      render(); close(); trigger.focus({ preventScroll: true });
    }));
    // Escape closes this disclosure before the surrounding competency dialog.
    document.addEventListener('keydown', event => {
      if (event.key !== 'Escape' || options.hidden) return;
      event.preventDefault(); event.stopImmediatePropagation(); close(); trigger.focus({ preventScroll: true });
    }, true);
    document.addEventListener('click', event => { if (!toolbar.contains(event.target)) close(); });
    toolbar.addEventListener('focusout', event => { if (!toolbar.contains(event.relatedTarget)) close(); });
    window.addEventListener('storage', event => {
      if (event.key !== key || !['light','dark'].includes(event.newValue)) return;
      choice = event.newValue === 'dark' ? 'sombre' : 'clair'; render();
    });
    // Keep the same control inside the open dialog, including its keyboard focus loop.
    const panel = document.getElementById('panneau');
    const veil = document.getElementById('voile');
    const place = () => {
      const destination = veil && !veil.hidden ? panel : home;
      if (destination && toolbar.parentElement !== destination) { close(); destination.prepend(toolbar); }
    };
    if (veil) new MutationObserver(place).observe(veil, { attributes: true, attributeFilter: ['hidden'] });
    render(); place();
  }, { once: true });
})();
