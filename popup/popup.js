"use strict";

const TYPE_ICONS = {
  page: "📄",
  text: "📝",
  image: "🖼",
};

const TAB_BUTTON_LABEL = {
  page: "收藏此页面",
  text: "收藏文本",
  image: "收藏图片",
  link: "收藏链接",
};

const state = {
  activeTab: "page",
  currentTab: null,
  ogImageForCurrentPage: "",
  linkPreview: null,
  linkFetchToken: 0,
};

document.addEventListener("DOMContentLoaded", async () => {
  const settings = await sendMessage({ action: "getSettings" });
  const isConfigured = settings.settings.token && settings.settings.owner && settings.settings.repo;

  document.getElementById("setup-notice").hidden = isConfigured;
  document.getElementById("collect-section").hidden = !isConfigured;

  if (!isConfigured) {
    document.getElementById("btn-go-settings").addEventListener("click", () => {
      chrome.runtime.openOptionsPage();
    });
  } else {
    await initCollectSection();
  }

  document.getElementById("btn-settings").addEventListener("click", () => {
    chrome.runtime.openOptionsPage();
  });

  document.getElementById("btn-manage").addEventListener("click", async () => {
    const win = await chrome.windows.getCurrent();
    await sendMessage({ action: "openSidePanel", windowId: win.id });
  });

  document.getElementById("btn-sync").addEventListener("click", async () => {
    const btn = document.getElementById("btn-sync");
    btn.textContent = "同步中...";
    btn.disabled = true;
    try {
      await sendMessage({ action: "syncNow" });
      await loadRecentItems();
    } catch (_e) {
      // ignore
    }
    btn.textContent = "⟳ 同步";
    btn.disabled = false;
  });

  await loadRecentItems();
});

async function initCollectSection() {
  const [tab] = await chrome.tabs.query({ active: true, currentWindow: true });
  state.currentTab = tab || null;

  if (tab) {
    document.getElementById("page-title").textContent = tab.title || "Untitled";
    document.getElementById("page-url").textContent = tab.url || "";
    document.getElementById("page-favicon").src = tab.favIconUrl || "";
  }

  bindTabSwitching();
  bindFormHandlers();

  document.getElementById("btn-collect").addEventListener("click", handleCollectClick);

  // Smart default: if the active tab has selected text, switch to "text" tab and prefill.
  if (tab?.id) {
    sendMessage({ action: "getSelectionForTab", tabId: tab.id })
      .then((res) => {
        const selection = (res?.selection || "").trim();
        if (selection) {
          document.getElementById("input-text").value = selection;
          switchTab("text");
        }
      })
      .catch(() => {});
  }
}

function bindTabSwitching() {
  document.querySelectorAll(".seg-btn").forEach((btn) => {
    btn.addEventListener("click", () => switchTab(btn.dataset.type));
  });
}

function switchTab(type) {
  state.activeTab = type;

  document.querySelectorAll(".seg-btn").forEach((btn) => {
    const isActive = btn.dataset.type === type;
    btn.classList.toggle("active", isActive);
    btn.setAttribute("aria-selected", String(isActive));
  });

  document.querySelectorAll(".tab-panel").forEach((panel) => {
    panel.hidden = panel.dataset.panel !== type;
  });

  document.getElementById("btn-collect").textContent = TAB_BUTTON_LABEL[type] || "收藏";
  setStatus("", "");

  if (type === "text") {
    setTimeout(() => document.getElementById("input-text").focus(), 0);
  } else if (type === "image") {
    setTimeout(() => document.getElementById("input-image-url").focus(), 0);
  } else if (type === "link") {
    setTimeout(() => document.getElementById("input-link-url").focus(), 0);
  }
}

function bindFormHandlers() {
  const imageUrlInput = document.getElementById("input-image-url");
  const imagePreview = document.getElementById("image-preview");
  const imagePreviewImg = document.getElementById("image-preview-img");

  imageUrlInput.addEventListener("input", () => {
    const url = imageUrlInput.value.trim();
    if (!url) {
      imagePreview.hidden = true;
      imagePreviewImg.src = "";
      return;
    }
    imagePreview.hidden = false;
    imagePreviewImg.src = url;
  });

  imagePreviewImg.addEventListener("error", () => {
    imagePreview.hidden = true;
  });

  document.getElementById("btn-use-og").addEventListener("click", async () => {
    const btn = document.getElementById("btn-use-og");
    btn.disabled = true;
    btn.textContent = "读取中...";
    try {
      const og = await readCurrentPageOgImage();
      if (og) {
        imageUrlInput.value = og;
        imageUrlInput.dispatchEvent(new Event("input"));
        setStatus("已填入当前页 og:image", "success");
      } else {
        setStatus("当前页未提供 og:image", "error");
      }
    } catch (_e) {
      setStatus("读取失败", "error");
    }
    btn.disabled = false;
    btn.textContent = "使用当前页 og:image";
  });

  const linkUrlInput = document.getElementById("input-link-url");
  linkUrlInput.addEventListener("input", debounce(handleLinkInput, 500));
}

async function readCurrentPageOgImage() {
  if (state.ogImageForCurrentPage) return state.ogImageForCurrentPage;
  if (!state.currentTab?.id) return "";
  try {
    const results = await chrome.scripting.executeScript({
      target: { tabId: state.currentTab.id },
      world: "MAIN",
      func: () => {
        const meta = document.querySelector('meta[property="og:image"], meta[name="twitter:image"]');
        if (!meta) return "";
        try {
          return new URL(meta.getAttribute("content") || "", window.location.origin).href;
        } catch (_e) {
          return meta.getAttribute("content") || "";
        }
      },
    });
    state.ogImageForCurrentPage = results[0]?.result || "";
    return state.ogImageForCurrentPage;
  } catch (_e) {
    return "";
  }
}

async function handleLinkInput(e) {
  const url = e.target.value.trim();
  const preview = document.getElementById("link-preview");
  const loading = document.getElementById("link-loading");

  state.linkPreview = null;
  preview.hidden = true;

  if (!url || !/^https?:\/\//i.test(url)) {
    loading.hidden = true;
    return;
  }

  const token = ++state.linkFetchToken;
  loading.hidden = false;
  try {
    const res = await sendMessage({ action: "fetchUrlMeta", url });
    if (token !== state.linkFetchToken) return;
    state.linkPreview = res.meta || null;
    renderLinkPreview(res.meta);
  } catch (_e) {
    // ignore
  } finally {
    if (token === state.linkFetchToken) loading.hidden = true;
  }
}

function renderLinkPreview(meta) {
  if (!meta) return;
  document.getElementById("link-preview-favicon").src = meta.favicon || "";
  document.getElementById("link-preview-title").textContent = meta.title || "";
  document.getElementById("link-preview-desc").textContent = meta.description || "";
  document.getElementById("link-preview").hidden = false;
}

async function handleCollectClick() {
  const btn = document.getElementById("btn-collect");
  btn.disabled = true;
  const originalLabel = TAB_BUTTON_LABEL[state.activeTab];
  btn.textContent = "收藏中...";
  setStatus("", "");

  const tags = document.getElementById("input-tags").value;
  const folder = document.getElementById("input-folder").value || "inbox";

  try {
    const result = await dispatchCollect(state.activeTab, tags, folder);

    if (result?.duplicate) {
      setStatus("此项已收藏过", "error");
    } else {
      setStatus("收藏成功！", "success");
      resetActivePanel();
      await loadRecentItems();
    }
  } catch (e) {
    setStatus(e.message || "收藏失败", "error");
  }

  btn.disabled = false;
  btn.textContent = originalLabel;
}

async function dispatchCollect(type, tags, folder) {
  switch (type) {
    case "page": {
      const tab = state.currentTab;
      if (!tab) throw new Error("没有可收藏的页面");
      return await sendMessage({
        action: "collectCurrentPage",
        tab: { id: tab.id, title: tab.title, url: tab.url },
        tags,
        folder,
      });
    }
    case "text": {
      const text = document.getElementById("input-text").value;
      const title = document.getElementById("input-text-title").value;
      return await sendMessage({
        action: "collectTextManual",
        payload: {
          text,
          title,
          sourceUrl: state.currentTab?.url || "",
          tags,
          folder,
        },
      });
    }
    case "image": {
      const imageUrl = document.getElementById("input-image-url").value;
      const title = document.getElementById("input-image-title").value;
      return await sendMessage({
        action: "collectImageManual",
        payload: {
          imageUrl,
          title,
          sourceUrl: state.currentTab?.url || "",
          tags,
          folder,
        },
      });
    }
    case "link": {
      const url = document.getElementById("input-link-url").value;
      return await sendMessage({
        action: "collectByUrl",
        payload: { url, tags, folder },
      });
    }
    default:
      throw new Error("未知收藏类型");
  }
}

function resetActivePanel() {
  switch (state.activeTab) {
    case "text":
      document.getElementById("input-text").value = "";
      document.getElementById("input-text-title").value = "";
      break;
    case "image":
      document.getElementById("input-image-url").value = "";
      document.getElementById("input-image-title").value = "";
      document.getElementById("image-preview").hidden = true;
      document.getElementById("image-preview-img").src = "";
      break;
    case "link":
      document.getElementById("input-link-url").value = "";
      document.getElementById("link-preview").hidden = true;
      document.getElementById("link-loading").hidden = true;
      state.linkPreview = null;
      break;
    default:
      break;
  }
  document.getElementById("input-tags").value = "";
}

function setStatus(text, kind) {
  const el = document.getElementById("collect-status");
  el.textContent = text;
  el.className = "status-msg" + (kind ? " " + kind : "");
}

async function loadRecentItems() {
  try {
    const result = await sendMessage({ action: "getItems" });
    const items = (result.items || []).slice(0, 10);
    const list = document.getElementById("recent-list");
    const empty = document.getElementById("empty-recent");

    if (!items.length) {
      list.innerHTML = "";
      empty.hidden = false;
      return;
    }

    empty.hidden = true;
    list.innerHTML = items
      .map(
        (item) => `
      <div class="recent-item" data-id="${item.id}" ${item.url ? `data-url="${escapeAttr(item.url)}"` : ""}>
        <div class="type-icon">${TYPE_ICONS[item.type] || "📄"}</div>
        <div class="item-info">
          <div class="item-title">${escapeHtml(item.title || "Untitled")}</div>
          <div class="item-meta">${escapeHtml((item.content || "").slice(0, 80))}</div>
        </div>
        <div class="item-tags">
          ${(item.tags || []).slice(0, 3).map((t) => `<span class="tag-chip">${escapeHtml(t)}</span>`).join("")}
        </div>
      </div>
    `
      )
      .join("");

    list.querySelectorAll(".recent-item[data-url]").forEach((el) => {
      el.addEventListener("click", () => {
        chrome.tabs.create({ url: el.dataset.url });
      });
      el.style.cursor = "pointer";
    });
  } catch (_e) {
    // ignore
  }
}

function debounce(fn, ms) {
  let timer = null;
  return function (...args) {
    if (timer) clearTimeout(timer);
    timer = setTimeout(() => fn.apply(this, args), ms);
  };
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
