"use strict";

const STORAGE_KEYS = {
  ITEMS: "collector_items",
  SETTINGS: "collector_settings",
  SYNC_META: "collector_sync_meta",
};

async function loadItems() {
  const data = await chrome.storage.local.get(STORAGE_KEYS.ITEMS);
  return Array.isArray(data[STORAGE_KEYS.ITEMS]) ? data[STORAGE_KEYS.ITEMS] : [];
}

async function saveItems(items) {
  await chrome.storage.local.set({ [STORAGE_KEYS.ITEMS]: items });
}

async function loadSettings() {
  const data = await chrome.storage.local.get(STORAGE_KEYS.SETTINGS);
  return data[STORAGE_KEYS.SETTINGS] || {
    token: "",
    owner: "",
    repo: "",
    username: "",
    autoSync: true,
    syncInterval: 5,
  };
}

async function saveSettings(settings) {
  await chrome.storage.local.set({ [STORAGE_KEYS.SETTINGS]: settings });
}

async function loadSyncMeta() {
  const data = await chrome.storage.local.get(STORAGE_KEYS.SYNC_META);
  return data[STORAGE_KEYS.SYNC_META] || {
    sha: null,
    lastSyncAt: null,
    pendingCount: 0,
  };
}

async function saveSyncMeta(meta) {
  await chrome.storage.local.set({ [STORAGE_KEYS.SYNC_META]: meta });
}
