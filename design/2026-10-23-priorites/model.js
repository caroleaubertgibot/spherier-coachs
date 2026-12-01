// Preview model. Active priorities and saved ideas have independent orders.
(function(root, factory) {
  const api = factory();
  if (typeof module === 'object' && module.exports) module.exports = api;
  else root.PrioritesPreview = api;
})(typeof globalThis !== 'undefined' ? globalThis : this, function() {
  const unique = list => [...new Set(list || [])];
  function read(source) {
    const current = unique(source.current).slice(0, 3);
    return {current, later:unique(source.later).filter(code => !current.includes(code))};
  }
  function change(source, action, code, other) {
    const state = read(source);
    const remove = key => { state[key] = state[key].filter(item => item !== code); };
    if (action === 'add') {
      if (state.current.includes(code)) return state;
      if (state.current.length === 3) return null;
      state.current.push(code); remove('later');
    } else if (action === 'later') {
      remove('current'); state.later = unique([...state.later, code]);
    } else if (action === 'remove') {
      remove('current'); remove('later');
    } else if (action === 'replace') {
      const index = state.current.indexOf(other);
      if (index < 0 || state.current.includes(code)) return null;
      state.current[index] = code;
      state.later = unique([...state.later.filter(item => item !== code), other]);
    } else if (action === 'move') {
      const index = state.current.indexOf(code), destination = index + other;
      if (index < 0 || destination < 0 || destination >= state.current.length) return state;
      [state.current[index],state.current[destination]] = [state.current[destination],state.current[index]];
    }
    return state;
  }
  return {read, change};
});
