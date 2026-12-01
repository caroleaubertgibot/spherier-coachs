// Pure recovery rules for the historical assessment. No storage or network writes.
(function (root, factory) {
  if (typeof module === 'object' && module.exports) module.exports = factory(require('../../public/spherier-core'));
  else root.SpherierLegacyDraftCore = factory(root.SpherierCore);
})(typeof globalThis !== 'undefined' ? globalThis : this, function (core) {
  'use strict';
  const object = value => value !== null && typeof value === 'object' && !Array.isArray(value);
  const clone = core.clone;
  const emptyPriorities = () => ({themes: {}, dimensions: {}, classement: []});
  function normalise(value) {
    if (!object(value) || !object(value.levels)) throw Error('Réponses locales invalides');
    const levels = {};
    for (const [code, level] of Object.entries(value.levels)) {
      if (!/^[A-Za-z0-9-]{1,64}$/.test(code) || !Number.isInteger(level) || level < 0 || level > 3) throw Error('Niveau local invalide');
      // Missing and zero mean the same answer in historical snapshots.
      if (level !== 0) levels[code] = level;
    }
    const selection = name => {
      const list = value[name] ?? [];
      if (!Array.isArray(list) || list.some(code => typeof code !== 'string')) throw Error('Sélection locale invalide');
      return [...new Set(list)];
    };
    const priorities = value.priorites ?? emptyPriorities();
    if (!object(priorities)) throw Error('Priorités locales invalides');
    return {levels, current: selection('current'), later: selection('later'), priorites: clone(priorities)};
  }
  function equalState(a, b) {
    const codes = new Set([...Object.keys(a.levels), ...Object.keys(b.levels)]);
    return [...codes].every(code => a.levels[code] === b.levels[code]) &&
      ['current', 'later', 'priorites'].every(field => core.equal(a[field], b[field]));
  }
  function audit(value) {
    return {
      passees: Array.isArray(value?.passees) ? [...new Set(value.passees.filter(code => typeof code === 'string'))] : [],
      derniere: object(value?.derniere) ? clone(value.derniere) : null,
    };
  }
  function pack({draft, base, snapshotId = null, now = Date.now()}) {
    const local = normalise(draft), original = normalise(base);
    return {
      ...clone(draft), base: clone(base), baseSnapshotId: snapshotId,
      draftFormat: 2, navigationOnly: equalState(local, original), le: now,
    };
  }
  function recover({stored, server, snapshotId = null, serverAudit = {}}) {
    const remote = normalise(server);
    const unchanged = {...clone(server), ...audit(serverAudit)};
    if (stored === null || stored === undefined) return {kind: 'server', state: unchanged};
    let local, before;
    try { local = normalise(stored); if (stored.base !== undefined) before = normalise(stored.base); }
    catch { return {kind: 'invalid', state: unchanged, local: clone(stored)}; }
    if (!before) {
      // Existing drafts have no reliable version or clock. A recent browser
      // timestamp alone is never evidence that it should replace server data.
      if (!equalState(local, remote)) return {kind: 'conflict', reason: 'unversioned', state: unchanged, local: clone(stored), remote: clone(server)};
      return {kind: 'server', state: unchanged};
    }
    const merged = core.merge(before, local, remote);
    // The shared merge also handles members' practice. It is outside this product.
    delete merged.state.practice;
    const sameSnapshot = stored.baseSnapshotId === snapshotId;
    const state = {...clone(server), ...merged.state, ...(sameSnapshot ? audit(stored) : audit(serverAudit))};
    state.passees = state.passees.filter(code => !state.levels[code]);
    if (merged.conflicts.length) {
      return {kind: 'conflict', reason: 'overlap', state: unchanged, merged: state,
        conflicts: merged.conflicts, local: clone(stored), remote: clone(server)};
    }
    return {kind: equalState(merged.state, remote) ? 'server' : 'merged', state};
  }
  return {pack, recover};
});
