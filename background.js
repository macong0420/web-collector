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
        await collectTextFromMenu(info, tab);
        break;
      case "collect-image":
        await collectImageFromMenu(info, tab);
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

    case "collectTextManual":
      return await collectTextManual(message.payload || {});

    case "collectImageManual":
      return await collectImageManual(message.payload || {});

    case "collectByUrl":
      return await collectByUrl(message.payload || {});

    case "fetchUrlMeta":
      return { meta: await fetchUrlMeta(message.url) };

    case "getSelectionForTab":
      return { selection: await readTabSelection(message.tabId) };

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

// ===== Page collectors =====

async function collectPage(tab) {
  await collectCurrentPage({ id: tab.id, title: tab.title, url: tab.url }, "", "inbox");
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

  const items = await loadItems();
  const existing = dedupByUrl(items, pageData.url);
  if (existing) {
    return { item: existing, duplicate: true };
  }

  const item = createItem("page", {
    title: pageData.title,
    content: pageData.description,
    url: pageData.url,
    favicon: pageData.favicon,
    thumbnail: pageData.ogImage,
    tags: parseTagsInput(tags),
    folder: folder || "inbox",
  });

  items.unshift(item);
  await saveItems(items);
  enqueueSync();

  return { item };
}

// ===== Text collector =====

async function collectTextManual({ text, title, sourceUrl, tags, folder }) {
  const body = (text || "").trim();
  if (!body) {
    throw new Error("文本不能为空");
  }

  return await storeItem("text", {
    title: (title || "").trim() || body.slice(0, 50),
    content: body,
    url: sourceUrl || "",
    tags: parseTagsInput(tags),
    folder: folder || "inbox",
  });
}

async function collectTextFromMenu(info, tab) {
  return await collectTextManual({
    text: info.selectionText || "",
    title: "",
    sourceUrl: info.pageUrl || tab?.url || "",
    tags: "",
    folder: "inbox",
  });
}

// ===== Image collector =====

async function collectImageManual({ imageUrl, title, sourceUrl, tags, folder }) {
  const src = (imageUrl || "").trim();
  if (!src) {
    throw new Error("图片地址不能为空");
  }

  const fallbackName = src.split("/").pop()?.split("?")[0] || "image";
  return await storeItem("image", {
    title: (title || "").trim() || fallbackName,
    content: src,
    url: sourceUrl || "",
    thumbnail: src,
    tags: parseTagsInput(tags),
    folder: folder || "inbox",
  });
}

async function collectImageFromMenu(info, tab) {
  const imageUrl = info.srcUrl || "";
  if (!imageUrl) return;

  let altTitle = "";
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
    altTitle = results[0]?.result || "";
  } catch (_e) {
    // ignore
  }

  return await collectImageManual({
    imageUrl,
    title: altTitle,
    sourceUrl: info.pageUrl || tab?.url || "",
    tags: "",
    folder: "inbox",
  });
}

// ===== URL collector (manual link) =====

async function collectByUrl({ url, tags, folder }) {
  const target = (url || "").trim();
  if (!target) {
    throw new Error("URL 不能为空");
  }
  if (!/^https?:\/\//i.test(target)) {
    throw new Error("URL 必须以 http(s) 开头");
  }

  const items = await loadItems();
  const existing = dedupByUrl(items, target);
  if (existing) {
    return { item: existing, duplicate: true };
  }

  const meta = await fetchUrlMeta(target);

  return await storeItem("page", {
    title: meta.title || target,
    content: meta.description || "",
    url: target,
    favicon: meta.favicon || "",
    thumbnail: meta.ogImage || "",
    tags: parseTagsInput(tags),
    folder: folder || "inbox",
  });
}

// ===== Shared item insertion =====

async function storeItem(type, data) {
  const settings = await loadSettings();
  if (!settings.token) {
    chrome.runtime.openOptionsPage();
    return {};
  }

  const item = createItem(type, data);
  const items = await loadItems();
  items.unshift(item);
  await saveItems(items);
  enqueueSync();
  return { item };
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

// ===== URL meta fetcher (used by collectByUrl + popup preview) =====

async function fetchUrlMeta(url) {
  let base;
  try {
    base = new URL(url);
  } catch (_e) {
    return { title: url, description: "", favicon: "", ogImage: "" };
  }

  const fallback = {
    title: base.hostname,
    description: "",
    favicon: `${base.origin}/favicon.ico`,
    ogImage: "",
  };

  try {
    const resp = await fetch(url, {
      method: "GET",
      headers: { Accept: "text/html,application/xhtml+xml" },
      redirect: "follow",
      credentials: "omit",
    });
    if (!resp.ok) return fallback;

    const ct = resp.headers.get("content-type") || "";
    if (ct && !/text\/html|application\/xhtml/i.test(ct)) return fallback;

    const html = (await resp.text()).slice(0, 200 * 1024);
    const parsed = parseHtmlMeta(html, base);
    return {
      title: parsed.title || fallback.title,
      description: parsed.description,
      favicon: parsed.favicon || fallback.favicon,
      ogImage: parsed.ogImage,
    };
  } catch (_e) {
    return fallback;
  }
}

function parseHtmlMeta(html, base) {
  const titleTag = html.match(/<title[^>]*>([\s\S]*?)<\/title>/i);
  const ogTitle = matchMetaContent(html, "property", "og:title");
  const description =
    matchMetaContent(html, "name", "description") ||
    matchMetaContent(html, "property", "og:description") ||
    matchMetaContent(html, "name", "twitter:description");
  const ogImage =
    matchMetaContent(html, "property", "og:image") ||
    matchMetaContent(html, "name", "twitter:image");

  const iconHref = matchLinkHref(html);
  let favicon = "";
  if (iconHref) favicon = safeUrl(iconHref, base);

  const rawTitle = ogTitle || (titleTag ? titleTag[1] : "");
  return {
    title: decodeEntities(rawTitle).replace(/\s+/g, " ").trim().slice(0, 200),
    description: decodeEntities(description).replace(/\s+/g, " ").trim().slice(0, 500),
    favicon,
    ogImage: ogImage ? safeUrl(ogImage, base) : "",
  };
}

function matchMetaContent(html, attr, value) {
  const escaped = value.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
  const patternA = new RegExp(
    `<meta\\b[^>]*\\b${attr}\\s*=\\s*["']${escaped}["'][^>]*\\bcontent\\s*=\\s*["']([^"']*)["']`,
    "i"
  );
  const a = html.match(patternA);
  if (a) return a[1];
  const patternB = new RegExp(
    `<meta\\b[^>]*\\bcontent\\s*=\\s*["']([^"']*)["'][^>]*\\b${attr}\\s*=\\s*["']${escaped}["']`,
    "i"
  );
  const b = html.match(patternB);
  return b ? b[1] : "";
}

function matchLinkHref(html) {
  const linkRe = /<link\b[^>]*>/gi;
  let match;
  while ((match = linkRe.exec(html))) {
    const tag = match[0];
    if (!/\brel\s*=\s*["'][^"']*\bicon\b/i.test(tag)) continue;
    const href = tag.match(/\bhref\s*=\s*["']([^"']+)["']/i);
    if (href) return href[1];
  }
  return "";
}

function safeUrl(href, base) {
  try {
    return new URL(href, base.origin).href;
  } catch (_e) {
    return "";
  }
}

function decodeEntities(str) {
  if (!str) return "";
  return str
    .replace(/&amp;/g, "&")
    .replace(/&lt;/g, "<")
    .replace(/&gt;/g, ">")
    .replace(/&quot;/g, '"')
    .replace(/&#39;/g, "'")
    .replace(/&#x27;/gi, "'")
    .replace(/&nbsp;/g, " ");
}

function parseTagsInput(input) {
  if (Array.isArray(input)) return input;
  if (typeof input === "string") {
    return input
      .split(",")
      .map((t) => t.trim())
      .filter(Boolean);
  }
  return [];
}

// ===== Read current selection from a tab (used by popup smart default) =====

async function readTabSelection(tabId) {
  if (!tabId) return "";
  try {
    const results = await chrome.scripting.executeScript({
      target: { tabId },
      world: "MAIN",
      func: () => {
        const sel = window.getSelection();
        return sel ? sel.toString() : "";
      },
    });
    return results[0]?.result || "";
  } catch (_e) {
    return "";
  }
}

// Injected into the page via executeScript. Must be self-contained.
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
