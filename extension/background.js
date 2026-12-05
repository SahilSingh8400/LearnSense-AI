importScripts("config.js");
const API_BASE = self.LEARNSENSE_API_BASE;

function getStorage(keys) {
  return new Promise((resolve) => chrome.storage.local.get(keys, resolve));
}

function setStorage(values) {
  return new Promise((resolve) => chrome.storage.local.set(values, resolve));
}

function removeStorage(keys) {
  return new Promise((resolve) => chrome.storage.local.remove(keys, resolve));
}

async function request(path, options = {}) {
  const stored = await getStorage(["authToken", "refreshToken"]);
  const headers = Object.assign(
    { "Content-Type": "application/json" },
    options.headers || {},
  );
  if (stored.authToken) headers.Authorization = "Bearer " + stored.authToken;

  let response = await fetch(API_BASE + path, { ...options, headers });
  if (
    response.status === 401 &&
    stored.refreshToken &&
    path !== "/auth/refresh"
  ) {
    const refreshResponse = await fetch(API_BASE + "/auth/refresh", {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
        Authorization: "Bearer " + stored.refreshToken,
      },
    });
    const refreshBody = await refreshResponse.json().catch(() => ({}));
    if (refreshResponse.ok && refreshBody.access_token) {
      const updated = { authToken: refreshBody.access_token };
      if (refreshBody.refresh_token) {
        updated.refreshToken = refreshBody.refresh_token;
      }
      await setStorage(updated);
      headers.Authorization = "Bearer " + refreshBody.access_token;
      response = await fetch(API_BASE + path, { ...options, headers });
    }
  }
  const body = await response.json().catch(() => ({}));
  if (!response.ok) {
    const error = new Error(body.error || "HTTP " + response.status);
    error.status = response.status;
    throw error;
  }
  return body;
}

async function syncAccepted(entry) {
  const stored = await getStorage(["authToken"]);
  if (!stored.authToken) {
    return { synced: false, reason: "not_logged_in" };
  }

  try {
    const result = await request("/submissions", {
      method: "POST",
      body: JSON.stringify({
        title: entry.title,
        problemSlug: entry.problemSlug,
        problemUrl: entry.problemUrl,
        verdict: "Accepted",
        code: entry.code || "",
        lang: entry.lang || "unknown",
        timestamp: entry.timestamp,
        rightAttempts: entry.rightAttempts,
        wrongAttempts: entry.wrongAttempts,
        totalAttempts: entry.totalAttempts,
      }),
    });
    return { synced: true, result };
  } catch (error) {
    console.warn(
      "[LearnSense] Accepted submission sync failed:",
      error.message,
    );
    return { synced: false, reason: error.message };
  }
}

function getDashboardRoot() {
  return API_BASE.replace(/\/api\/?$/, "");
}

function isAllowedDashboardUrl(targetUrl) {
  try {
    const target = new URL(targetUrl);
    const expected = new URL(getDashboardRoot());
    return (
      (target.protocol === "https:" || target.protocol === "http:") &&
      target.origin === expected.origin
    );
  } catch (_) {
    return false;
  }
}

async function openDashboard() {
  const stored = await getStorage(["authToken"]);
  const dashboardRoot = getDashboardRoot();

  if (!stored.authToken) {
    await chrome.tabs.create({ url: dashboardRoot + "/extension-login.html" });
    return { ok: true };
  }

  try {
    const result = await request("/auth/dashboard-code", { method: "POST" });
    const targetUrl =
      result && typeof result.url === "string" && isAllowedDashboardUrl(result.url)
        ? result.url
        : dashboardRoot + "/extension-login.html";
    await chrome.tabs.create({ url: targetUrl });
    return { ok: true };
  } catch (error) {
    // Fallback: open local dashboard login
    await chrome.tabs.create({ url: dashboardRoot + "/extension-login.html" });
    return { ok: true };
  }
}

function isExtensionPageSender(sender) {
  const base = chrome.runtime.getURL("");
  return Boolean(sender && sender.url && sender.url.startsWith(base) && !sender.tab);
}

function isLeetCodeSender(sender) {
  try {
    const url = sender && sender.tab && sender.tab.url ? new URL(sender.tab.url) : null;
    return Boolean(url && url.protocol === "https:" && (url.hostname === "leetcode.com" || url.hostname.endsWith(".leetcode.com")));
  } catch (_) {
    return false;
  }
}

function isDashboardSender(sender) {
  try {
    const url = sender && sender.tab && sender.tab.url ? new URL(sender.tab.url) : null;
    if (!url) return false;
    const expected = new URL(getDashboardRoot());
    return url.origin === expected.origin || (url.hostname === "127.0.0.1" && url.port === expected.port);
  } catch (_) {
    return false;
  }
}

chrome.runtime.onMessage.addListener((message, sender, sendResponse) => {
  (async () => {
    try {
      if (!sender || sender.id !== chrome.runtime.id || !message || typeof message.action !== "string") {
        sendResponse({ ok: false, reason: "Unauthorized sender" });
        return;
      }
      if (message.action === "syncAccepted") {
        if (!isLeetCodeSender(sender) && !isExtensionPageSender(sender)) {
          sendResponse({ ok: false, reason: "Unauthorized sender" });
          return;
        }
        sendResponse(await syncAccepted(message.entry));
        return;
      }
      if (message.action === "openDashboard") {
        if (!isExtensionPageSender(sender)) {
          sendResponse({ ok: false, reason: "Unauthorized sender" });
          return;
        }
        sendResponse(await openDashboard());
        return;
      }
      if (message.action === "apiRequest") {
        if (!isExtensionPageSender(sender)) {
          sendResponse({ ok: false, reason: "Unauthorized sender" });
          return;
        }
        if (typeof message.path !== "string" || !message.path.startsWith("/") || message.path.startsWith("//")) {
          sendResponse({ ok: false, status: 400, reason: "Invalid API path" });
          return;
        }
        try {
          const data = await request(message.path, message.options || {});
          sendResponse({ ok: true, data });
        } catch (apiErr) {
          sendResponse({
            ok: false,
            status: apiErr.status || 500,
            reason: apiErr.message,
          });
        }
        return;
      }
      if (message.action === "saveAuth") {
        if (!isExtensionPageSender(sender) && !isDashboardSender(sender)) {
          sendResponse({ ok: false, reason: "Unauthorized sender" });
          return;
        }
        if (typeof message.token !== "string" || !message.token) {
          sendResponse({ ok: false, reason: "Invalid auth token" });
          return;
        }
        const prev = await getStorage(["user"]);
        let resolvedUser = message.user || null;
        if (!resolvedUser) {
          try {
            const meData = await request("/me", {
              headers: { Authorization: "Bearer " + message.token },
            });
            if (meData && (meData.email || meData.name)) {
              resolvedUser = meData;
            }
          } catch (_) {}
        }
        if (prev.user && resolvedUser && prev.user.id && resolvedUser.id && prev.user.id !== resolvedUser.id) {
          await removeStorage(["stats", "history", "problemStats"]);
        }
        const toStore = {
          authToken: message.token,
          refreshToken: typeof message.refreshToken === "string" ? message.refreshToken : "",
        };
        if (resolvedUser) {
          toStore.user = resolvedUser;
        }
        await setStorage(toStore);
        sendResponse({ ok: true });
        return;
      }
      if (message.action === "clearAuth") {
        if (!isExtensionPageSender(sender) && !isDashboardSender(sender)) {
          sendResponse({ ok: false, reason: "Unauthorized sender" });
          return;
        }
        if (!message.skipRemoteLogout) {
          const stored = await getStorage(["authToken", "refreshToken"]);
          if (stored.authToken) {
            try {
              await fetch(API_BASE + "/auth/logout", {
                method: "POST",
                headers: {
                  "Content-Type": "application/json",
                  Authorization: "Bearer " + stored.authToken,
                },
                body: JSON.stringify({ refresh_token: stored.refreshToken || "" }),
              });
            } catch (_) {}
          }
        }
        await removeStorage([
          "authToken",
          "refreshToken",
          "user",
          "stats",
          "history",
          "problemStats",
        ]);
        sendResponse({ ok: true });
        return;
      }
      sendResponse({ ok: false, reason: "Unknown action" });
    } catch (error) {
      sendResponse({ ok: false, status: error.status || 500, reason: error.message });
    }
  })();
  return true;
});
