// Pure recovery rules for the historical assessment. No storage or network writes.
(function (root, factory) {
  if (typeof module === 'object' && module.exports) module.exports = factory(require('../../public/spherier-core'));
  else root.SpherierLegacyDraftCore = factory(root.SpherierCore);
})(typeof globalThis !== 'undefined' ? globalThis : this, function (core) {
  'use strict';
  const object = value => value !== null && typeof value === 'object' && !Array.isArray(value);
  const clone = core.clone;
  const emptyPriorities = () => ({themes: {}, dimensions: {}, classement: []});
  const priorityFields = ['current', 'later', 'priorites'];
  const equalPriorities = (a, b) => priorityFields.every(field => core.equal(a[field], b[field]));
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
      equalPriorities(a, b);
  }
  function audit(value) {
    return {
      passees: Array.isArray(value?.passees) ? [...new Set(value.passees.filter(code => typeof code === 'string'))] : [],
      derniere: object(value?.derniere) ? clone(value.derniere) : null,
    };
  }
  function pack({draft, base, snapshotId = null, pending = null, now = Date.now()}) {
    const local = normalise(draft), original = normalise(base);
    return {
      ...clone(draft), base: clone(base), baseSnapshotId: snapshotId,
      draftFormat: 2, navigationOnly: equalState(local, original), pending: clone(pending), le: now,
    };
  }
  function recover({stored, server, snapshotId = null, snapshotClientSaveId = null, acknowledgedSaveId = null, serverAudit = {}}) {
    const remote = normalise(server);
    const unchanged = {...clone(server), ...audit(serverAudit)};
    if (stored === null || stored === undefined) return {kind: 'server', state: unchanged};
    let local, before;
    const ownAcknowledgement = !!snapshotClientSaveId && stored.pending?.id === snapshotClientSaveId && object(stored.pending.state);
    const knownOwnSave = ownAcknowledgement || (!!acknowledgedSaveId && stored.pending?.id === acknowledgedSaveId && object(stored.pending.state));
    try {
      local = normalise(stored);
      if (stored.base !== undefined) {
        before = normalise(stored.base);
        if (knownOwnSave) before = normalise(stored.pending.state);
      }
    }
    catch { return {kind: 'invalid', state: unchanged, local: clone(stored)}; }
    if (!before) {
      // Existing drafts have no reliable version or clock. A recent browser
      // timestamp alone is never evidence that it should replace server data.
      return {kind: 'server', reason: 'unversioned', state: unchanged};
    }
    const merged = core.merge(before, local, remote);
    // These three fields describe one selection. Merging them separately could
    // retain a server ranking while showing a local removal until the next save.
    // A competing saved selection wins as a whole; unrelated answers still merge.
    const localPrioritiesChanged = !equalPriorities(local, before);
    const remotePrioritiesChanged = !equalPriorities(remote, before);
    const priorityConflict = localPrioritiesChanged && remotePrioritiesChanged && !equalPriorities(local, remote);
    merged.conflicts = merged.conflicts.filter(field => !priorityFields.includes(field));
    if (priorityConflict) merged.conflicts.push('priorites');
    // Our own ACK may normalize the sent selection. A subsequent local edit must
    // survive it, just as a subsequent answer survives its pending request's ACK.
    const selectedPriorities = localPrioritiesChanged && (!remotePrioritiesChanged || ownAcknowledgement) ? local : remote;
    for (const field of priorityFields) merged.state[field] = clone(selectedPriorities[field]);
    // The saved answer wins on overlap. Independently edited answers still
    // survive; no comparison screen or automatic repost of stale values.
    for (const field of ownAcknowledgement ? [] : merged.conflicts) {
      const [name, key] = field.split('.');
      if (key === undefined) merged.state[name] = clone(remote[name]);
      else if (remote[name]?.[key] === undefined) delete merged.state[name][key];
      else merged.state[name][key] = clone(remote[name][key]);
    }
    // The shared merge also handles members' practice. It is outside this product.
    delete merged.state.practice;
    const sameSnapshot = ownAcknowledgement || stored.baseSnapshotId === snapshotId;
    // Zero and absent compare equally, but renderers need explicit zeroes for a
    // reset to replace a nonzero server answer in their computed level map.
    const codes = new Set([...Object.keys(server.levels), ...Object.keys(stored.levels), ...Object.keys(before.levels)]);
    const state = {...clone(server), ...merged.state,
      levels: {...Object.fromEntries([...codes].map(code => [code, 0])), ...merged.state.levels},
      ...(sameSnapshot ? audit(stored) : audit(serverAudit))};
    const baseAudit = knownOwnSave ? stored.pending.state : stored.base;
    if (Array.isArray(baseAudit.passees)) {
      const old = new Set(baseAudit.passees), ours = new Set(audit(stored).passees), theirs = new Set(audit(serverAudit).passees);
      state.passees = [...new Set([...old, ...ours, ...theirs])]
        .filter(code => ours.has(code) === old.has(code) ? theirs.has(code) : ours.has(code));
      if (sameSnapshot || core.equal(serverAudit.derniere, baseAudit.derniere)) state.derniere = audit(stored).derniere;
    }
    state.passees = state.passees.filter(code => !state.levels[code]);
    return {kind: equalState(merged.state, remote) ? 'server' : 'merged', state, conflicts: merged.conflicts};
  }
  return {pack, recover};
});
