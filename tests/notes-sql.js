const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const { PGlite } = require('@electric-sql/pglite');

async function main() {
  const db = new PGlite();
  try {
    await db.exec('create role service_role; create role anon;');
    await db.exec(fs.readFileSync(path.join(__dirname, '../supabase/schema.sql'), 'utf8'));
    await db.exec(fs.readFileSync(path.join(__dirname, '../supabase/migrations/20260925_progression.sql'), 'utf8'));
    const user = '00000000-0000-4000-8000-000000000088';
    const historicalDate = '2026-09-14T10:00:00.654321Z';
    await db.query("insert into notes(client_id,code,texte,cree_le,maj_le) values($1,'A','Note existante',$2,$2),($1,'B','Autre compétence',$2,$2)", [user, historicalDate]);
    const before = (await db.query('select * from notes order by code')).rows;
    const migration = fs.readFileSync(path.join(__dirname, '../supabase/migrations/20261023_notes_derniere_sauvegarde.sql'), 'utf8');
    await db.exec(migration); await db.exec(migration);
    assert.deepEqual((await db.query('select * from notes order by code')).rows, before);
    const save = async (base, text) => (await db.query('select save_spherier_note_v2($1,$2,$3,$4) as result', [user, 'A', text, base])).rows[0].result.note;
    const computer = await save(1, 'Depuis l’ordinateur');
    assert.equal(computer.revision, 2);
    const dates = (await db.query("select id, cree_le, maj_le from notes where code='A'")).rows[0];
    assert.equal(dates.id, before[0].id, 'une modification conserve l’identifiant de la note');
    assert.deepEqual(dates.cree_le, before[0].cree_le, 'une modification conserve la date de création');
    assert.ok(new Date(dates.maj_le).getTime() > new Date(before[0].maj_le).getTime(), 'la date de modification avance même sans déclencheur notes_maj_le');
    assert.equal(Object.hasOwn(computer, 'recuperation'), false);
    const phone = await save(1, 'Depuis le téléphone');
    assert.equal(phone.texte, 'Depuis le téléphone');
    assert.equal(phone.revision, 3);
    const edited = await save(phone.revision, 'Téléphone complété');
    assert.equal(edited.revision, 4);
    const retried = await save(phone.revision, edited.texte);
    assert.deepEqual(retried, edited, 'une répétition identique ne change ni la révision ni la date');
    const cleared = await save(1, '');
    assert.equal(cleared.texte, '');
    assert.equal(cleared.revision, 5);
    // Last arrival wins even from an old device, as explicitly chosen by the user.
    const late = await save(1, 'Ancien appareil reconnecté');
    assert.equal(late.texte, 'Ancien appareil reconnecté');
    assert.equal(late.revision, 6);
    assert.deepEqual((await db.query("select * from notes where code='B'")).rows[0], before[1], 'une autre compétence conserve son texte et ses dates');
    assert.equal((await db.query('select count(*)::int as count from snapshots')).rows[0].count, 0);
    const permissions = (await db.query("select has_function_privilege('anon','save_spherier_note_v2(uuid,text,text,bigint)','execute') as anonymous, has_function_privilege('service_role','save_spherier_note_v2(uuid,text,text,bigint)','execute') as server")).rows[0];
    assert.deepEqual(permissions, { anonymous: false, server: true });
    console.log('Notes SQL : migration non destructive, dates sans déclencheur, dernière sauvegarde, effacement et droits : OK (une connexion).');
  } finally { await db.close(); }
}
main().catch(error => { console.error(error); process.exitCode = 1; });
