// Keep constellation connections anchored to the centre of each circle.
(() => {
  document.documentElement.dataset.previewTheme ||= 'clair';
  document.documentElement.dataset.previewDesign = '';
  document.documentElement.dataset.previewSky = 'galaxie';
  // Responsive geometry: connect the actual circles, independently of label height.
  // Layout offsets ignore the category's decorative 3D transform, shared by SVG and circles.
  const originalConnections = new WeakMap();
  const observed = new Set();
  let connectionFrame = null;
  const resizeObserver = new ResizeObserver(scheduleConnections);

  function scheduleConnections() {
    if (connectionFrame !== null) return;
    connectionFrame = requestAnimationFrame(updateConnections);
  }

  function updateConnections() {
    connectionFrame = null;
    const active = document.documentElement.dataset.previewSky === 'galaxie';
    const targets = new Set();
    document.querySelectorAll('.ciel-categorie-dims').forEach(group => {
      const dimensions = [...group.querySelectorAll('.ciel-dimension')];
      targets.add(group);
      dimensions.forEach(dimension => targets.add(dimension));
      const centres = dimensions.map(dimension => {
        const astre = dimension.querySelector('.ciel-dimension-astre');
        if (!astre || !group.clientWidth || !group.clientHeight) return null;
        targets.add(astre);
        return {
          x:100 * (dimension.offsetLeft + astre.offsetLeft + astre.offsetWidth / 2) / group.clientWidth,
          y:100 * (dimension.offsetTop + astre.offsetTop + astre.offsetHeight / 2) / group.clientHeight,
        };
      });
      group.querySelectorAll('.ciel-lien').forEach((line,index) => {
        if (!originalConnections.has(line)) {
          originalConnections.set(line,Object.fromEntries(['x1','y1','x2','y2'].map(name => [name,line.getAttribute(name)])));
        }
        const from = centres[0];
        const to = centres[index + 1];
        const values = active && from && to
          ? {x1:from.x,y1:from.y,x2:to.x,y2:to.y}
          : originalConnections.get(line);
        for (const [name,value] of Object.entries(values)) line.setAttribute(name,value);
      });
    });
    for (const target of observed) {
      if (targets.has(target)) continue;
      resizeObserver.unobserve(target);
      observed.delete(target);
    }
    for (const target of targets) {
      if (observed.has(target)) continue;
      resizeObserver.observe(target);
      observed.add(target);
    }
  }

  document.addEventListener('DOMContentLoaded', () => {
    new MutationObserver(scheduleConnections).observe(document.body,{childList:true,subtree:true});
    document.fonts.ready.then(scheduleConnections);
    scheduleConnections();
  },{once:true});
})();
