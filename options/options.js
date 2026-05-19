"use strict";

let currentSettings = {};
let currentUser = null;

document.addEventListener("DOMContentLoaded", async () => {
  await loadCurrentSettings();
  setupEventListeners();
});

async function loadCurrentSettings() {
  const result = await sendMessage({ action: "getSettings" });
  currentSettings = result.settings;

  if (currentSettings.token) {
    document.getElementById("token").value = currentSettings.token;
  }

  document.getElementById("auto-sync").checked = currentSettings.autoSync !== false;

  if (currentSettings.token && currentSettings.owner && currentSettings.repo) {
    await verifyAndShowConnected();
  }
}

function setupEventListeners() {
  document.getElementById("btn-verify").addEventListener("click", handleVerify);

  document.getElementById("repo-select").addEventListener("change", async (e) => {
    const fullName = e.target.value;
    if (!fullName) return;

    const [owner, repo] = fullName.split("/");
    currentSettings.owner = owner;
    currentSettings.repo = repo;
    await sendMessage({ action: "saveSettings", settings: currentSettings });
    showConnectionStatus(owner, repo);
  });

  document.getElementById("btn-refresh-repos").addEventListener("click", loadRepos);

  document.getElementById("btn-create-repo").addEventListener("click", handleCreateRepo);

  document.getElementById("auto-sync").addEventListener("change", async (e) => {
    currentSettings.autoSync = e.target.checked;
    await sendMessage({ action: "saveSettings", settings: currentSettings });
  });

  document.getElementById("btn-export").addEventListener("click", handleExport);
  document.getElementById("btn-import").addEventListener("click", () => {
    document.getElementById("import-file").click();
  });
  document.getElementById("import-file").addEventListener("change", handleImport);
  document.getElementById("btn-clear").addEventListener("click", handleClear);
}

async function handleVerify() {
  const tokenInput = document.getElementById("token");
  const status = document.getElementById("verify-status");
  const btn = document.getElementById("btn-verify");

  const token = tokenInput.value.trim();
  if (!token) {
    status.textContent = "请输入 Token";
    status.className = "status-msg error";
    return;
  }

  btn.disabled = true;
  btn.textContent = "验证中...";
  status.textContent = "";

  try {
    const result = await sendMessage({ action: "verifyToken", token });
    currentUser = result.user;
    currentSettings.token = token;
    currentSettings.username = result.user.login;
    await sendMessage({ action: "saveSettings", settings: currentSettings });

    status.textContent = `验证成功：${result.user.login}`;
    status.className = "status-msg success";

    document.getElementById("repo-section").hidden = false;
    await loadRepos();
  } catch (e) {
    status.textContent = e.message || "验证失败";
    status.className = "status-msg error";
    currentUser = null;
  }

  btn.disabled = false;
  btn.textContent = "验证";
}

async function loadRepos() {
  const select = document.getElementById("repo-select");
  const btn = document.getElementById("btn-refresh-repos");

  btn.disabled = true;
  select.innerHTML = '<option value="">加载中...</option>';

  try {
    const result = await sendMessage({ action: "listRepos", token: currentSettings.token });
    const repos = result.repos || [];

    select.innerHTML = '<option value="">-- 选择仓库 --</option>';
    for (const repo of repos) {
      const option = document.createElement("option");
      option.value = repo.full_name;
      option.textContent = `${repo.full_name}${repo.private ? " (私有)" : ""}`;
      if (repo.full_name === `${currentSettings.owner}/${currentSettings.repo}`) {
        option.selected = true;
      }
      select.appendChild(option);
    }
  } catch (e) {
    select.innerHTML = '<option value="">加载失败</option>';
  }

  btn.disabled = false;
}

async function handleCreateRepo() {
  const nameInput = document.getElementById("new-repo-name");
  const isPrivate = document.getElementById("repo-private").checked;
  const name = nameInput.value.trim();

  if (!name) {
    alert("请输入仓库名");
    return;
  }

  try {
    await sendMessage({
      action: "createRepo",
      token: currentSettings.token,
      name,
      isPrivate,
    });

    currentSettings.owner = currentSettings.username;
    currentSettings.repo = name;
    await sendMessage({ action: "saveSettings", settings: currentSettings });

    await loadRepos();
    showConnectionStatus(currentSettings.owner, currentSettings.repo);
    nameInput.value = "";
  } catch (e) {
    alert(`创建失败：${e.message}`);
  }
}

async function verifyAndShowConnected() {
  try {
    if (!currentUser && currentSettings.token) {
      const result = await sendMessage({ action: "verifyToken", token: currentSettings.token });
      currentUser = result.user;
    }

    document.getElementById("repo-section").hidden = false;
    showConnectionStatus(currentSettings.owner, currentSettings.repo);
  } catch (_e) {
    // Token may be invalid
  }
}

function showConnectionStatus(owner, repo) {
  const container = document.getElementById("connection-status");
  const text = document.getElementById("connection-text");
  container.hidden = false;
  text.textContent = `已连接：${owner}/${repo}`;
}

async function handleExport() {
  try {
    const result = await sendMessage({ action: "getItems" });
    const items = result.items || [];
    const blob = new Blob([JSON.stringify(items, null, 2)], { type: "application/json" });
    const url = URL.createObjectURL(blob);
    const a = document.createElement("a");
    a.href = url;
    a.download = `web-collector-export-${new Date().toISOString().slice(0, 10)}.json`;
    a.click();
    URL.revokeObjectURL(url);
  } catch (e) {
    alert(`导出失败：${e.message}`);
  }
}

async function handleImport(e) {
  const file = e.target.files[0];
  if (!file) return;

  try {
    const text = await file.text();
    const items = JSON.parse(text);

    if (!Array.isArray(items)) {
      throw new Error("文件格式错误：应为数组");
    }

    const existingResult = await sendMessage({ action: "getItems" });
    const existing = existingResult.items || [];
    const existingIds = new Set(existing.map((i) => i.id));

    let imported = 0;
    for (const item of items) {
      if (!item.id || !item.type) continue;
      if (existingIds.has(item.id)) continue;

      existing.unshift(item);
      imported++;
    }

    await sendMessage({ action: "saveSettings", settings: currentSettings });
    alert(`导入完成：${imported} 条新收藏`);
  } catch (err) {
    alert(`导入失败：${err.message}`);
  }

  e.target.value = "";
}

async function handleClear() {
  if (!confirm("确定要清空所有本地收藏数据吗？此操作不可撤销。")) return;

  await chrome.storage.local.remove("collector_items");
  alert("本地数据已清空");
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
