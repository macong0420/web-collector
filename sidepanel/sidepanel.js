"use strict";

const TYPE_ICONS = { page: "📄", text: "📝", image: "🖼" };
const TYPE_LABELS = { page: "网页", text: "文字", image: "图片" };

let allItems = [];
let filteredItems = [];
let activeFolder = null;
let activeTag = null;
let activeType = "";
let searchQuery = "";
let sortMode = "newest";
let editingItemId = null;
let editingTags = [];

document.addEventListener("DOMContentLoaded", async () => {
  await loadItems();
  setupEventListeners();
  updateSyncStatus();
});

function setupEventListeners() {
  document.getElementById("search-input").addEventListener("input", (e) => {
    searchQuery = e.target.value.trim();
    applyFilters();
  });

  document.getElementById("sort-select").addEventListener("change", (e) => {
    sortMode = e.target.value;
    applyFilters();
  });

  document.getElementById("type-filter").addEventListener("change", (e) => {
    activeType = e.target.value;
    applyFilters();
  });

  document.getElementById("btn-sync").addEventListener("click", async () => {
    const btn = document.getElementById("btn-sync");
    btn.textContent = "...";
    btn.disabled = true;
    try {
      const result = await sendMessage({ action: "syncNow" });
      allItems = result.items || [];
      applyFilters();
      updateSyncStatus();
    } catch (e) {
      // ignore
    }
    btn.textContent = "⟳";
    btn.disabled = false;
  });

  document.getElementById("btn-settings").addEventListener("click", () => {
    chrome.runtime.openOptionsPage();
  });

  document.getElementById("modal-close").addEventListener("click", closeModal);
  document.getElementById("detail-modal").querySelector(".modal-backdrop").addEventListener("click", closeModal);

  document.addEventListener("keydown", (e) => {
    if (e.key === "Escape" && document.getElementById("detail-modal").classList.contains("is-open")) {
      closeModal();
    }
  });

  document.getElementById("btn-save").addEventListener("click", handleSaveItem);
  document.getElementById("btn-delete").addEventListener("click", handleDeleteItem);

  document.getElementById("edit-tags-input").addEventListener("keydown", (e) => {
    if (e.key === "Enter" || e.key === ",") {
      e.preventDefault();
      const value = e.target.value.trim().toLowerCase().replace(/,/g, "");
      if (value && !editingTags.includes(value)) {
        editingTags.push(value);
        renderEditTags();
      }
      e.target.value = "";
    } else if (e.key === "Backspace" && !e.target.value && editingTags.length) {
      editingTags.pop();
      renderEditTags();
    }
  });

  chrome.storage.onChanged.addListener((changes) => {
    if (changes.collector_items) {
      loadItems();
    }
  });
}

async function loadItems() {
  try {
    const result = await sendMessage({ action: "getItems" });
    allItems = result.items || [];
    applyFilters();
    renderSidebar();
  } catch (e) {
    console.error("Failed to load items:", e);
  }
}

function applyFilters() {
  let items = [...allItems];

  if (searchQuery) {
    items = searchItems(items, searchQuery);
  }

  if (activeFolder) {
    items = filterByFolder(items, activeFolder);
  }

  if (activeTag) {
    items = filterByTag(items, activeTag);
  }

  if (activeType) {
    items = items.filter((i) => i.type === activeType);
  }

  switch (sortMode) {
    case "newest":
      items.sort((a, b) => new Date(b.createdAt) - new Date(a.createdAt));
      break;
    case "oldest":
      items.sort((a, b) => new Date(a.createdAt) - new Date(b.createdAt));
      break;
    case "title":
      items.sort((a, b) => (a.title || "").localeCompare(b.title || ""));
      break;
  }

  filteredItems = items;
  renderItemCards();
  updateItemCount();
}

function renderSidebar() {
  renderFolderTree();
  renderTagCloud();
}

function renderFolderTree() {
  const container = document.getElementById("folder-tree");
  const folders = getAllFolders(allItems);
  const tree = buildFolderTree(folders);

  let html = `<div class="folder-item ${!activeFolder ? 'active' : ''}" data-folder="">
    <span class="folder-icon">📁</span>
    <span class="folder-name">全部</span>
    <span class="folder-count">${allItems.length}</span>
  </div>`;

  html += renderFolderNode(tree, "");

  container.innerHTML = html;

  container.querySelectorAll(".folder-item").forEach((el) => {
    el.addEventListener("click", () => {
      activeFolder = el.dataset.folder || null;
      container.querySelectorAll(".folder-item").forEach((f) => f.classList.remove("active"));
      el.classList.add("active");
      applyFilters();
    });
  });
}

function renderFolderNode(node, parentPath) {
  let html = "";

  const entries = Object.entries(node.children).sort((a, b) => a[0].localeCompare(b[0]));

  for (const [name, child] of entries) {
    const fullPath = parentPath ? `${parentPath}/${name}` : name;
    const count = allItems.filter(
      (i) => i.folder === fullPath || i.folder.startsWith(fullPath + "/")
    ).length;

    const depth = fullPath.split("/").length - 1;
    const indent = depth * 12;

    html += `<div class="folder-item ${activeFolder === fullPath ? 'active' : ''}" data-folder="${escapeAttr(fullPath)}" style="padding-left:${8 + indent}px">
      <span class="folder-icon">📂</span>
      <span class="folder-name">${escapeHtml(name)}</span>
      <span class="folder-count">${count}</span>
    </div>`;

    html += renderFolderNode(child, fullPath);
  }

  return html;
}

function renderTagCloud() {
  const container = document.getElementById("tag-cloud");
  const tags = getAllTags(allItems);

  if (!tags.length) {
    container.innerHTML = '<span style="font-size:11px;color:var(--muted)">暂无标签</span>';
    return;
  }

  container.innerHTML = tags
    .slice(0, 30)
    .map(
      (t) =>
        `<span class="tag-item ${activeTag === t.name ? 'active' : ''}" data-tag="${escapeAttr(t.name)}">${escapeHtml(t.name)} (${t.count})</span>`
    )
    .join("");

  container.querySelectorAll(".tag-item").forEach((el) => {
    el.addEventListener("click", () => {
      const tag = el.dataset.tag;
      activeTag = activeTag === tag ? null : tag;
      container.querySelectorAll(".tag-item").forEach((t) => t.classList.remove("active"));
      if (activeTag) el.classList.add("active");
      applyFilters();
    });
  });
}

function renderItemCards() {
  const list = document.getElementById("item-list");
  const empty = document.getElementById("empty-state");
  const noResults = document.getElementById("no-results");

  if (!allItems.length) {
    list.innerHTML = "";
    empty.hidden = false;
    noResults.hidden = true;
    return;
  }

  empty.hidden = true;

  if (!filteredItems.length) {
    list.innerHTML = "";
    noResults.hidden = false;
    return;
  }

  noResults.hidden = true;

  list.innerHTML = filteredItems
    .map((item) => {
      const date = new Date(item.createdAt);
      const dateStr = `${date.getMonth() + 1}/${date.getDate()} ${date.getHours()}:${String(date.getMinutes()).padStart(2, "0")}`;

      const thumbHtml =
        item.type === "image" && item.thumbnail
          ? `<img class="card-thumb" src="${escapeAttr(item.thumbnail)}" alt="" loading="lazy" />`
          : "";

      return `<div class="item-card" data-id="${item.id}">
        <div class="type-icon">${TYPE_ICONS[item.type] || "📄"}</div>
        <div class="card-body">
          <div class="card-title">${escapeHtml(item.title || "Untitled")}</div>
          <div class="card-content">${escapeHtml(item.content.slice(0, 100))}</div>
          <div class="card-meta">
            <div class="card-tags">
              ${item.tags.slice(0, 3).map((t) => `<span class="mini-tag">${escapeHtml(t)}</span>`).join("")}
            </div>
            ${item.folder ? `<span class="card-folder">📁 ${escapeHtml(item.folder)}</span>` : ""}
            <span class="card-date">${dateStr}</span>
          </div>
        </div>
        ${thumbHtml}
      </div>`;
    })
    .join("");

  list.querySelectorAll(".item-card").forEach((el) => {
    el.addEventListener("click", () => openModal(el.dataset.id));
  });
}

function updateItemCount() {
  const count = document.getElementById("item-count");
  count.textContent = `${filteredItems.length} / ${allItems.length} 条`;
}

async function updateSyncStatus() {
  try {
    const result = await sendMessage({ action: "getSyncMeta" });
    const meta = result.syncMeta;
    const status = document.getElementById("sync-status");

    if (meta.lastSyncAt) {
      const date = new Date(meta.lastSyncAt);
      const timeStr = `${date.getHours()}:${String(date.getMinutes()).padStart(2, "0")}`;
      status.textContent = `上次同步：${timeStr}`;
    } else {
      status.textContent = "尚未同步";
    }
  } catch (_e) {
    // ignore
  }
}

function openModal(itemId) {
  const item = allItems.find((i) => i.id === itemId);
  if (!item) return;

  editingItemId = itemId;
  editingTags = [...item.tags];

  document.getElementById("detail-title").textContent = item.title || TYPE_LABELS[item.type] || "编辑收藏";
  document.getElementById("edit-title").value = item.title;
  document.getElementById("edit-folder").value = item.folder;
  document.getElementById("detail-content").textContent = item.content;
  document.getElementById("detail-type").textContent = TYPE_LABELS[item.type] || item.type;

  const date = new Date(item.createdAt);
  document.getElementById("detail-date").textContent = date.toLocaleString("zh-CN");

  const urlField = document.getElementById("detail-url-field");
  if (item.url) {
    urlField.hidden = false;
    const link = document.getElementById("detail-url");
    link.href = item.url;
    link.textContent = item.url;
  } else {
    urlField.hidden = true;
  }

  renderEditTags();

  document.getElementById("detail-modal").classList.add("is-open");
}

function closeModal() {
  document.getElementById("detail-modal").classList.remove("is-open");
  editingItemId = null;
  editingTags = [];
}

function renderEditTags() {
  const container = document.getElementById("edit-tags-container");
  container.innerHTML = editingTags
    .map(
      (tag, i) =>
        `<span class="tag-input-tag">${escapeHtml(tag)}<span class="tag-remove" data-index="${i}">✕</span></span>`
    )
    .join("");

  container.querySelectorAll(".tag-remove").forEach((el) => {
    el.addEventListener("click", () => {
      editingTags.splice(parseInt(el.dataset.index), 1);
      renderEditTags();
    });
  });
}

async function handleSaveItem() {
  if (!editingItemId) return;

  const title = document.getElementById("edit-title").value.trim();
  const folder = document.getElementById("edit-folder").value.trim() || "inbox";

  try {
    const result = await sendMessage({
      action: "updateItem",
      id: editingItemId,
      changes: { title, folder, tags: editingTags },
    });
    allItems = result.items;
    applyFilters();
    renderSidebar();
    closeModal();
  } catch (e) {
    alert("保存失败：" + e.message);
  }
}

async function handleDeleteItem() {
  if (!editingItemId) return;
  if (!confirm("确定删除此收藏？")) return;

  try {
    const result = await sendMessage({ action: "deleteItem", id: editingItemId });
    allItems = result.items;
    applyFilters();
    renderSidebar();
    closeModal();
  } catch (e) {
    alert("删除失败：" + e.message);
  }
}

function sendMessage(message) {
  return new Promise((resolve, reject) => {
    chrome.runtime.sendMessage(message, (response) => {
      if (chrome.runtime.lastError) {
        reject(new Error(chrome.runtime.lastError.message));
      } else if (response && response.ok) {
        resolve(response);
      } else {
        reject(new Error(response?.error || "Unknown error"));
      }
    });
  });
}

function escapeHtml(text) {
  const div = document.createElement("div");
  div.textContent = text;
  return div.innerHTML;
}

function escapeAttr(text) {
  return text.replace(/"/g, "&quot;").replace(/</g, "&lt;").replace(/>/g, "&gt;");
}
