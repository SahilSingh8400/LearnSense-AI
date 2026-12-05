// LearnSense AI - Dashboard SSO Bridge
// Synchronizes authentication between Web Dashboard and Chrome Extension
(function () {
  "use strict";

  function isLearnSenseDashboardPage() {
    var title = document.title || "";
    if (title.indexOf("LearnSense") === -1) return false;
    return Boolean(document.getElementById("app") || document.getElementById("auth-form"));
  }

  if (!isLearnSenseDashboardPage()) return;

  function syncAuthToExtension() {
    try {
      var token = localStorage.getItem("learnsense_access_token");
      var refreshToken = localStorage.getItem("learnsense_refresh_token") || "";
      if (token && chrome && chrome.runtime && chrome.runtime.sendMessage) {
        chrome.runtime.sendMessage({
          action: "saveAuth",
          token: token,
          refreshToken: refreshToken,
        });
      }
    } catch (e) {
      // Storage access or extension context invalidated
    }
  }

  function clearAuthFromExtension() {
    try {
      if (chrome && chrome.runtime && chrome.runtime.sendMessage) {
        chrome.runtime.sendMessage({ action: "clearAuth", skipRemoteLogout: true });
      }
    } catch (e) {
      // Storage access or extension context invalidated
    }
  }

  // Sync on page load if logged in
  if (localStorage.getItem("learnsense_access_token")) {
    syncAuthToExtension();
  }

  // Listen for storage events (e.g. login/logout in dashboard)
  window.addEventListener("storage", function (e) {
    if (e.key === "learnsense_access_token") {
      if (e.newValue) {
        syncAuthToExtension();
      } else {
        clearAuthFromExtension();
      }
    }
  });

  // Listen for custom dispatch from dashboard app.js
  window.addEventListener("message", function (event) {
    if (event.source !== window || !event.data) return;
    if (event.data.type === "LEARNSENSE_DASHBOARD_AUTH") {
      syncAuthToExtension();
    } else if (event.data.type === "LEARNSENSE_DASHBOARD_LOGOUT") {
      clearAuthFromExtension();
    }
  });
})();
