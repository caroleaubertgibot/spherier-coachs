'use strict';

// Validate an offline export before restoring it into an isolated rehearsal.
// Never report personal row contents in validation errors.
const {createHash}=require('node:crypto');
const UUID=/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const columns={
  snapshots:['id','client_id','cree_le','libelle','blob'],
  notes:['id','client_id','code','texte','cree_le','maj_le'],
};
const object=v=>v!==null&&typeof v==='object'&&!Array.isArray(v);
const stable=v=>Array.isArray(v)?v.map(stable):object(v)?Object.fromEntries(Object.keys(v).sort().map(k=>[k,stable(v[k])])):v;
const digest=v=>createHash('sha256').update(JSON.stringify(stable(v))).digest('hex');
const timestamp=v=>typeof v==='string'&&/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}(\.\d{1,6})?(Z|[+-]\d{2}:\d{2})$/.test(v)&&Number.isFinite(Date.parse(v));
function validateSourceExport(data,{projectRef}={}){
  if(!/^[a-z]{20}$/.test(projectRef||''))throw Error('expected_project_required');
  if(!object(data)||!object(data._meta)||data._meta.reference_projet!==projectRef)throw Error('source_project_mismatch');
  if(Object.keys(data).some(k=>!['_meta','snapshots','notes'].includes(k)))throw Error('unexpected_export_table');
  if(!timestamp(data._meta.exporte_le))throw Error('invalid_export_timestamp');
  const counts={},fingerprints={},clients=new Set();
  for(const [table,fields] of Object.entries(columns)){
    const rows=data[table];
    if(!Array.isArray(rows)||data._meta.tables?.[table]!==rows.length)throw Error('export_count_mismatch_'+table);
    const ids=new Set(),pairs=new Set(),tableClients=new Set();
    for(const row of rows){
      if(!object(row)||Object.keys(row).sort().join(',')!==fields.slice().sort().join(','))throw Error('unexpected_row_fields_'+table);
      if(!UUID.test(row.id)||!UUID.test(row.client_id)||!timestamp(row.cree_le))throw Error('invalid_row_identity_or_date_'+table);
      if(ids.has(row.id))throw Error('duplicate_row_'+table);ids.add(row.id);
      clients.add(row.client_id);tableClients.add(row.client_id);
      if(table==='snapshots'){
        if(row.libelle!==null&&typeof row.libelle!=='string')throw Error('invalid_snapshot_label');
        if(!object(row.blob))throw Error('invalid_snapshot_blob');
      }else{
        if(typeof row.code!=='string'||!row.code.trim()||typeof row.texte!=='string'||!timestamp(row.maj_le))throw Error('invalid_note');
        const key=row.client_id+'\0'+row.code;
        if(pairs.has(key))throw Error('duplicate_competency_note');pairs.add(key);
      }
    }
    if(data._meta.membres_distincts?.[table]!==undefined&&data._meta.membres_distincts[table]!==tableClients.size)throw Error('export_member_count_mismatch_'+table);
    counts[table]=rows.length;
    fingerprints[table]={count:rows.length,sha256:digest(rows.map(stable).sort((a,b)=>JSON.stringify(a).localeCompare(JSON.stringify(b))))};
  }
  return {projectRef,exportedAt:data._meta.exporte_le,counts,distinctClients:clients.size,fingerprints};
}
module.exports={validateSourceExport,columns};
