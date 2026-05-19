"use strict";

const TYPE_ICONS = {
  page: "📄",
  text: "📝",
  image: "🖼",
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
    const windows = await chrome.windows.getCurrent();
    await sendMessage({ action: "openSidePanel", windowId: windows.id });
  });

  document.getElementById("btn-sync").addEventListener("click", async () => {
    const btn = document.getElementById("btn-sync");
    btn.textContent = "同步中...";
    btn.disabled = true;
    try {
      await sendMessage({ action: "syncNow" });
      await loadRecentItems();
    } catch (e) {
      // ignore
    }
    btn.textContent = "⟳ 同步";
    btn.disabled = false;
  });

  await loadRecentItems();
});

async function initCollectSection() {
  const [tab] = await chrome.tabs.query({ active: true, currentWindow: true });
  if (!tab) return;

  document.getElementById("page-title").textContent = tab.title || "Untitled";
  document.getElementById("page-url").textContent = tab.url || "";
  document.getElementById("page-favicon").src = tab.favIconUrl || "";

  document.getElementById("btn-collect").addEventListener("click", async () => {
    const btn = document.getElementById("btn-collect");
    const status = document.getElementById("collect-status");

    btn.disabled = true;
    btn.textContent = "收藏中...";
    status.textContent = "";
    status.className = "status-msg";

    const tags = document.getElementById("input-tags").value;
    const folder = document.getElementById("input-folder").value || "inbox";

    try {
      const result = await sendMessage({
        action: "collectCurrentPage",
        tab: { id: tab.id, title: tab.title, url: tab.url },
        tags,
        folder,
      });

      if (result.duplicate) {
        status.textContent = "此页面已收藏过";
        status.className = "status-msg error";
      } else {
        status.textContent = "收藏成功！";
        status.className = "status-msg success";
        await loadRecentItems();
      }
    } catch (e) {
      status.textContent = e.message || "收藏失败";
      status.className = "status-msg error";
    }

    btn.disabled = false;
    btn.textContent = "收藏此页面";
  });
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
          <div class="item-meta">${escapeHtml(item.content.slice(0, 80))}</div>
        </div>
        <div class="item-tags">
          ${item.tags.slice(0, 3).map((t) => `<span class="tag-chip">${escapeHtml(t)}</span>`).join("")}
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
  } catch (e) {
    // ignore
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
