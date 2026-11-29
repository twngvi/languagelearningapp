import { supabase } from './supabase.js';

const SYNC_TABLE = 'app_records';
const SYNC_BATCH_SIZE = 100;
let syncTimer;
let pendingFlush;
let fullSync;
let realtimeChannel;
let realtimeSyncTimer;
let retryDelay = 1000;
const pendingSyncs = new Map();

function notify(status, detail = '') {
  document.dispatchEvent(new CustomEvent('app:sync-status', { detail: { status, detail } }));
}

export async function upsertRemoteRecord(storeName, record) {
  return upsertRemoteRecords([{ storeName, record }]);
}

async function upsertRemoteRecords(records) {
  if (!navigator.onLine) throw new Error('Thiết bị đang ngoại tuyến.');

  for (let index = 0; index < records.length; index += SYNC_BATCH_SIZE) {
    const rows = records.slice(index, index + SYNC_BATCH_SIZE).map(({ storeName, record }) => ({
      store_name: storeName,
      record_id: record.id,
      record,
      updated_at: record.updatedAt || new Date().toISOString(),
      deleted_at: null,
    }));
    const { error } = await supabase.from(SYNC_TABLE)
      .upsert(rows, { onConflict: 'store_name,record_id' });
    if (error) throw error;
  }
  return true;
}

export async function removeRemoteRecord(storeName, recordId) {
  return removeRemoteRecords(storeName, [recordId]);
}

async function removeRemoteRecords(storeName, recordIds) {
  if (!navigator.onLine) throw new Error('Thiết bị đang ngoại tuyến.');

  for (let index = 0; index < recordIds.length; index += SYNC_BATCH_SIZE) {
    const { error } = await supabase.from(SYNC_TABLE)
      .update({ deleted_at: new Date().toISOString() })
      .eq('store_name', storeName)
      .in('record_id', recordIds.slice(index, index + SYNC_BATCH_SIZE));
    if (error) throw error;
  }
  return true;
}

function schedulePendingSync(delay = 300) {
  if (syncTimer) window.clearTimeout(syncTimer);
  syncTimer = window.setTimeout(flushPendingSyncs, delay);
}

async function flushPendingBatch() {
  syncTimer = undefined;
  if (!pendingSyncs.size) return;
  if (!navigator.onLine) {
    notify('offline');
    return;
  }

  const operations = [...pendingSyncs.entries()];
  let hasErrors = false;
  notify('syncing');
  const upserts = operations.filter(([, operation]) => operation.action !== 'delete');
  for (let index = 0; index < upserts.length; index += SYNC_BATCH_SIZE) {
    const batch = upserts.slice(index, index + SYNC_BATCH_SIZE)
      .filter(([key, operation]) => pendingSyncs.get(key) === operation);
    if (!batch.length) continue;
    try {
      await upsertRemoteRecords(batch.map(([, operation]) => ({
        storeName: operation.storeName,
        record: operation.value,
      })));
      batch.forEach(([key, operation]) => {
        if (pendingSyncs.get(key) === operation) pendingSyncs.delete(key);
      });
    } catch (error) {
      hasErrors = true;
      notify('error', error.message);
      console.error('Không thể đồng bộ dữ liệu lên Supabase:', error);
    }
  }

  const deletesByStore = new Map();
  for (const [key, operation] of operations) {
    if (operation.action !== 'delete' || pendingSyncs.get(key) !== operation) continue;
    if (!deletesByStore.has(operation.storeName)) deletesByStore.set(operation.storeName, []);
    deletesByStore.get(operation.storeName).push([key, operation]);
  }
  for (const [storeName, deletions] of deletesByStore) {
    for (let index = 0; index < deletions.length; index += SYNC_BATCH_SIZE) {
      const batch = deletions.slice(index, index + SYNC_BATCH_SIZE);
      try {
        await removeRemoteRecords(storeName, batch.map(([, operation]) => operation.value));
        batch.forEach(([key, operation]) => {
          if (pendingSyncs.get(key) === operation) pendingSyncs.delete(key);
        });
      } catch (error) {
        hasErrors = true;
        notify('error', error.message);
        console.error('Không thể đồng bộ thao tác xóa lên Supabase:', error);
      }
    }
  }

  if (pendingSyncs.size) {
    if (hasErrors) retryDelay = Math.min(retryDelay * 2, 60000);
    schedulePendingSync(retryDelay);
  } else {
    retryDelay = 1000;
    notify('synced');
  }
}

async function flushPendingSyncs() {
  if (pendingFlush) {
    await pendingFlush;
    if (pendingSyncs.size) schedulePendingSync(retryDelay);
    return;
  }

  pendingFlush = flushPendingBatch();
  try {
    await pendingFlush;
  } finally {
    pendingFlush = undefined;
  }
}

export function queueRecordSync(action, storeName, value) {
  const recordId = action === 'delete' ? value : value.id;
  pendingSyncs.set(`${storeName}:${recordId}`, { action, storeName, value });
  schedulePendingSync();
}

export async function syncAllLocalData() {
  if (fullSync) return fullSync;
  fullSync = performFullSync().finally(() => {
    fullSync = undefined;
  });
  return fullSync;
}

function scheduleRealtimeSync() {
  if (realtimeSyncTimer) window.clearTimeout(realtimeSyncTimer);
  realtimeSyncTimer = window.setTimeout(() => {
    realtimeSyncTimer = undefined;
    const syncAfterCurrent = async () => {
      if (fullSync) await fullSync;
      await syncAllLocalData();
    };
    syncAfterCurrent().catch((error) => {
      notify('error', error.message);
      console.error('Không thể cập nhật dữ liệu từ Supabase:', error);
    });
  }, 250);
}

export function initializeRealtimeSync() {
  if (realtimeChannel) return realtimeChannel;

  window.addEventListener('online', () => {
    if (pendingSyncs.size) schedulePendingSync();
    scheduleRealtimeSync();
  });
  window.setInterval(() => {
    if (navigator.onLine && document.visibilityState !== 'hidden') scheduleRealtimeSync();
  }, 30000);

  realtimeChannel = supabase.channel('app-records-live-sync')
    .on('postgres_changes', {
      event: '*',
      schema: 'public',
      table: SYNC_TABLE,
    }, scheduleRealtimeSync)
    .subscribe((status, error) => {
      if (status === 'SUBSCRIBED') {
        scheduleRealtimeSync();
      } else if (['CHANNEL_ERROR', 'TIMED_OUT', 'CLOSED'].includes(status)) {
        const detail = error?.message || `Supabase Realtime: ${status}`;
        notify('error', detail);
        console.error('Không thể kết nối Supabase Realtime:', detail);
      }
    });

  return realtimeChannel;
}

function recordTime(value) {
  const timestamp = Date.parse(value || '');
  return Number.isFinite(timestamp) ? timestamp : 0;
}

async function reconcileSettingsKeyConflicts(localByKey, remoteRecords, settingsStore, deleteSyncedRecord) {
  const recordsBySettingKey = new Map();
  const addCandidate = (settingKey, candidate) => {
    if (!recordsBySettingKey.has(settingKey)) recordsBySettingKey.set(settingKey, []);
    recordsBySettingKey.get(settingKey).push(candidate);
  };

  for (const { storeName, record } of localByKey.values()) {
    if (storeName === settingsStore && record.key !== undefined && record.key !== null) {
      addCandidate(record.key, {
        id: record.id,
        source: 'local',
        updatedAt: recordTime(record.updatedAt || record.createdAt),
      });
    }
  }
  for (const remote of remoteRecords) {
    if (remote.store_name === settingsStore
      && !remote.deleted_at
      && remote.record?.key !== undefined
      && remote.record?.key !== null) {
      addCandidate(remote.record.key, {
        id: remote.record_id,
        source: 'remote',
        updatedAt: recordTime(remote.updated_at || remote.record.updatedAt || remote.record.createdAt),
      });
    }
  }

  const winningIds = new Map();
  for (const [settingKey, candidates] of recordsBySettingKey) {
    const distinctIds = new Set(candidates.map((candidate) => candidate.id));
    if (distinctIds.size < 2) continue;

    const winner = [...candidates].sort((first, second) =>
      second.updatedAt - first.updatedAt || first.id.localeCompare(second.id))[0];
    winningIds.set(settingKey, winner.id);

    for (const candidate of candidates) {
      if (candidate.id === winner.id) continue;
      if (candidate.source === 'local') {
        await deleteSyncedRecord(settingsStore, candidate.id);
        localByKey.delete(`${settingsStore}:${candidate.id}`);
      } else {
        await removeRemoteRecord(settingsStore, candidate.id);
      }
    }
  }

  return remoteRecords.filter((remote) => {
    if (remote.store_name !== settingsStore
      || remote.deleted_at
      || remote.record?.key === undefined
      || remote.record?.key === null) return true;
    const winningId = winningIds.get(remote.record.key);
    return winningId === undefined || remote.record_id === winningId;
  });
}

async function performFullSync() {
  if (!navigator.onLine) throw new Error('Thiết bị đang ngoại tuyến.');

  const { getAllRecords, STORES, saveSyncedRecord, deleteSyncedRecord } = await import('./db.js');
  const localByKey = new Map();
  const syncStores = Object.values(STORES).filter((storeName) => storeName !== STORES.recordings);
  for (const storeName of syncStores) {
    for (const record of await getAllRecords(storeName)) {
      localByKey.set(`${storeName}:${record.id}`, { storeName, record });
    }
  }

  const { data, error } = await supabase.from(SYNC_TABLE)
    .select('store_name,record_id,record,updated_at,deleted_at');
  if (error) throw error;

  const remoteRecords = await reconcileSettingsKeyConflicts(
    localByKey,
    data || [],
    STORES.settings,
    deleteSyncedRecord,
  );
  const remoteByKey = new Map();
  const remoteUpserts = [];
  for (const remote of remoteRecords) {
    const key = `${remote.store_name}:${remote.record_id}`;
    remoteByKey.set(key, remote);
    const local = localByKey.get(key);
    if (remote.deleted_at) {
      const localTime = recordTime(local?.record.updatedAt || local?.record.createdAt);
      if (local && localTime > recordTime(remote.deleted_at)) {
        remoteUpserts.push(local);
      } else if (local) {
        await deleteSyncedRecord(remote.store_name, remote.record_id);
      }
      continue;
    }

    const remoteRecord = {
      ...remote.record,
      updatedAt: remote.record.updatedAt || remote.updated_at,
    };
    if (!local) {
      await saveSyncedRecord(remote.store_name, remoteRecord);
      continue;
    }

    const localTime = recordTime(local.record.updatedAt || local.record.createdAt);
    const remoteTime = recordTime(remote.updated_at || remoteRecord.updatedAt);
    if (remoteTime > localTime) {
      await saveSyncedRecord(remote.store_name, remoteRecord);
    } else if (localTime > remoteTime) {
      remoteUpserts.push(local);
    }
  }

  for (const [key, { storeName, record }] of localByKey) {
    if (!remoteByKey.has(key)) remoteUpserts.push({ storeName, record });
  }
  for (let index = 0; index < remoteUpserts.length; index += SYNC_BATCH_SIZE) {
    await upsertRemoteRecords(remoteUpserts.slice(index, index + SYNC_BATCH_SIZE));
  }
  notify('synced');
  document.dispatchEvent(new CustomEvent('app:data-synced'));
}
