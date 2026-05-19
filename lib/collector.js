"use strict";

function createItem(type, data) {
  const now = new Date().toISOString();
  return {
    id: crypto.randomUUID(),
    type,
    title: data.title || "",
    content: data.content || "",
    url: data.url || "",
    tags: normalizeTags(data.tags || []),
    folder: data.folder || "inbox",
    favicon: data.favicon || "",
    thumbnail: data.thumbnail || "",
    createdAt: now,
    updatedAt: now,
  };
}

function updateItem(items, id, changes) {
  return items.map((item) => {
    if (item.id !== id) return item;
    const updated = { ...item, ...changes, updatedAt: new Date().toISOString() };
    if (changes.tags) updated.tags = normalizeTags(changes.tags);
    return updated;
  });
}

function deleteItem(items, id) {
  return items.filter((item) => item.id !== id);
}

function searchItems(items, query) {
  if (!query) return items;
  const lower = query.toLowerCase();
  return items.filter(
    (item) =>
      item.title.toLowerCase().includes(lower) ||
      item.content.toLowerCase().includes(lower) ||
      item.tags.some((t) => t.includes(lower))
  );
}

function filterByTag(items, tag) {
  if (!tag) return items;
  return items.filter((item) => item.tags.includes(tag.toLowerCase()));
}

function filterByFolder(items, folder) {
  if (!folder) return items;
  return items.filter((item) => item.folder === folder || item.folder.startsWith(folder + "/"));
}

function getAllTags(items) {
  const tagMap = {};
  for (const item of items) {
    for (const tag of item.tags) {
      tagMap[tag] = (tagMap[tag] || 0) + 1;
    }
  }
  return Object.entries(tagMap)
    .sort((a, b) => b[1] - a[1])
    .map(([name, count]) => ({ name, count }));
}

function getAllFolders(items) {
  const folderSet = new Set();
  for (const item of items) {
    if (item.folder) folderSet.add(item.folder);
  }
  return Array.from(folderSet).sort();
}

function buildFolderTree(folders) {
  const root = { name: "", children: {} };

  for (const folder of folders) {
    const parts = folder.split("/");
    let current = root;

    for (const part of parts) {
      if (!current.children[part]) {
        current.children[part] = { name: part, path: "", children: {} };
      }
      current = current.children[part];
    }

    current.path = folder;
  }

  return root;
}

function dedupByUrl(items, url) {
  if (!url) return null;
  return items.find((item) => item.url && item.url === url) || null;
}

function normalizeTags(tags) {
  return [...new Set(tags.map((t) => String(t).trim().toLowerCase()).filter(Boolean))];
}

function sortByDate(items, direction = "desc") {
  return [...items].sort((a, b) => {
    const diff = new Date(a.createdAt) - new Date(b.createdAt);
    return direction === "desc" ? -diff : diff;
  });
}
