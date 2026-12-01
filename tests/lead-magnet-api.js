const assert = require('node:assert/strict');
const vm = require('node:vm');
const {execFileSync} = require('node:child_process');
const {applyAccessGuard} = require('../members/lead-magnet-reliability');
const {wrap} = require('../members/source-handler');

(async () => {
  const source = execFileSync('git', ['show', 'a335e91:netlify/functions/access.js'], {encoding: 'utf8'});
  let externalCalls = 0;
  function compile(text) {
    const exports = {};
    vm.runInNewContext(text, {exports, process: {env: {}}, console, fetch: () => { throw Error('Envoi réel interdit'); }, require: name => {
      if (name === 'dotenv') return {config: () => {}};
      if (name.endsWith('prospects-notion.js')) return {obtenirOuCreerProspect: () => { externalCalls++; throw Error('Notion ne doit pas être appelé'); }};
      if (name.endsWith('limiteur.js')) return {creerLimiteur: () => ({depasse: () => false}), ipClient: () => '127.0.0.1'};
      throw Error('Dépendance imprévue : ' + name);
    }});
    return exports.handler;
  }
  await assert.rejects(compile(source)({httpMethod: 'POST', body: 'null'}), /null/);
  const handler = compile(applyAccessGuard(source));
  for (const body of ['null', '[]', '"texte"', 'false', '12', '{']) {
    const response = await handler({httpMethod: 'POST', body});
    assert.equal(response.statusCode, 400, body);
    assert.equal(typeof JSON.parse(response.body).erreur, 'string');
  }
  assert.equal((await handler({httpMethod: 'GET'})).statusCode, 405);
  assert.equal((await handler({httpMethod: 'POST', body: 'a'.repeat(10001)})).statusCode, 413);
  assert.equal((await handler({httpMethod: 'POST', body: '{}'})).statusCode, 400);
  const hiddenField = {prenom: 'Essai', email: 'essai@example.test', consentement: true, dureeMs: 2000, website: 'bot'};
  assert.equal((await handler({httpMethod: 'POST', body: JSON.stringify(hiddenField)})).statusCode, 202);
  assert.equal(externalCalls, 0);
  for (const name of ['note', 'snapshot']) {
    const guarded = wrap({name, config: {}, client: {rpc: () => { throw Error('Base non sollicitée sur un corps invalide'); }}, handler: () => { throw Error('Traitement non sollicité'); }});
    for (const body of ['null', '[]', 'false', '"texte"', '{']) {
      assert.equal((await guarded({httpMethod: 'POST', body})).statusCode, 400);
    }
  }
  console.log('API lead magnet : JSON null et non-objet refusé avec 400 ; limites, méthode et anti-robot conservés ; aucun envoi : OK');
})().catch(error => { console.error(error); process.exitCode = 1; });
