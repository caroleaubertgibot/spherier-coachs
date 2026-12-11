const assert = require('node:assert/strict');
const vm = require('node:vm');
const {execFileSync} = require('node:child_process');
const {applyAccessGuard, applyNoteTimestamp} = require('../members/lead-magnet-reliability');
const {PGlite} = require('@electric-sql/pglite');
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
  const db = new PGlite();
  try {
    await db.exec(execFileSync('git', ['show', 'a335e91:supabase/schema.sql'], {encoding: 'utf8'}));
    const clientId = '00000000-0000-4000-8000-000000000088';
    const beforeDate = '2026-09-14T10:00:00.654321Z';
    await db.query("insert into notes(client_id,code,texte,cree_le,maj_le) values($1,'A','Note initiale',$2,$2),($1,'B','Autre note',$2,$2)", [clientId, beforeDate]);
    const rows = async () => (await db.query('select id,client_id,code,texte,cree_le::text,maj_le::text from notes order by code')).rows;
    const originalRows = await rows();
    const baseline = execFileSync('git', ['show', 'a335e91:notes-v3.js'], {encoding: 'utf8'});
    const patched = applyNoteTimestamp(baseline);
    assert.throws(() => applyNoteTimestamp(patched), /vérifier/);
    const now = '2026-12-11T13:00:00.000Z';
    class ServerDate extends Date { constructor(...args) { super(...(args.length ? args : [now])); } }
    function noteWriter(source) {
      const module = {exports: {}};
      vm.runInNewContext(source, {module, Date: ServerDate, require: name => {
        if (name === './snapshot-v2.js') return {};
        assert.equal(name, './supabase-client.js');
        return {creerClientServeur: () => ({from: table => {
          assert.equal(table, 'notes');
          return {upsert: (payload, options) => {
            assert.equal(options.onConflict, 'client_id,code');
            const keys = Object.keys(payload);
            assert(keys.every(k => ['client_id', 'code', 'texte', 'maj_le'].includes(k)));
            // Same INSERT/ON CONFLICT semantics as PostgREST for the supplied columns.
            return {select: () => ({single: async () => ({data: (await db.query(
              `insert into notes(${keys.join(',')}) values(${keys.map((_, i) => '$' + (i + 1)).join(',')}) on conflict(client_id,code) do update set ${keys.map(k => `${k}=excluded.${k}`).join(',')} returning code,texte,cree_le,maj_le`, Object.values(payload))).rows[0]})})};
          }};
        }})};
      }});
      return module.exports.ecrireNote;
    }
    const historicalSave = noteWriter(baseline), save = noteWriter(patched);
    assert.deepEqual(await rows(), originalRows, 'préparer le candidat ne touche aucune note');
    await historicalSave({clientId, code: 'A', texte: 'Ancienne écriture'});
    assert.equal((await rows())[0].maj_le, originalRows[0].maj_le, 'reproduction du défaut historique');
    const saved = await save({clientId, code: 'A', texte: 'Note complétée'});
    assert.equal(saved.texte, 'Note complétée');
    assert.equal(saved.maj_le.toISOString(), now);
    const after = await rows();
    assert.equal(after[0].id, originalRows[0].id);
    assert.equal(after[0].cree_le, originalRows[0].cree_le, 'précision et date de création conservées');
    assert.deepEqual(after[1], originalRows[1], 'autre compétence inchangée, texte et dates compris');
    await save({clientId, code: 'A', texte: 'Dernière sauvegarde reçue'});
    assert.equal((await rows())[0].texte, 'Dernière sauvegarde reçue');
    const created = await save({clientId, code: 'C', texte: 'Nouvelle note'});
    assert.equal(created.maj_le.toISOString(), now);
    assert.equal((await rows()).length, 3, 'une seule ligne par compétence');
    console.log('Notes historiques : défaut reproduit, date serveur actualisée, identité et création conservées, autres notes intactes : OK (base locale).');
  } finally { await db.close(); }
})().catch(error => { console.error(error); process.exitCode = 1; });
