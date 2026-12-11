'use strict';
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const {randomUUID} = require('node:crypto');
const {prepare} = require('../scripts/recette/prepare-legacy');
const {createAccounts} = require('../scripts/recette/prepare');
const {verifyPackage} = require('../scripts/netlify/verify-package');

(async () => {
  const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'spherier-lead-recette-'));
  const savedEnv = {...process.env}, oldCwd = process.cwd(), savedFetch = global.fetch;
  const target = {environment:'staging',projectRef:'a'.repeat(20),siteId:randomUUID(),siteUrl:'https://spherier-coachs-recette-lead-tests.netlify.app'};
  try {
    for (const projectRef of ['jhxrshoadponbxevvemz','dgudmpcizhoohfazowjy','ihhzqxtdtnvnyejtceeo']) {
      assert.throws(() => prepare({target:{...target,projectRef}}), /separate/);
    }
    assert.throws(() => prepare({target,accounts:createAccounts({personalId:randomUUID()})}), /Fictional/);
    const built = prepare({target,destination:path.join(tmp,'package')});
    assert.equal(verifyPackage(built.directory).kind,'staging');
    const read = file => fs.readFileSync(path.join(built.directory,file),'utf8');
    assert(!fs.existsSync(path.join(built.directory,'admin/source-barrier.sql')));
    assert(!fs.existsSync(path.join(built.directory,'public/suivi.html')));
    assert(read('public/spherier-v2.html').includes('href="/lead-magnet.css"'));
    assert(read('notes-v3.js').includes('maj_le: new Date().toISOString()'));
    assert.match(read('admin/fixture-accounts.sql'), /staging_fixture_database_not_empty/);
    fs.symlinkSync(path.resolve(__dirname,'../node_modules'),path.join(built.directory,'node_modules'),'dir');
    const {zipFunctions} = await import('@netlify/zip-it-and-ship-it');
    const bundles = await zipFunctions(path.join(built.directory,'netlify/functions'),path.join(tmp,'bundles'),{basePath:built.directory,archiveFormat:'none'});
    assert.equal(bundles.length,8);
    for (const name of ['state','note','snapshot','referential']) {
      const inputs = bundles.find(b => b.name === name).inputs;
      for (const dep of ['staging-config.json','staging-runtime.js','staging-netlify-handler.js']) assert(inputs.some(p=>p.endsWith('/'+dep)));
    }
    process.chdir(built.directory); // Never let dotenv inspect the workspace's private environment.
    Object.assign(process.env,{SPHERIER_ENVIRONMENT:'staging',SUPABASE_URL:`https://${target.projectRef}.supabase.co`,SUPABASE_SECRET_KEY:'fictional-key',SITE_ID:target.siteId,URL:target.siteUrl});
    for (const name of ['NOTION_TOKEN','DB_PROSPECTS','N8N_SPHERIER_WEBHOOK_URL','N8N_SPHERIER_WEBHOOK_SECRET']) delete process.env[name];
    let networkCalls=0;
    global.fetch=async()=>{networkCalls++;throw Error('Network forbidden in gate test');};
    const fn = name => require(path.join(built.directory,'netlify/functions',name+'.js')).handler;
    const user = built.accounts.members[0].id;
    const event={httpMethod:'POST',headers:{origin:target.siteUrl,'content-type':'application/json'},body:JSON.stringify({uuid:user})};
    for(const name of ['access','refresh','prospect-event']) assert.equal((await fn(name)(event)).statusCode,403);
    for(const name of ['note','snapshot']) {
      assert.equal((await fn(name)({...event,body:JSON.stringify({uuid:randomUUID()})})).statusCode,403);
      assert.equal((await fn(name)({...event,headers:{...event.headers,origin:'https://example.com'}})).statusCode,403);
      process.env.SUPABASE_URL='https://dgudmpcizhoohfazowjy.supabase.co';
      assert.equal((await fn(name)(event)).statusCode,503);
      process.env.SUPABASE_URL=`https://${target.projectRef}.supabase.co`;
    }
    const get={httpMethod:'GET',queryStringParameters:{uuid:user},body:''};
    const ref=await fn('referential')(get);
    assert.equal(ref.statusCode,200);assert.equal(JSON.parse(ref.body).competencies.length,192);
    assert.equal(JSON.parse(ref.body).bookingUrl,'/reservation-recette.html');
    assert.equal(JSON.parse((await fn('member-route')(get)).body).status,'legacy');
    assert.equal((await fn('member-route')({...get,queryStringParameters:{uuid:randomUUID()}})).statusCode,403);
    process.env.NOTION_TOKEN='forbidden';
    assert.equal((await fn('referential')(get)).statusCode,503);
    assert.equal(networkCalls,0);
    console.log('Lead magnet staging: isolated artifact, bundled handlers, fixture reference, integrations disabled and wrong destinations refused.');
  } finally {
    process.chdir(oldCwd);global.fetch=savedFetch;
    for(const key of Object.keys(process.env))if(!(key in savedEnv))delete process.env[key];
    Object.assign(process.env,savedEnv);fs.rmSync(tmp,{recursive:true,force:true});
  }
})().catch(error=>{console.error(error);process.exitCode=1;});
