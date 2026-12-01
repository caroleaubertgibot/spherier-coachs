// The same priority semantics are used by the UI and snapshot normalization.
(function(root, factory) {
  const api = factory();
  if (typeof module === 'object' && module.exports) module.exports = api;
  else root.SpherierPriorities = api;
})(typeof globalThis !== 'undefined' ? globalThis : this, function() {
  const unique = list => [...new Set(Array.isArray(list) ? list : [])];
  function read(source, max = 3, isOpen = () => true) {
    const p = source.priorites || {}, ranking = unique(p.classement);
    const ranked = p.mode === 'manual' || p.initialized === true || ranking.length > 0;
    const selected = ranked ? ranking : unique(source.current);
    const head = selected.slice(0,max), current = head.filter(isOpen);
    const legacy = p.mode === 'manual' ? [] : [
      ...Object.values(p.themes || {}).flat(),
      ...Object.values(p.dimensions || {}).flat(),
      ...(p.initialized === true && !ranking.length ? [] : unique(source.current)),
    ];
    const later = unique([...head.filter(code => !isOpen(code)), ...selected.slice(max), ...legacy, ...unique(source.later)])
      .filter(code => !current.includes(code));
    return {current, later};
  }
  function materialize(source, selected = read(source)) {
    return {...selected, priorites:{...source.priorites, themes:source.priorites?.themes || {},
      dimensions:source.priorites?.dimensions || {}, initialized:true, mode:'manual', classement:[...selected.current]}};
  }
  function change(source, action, code, other, max = 3, isOpen = () => true) {
    const state = read(source,max,isOpen);
    const remove = key => { state[key] = state[key].filter(item => item !== code); };
    if (action === 'add') {
      if (state.current.includes(code)) return materialize(source,state);
      if (state.current.length >= max) return null;
      state.current.push(code); remove('later');
    } else if (action === 'later') {
      remove('current'); state.later = unique([...state.later,code]);
    } else if (action === 'remove') {
      remove('current'); remove('later');
    } else if (action === 'replace') {
      const index = state.current.indexOf(other);
      if (index < 0 || state.current.includes(code)) return null;
      state.current[index] = code;
      state.later = unique([...state.later.filter(item => item !== code),other]);
    } else if (action === 'move') {
      const index = state.current.indexOf(code), destination = index + other;
      if (index >= 0 && destination >= 0 && destination < state.current.length)
        [state.current[index],state.current[destination]] = [state.current[destination],state.current[index]];
    } else throw new Error('Unknown priority action');
    return materialize(source,state);
  }
  return {read,materialize,change};
});
