const assert=require('node:assert/strict'),fs=require('node:fs');
const {randomUUID}=require('node:crypto');
const {PGlite}=require('@electric-sql/pglite');
// Execute the filters built by the real handler against PostgreSQL locally.
// This adapter covers the PostgREST subset used by these two read queries.
let db,failTable=null;
const columns={client_id:'client_id',code:'code',id:'id',cree_le:'cree_le',date_observation:'date_observation','blob->>kind':"blob->>'kind'"};
function split(input){const result=[];let depth=0,last=0;for(let i=0;i<input.length;i++){if(input[i]==='(')depth++;if(input[i]===')')depth--;if(input[i]===','&&!depth){result.push(input.slice(last,i));last=i+1;}}return [...result,input.slice(last)];}
const client={from(table){
  assert(['snapshots','journal_entries'].includes(table));const filters=[],orders=[],params=[];let limit=21;
  const param=v=>{params.push(v);return '$'+params.length;};
  const condition=text=>{if(text.startsWith('and('))return '('+split(text.slice(4,-1)).map(condition).join(' and ')+')';const [,col,op,value]=text.match(/^([a-z_]+)\.(eq|lt|lte)\.(.+)$/)||[];assert(columns[col]);return columns[col]+({eq:' = ',lt:' < ',lte:' <= '}[op])+param(value);};
  const query={select(){return query;},order(col,opts){orders.push(columns[col]+(opts.ascending?' asc':' desc'));return query;},limit(n){limit=n;return query;},or(value){filters.push('('+split(value).map(condition).join(' or ')+')');return query;},is(col,value){assert.equal(value,null);filters.push(columns[col]+' is null');return query;},
    then(resolve,reject){if(failTable===table)return Promise.resolve({error:Error('test failure')}).then(resolve,reject);const projection=table==='snapshots'?"id,libelle,blob->'checkpoint' as checkpoint,to_char(cree_le at time zone 'UTC','YYYY-MM-DD\"T\"HH24:MI:SS.US\"Z\"') as cree_le":"id,to_char(date_observation,'YYYY-MM-DD') as date_observation,code,texte,competence_nom,referential_version,to_char(cree_le at time zone 'UTC','YYYY-MM-DD\"T\"HH24:MI:SS.US\"Z\"') as cree_le";return db.query(`select ${projection} from ${table} where ${filters.join(' and ')} order by ${orders.join(',')} limit ${limit}`,params).then(r=>({data:r.rows})).then(resolve,reject);}};
  for(const [name,op] of Object.entries({eq:'=',gte:'>=',lte:'<=',lt:'<'}))query[name]=(col,v)=>{assert(columns[col]);filters.push(`${columns[col]} ${op} ${param(v)}`);return query;};return query;
}};
require.cache[require.resolve('../supabase-client')]={exports:{creerClientServeur:()=>client,TABLE_SNAPSHOTS:'snapshots'}};
const Timeline=require('../timeline'),{handler}=require('../netlify/functions/timeline');
(async()=>{
  db=new PGlite();
  try{
    await db.exec('create role service_role;create role anon;create role authenticated;');await db.exec(fs.readFileSync('supabase/schema.sql','utf8'));await db.exec(fs.readFileSync('supabase/migrations/20261024_journal.sql','utf8'));
    const uuid=randomUUID(),other=randomUUID(),sameId=randomUUID();
    const addBilan=async(id,created,text,who=uuid,kind='checkpoint')=>db.query('insert into snapshots(id,client_id,cree_le,blob) values($1,$2,$3,$4)',[id,who,created,JSON.stringify({kind,checkpoint:{observation:text}})]);
    const addObservation=async(id,date,created,text,code=null)=>db.query('insert into journal_entries(id,client_id,date_observation,cree_le,texte,code,competence_nom,referential_version) values($1,$2,$3,$4,$5,$6,$7,1)',[id,uuid,date,created,text,code,code?'Compétence A':null]);
    await addBilan(sameId,'2026-10-25T22:59:59.123456Z','Bilan à la fin du 25');
    await addObservation(sameId,'2026-10-25','2026-10-25T22:59:59.123456Z','Observation même instant');
    await addBilan(randomUUID(),'2026-10-25T23:00:00Z','Bilan du 26');
    await addBilan(randomUUID(),'2026-10-24T22:00:00Z','Bilan au début du 25');
    await addBilan(randomUUID(),'2026-10-24T21:59:59Z','Bilan du 24');
    await addBilan(randomUUID(),'2026-10-25T10:00:00Z','Autre membre',other);
    await addBilan(randomUUID(),'2026-10-25T10:00:00Z','Sauvegarde automatique',uuid,'autosave');
    for(let i=0;i<46;i++){
      const stamp=`2026-10-25T10:00:00.${String(i).padStart(6,'0')}Z`;
      if(i%2)await addBilan(randomUUID(),stamp,'Bilan '+i);else await addObservation(randomUUID(),'2026-10-25',stamp,'Observation '+i,i%4?'A':null);
    }
    await addObservation(randomUUID(),'2026-01-01','2026-10-25T23:30:00Z','Observation antidatée');
    const get=async query=>handler({httpMethod:'GET',queryStringParameters:{uuid,...query}});
    const query={from:'2026-10-25',to:'2026-10-25',code:'all'},all=[];let cursor;
    do{const res=await get({...query,...(cursor?{cursor}:{})});assert.equal(res.statusCode,200);assert.equal(res.headers['Cache-Control'],'no-store');const data=JSON.parse(res.body);assert(data.items.length<=20);all.push(...data.items);cursor=data.nextCursor;}while(cursor);
    assert.equal(all.length,49);assert.equal(new Set(all.map(e=>e.type+':'+e.id)).size,49);assert.equal(all[0].type,'observation');assert.equal(all[1].type,'bilan');
    assert(!all.some(e=>['Autre membre','Sauvegarde automatique','Bilan du 24','Bilan du 26','Observation antidatée'].includes(e.text)));
    assert.deepEqual(all,[...all].sort(Timeline.compare));
    assert.equal(Timeline.startDay('2026-10-25'),'2026-10-24T22:00:00.000Z');assert.equal(Timeline.startDay('2026-10-26'),'2026-10-25T23:00:00.000Z');assert.equal(Timeline.startDay('2026-03-29'),'2026-03-28T23:00:00.000Z');assert.equal(Timeline.startDay('2026-03-30'),'2026-03-29T22:00:00.000Z');
    // Force a cursor exactly between identical IDs and timestamps from both sources.
    const boundary=Buffer.from(JSON.stringify({v:1,clientId:uuid,...query,type:all[0].type,date:all[0].date,created:all[0].createdAt,id:all[0].id})).toString('base64url');
    const after=JSON.parse((await get({...query,cursor:boundary})).body);assert.equal(after.items[0].type,'bilan');assert.equal(after.items[0].id,sameId);
    const byCode=JSON.parse((await get({...query,code:'A'})).body);assert(byCode.items.every(e=>e.type==='observation'&&e.code==='A'));assert(byCode.items.length>0);
    const general=JSON.parse((await get({...query,code:'general'})).body);assert(general.items.every(e=>e.code===null));assert(general.items.some(e=>e.type==='bilan'));
    const old=JSON.parse((await get({from:'2026-01-01',to:'2026-01-01'})).body);assert.equal(old.items[0].text,'Observation antidatée');
    for(const q of [{uuid:'bad'},{from:'2026-02-30'},{code:'A),id.gt.x'},{cursor:'null'},{...query,cursor:boundary,to:'2026-10-26'},{...query,cursor:boundary,uuid:other}])assert.equal((await get(q)).statusCode,400);
    assert.equal((await handler({httpMethod:'POST'})).statusCode,405);
    failTable='snapshots';assert.equal((await get(query)).statusCode,502,'never silently return a journal missing its bilans');
    console.log('Ligne de temps API/SQL local : fusion, pagination, isolation, microsecondes, dates Paris et changement d’heure : OK');
  }finally{await db.close();}
})().catch(e=>{console.error(e);process.exitCode=1;});
