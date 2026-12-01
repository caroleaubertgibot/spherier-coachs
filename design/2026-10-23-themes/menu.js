// Preview only. Capture real preference storage before demo account storage is isolated.
(() => {
  const root = document.documentElement;
  const key = 'spherier-preview-theme';
  let storage;
  try { storage = window.localStorage; } catch {}
  let choice;
  try { choice = storage?.getItem(key); } catch {}
  if (!['clair', 'sombre'].includes(choice)) choice = 'clair';
  root.dataset.previewTheme = choice;

  document.addEventListener('DOMContentLoaded', () => {
    const home = document.createElement('div');
    home.className = 'theme-home';
    const toolbar = document.createElement('div');
    toolbar.className = 'theme-toolbar';
    toolbar.innerHTML = `<div class="theme-control">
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
    home.append(toolbar);
    document.body.prepend(home);
    const trigger = toolbar.querySelector('#theme-menu-button');
    const options = toolbar.querySelector('.theme-options');
    const help = toolbar.querySelector('.theme-help');
    const buttons = [...toolbar.querySelectorAll('[data-theme-choice]')];
    const close = () => { options.hidden = true; trigger.setAttribute('aria-expanded', 'false'); };
    const render = () => {
      root.dataset.previewTheme = choice;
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
        storage.setItem(key, choice);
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
      if (event.key !== key || !['clair','sombre'].includes(event.newValue)) return;
      choice = event.newValue; render();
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
