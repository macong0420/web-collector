"use strict";

let syncTimer = null;
let isSyncing = false;

async function pullFromGitHub() {
  const settings = await loadSettings();
  if (!settings.token || !settings.owner || !settings.repo) return;

  const remote = await readIndex(settings.token, settings.owner, settings.repo);
  const localItems = await loadItems();
  const merged = mergeItems(localItems, remote.items);

  await saveItems(merged);
  await saveSyncMeta({
    sha: remote.sha,
    lastSyncAt: new Date().toISOString(),
    pendingCount: 0,
  });

  return merged;
}

async function pushToGitHub() {
  const settings = await loadSettings();
  if (!settings.token || !settings.owner || !settings.repo) return;

  const items = await loadItems();
  const syncMeta = await loadSyncMeta();

  try {
    const result = await writeIndex(
      settings.token,
      settings.owner,
      settings.repo,
      items,
      syncMeta.sha,
      `Sync: ${items.length} items`
    );

    await saveSyncMeta({
      sha: result.sha,
      lastSyncAt: new Date().toISOString(),
      pendingCount: 0,
    });
  } catch (error) {
    if (error.status === 409) {
      const remote = await readIndex(settings.token, settings.owner, settings.repo);
      const merged = mergeItems(items, remote.items);
      const result = await writeIndex(
        settings.token,
        settings.owner,
        settings.repo,
        merged,
        remote.sha,
        `Sync (conflict resolved): ${merged.length} items`
      );

      await saveItems(merged);
      await saveSyncMeta({
        sha: result.sha,
        lastSyncAt: new Date().toISOString(),
        pendingCount: 0,
      });
    } else {
      throw error;
    }
  }
}

async function fullSync() {
  if (isSyncing) return;
  isSyncing = true;

  try {
    await pullFromGitHub();
    await pushToGitHub();
  } finally {
    isSyncing = false;
  }
}

function enqueueSync() {
  if (syncTimer) clearTimeout(syncTimer);
  syncTimer = setTimeout(async () => {
    try {
      await fullSync();
    } catch (error) {
      console.error("[WebCollector] Sync failed:", error.message);
    }
  }, 5000);
}

function mergeItems(local, remote) {
  const map = new Map();

  for (const item of remote) {
    map.set(item.id, item);
  }

  for (const item of local) {
    const existing = map.get(item.id);
    if (!existing || new Date(item.updatedAt) > new Date(existing.updatedAt)) {
      map.set(item.id, item);
    }
  }

  return Array.from(map.values()).sort(
    (a, b) => new Date(b.createdAt) - new Date(a.createdAt)
  );
}
