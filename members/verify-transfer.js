'use strict';
// Administrative check immediately after cutover, before the member resumes work.
// Both databases are read in read-only transactions. This never repairs differences.
const assert = require('node:assert/strict');
const { UUID, ORIGIN, isMemberOrigin } = require('./runtime');
const { TABLES, identity, transaction, exportMember, normalize, fingerprint } = require('./migration');

async function verifyTransfer({ source, target, sourceIdentity, targetIdentity,
  sourceId, targetId = sourceId, migrationId, destinationOrigin = ORIGIN }) {
  for (const id of [sourceId, targetId, migrationId]) assert(UUID.test(id || ''), 'invalid_identifier');
  assert(sourceIdentity.projectRef !== targetIdentity.projectRef &&
    sourceIdentity.environmentId !== targetIdentity.environmentId, 'distinct_databases_required');
  assert(isMemberOrigin(destinationOrigin) &&
    (!targetIdentity.siteUrl || targetIdentity.siteUrl === destinationOrigin), 'invalid_destination');

  const expected = await transaction(source, async () => {
    await identity(source, 'spherier_handoff', sourceIdentity);
    const route = (await source.query('select * from public.member_routes where source_id=$1', [sourceId])).rows[0];
    assert(route?.status === 'migrated' && route.target_id === targetId &&
      route.migration_id === migrationId && route.destination_origin === destinationOrigin,
    'source_routing_incomplete');
    return fingerprint(normalize(await exportMember(source, sourceId), targetId));
  }, { readOnly: true });

  await transaction(target, async () => {
    await identity(target, 'spherier_members', targetIdentity);
    const receipt = (await target.query('select * from spherier_members.imports where migration_id=$1', [migrationId])).rows[0];
    assert(receipt?.activated_at && receipt.source_environment === sourceIdentity.environmentId &&
      receipt.source_id === sourceId && receipt.target_id === targetId, 'activation_receipt_missing');
    const access = (await target.query('select status,activated_at from public.member_access where client_id=$1', [targetId])).rows[0];
    assert(access?.status === 'active' && access.activated_at, 'target_access_inactive');
    assert.deepEqual(receipt.fingerprint, expected, 'frozen_source_differs_from_import');
    // A difference can also be new legitimate work. Stop for inspection, never overwrite it.
    assert.deepEqual(fingerprint(await exportMember(target, targetId)), expected, 'target_changed_since_import');
  }, { readOnly: true });

  return { verified: true, mode: 'read-only',
    counts: Object.fromEntries(TABLES.map(table => [table, expected[table].count])),
    fingerprints: expected };
}

module.exports = { verifyTransfer };
