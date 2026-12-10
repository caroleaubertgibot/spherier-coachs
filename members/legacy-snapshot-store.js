'use strict';
const {isDeepStrictEqual} = require('node:util');
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;
const plain = value => JSON.parse(JSON.stringify(value));

// Dedicated to the historical product. Do not import the members data model.
function createStore({getClient, version}) {
  async function readWithAck(clientId, saveId = null) {
    const {data, error} = await getClient().rpc('read_spherier_legacy_snapshot', {
      p_client_id: clientId, p_reference_version: version, p_client_save_id: saveId,
    });
    if (error || !data || !Object.hasOwn(data, 'snapshot') || !Object.hasOwn(data, 'acknowledged')) throw Error('legacy_snapshot_read_failed');
    for (const row of [data.snapshot, data.acknowledged]) {
      if (row !== null && (!UUID.test(row?.id || '') || row.client_id !== clientId || row.blob?.referential_version !== version)) throw Error('legacy_snapshot_read_invalid');
    }
    if (data.acknowledged && (!data.snapshot || data.acknowledged.blob.client_save_id !== saveId)) throw Error('legacy_snapshot_ack_invalid');
    return data;
  }
  async function read(clientId) {
    const {data, error} = await getClient().from('snapshots')
      .select('id, client_id, libelle, cree_le, blob')
      .eq('client_id', clientId)
      .eq('blob->>referential_version', String(version))
      .order('cree_le', {ascending: false}).order('id', {ascending: false})
      .limit(1).maybeSingle();
    if (error) throw Error('legacy_snapshot_read_failed');
    return data;
  }
  async function write({clientId, libelle, blob, baseSnapshotId}) {
    if (blob?.referential_version !== version || baseSnapshotId === undefined) throw Error('legacy_snapshot_contract_invalid');
    const {data, error} = await getClient().rpc('save_spherier_legacy_snapshot', {
      p_client_id: clientId, p_base_snapshot_id: baseSnapshotId,
      p_libelle: libelle, p_blob: blob,
    });
    if (error?.message === 'legacy_snapshot_clock_invalid') {
      throw Object.assign(Error('legacy_snapshot_clock_invalid'), {code: 'legacy_snapshot_clock_invalid'});
    }
    if (error) throw Error('legacy_snapshot_write_failed');
    if (data?.conflict === true) throw Object.assign(Error('Ton Sphérier a changé sur un autre appareil.'), {status: 409, code: 'snapshot_conflict'});
    if (data?.conflict !== false || !UUID.test(data.snapshot?.id || '') || data.snapshot.client_id !== clientId ||
        !Number.isFinite(Date.parse(data.snapshot.cree_le)) ||
        data.snapshot.blob?.referential_version !== version ||
        (data.snapshot.libelle ?? null) !== (libelle ?? null) ||
        !isDeepStrictEqual(plain(data.snapshot.blob), plain(blob))) throw Error('legacy_snapshot_ack_invalid');
    return data.snapshot;
  }
  return {read, readWithAck, write};
}
module.exports = {createStore};
