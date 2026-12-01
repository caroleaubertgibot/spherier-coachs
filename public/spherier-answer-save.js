// Assessment saves are serial. A failed acknowledgement is reconciled before retry.
(function (root, factory) {
  if (typeof module === 'object' && module.exports) module.exports = factory(require('./spherier-core'));
  else root.SpherierAnswerSave = factory(root.SpherierCore);
})(typeof globalThis !== 'undefined' ? globalThis : this, function (core) {
  'use strict';
  function mergeSaved(base, local, remote) {
    const merged = core.merge(base, local, remote);
    for (const field of merged.conflicts) {
      const [name, key] = field.split('.');
      if (key === undefined) merged.state[name] = core.clone(remote[name] ?? null);
      else if (remote[name]?.[key] === undefined) delete merged.state[name][key];
      else merged.state[name][key] = core.clone(remote[name][key]);
    }
    return merged;
  }
  function mergeAudit(base = {}, local = {}, remote = {}, levels = {}) {
    const before = new Set(base.passees || []), ours = new Set(local.passees || []), theirs = new Set(remote.passees || []);
    const passees = [...new Set([...before,...ours,...theirs])].filter(code =>
      !levels[code] && (ours.has(code) === before.has(code) ? theirs.has(code) : ours.has(code)));
    const derniere = core.equal(remote.derniere,base.derniere) ? local.derniere : remote.derniere;
    return {passees, derniere:core.clone(derniere || null)};
  }
  function create({pending, save, changed = () => {}, retryDelay = 5000}) {
    let timer, running = false, retryRequested = false, stopped = false, failures = 0;
    let phase = 'idle';
    const publish = value => { phase = value; changed(value); };
    const schedule = delay => { clearTimeout(timer); timer = setTimeout(run, delay); };
    async function run() {
      if (running || stopped) return;
      if (!pending()) { publish('saved'); return; }
      running = true;
      try {
        while (pending() && !stopped) {
          retryRequested = false;
          publish('saving');
          let ok = false;
          try { ok = await save(); } catch { /* The local draft remains available. */ }
          if (!ok) {
            failures++;
            publish('waiting');
            if (!stopped) schedule(retryRequested ? 0 : Math.min(retryDelay * failures, 30000));
            return;
          }
          failures = 0;
        }
        if (!stopped) publish('saved');
      } finally { running = false; }
    }
    function request() {
      if (stopped) return;
      publish('saving');
      if (!running) schedule(0);
    }
    function retry() {
      retryRequested = true;
      if (pending() && !running && !stopped) schedule(0);
    }
    return {request, retry, phase: () => phase, busy: () => running,
      stop() { stopped = true; clearTimeout(timer); }};
  }
  return {create, mergeSaved, mergeAudit};
});
