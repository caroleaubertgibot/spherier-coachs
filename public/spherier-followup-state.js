// Read-only projection of an existing member state. No migration or persistence.
(function(root,factory){
  if(typeof module==='object'&&module.exports)module.exports=factory(require('./spherier-priorities-core'));
  else root.SpherierFollowupState=factory(root.SpherierPriorities);
})(typeof globalThis!=='undefined'?globalThis:this,function(Priorities){
  'use strict';
  const clone=value=>JSON.parse(JSON.stringify(value));
  const object=value=>value&&typeof value==='object'&&!Array.isArray(value);
  function project(data,reference){
    if(!object(data)||!Object.hasOwn(data,'snapshot')||!object(data.computed?.levels)||!Array.isArray(reference?.competencies))throw Error('État du membre incomplet.');
    const blob=data.snapshot?.blob||{},notes=data.notes||{};
    if(!object(blob)||!object(notes))throw Error('État du membre invalide.');
    const known=new Set(reference.competencies.map(c=>c.id));
    const levels={};
    for(const code of known){
      const value=data.computed.levels[code]??0;
      if(![0,1,2,3].includes(value))throw Error('Réponse de compétence invalide.');
      levels[code]=value;
    }
    const selection={current:blob.selections?.current||[],later:blob.selections?.later||[],priorites:data.priorites||blob.priorites||{}};
    const selected=Priorities.read(selection);
    const unavailableCodes=new Set([...Object.keys(blob.levels||{}),...Object.keys(blob.practice||{}),...Object.keys(notes),...selected.current,...selected.later].filter(code=>!known.has(code)));
    const practice={};
    for(const code of known){
      const old=blob.practice?.[code]||{},note=notes[code];
      if(note&&typeof note.texte!=='string')throw Error('Note de compétence invalide.');
      practice[code]={action:old.action||'',situation:old.situation||'',evidence:old.evidence||'',note:note?.texte||'',legacyObservation:old.observation||''};
    }
    return {
      source:clone(data),unavailableCodes:[...unavailableCodes],
      state:{
        priorities:Priorities.materialize(clone(selection),{current:selected.current.filter(code=>known.has(code)),later:selected.later.filter(code=>known.has(code))}),
        levels,practice,theme:'light',selected:selected.current.find(code=>known.has(code))||'',
        // An old observation is not a dated journal entry or a competency note.
        entries:[],bilans:[],drafts:{},draftDates:{},draftCode:'',bilanDraft:'',
        journal:{period:'all',from:'',to:'',competence:'all'},journalExamplesAdded:true,
      },
    };
  }
  return {project};
});
