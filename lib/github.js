"use strict";

const GITHUB_API = "https://api.github.com";
const INDEX_FILE = "collector-index.json";

async function githubFetch(token, path, options = {}) {
  const url = path.startsWith("http") ? path : `${GITHUB_API}${path}`;
  const response = await fetch(url, {
    ...options,
    headers: {
      Authorization: `Bearer ${token}`,
      Accept: "application/vnd.github.v3+json",
      "Content-Type": "application/json",
      ...(options.headers || {}),
    },
  });

  if (!response.ok) {
    const body = await response.json().catch(() => ({}));
    const message = body.message || `GitHub API error: ${response.status}`;
    const error = new Error(message);
    error.status = response.status;
    throw error;
  }

  return response.json();
}

async function verifyToken(token) {
  const user = await githubFetch(token, "/user");
  return { id: user.id, login: user.login, avatar_url: user.avatar_url };
}

async function listRepos(token) {
  const repos = [];
  let page = 1;

  while (true) {
    const batch = await githubFetch(token, `/user/repos?per_page=100&page=${page}&sort=updated`);
    if (!batch.length) break;
    repos.push(...batch);
    if (batch.length < 100) break;
    page++;
  }

  return repos.map((r) => ({
    id: r.id,
    name: r.name,
    full_name: r.full_name,
    private: r.private,
    default_branch: r.default_branch,
  }));
}

async function createRepo(token, name, isPrivate) {
  return githubFetch(token, "/user/repos", {
    method: "POST",
    body: JSON.stringify({ name, private: isPrivate, auto_init: true }),
  });
}

async function readIndex(token, owner, repo) {
  try {
    const data = await githubFetch(token, `/repos/${owner}/${repo}/contents/${INDEX_FILE}`);
    const content = atob(data.content);
    return { items: JSON.parse(content), sha: data.sha };
  } catch (error) {
    if (error.status === 404) {
      return { items: [], sha: null };
    }
    throw error;
  }
}

async function writeIndex(token, owner, repo, items, sha, message) {
  const body = {
    message: message || "Update collector index",
    content: btoa(unescape(encodeURIComponent(JSON.stringify(items, null, 2)))),
  };

  if (sha) {
    body.sha = sha;
  }

  const result = await githubFetch(token, `/repos/${owner}/${repo}/contents/${INDEX_FILE}`, {
    method: "PUT",
    body: JSON.stringify(body),
  });

  return { sha: result.content.sha };
}
