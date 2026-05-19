"use strict";

importScripts(
  "lib/storage.js",
  "lib/github.js",
  "lib/collector.js",
  "lib/sync.js"
);

chrome.runtime.onInstalled.addListener(async (details) => {
  if (details.reason === "install") {
    chrome.runtime.openOptionsPage();
  }

  chrome.contextMenus.create({
    id: "collect-page",
    title: "收藏此页面",
    contexts: ["page"],
  });

  chrome.contextMenus.create({
    id: "collect-text",
    title: "收藏选中文字",
    contexts: ["selection"],
  });

  chrome.contextMenus.create({
    id: "collect-image",
    title: "收藏此图片",
    contexts: ["image"],
  });
});

chrome.contextMenus.onClicked.addListener(async (info, tab) => {
  try {
    switch (info.menuItemId) {
      case "collect-page":
        await collectPage(tab);
        break;
      case "collect-text":
        await collectText(info, tab);
        break;
      case "collect-image":
        await collectImage(info, tab);
        break;
    }
  } catch (error) {
    console.error("[WebCollector] Context menu action failed:", error);
  }
});

chrome.runtime.onMessage.addListener((message, _sender, sendResponse) => {
  if (!message || !message.action) return false;

  handleMessage(message)
    .then((result) => sendResponse({ ok: true, ...result }))
    .catch((error) => sendResponse({ ok: false, error: error.message }));

  return true;
});

async function handleMessage(message) {
  switch (message.action) {
    case "collectCurrentPage":
      return await collectCurrentPage(message.tab, message.tags, message.folder);

    case "getItems":
      return { items: await loadItems() };

    case "updateItem":
      return await handleUpdateItem(message.id, message.changes);

    case "deleteItem":
      return await handleDeleteItem(message.id);

    case "getSettings":
      return { settings: await loadSettings() };

    case "saveSettings":
      await saveSettings(message.settings);
      return {};

    case "verifyToken":
      return { user: await verifyToken(message.token) };

    case "listRepos":
      return { repos: await listRepos(message.token) };

    case "createRepo":
      return { repo: await createRepo(message.token, message.name, message.isPrivate) };

    case "syncNow":
      await fullSync();
      return { items: await loadItems() };

    case "getSyncMeta":
      return { syncMeta: await loadSyncMeta() };

    case "openSidePanel":
      await chrome.sidePanel.open({ windowId: message.windowId });
      return {};

    default:
      throw new Error(`Unknown action: ${message.action}`);
  }
}

async function collectPage(tab) {
  const settings = await loadSettings();
  if (!settings.token) {
    chrome.runtime.openOptionsPage();
    return;
  }

  let pageData;
  try {
    const results = await chrome.scripting.executeScript({
      target: { tabId: tab.id },
      world: "MAIN",
      func: extractPageMetaFromPage,
    });
    pageData = results[0]?.result || {};
  } catch (_e) {
    pageData = {
      title: tab.title || "",
      url: tab.url || "",
      description: "",
      favicon: "",
      ogImage: "",
    };
  }

  const existing = dedupByUrl(await loadItems(), pageData.url);
  if (existing) {
    return;
  }

  const item = createItem("page", {
    title: pageData.title,
    content: pageData.description,
    url: pageData.url,
    favicon: pageData.favicon,
    thumbnail: pageData.ogImage,
  });

  const items = await loadItems();
  items.unshift(item);
  await saveItems(items);
  enqueueSync();
}

async function collectCurrentPage(tab, tags, folder) {
  const settings = await loadSettings();
  if (!settings.token) {
    chrome.runtime.openOptionsPage();
    return {};
  }

  let pageData;
  try {
    const results = await chrome.scripting.executeScript({
      target: { tabId: tab.id },
      world: "MAIN",
      func: extractPageMetaFromPage,
    });
    pageData = results[0]?.result || {};
  } catch (_e) {
    pageData = {
      title: tab.title || "",
      url: tab.url || "",
      description: "",
      favicon: "",
      ogImage: "",
    };
  }

  const existing = dedupByUrl(await loadItems(), pageData.url);
  if (existing) {
    return { item: existing, duplicate: true };
  }

  const item = createItem("page", {
    title: pageData.title,
    content: pageData.description,
    url: pageData.url,
    favicon: pageData.favicon,
    thumbnail: pageData.ogImage,
    tags: tags ? tags.split(",").map((t) => t.trim()) : [],
    folder: folder || "inbox",
  });

  const items = await loadItems();
  items.unshift(item);
  await saveItems(items);
  enqueueSync();

  return { item };
}

async function collectText(info, tab) {
  const text = info.selectionText || "";
  if (!text) return;

  const item = createItem("text", {
    title: text.slice(0, 50),
    content: text,
    url: info.pageUrl || tab.url || "",
  });

  const items = await loadItems();
  items.unshift(item);
  await saveItems(items);
  enqueueSync();
}

async function collectImage(info, tab) {
  const imageUrl = info.srcUrl || "";
  if (!imageUrl) return;

  let title = "Image";
  try {
    const results = await chrome.scripting.executeScript({
      target: { tabId: tab.id },
      world: "MAIN",
      func: (src) => {
        const img = document.querySelector(`img[src="${src}"]`);
        return img ? img.alt || img.title || "" : "";
      },
      args: [imageUrl],
    });
    title = results[0]?.result || "Image";
  } catch (_e) {
    // ignore
  }

  const filename = imageUrl.split("/").pop()?.split("?")[0] || "image";
  if (!title || title === "Image") title = filename;

  const item = createItem("image", {
    title,
    content: imageUrl,
    url: info.pageUrl || tab.url || "",
    thumbnail: imageUrl,
  });

  const items = await loadItems();
  items.unshift(item);
  await saveItems(items);
  enqueueSync();
}

async function handleUpdateItem(id, changes) {
  const items = await loadItems();
  const updated = updateItem(items, id, changes);
  await saveItems(updated);
  enqueueSync();
  return { items: updated };
}

async function handleDeleteItem(id) {
  const items = await loadItems();
  const updated = deleteItem(items, id);
  await saveItems(updated);
  enqueueSync();
  return { items: updated };
}

// This function is injected into the page via executeScript.
// It must be fully self-contained (no external references).
function extractPageMetaFromPage() {
  const getMetaContent = (selector) => {
    const el = document.querySelector(selector);
    return el ? (el.getAttribute("content") || "").trim() : "";
  };

  const getFaviconUrl = () => {
    const link = document.querySelector('link[rel="icon"], link[rel="shortcut icon"]');
    if (link) {
      const href = link.getAttribute("href");
      if (href) {
        try {
          return new URL(href, window.location.origin).href;
        } catch (_e) {
          // ignore
        }
      }
    }
    return `${window.location.origin}/favicon.ico`;
  };

  const description =
    getMetaContent('meta[name="description"]') ||
    getMetaContent('meta[property="og:description"]') ||
    getMetaContent('meta[name="twitter:description"]');

  const ogImage = getMetaContent('meta[property="og:image"]');

  const firstParagraph = (() => {
    const paragraphs = document.querySelectorAll("p");
    for (const p of paragraphs) {
      const text = (p.textContent || "").trim();
      if (text.length > 50) return text.slice(0, 500);
    }
    return "";
  })();

  return {
    title: document.title || "",
    description: (description || firstParagraph).slice(0, 500),
    ogImage: ogImage || "",
    favicon: getFaviconUrl(),
    url: window.location.href,
  };
}
