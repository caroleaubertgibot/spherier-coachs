'use strict';
const fs=require('node:fs'),path=require('node:path');
const {validateTarget,ORIGIN}=require('./runtime');
const {destinationConstraint}=require('./handoff-destinations');
const quote=value=>"'"+value.replaceAll("'","''")+"'";

// Moving the current members service requires its own explicit preparation.
// The ordinary lead-magnet SQL must keep refusing a members database.
function prepareRehome(source,target){
 validateTarget(source);validateTarget(target);
 if(source.hosting==='netlify'||source.siteUrl!==ORIGIN||target.hosting!=='netlify'||
    source.projectRef===target.projectRef||source.environmentId===target.environmentId||
    !target.sourceProjectRefs.includes(source.projectRef)||!target.transferSourceOrigins?.includes(source.siteUrl))throw Error('Transfert membres vers une base Netlify distincte avec reprise des brouillons requis');
 const config={kind:'members',environmentId:source.environmentId,projectRef:source.projectRef,
  destinationProjectRef:target.projectRef,destinationOrigins:[target.siteUrl]};
 let sql=fs.readFileSync(path.join(__dirname,'sql/source.sql'),'utf8');
 const original="if to_regclass('spherier_members.identity') is not null then raise exception 'Members destination cannot be a source'; end if;";
 if(sql.split(original).length!==2||sql.split("kind in ('legacy','staging')").length!==2)throw Error('Barrière source à revoir');
 sql=sql.replace(original,`if to_regclass('spherier_members.identity') is null or to_regclass('spherier_recette.identity') is not null then raise exception 'Source membres requise'; end if;
  if not exists(select 1 from spherier_members.identity where singleton and environment_id=${quote(source.environmentId)}::uuid and project_ref=${quote(source.projectRef)}) then raise exception 'Identité membres source incorrecte'; end if;
  if to_regclass('spherier_handoff.identity') is not null then
    if not exists(select 1 from spherier_handoff.identity where singleton and kind='members' and environment_id=${quote(source.environmentId)}::uuid and project_ref=${quote(source.projectRef)}) then raise exception 'Autre transfert source déjà présent'; end if;
  end if;`).replace("kind in ('legacy','staging')","kind in ('legacy','staging','members')").replace(/^commit;\s*$/im,'');
 sql+=`\ninsert into spherier_handoff.identity(environment_id,project_ref,kind) values(${quote(source.environmentId)},${quote(source.projectRef)},'members') on conflict(singleton) do nothing;\n${destinationConstraint(config)}commit;\n`;
 return {config,sql};
}
module.exports={prepareRehome};
