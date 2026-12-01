// Keep the historical actions and data model. Expose each real button to
// keyboards and screen readers instead of nesting buttons inside a button role.
(() => {
  const repaired = new WeakSet();
  function repairCategories() {
    document.querySelectorAll('.ciel-categorie[role="button"]').forEach(category => {
      if (!category.querySelector('button')) return;
      category.removeAttribute('role');
      category.removeAttribute('tabindex');
      if (repaired.has(category)) return;
      repaired.add(category);
      category.addEventListener('keydown', event => {
        // The historical container treats Enter/Space as its own activation.
        // Let the descendant button's native activation produce its click.
        if (['Enter', ' '].includes(event.key) && event.target.closest('button')) event.stopPropagation();
      }, true);
    });
  }
  document.addEventListener('DOMContentLoaded', () => {
    repairCategories();
    for (const id of ['ciel-piste', 'panneau-corps']) {
      const root = document.getElementById(id);
      if (root) new MutationObserver(repairCategories).observe(root, {childList: true, subtree: true});
    }
  }, {once: true});
})();
