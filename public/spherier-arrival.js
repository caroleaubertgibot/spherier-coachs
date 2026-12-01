/* Local preview rule, shared with its tests. Never modifies answers. */
(function(root,factory){
  const api=factory();
  if(typeof module==='object'&&module.exports)module.exports=api;
  else root.SpherierArrival=api;
})(typeof globalThis!=='undefined'?globalThis:this,function(){
  'use strict';
  function coverage(levels,competencies){
    const codes=[...new Set((competencies||[]).map(c=>c.id).filter(Boolean))];
    const rated=codes.filter(code=>[1,2,3].includes(levels?.[code])).length;
    const total=codes.length;
    return {rated,total,remaining:total-rated,followUp:total>0&&rated*10>total*7};
  }
  function resolveView({requested,pathname='/',levels,competencies}){
    if(['ensemble','suivi','mois'].includes(requested))return 'ensemble';
    if(['journal','fil'].includes(requested))return 'journal';
    if(requested==='spherier')return 'spherier';
    // A direct dashboard link remains accessible at any stage.
    if(['/mois','/suivi'].includes(pathname))return 'ensemble';
    return coverage(levels,competencies).followUp?'ensemble':'spherier';
  }
  return {coverage,resolveView};
});
