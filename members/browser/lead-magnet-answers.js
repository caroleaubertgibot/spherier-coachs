(function (root, factory) {
  if (typeof module === 'object' && module.exports) module.exports = factory(require('../../public/spherier-core'));
  else root.SpherierLegacyAnswers = factory(root.SpherierCore);
})(typeof globalThis !== 'undefined' ? globalThis : this, function (core) {
  'use strict';
  const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;
  const object = value => value !== null && typeof value === 'object' && !Array.isArray(value);
  const levels = value => object(value) && Object.values(value).every(n => Number.isInteger(n) && n >= 0 && n <= 3);
  const signature = value => JSON.stringify(Object.entries(value).filter(([,n]) => n > 0).sort(([a],[b]) => a.localeCompare(b)));
  function validPending(value) {
    return !!value && UUID.test(value.id || '') && levels(value.state?.levels) && levels(value.base?.levels) &&
      (value.baseSnapshotId === null || UUID.test(value.baseSnapshotId || '')) &&
      [value.state, value.base].every(s => ['current','later'].every(k => Array.isArray(s[k])));
  }
  function validate(data, clientId, version, intent = null) {
    const row = data?.snapshot;
    if (!object(data) || !levels(data.computed?.levels) || !object(data.computed.themes) ||
        (row !== null && (!UUID.test(row?.id || '') || row.client_id !== clientId ||
        !Number.isFinite(Date.parse(row.cree_le)) || row.blob?.referential_version !== version ||
        !levels(row.blob.levels) || !['current','later'].every(k => Array.isArray(row.blob.selections?.[k]))))) throw Error('Confirmation de sauvegarde invalide.');
    if (intent && (!row || row.blob.client_save_id !== intent.id || signature(row.blob.levels) !== signature(intent.state.levels))) throw Error('Confirmation de sauvegarde invalide.');
    return data;
  }
  function acknowledgedId(data, intent, clientId, version) {
    if (!Object.hasOwn(data, 'acknowledged')) throw Error('La confirmation de sauvegarde est indisponible.');
    const row = data.acknowledged;
    if (row === null) return null;
    validate({...data, snapshot: row}, clientId, version, intent);
    return row.blob.client_save_id;
  }
  function create({clientId, version, capture, dirty, pending, remember, apply, changed = () => {},
    fetcher = (...args) => fetch(...args), makeId = () => crypto.randomUUID(), timeoutMs = 15000}) {
    let chain = Promise.resolve(), blocked = false;
    async function request(url, options = {}) {
      const controller = new AbortController(), timer = setTimeout(() => controller.abort(), timeoutMs);
      try {
        const response = await fetcher(url, {...options, cache: 'no-store', signal: controller.signal});
        const data = await response.json();
        return {response, data};
      } finally { clearTimeout(timer); }
    }
    async function reconcile(intent) {
      const {response, data} = await request('/api/state?uuid=' + encodeURIComponent(clientId) + '&ack=' + encodeURIComponent(intent.id));
      if (!response.ok) throw Error('Lecture de la sauvegarde indisponible.');
      validate(data, clientId, version);
      const confirmedId = acknowledgedId(data, intent, clientId, version);
      // An unchanged head is not evidence that a timed-out POST will never
      // commit. Replay the SAME CAS intent to settle that write first.
      if (!confirmedId && (data.snapshot?.id || null) === intent.baseSnapshotId) return {uncertain: true};
      apply(data, intent); // Uses the latest local state, not the state at request start.
      remember(null);
      return {own: confirmedId === intent.id || data.snapshot?.blob?.client_save_id === intent.id};
    }
    async function perform(label, automatic, attempts = 2) {
      if (blocked && automatic) return false;
      blocked = false;
      changed('saving');
      try {
        let replay = null;
        // A failed HTTP acknowledgement may hide a committed database write.
        // Always read before retrying, even if the answer was reset to its base.
        if (pending()) {
          const previous = pending();
          const outcome = await reconcile(previous);
          if (outcome.uncertain) replay = previous;
          else if (outcome.own && label === previous.label) label = null;
        }
        if (!replay && !dirty() && !label) { changed('saved'); return true; }
        const current = capture();
        const intent = replay || {id: makeId(), state: core.clone(current.draft), base: core.clone(current.base), baseSnapshotId: current.snapshotId, label};
        remember(intent);
        const body = {uuid: clientId, base_snapshot_id: intent.baseSnapshotId, client_save_id: intent.id,
          referential_version: version, label: intent.label || null,
          levels: intent.state.levels, selections: {current: intent.state.current, later: intent.state.later},
          priorites: intent.state.priorites,
          audit: {passees: intent.state.passees || [], derniere: intent.state.derniere || null}};
        const {response, data} = await request('/api/snapshot', {method: 'POST', headers: {'Content-Type': 'application/json'}, body: JSON.stringify(body)});
        if (response.status === 409) {
          const outcome = await reconcile(intent);
          if (outcome.uncertain) throw Error('La confirmation de sauvegarde est encore en attente.');
          // A manual save must not report success while independent local edits remain.
          if (dirty()) {
            if (attempts <= 0) throw Error('Ton Sphérier est encore modifié sur un autre appareil. Réessaie dans un instant.');
            return await perform(label, automatic, attempts - 1);
          }
          changed(dirty() ? 'saving' : 'saved');
          return true;
        }
        if (!response.ok) {
          blocked = [400, 403, 428].includes(response.status) || data?.code === 'legacy_snapshot_clock_invalid';
          throw Error(typeof data?.erreur === 'string' ? data.erreur : 'Enregistrement indisponible.');
        }
        validate(data, clientId, version, intent);
        apply(data, intent);
        remember(null);
        if (replay && dirty()) return await perform(label === intent.label ? null : label, automatic, attempts);
        changed(dirty() ? 'saving' : 'saved');
        return true;
      } catch (error) {
        changed(blocked ? 'blocked' : 'waiting', error.name === 'AbortError' ? 'La connexion prend trop de temps.' : error.message);
        return false;
      }
    }
    function save(label = null, {automatic = false} = {}) {
      const job = chain.catch(() => {}).then(() => perform(label, automatic));
      chain = job.catch(() => {});
      return job;
    }
    return {save, blocked: () => blocked};
  }
  return {create, validate, acknowledgedId, validPending};
});
