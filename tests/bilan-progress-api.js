const assert=require('node:assert/strict'),{randomUUID}=require('node:crypto');
const {PGlite}=require('@electric-sql/pglite');
let db,pages=0,failPage=0;
function split(s){let depth=0,start=0;const out=[];for(let i=0;i<s.length;i++){if(s[i]==='(')depth++;if(s[i]===')')depth--;if(s[i]===','&&!depth){out.push(s.slice(start,i));start=i+1;}}return [...out,s.slice(start)];}
const client={from(table){assert.equal(table,'snapshots');let select='',limit=1000,single=false;const params=[],filters=[],orders=[];
  const param=v=>{params.push(v);return '$'+params.length;};
  const col=c=>{assert(['id','client_id','cree_le'].includes(c));return c;};
  const condition=s=>{if(s.startsWith('and('))return '('+split(s.slice(4,-1)).map(condition).join(' and ')+')';const [,c,op,value]=s.match(/^([a-z_]+)\.(eq|lt|lte|gt)\.(.+)$/)||[];return col(c)+({eq:'=',lt:'<',lte:'<=',gt:'>'}[op])+param(value);};
  const q={select(s){select=s;return q;},order(c,o){orders.push(col(c)+(o.ascending?' asc':' desc'));return q;},limit(n){limit=n;return q;},maybeSingle(){single=true;return q;},or(s){filters.push('('+split(s).map(condition).join(' or ')+')');return q;},
    then(resolve,reject){const isPage=select.includes('levels:')&&limit===200;if(isPage&&++pages===failPage)return Promise.resolve({error:Error('Lecture interrompue')}).then(resolve,reject);
      const projection=select.includes('levels:')?"blob->'referential_version' as referential_version,blob->'levels' as levels":'libelle,blob';
      return db.query(`select id,to_char(cree_le at time zone 'UTC','YYYY-MM-DD"T"HH24:MI:SS.US"Z"') as cree_le,${projection} from snapshots where ${filters.join(' and ')} ${orders.length?'order by '+orders.join(','):''} limit ${limit}`,params).then(r=>({data:single?r.rows[0]||null:r.rows})).then(resolve,reject);}};
  for(const [name,op]of Object.entries({eq:'=',gte:'>=',lt:'<'}))q[name]=(c,v)=>{filters.push(col(c)+op+param(v));return q;};return q;
}};
require.cache[require.resolve('../supabase-client')]={exports:{creerClientServeur:()=>client,TABLE_SNAPSHOTS:'snapshots'}};
const {handler}=require('../netlify/functions/history');
(async()=>{db=new PGlite();try{
  await db.exec('create table snapshots(id uuid primary key,client_id uuid,cree_le timestamptz,libelle text,blob jsonb)');
  const uuid=randomUUID(),other=randomUUID(),targetId=randomUUID();
  const add=(id,who,created,levels,version=1)=>db.query('insert into snapshots values($1,$2,$3,$4,$5)',[id,who,created,'Bilan',JSON.stringify({referential_version:version,levels})]);
  await add(randomUUID(),uuid,'2026-07-24T21:59:59.999999Z',{A:3,B:0,C:2});
  for(let i=0;i<501;i++)await add('00000000-0000-4000-8000-'+String(i).padStart(12,'0'),uuid,'2026-10-20T09:00:00.123456Z',{A:i<100?1:i<201?2:i<350?1:i<400?2:3,B:3,C:2});
  await add(targetId,uuid,'2026-10-25T12:00:00Z',{A:2,B:3,C:2});
  await add(randomUUID(),uuid,'2026-10-25T12:00:00.000001Z',{A:3,B:3,C:3});
  await add(randomUUID(),other,'2026-10-23T12:00:00Z',{A:1,B:1,C:1});
  const call=(query={})=>handler({httpMethod:'GET',queryStringParameters:{uuid,id:targetId,progress:'quarter',...query}});
  const result=await call();assert.equal(result.statusCode,200);assert.equal(result.headers['Cache-Control'],'no-store');assert.equal(pages,3);
  const p=JSON.parse(result.body).progress;assert.deepEqual(p.items,[{code:'A',before:2,after:3,at:'2026-10-20T09:00:00.123456Z',current:2}]);
  assert.equal((await call({uuid:other})).statusCode,404);assert.equal((await call({uuid:'bad'})).statusCode,400);assert.equal((await call({progress:'bad'})).statusCode,400);assert.equal((await call({id:undefined})).statusCode,400);
  pages=0;failPage=2;assert.equal((await call()).statusCode,502,'a failed later page must not return partial progress');
  failPage=0;const ordinary=await call({progress:undefined});assert.equal(JSON.parse(ordinary.body).snapshot.id,targetId);
  assert.equal((await db.query('select count(*)::int as n from snapshots')).rows[0].n,505);
  console.log('Progrès API/SQL : 501 sauvegardes, microsecondes, pagination, isolation, erreurs et lecture sans écriture : OK');
}finally{await db.close();}})().catch(e=>{console.error(e);process.exitCode=1;});
