// Notes for the historical product, using its existing API and draft keys.
// Each competency has one queue; only the confirmed draft can be removed.
(() => {
  'use strict';
  function create({clientId, notes, delay = 1500, max = 4000}) {
    const jobs = new Map();
    let storageAvailable = true;
    const key = code => `spherier-v2-note-${clientId}-${code}`;
    const read = code => {
      try { return localStorage.getItem(key(code)); }
      catch { storageAvailable = false; return null; }
    };
    const dirty = job => job.unconfirmed || job.pending.trim() !== job.saved.trim();
    const render = job => job.render?.();
    function open(code) {
      if (jobs.has(code)) return jobs.get(code);
      const saved = notes()[code]?.texte || '';
      const draft = read(code);
      const job = {code, saved, pending: draft ?? saved, busy: false, unconfirmed: false, promise: null, timer: null, message: '', variant: ''};
      if (dirty(job)) job.message = 'Retrouvée sur cet appareil, pas encore enregistrée';
      else if (saved) job.message = 'Enregistrée';
      jobs.set(code, job);
      return job;
    }
    function persist(job) {
      try { localStorage.setItem(key(job.code), job.pending); }
      catch { storageAvailable = false; }
    }
    function confirmDraft(job, sent) {
      try {
        // A different tab may have staged another text under the same key.
        if (localStorage.getItem(key(job.code)) === sent) localStorage.removeItem(key(job.code));
      } catch { storageAvailable = false; }
    }
    function edit(job, text) {
      job.pending = text;
      persist(job);
      job.message = job.busy ? 'Derniers mots en attente d’enregistrement' : 'Pas encore enregistrée';
      job.variant = '';
      render(job);
      clearTimeout(job.timer);
      job.timer = setTimeout(() => void save(job), delay);
    }
    function save(job) {
      clearTimeout(job.timer);
      if (job.busy) return job.promise;
      if (!dirty(job)) return Promise.resolve();
      job.busy = true;
      job.promise = (async () => {
        try {
          while (dirty(job)) {
            const sent = job.pending;
            job.unconfirmed = true;
            job.message = 'Enregistrement…'; job.variant = 'encours'; render(job);
            const controller = new AbortController();
            const timeout = setTimeout(() => controller.abort(), 15000);
            let response, data;
            try {
              response = await fetch('/api/note', {
                method: 'POST', headers: {'Content-Type': 'application/json'},
                body: JSON.stringify({uuid: clientId, code: job.code, texte: sent}),
                signal: controller.signal,
              });
              data = await response.json();
            } finally { clearTimeout(timeout); }
            if (!response.ok) throw Error(typeof data?.erreur === 'string' ? data.erreur : `Le serveur a répondu ${response.status}`);
            const note = data?.note;
            if (!note || note.code !== job.code || typeof note.texte !== 'string' || note.texte !== sent.trim()) {
              throw Error('La confirmation de sauvegarde est incomplète. Réessaie.');
            }
            if (note.supprimee) delete notes()[job.code];
            else notes()[job.code] = note;
            job.saved = note.texte;
            job.unconfirmed = false;
            confirmDraft(job, sent);
            // An edit received during the request is sent in the next iteration.
            job.message = dirty(job) ? 'Derniers mots en attente d’enregistrement' : 'Enregistrée';
            job.variant = dirty(job) ? '' : 'enregistree';
            render(job);
          }
        } catch (error) {
          const reason = error.name === 'AbortError' ? 'Le serveur met trop de temps à répondre. Réessaie.' : error.message;
          job.message = `Non enregistrée. ${reason}`;
          job.variant = 'echec';
        } finally { job.busy = false; job.promise = null; render(job); }
      })();
      return job.promise;
    }
    function bind(code) {
      const job = open(code);
      const block = document.getElementById('note-bloc');
      const field = document.getElementById('note-champ');
      const button = document.getElementById('note-btn');
      const status = document.getElementById('note-etat');
      const counter = document.getElementById('note-compteur');
      const toggle = document.getElementById('note-entete');
      if (!block || !field || !button || !status || !counter || !toggle) return;
      job.render = () => {
        if (!block.isConnected) return;
        if (field.value !== job.pending) field.value = job.pending;
        const warning = !storageAvailable && (dirty(job) || job.busy)
          ? ' La copie sur cet appareil est indisponible. Garde cette page ouverte jusqu’à l’enregistrement.' : '';
        status.textContent = job.message + warning;
        status.className = 'note-etat ' + job.variant;
        status.setAttribute('role', 'status');
        button.disabled = job.busy || !dirty(job);
        counter.textContent = field.value.length > max - 400 ? `${field.value.length} / ${max}` : '';
      };
      toggle.addEventListener('click', () => {
        const expanded = block.classList.toggle('ouverte');
        toggle.setAttribute('aria-expanded', String(expanded));
        if (expanded) field.focus();
      });
      field.addEventListener('input', () => edit(job, field.value));
      field.addEventListener('blur', () => void save(job));
      button.addEventListener('click', () => void save(job));
      render(job);
    }
    window.addEventListener('online', () => jobs.forEach(job => { if (dirty(job)) void save(job); }));
    window.addEventListener('beforeunload', event => {
      if (![...jobs.values()].some(job => job.busy || dirty(job))) return;
      event.preventDefault(); event.returnValue = '';
    });
    return {bind, draft: code => { const job = open(code); return dirty(job) || job.busy ? job.pending : null; }};
  }
  window.SpherierLegacyNotes = {create};
})();
