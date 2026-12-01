'use strict';
const {createHash}=require('node:crypto');
const {UUID,ORIGIN,isMemberOrigin}=require('./runtime');
const TABLES=['snapshots','notes','journal_entries','tour_completions'];
const stable=v=>Array.isArray(v)?v.map(stable):v&&typeof v==='object'?Object.fromEntries(Object.keys(v).sort().map(k=>[k,stable(v[k])])):v;
const digest=v=>createHash('sha256').update(JSON.stringify(stable(v))).digest('hex');
const ident=s=>{if(!/^[a-z_]+$/.test(s))throw Error('Identifiant SQL invalide');return '"'+s+'"';};
async function transaction(db,fn,{readOnly=false}={}){
  await db.query('begin isolation level repeatable read'+(readOnly?' read only':''));
  try{const result=await fn();await db.query('commit');return result;}catch(e){await db.query('rollback');throw e;}
}
async function identity(db,schema,expected){
  if(!UUID.test(expected?.environmentId||'')||!/^[a-z]{20}$/.test(expected?.projectRef||''))throw Error('Identité explicite requise');
  const row=(await db.query(`select environment_id::text,project_ref from ${ident(schema)}.identity where singleton`)).rows[0];
  if(row?.environment_id!==expected.environmentId||row?.project_ref!==expected.projectRef)throw Error('La base ne correspond pas à la destination déclarée');
}
async function exportMember(db,id){
  const data={};
  for(const table of TABLES){
    const exists=(await db.query('select to_regclass($1) as name',['public.'+table])).rows[0].name;
    data[table]=exists?(await db.query(`select to_jsonb(t) as row from public.${ident(table)} t where client_id=$1`,[id])).rows.map(r=>r.row):[];
  }
  return data;
}
function normalize(data,targetId){
  const result={};for(const table of TABLES)result[table]=(data[table]||[]).map(row=>({...row,client_id:targetId,...(table==='notes'&&!Object.hasOwn(row,'revision')?{revision:1}:{})}));
  return result;
}
function fingerprint(data){
  return Object.fromEntries(TABLES.map(table=>[table,{count:data[table].length,sha256:digest(data[table].map(stable).sort((a,b)=>JSON.stringify(a).localeCompare(JSON.stringify(b))))}]));
}
function same(a,b){return digest(a)===digest(b);}
async function insertRows(db,data){
  for(const table of TABLES){
    const columns=(await db.query('select column_name from information_schema.columns where table_schema=$1 and table_name=$2',['public',table])).rows.map(r=>r.column_name);
    for(const row of data[table]){
      const names=Object.keys(row);
      if(names.some(n=>!columns.includes(n)))throw Error('La destination ne peut pas conserver tous les champs historiques');
      // Never upsert personal data. Any collision aborts the whole destination transaction.
      await db.query(`insert into public.${ident(table)} (${names.map(ident).join(',')}) values (${names.map((_,i)=>'$'+(i+1)).join(',')})`,names.map(n=>row[n]&&typeof row[n]==='object'?JSON.stringify(row[n]):row[n]));
    }
  }
}
async function migrateInternal({source,target,sourceIdentity,targetIdentity,sourceId,targetId=sourceId,migrationId,destinationOrigin=ORIGIN,apply=false,allowEmptySource=false,after=async()=>{}}){
  if(!isMemberOrigin(destinationOrigin)||(targetIdentity?.siteUrl&&targetIdentity.siteUrl!==destinationOrigin))throw Error('Destination de migration incompatible');
  for(const id of [sourceId,targetId,migrationId])if(!UUID.test(id||''))throw Error('Identifiant de migration invalide');
  if(sourceIdentity.projectRef===targetIdentity.projectRef||sourceIdentity.environmentId===targetIdentity.environmentId)throw Error('Deux bases distinctes sont requises');
  await identity(source,'spherier_handoff',sourceIdentity);await identity(target,'spherier_members',targetIdentity);
  let route=(await source.query('select * from public.member_routes where source_id=$1',[sourceId])).rows[0];
  if(route&&(route.target_id!==targetId||route.migration_id!==migrationId||route.destination_origin!==destinationOrigin))throw Error('Une autre migration existe pour ce compte');
  const receipt=async()=> (await target.query('select * from spherier_members.imports where migration_id=$1',[migrationId])).rows[0];
  let imported=await receipt();
  if(imported&&(imported.source_environment!==sourceIdentity.environmentId||imported.source_id!==sourceId||imported.target_id!==targetId))throw Error('Reçu incompatible');
  if(imported&&!route)throw Error('Reçu sans barrière source');
  const memberSource=(await source.query("select to_regclass('spherier_members.identity') as name")).rows[0].name;
  if(memberSource){
    await identity(source,'spherier_members',sourceIdentity);
    if(!imported?.activated_at&&(await source.query('select status from public.member_access where client_id=$1',[sourceId])).rows[0]?.status!=='active')throw Error('Compte membres source inactif');
  }
  const initial=await transaction(source,()=>exportMember(source,sourceId),{readOnly:true});
  const expected=fingerprint(normalize(initial,targetId));
  const existing=await transaction(target,()=>exportMember(target,targetId),{readOnly:true});
  const access=(await target.query('select * from public.member_access where client_id=$1',[targetId])).rows[0];
  if(!imported&&(TABLES.some(t=>existing[t].length)||access))throw Error('Le compte de destination existe déjà. Aucune fusion automatique.');
  if(imported&&!same(imported.fingerprint,expected))throw Error('Le contenu source a changé depuis la copie');
  if(!apply)return {mode:'simulation',resumable:!!imported,counts:Object.fromEntries(TABLES.map(t=>[t,initial[t].length]))};
  if(!TABLES.some(t=>initial[t].length)&&!allowEmptySource)throw Error('Aucune donnée source. Confirmer un accès neuf avant de poursuivre.');

  if(!imported?.activated_at){
    await transaction(source,async()=>{
      await source.query("select pg_advisory_xact_lock(hashtextextended('spherier:handoff:'||$1::text,0))",[sourceId]);
      await source.query(`insert into public.member_routes(source_id,target_id,migration_id,status,destination_origin)
        values($1,$2,$3,'migrating',$4) on conflict(source_id) do update set status='migrating'
        where member_routes.migration_id=excluded.migration_id and member_routes.target_id=excluded.target_id and member_routes.status<>'migrated'`,[sourceId,targetId,migrationId,destinationOrigin]);
      const actual=(await source.query('select * from public.member_routes where source_id=$1',[sourceId])).rows[0];
      if(actual?.status!=='migrating'||actual.migration_id!==migrationId||actual.target_id!==targetId)throw Error('Barrière source incompatible');
    });
    await after('frozen');
    const frozen=normalize(await transaction(source,()=>exportMember(source,sourceId),{readOnly:true}),targetId);
    const fp=fingerprint(frozen);
    await transaction(target,async()=>{
      await target.query("select pg_advisory_xact_lock(hashtextextended('spherier:access:'||$1::text,0))",[targetId]);
      imported=await receipt();
      if(imported){
        if(imported.activated_at)throw Error('Migration déjà activée par une autre opération');
        if(!same(imported.fingerprint,fp)||!same(fingerprint(await exportMember(target,targetId)),fp))throw Error('La copie existante diffère');
      }else{
        if(TABLES.some(t=>existing[t].length))throw Error('Destination non vide');
        await target.query("set local spherier.migration_admin='on'");
        await target.query("insert into public.member_access(client_id,status) values($1,'pending')",[targetId]);
        await insertRows(target,frozen);
        if(!same(fingerprint(await exportMember(target,targetId)),fp))throw Error('Différence après import');
        await target.query('insert into spherier_members.imports(migration_id,source_environment,source_id,target_id,fingerprint) values($1,$2,$3,$4,$5)',[migrationId,sourceIdentity.environmentId,sourceId,targetId,JSON.stringify(fp)]);
      }
    });
    await after('imported');
    await transaction(target,async()=>{
      await target.query("select pg_advisory_xact_lock(hashtextextended('spherier:access:'||$1::text,0))",[targetId]);
      const row=await receipt();
      if(!row||!same(row.fingerprint,fingerprint(await exportMember(target,targetId))))throw Error('Copie non vérifiée');
      await target.query("update public.member_access set status='active',activated_at=coalesce(activated_at,clock_timestamp()) where client_id=$1 and status='pending'",[targetId]);
      if((await target.query('select status from public.member_access where client_id=$1',[targetId])).rows[0]?.status!=='active')throw Error('Activation refusée');
      await target.query('update spherier_members.imports set activated_at=coalesce(activated_at,clock_timestamp()) where migration_id=$1',[migrationId]);
    });
    await after('activated');
  }
  // If interrupted after activation, resume routing only. Never re-import over new work.
  await transaction(source,async()=>{
    const result=await source.query("update public.member_routes set status='migrated' where source_id=$1 and target_id=$2 and migration_id=$3 and status in ('migrating','migrated') returning source_id",[sourceId,targetId,migrationId]);
    if(result.rows.length!==1)throw Error('Orientation source non confirmée');
  });
  return {mode:'applied',status:'migrated',counts:Object.fromEntries(TABLES.map(t=>[t,initial[t].length]))};
}
async function cancelInternal({source,target,sourceIdentity,targetIdentity,sourceId,targetId=sourceId,migrationId}){
  await identity(source,'spherier_handoff',sourceIdentity);await identity(target,'spherier_members',targetIdentity);
  const sourceRoute=(await source.query('select * from public.member_routes where source_id=$1',[sourceId])).rows[0];
  if(!sourceRoute||sourceRoute.migration_id!==migrationId||sourceRoute.target_id!==targetId||sourceRoute.status==='migrated')throw Error('Annulation source incompatible');
  await transaction(target,async()=>{
    await target.query("select pg_advisory_xact_lock(hashtextextended('spherier:access:'||$1::text,0))",[targetId]);
    const row=(await target.query('select * from spherier_members.imports where migration_id=$1',[migrationId])).rows[0];
    const access=(await target.query('select * from public.member_access where client_id=$1',[targetId])).rows[0];
    if(row&&(row.source_id!==sourceId||row.target_id!==targetId||row.source_environment!==sourceIdentity.environmentId))throw Error('Reçu incompatible');
    if(row?.activated_at||access?.activated_at||access?.status==='active')throw Error('Compte déjà activé : retour vers les anciennes données interdit');
    if(row){
      if(!same(row.fingerprint,fingerprint(await exportMember(target,targetId))))throw Error('La copie a changé : annulation refusée');
      await target.query("set local spherier.migration_admin='on'");
      for(const t of TABLES)await target.query(`delete from public.${ident(t)} where client_id=$1`,[targetId]);
      await target.query('delete from public.member_access where client_id=$1',[targetId]);
      await target.query('delete from spherier_members.imports where migration_id=$1',[migrationId]);
    }else{
      const data=await exportMember(target,targetId);
      if(access||TABLES.some(t=>data[t].length))throw Error('Destination sans reçu : intervention nécessaire');
    }
  });
  await transaction(source,async()=>{
    const row=(await source.query('select * from public.member_routes where source_id=$1',[sourceId])).rows[0];
    if(!row||row.migration_id!==migrationId||row.target_id!==targetId||row.status==='migrated')throw Error('Annulation source incompatible');
    await source.query("update public.member_routes set status='cancelled' where source_id=$1",[sourceId]);
  });
  return {status:'cancelled'};
}
async function coordinated(options,fn){
  if(!UUID.test(options.sourceId||''))throw Error('Membre invalide');
  await options.source.query("select pg_advisory_lock(hashtextextended('spherier:transfer:'||$1::text,0))",[options.sourceId]);
  let accessLocked=false;
  try{
    if((await options.source.query("select to_regclass('spherier_members.identity') as name")).rows[0].name){
      // Keep an administrator's suspension from racing with destination activation.
      // Saves share this access lock and are fenced separately by the route lock.
      await options.source.query("select pg_advisory_lock_shared(hashtextextended('spherier:access:'||$1::text,0))",[options.sourceId]);accessLocked=true;
    }
    return await fn(options);
  }finally{
    if(accessLocked)await options.source.query("select pg_advisory_unlock_shared(hashtextextended('spherier:access:'||$1::text,0))",[options.sourceId]);
    await options.source.query("select pg_advisory_unlock(hashtextextended('spherier:transfer:'||$1::text,0))",[options.sourceId]);
  }
}
function validateMigrationSource({sourceIdentity,targetIdentity}){
  const refs=targetIdentity?.sourceProjectRefs;
  if(!Array.isArray(refs)||!refs.length||refs.some(ref=>typeof ref!=='string'||!/^[a-z]{20}$/.test(ref))||new Set(refs).size!==refs.length)throw Error('Liste explicite et valide des bases source requise');
  if(!refs.includes(sourceIdentity?.projectRef))throw Error('Base source non autorisée par la destination');
}
const migrate=async options=>{
  // Reject an unapproved source before even acquiring a database lock, in both modes.
  validateMigrationSource(options);
  return options.apply?coordinated(options,migrateInternal):migrateInternal(options);
};
// Removing a source from the import allowlist must not prevent a safe cancellation.
// cancelInternal still checks both identities, the exact receipt and no activation.
const cancel=options=>coordinated(options,cancelInternal);
module.exports={TABLES,identity,exportMember,normalize,fingerprint,transaction,migrate,cancel};
