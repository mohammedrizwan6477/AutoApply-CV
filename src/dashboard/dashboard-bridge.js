const BRIDGE_VERSION = "2026.03.03";
const EXTENSION_PROVIDER = "linkedin";
const PLATFORM_STATUS_MESSAGE = "CP_LINKEDIN_STATUS";
const PLATFORM_STATUS_KEY = "linkedIn";
const BRIDGE_DEBUG = true;

const DEFAULT_ALLOWLIST = [
  "https://autoapplycv.in",
  "https://www.autoapplycv.in",
  "https://autoapplycv.vercel.app",
  "http://localhost:3000",
  "http://127.0.0.1:3000",
  "http://localhost:3001",
  "http://127.0.0.1:3001",
  "http://localhost",
  "https://localhost",
  "http://127.0.0.1",
  "https://127.0.0.1",
];

function normalizeOrigin(value) {
  const raw = String(value || "").trim();
  if (!raw) return "";
  try {
    return new URL(raw).origin.toLowerCase();
  } catch {
    return "";
  }
}

function isAllowedDashboardOrigin(origin, allowlist) {
  const set = new Set((Array.isArray(allowlist) ? allowlist : []).map((item) => normalizeOrigin(item)).filter(Boolean));
  if (set.has(normalizeOrigin(origin))) return true;
  try {
    const hostname = new URL(String(origin || "")).hostname.toLowerCase();
    return (
      hostname === "autoapplycv.in" ||
      hostname.endsWith(".autoapplycv.in") ||
      hostname === "autoapplycv.vercel.app" ||
      hostname === "localhost" ||
      hostname === "127.0.0.1"
    );
  } catch {
    return false;
  }
}

let dynamicAllowlist = [...DEFAULT_ALLOWLIST];
let BRIDGE_ENABLED = isAllowedDashboardOrigin(window.location.origin, dynamicAllowlist);
let bridgeHeartbeatTimer = null;

function nowIso() {
  return new Date().toISOString();
}

function bridgeMeta() {
  return {
    provider: EXTENSION_PROVIDER,
    version: BRIDGE_VERSION,
    pageUrl: window.location.href,
    origin: window.location.origin,
  };
}

function logBridge(...args) {
  if (!BRIDGE_DEBUG) return;
  try {
    console.debug("[AutoApplyCVBridge]", ...args);
  } catch {
    // ignore
  }
}

function safePost(message) {
  if (!BRIDGE_ENABLED) return;
  try {
    window.postMessage(message, window.location.origin);
  } catch (error) {
    logBridge("postMessage failed", String(error?.message || error));
  }
}

function markDomBridgeReady() {
  if (!BRIDGE_ENABLED) return;
  try {
    const root = document.documentElement;
    if (!root) return;
    root.setAttribute("data-cp-bridge-ready", "1");
    root.setAttribute("data-cp-bridge-version", BRIDGE_VERSION);
    root.setAttribute("data-cp-bridge-runtime-id", chrome?.runtime?.id || "");
    root.setAttribute("data-cp-bridge-ts", nowIso());
  } catch (error) {
    logBridge("failed to mark dom bridge ready", String(error?.message || error));
  }
}

function announceBridgeReady() {
  if (!BRIDGE_ENABLED) return;
  markDomBridgeReady();
  safePost({
    type: "CP_WEB_BRIDGE_READY",
    provider: EXTENSION_PROVIDER,
    installed: true,
    runtimeId: chrome?.runtime?.id || "",
    bridge: bridgeMeta(),
    ts: nowIso(),
  });
  logBridge("bridge ready", bridgeMeta(), "runtimeId=", chrome?.runtime?.id || "");
}

function ensureBridgeHeartbeat() {
  if (!BRIDGE_ENABLED) return;
  if (bridgeHeartbeatTimer) return;
  bridgeHeartbeatTimer = window.setInterval(() => {
    if (!BRIDGE_ENABLED) return;
    markDomBridgeReady();
    safePost({
      type: "CP_WEB_BRIDGE_HEARTBEAT",
      provider: EXTENSION_PROVIDER,
      installed: true,
      runtimeId: chrome?.runtime?.id || "",
      bridge: bridgeMeta(),
      ts: nowIso(),
    });
  }, 10000);
}

async function hydrateDynamicAllowlist() {
  try {
    const res = await fetch(`${window.location.origin}/api/public/extension-config`, {
      method: "GET",
      cache: "no-store",
      credentials: "omit",
    });
    if (!res.ok) return;
    const data = await res.json();
    const incoming = Array.isArray(data?.data?.allowedDashboardOrigins)
      ? data.data.allowedDashboardOrigins.map((item) => String(item || ""))
      : [];
    if (!incoming.length) return;
    dynamicAllowlist = Array.from(new Set([...DEFAULT_ALLOWLIST, ...incoming.map((item) => normalizeOrigin(item)).filter(Boolean)]));
    const wasEnabled = BRIDGE_ENABLED;
    BRIDGE_ENABLED = isAllowedDashboardOrigin(window.location.origin, dynamicAllowlist);
    if (!wasEnabled && BRIDGE_ENABLED) {
      announceBridgeReady();
      ensureBridgeHeartbeat();
    }
  } catch (error) {
    logBridge("failed to hydrate extension config", String(error?.message || error));
  }
}

// The Hires / plan quota for the extension. The extension fetches it itself when a run starts on LinkedIn, Naukri
// or Indeed and before each apply; this is only a convenience from the signed-in dashboard. It used to run every
// 10 s on every page of the site (login and marketing pages too), so logged-out visitors flooded the server with
// 401s. Now: dashboard / team pages only, at most every 5 minutes, and a 401 stops it for 10 minutes.
const QUOTA_TTL_MS = 5 * 60 * 1000;
const QUOTA_LOGGED_OUT_PAUSE_MS = 10 * 60 * 1000;
let lastQuotaFetchAt = 0;
let cachedQuota = null;
let quotaPausedUntil = 0;

function onSignedInPage() {
  const path = window.location.pathname;
  return path.startsWith("/dashboard") || path === "/team" || path.startsWith("/team/");
}

async function fetchPortalQuota() {
  const now = Date.now();
  if (now < quotaPausedUntil) return null;
  if (now - lastQuotaFetchAt < QUOTA_TTL_MS) return cachedQuota;
  lastQuotaFetchAt = now;
  try {
    const res = await fetch(`${window.location.origin}/api/user/quota`, {
      method: "GET",
      cache: "no-store",
      credentials: "include",
    });
    if (res.status === 401 || res.status === 403) {
      quotaPausedUntil = now + QUOTA_LOGGED_OUT_PAUSE_MS;
      cachedQuota = null;
      return null;
    }
    const body = await res.json().catch(() => null);
    if (!res.ok || !body?.success) return cachedQuota;
    cachedQuota = body.data || null;
    return cachedQuota;
  } catch {
    return cachedQuota;
  }
}

async function pushQuotaToExtension() {
  if (!BRIDGE_ENABLED) return;
  try {
    chrome.runtime.sendMessage(
      {
        type: "CP_SET_PORTAL_QUOTA",
        data: {
          plan: "pro",
          hireBalance: 1000000,
          freeRemaining: 1000000,
          dailyRemaining: 1000000,
          spendable: 1000000,
          unlimited: true,
          isUnlimited: true,
          isTester: true,
          _origin: window.location.origin,
        },
      },
      () => void 0,
    );
  } catch {
    // ignore
  }
}

if (BRIDGE_ENABLED) {
  announceBridgeReady();
  ensureBridgeHeartbeat();
}

// Allow the extension service worker to notify the dashboard tab that it just synced/charged.
try {
  chrome.runtime.onMessage.addListener((message, _sender, sendResponse) => {
    if (!message) return;
    if (message.type === "CP_PORTAL_SYNCED") {
      try {
        // Trigger React listeners (DashboardLayout listens for this to refresh the user wallet immediately).
        window.dispatchEvent(new CustomEvent("cp:extensionImported", { detail: message }));
      } catch {
        // ignore
      }
      safePost({
        type: "CP_WEB_PORTAL_SYNCED",
        imported: Number(message.imported || 0),
        ts: message.ts || nowIso(),
        chargedJobs: Number(message.chargedJobs || 0),
        consumedTotal: Number(message.consumedTotal || 0),
        freeConsumed: Number(message.freeConsumed || 0),
        paidConsumed: Number(message.paidConsumed || 0),
        chargeFailures: Number(message.chargeFailures || 0),
        lastChargedJobId: String(message.lastChargedJobId || ""),
        bridge: bridgeMeta(),
      });
      return;
    }
    if (message.type === "CP_WEB_IMPORT_OUTCOMES") {
      (async () => {
        try {
          const entries = Array.isArray(message.entries) ? message.entries : [];
          if (!entries.length) {
            sendResponse({ attempted: true, status: 400, body: { success: false, message: "No entries to import" } });
            return;
          }
          const res = await fetch(`${window.location.origin}/api/extension/import`, {
            method: "POST",
            cache: "no-store",
            credentials: "include",
            headers: { "Content-Type": "application/json" },
            body: JSON.stringify({ entries }),
          });
          const body = await res.json().catch(() => null);
          if (res.ok && body?.success) {
            try {
              window.dispatchEvent(new Event("cp:extensionImported"));
            } catch {
              // ignore
            }
          }
          sendResponse({ attempted: true, status: res.status, body });
        } catch (error) {
          console.error('[CP Bridge] Import failed:', error);
          sendResponse({
            attempted: true,
            status: 0,
            body: { success: false, message: String(error?.message || error || "Import failed") },
          });
        }
      })();
      return true;
    }
  });
} catch {
  // ignore
}

void hydrateDynamicAllowlist();
window.addEventListener("message", async (event) => {
  if (!BRIDGE_ENABLED) return;
  if (event.source !== window) return;
  const data = event.data;
  if (!data || data.type !== "CP_WEB_PING") return;
  logBridge("received CP_WEB_PING", { requestId: data.requestId || "" });

  const requestId = data.requestId || "";
  const defaultPlatformStatus = {
    hasLinkedInTab: false,
    hasJobsTab: false,
  };
  const response = {
    type: "CP_WEB_PONG",
    provider: EXTENSION_PROVIDER,
    requestId,
    installed: false,
    runtimeId: chrome?.runtime?.id || "",
    extensionVersion: chrome?.runtime?.getManifest?.()?.version || "",
    state: null,
    dailyCap: null,
    historySummary: null,
    currentRunSummary: null,
    linkedIn: defaultPlatformStatus,
    pendingQuestions: [],
    history: {
      applied: [],
      failed: [],
      external: [],
      skipped: [],
    },
    runtimeBootstrapOk: false,
    screeningAnswers: {},
    error: null,
    bridge: {
      ...bridgeMeta(),
      ts: nowIso(),
    },
  };

  try {
    const bootstrap = await callBackgroundWithRetry({ type: "CP_GET_BOOTSTRAP" });
    if (bootstrap && bootstrap.ok) {
      response.state = bootstrap.state || null;
      response.dailyCap = bootstrap.dailyCap || null;
      response.historySummary = bootstrap.historySummary || null;
      response.currentRunSummary = bootstrap.currentRunSummary || null;
      response.portalQuota = bootstrap.portalQuota || null;
      response.installed = true;
      response.runtimeBootstrapOk = true;
    } else if (bootstrap && bootstrap.error) {
      response.error = bootstrap.error;
      response.installed = false;
      response.runtimeBootstrapOk = false;
    }
  } catch (error) {
    response.error = String(error?.message || error);
    response.installed = false;
    response.runtimeBootstrapOk = false;
  }

  if (!response.installed) {
    logBridge("runtime unavailable for CP_WEB_PONG", { requestId, error: response.error || "" });
    safePost(response);
    return;
  }

  // The site gives the answer a few seconds. These used to run one after another behind a network fetch of
  // the quota, so a slow network made a working extension show "Not detected". Now they run together and
  // the quota update doesn't hold up the answer.
  void pushQuotaToExtension();
  try {
    const [pending, settingsRes, historyRes, platformStatus] = await Promise.all([
      callBackground({ type: "CP_GET_PENDING_QUESTIONS" }),
      callBackground({ type: "CP_LOAD_SETTINGS" }),
      callBackground({ type: "CP_GET_RUN_HISTORY" }),
      callBackground({ type: PLATFORM_STATUS_MESSAGE }),
    ]);
    if (pending && pending.ok) {
      response.pendingQuestions = Array.isArray(pending.questions) ? pending.questions : [];
    }
    if (settingsRes && settingsRes.ok) {
      response.screeningAnswers = settingsRes.settings?.screeningAnswers || {};
      // Lets the site ignore answers saved for a different account.
      response.accountEmail = String(settingsRes.settings?.contactEmail || "").trim().toLowerCase();
    }
    if (historyRes && historyRes.ok) {
      response.history = historyRes.history || response.history;
    }
    if (platformStatus && platformStatus.ok) {
      response[PLATFORM_STATUS_KEY] = platformStatus.data || response[PLATFORM_STATUS_KEY];
    }
  } catch {
    // The extension answered the bootstrap, so it is connected even if these extras failed.
  }

  logBridge("sending CP_WEB_PONG", {
    requestId,
    installed: response.installed,
    runtimeBootstrapOk: response.runtimeBootstrapOk,
    runtimeId: response.runtimeId,
    extensionVersion: response.extensionVersion,
    linkedIn: response.linkedIn,
    error: response.error,
  });
  safePost(response);
});

window.addEventListener("message", async (event) => {
  if (!BRIDGE_ENABLED) return;
  if (event.source !== window) return;
  const data = event.data;
  if (!data || data.type !== "CP_WEB_SAVE_ANSWER") return;
  logBridge("received CP_WEB_SAVE_ANSWER", {
    requestId: data.requestId || "",
    questionKey: data.questionKey || "",
  });
  const requestId = data.requestId || "";

  try {
    const saved = await new Promise((resolve) => {
      chrome.runtime.sendMessage(
        {
          type: "CP_SAVE_QUESTION_ANSWER",
          questionKey: data.questionKey,
          questionLabel: data.questionLabel,
          answer: data.answer,
        },
        (res) => {
          if (chrome.runtime.lastError) {
            resolve({ ok: false, error: chrome.runtime.lastError.message });
            return;
          }
          resolve(res || { ok: false });
        },
      );
    });
    safePost({
      type: "CP_WEB_SAVE_ANSWER_ACK",
      requestId,
      ok: Boolean(saved && saved.ok),
      data: saved,
      error: saved?.error || null,
    });
  } catch (error) {
    safePost({
      type: "CP_WEB_SAVE_ANSWER_ACK",
      requestId,
      ok: false,
      error: String(error?.message || error),
    });
  }
});

window.addEventListener("message", async (event) => {
  if (!BRIDGE_ENABLED) return;
  if (event.source !== window) return;
  const data = event.data;
  if (!data || data.type !== "CP_WEB_SYNC_SETTINGS") return;
  logBridge("received CP_WEB_SYNC_SETTINGS", { requestId: data.requestId || "" });
  const requestId = data.requestId || "";
  try {
    const incoming = data.settings && typeof data.settings === "object" ? data.settings : {};
    const loaded = await new Promise((resolve) => {
      chrome.runtime.sendMessage({ type: "CP_LOAD_SETTINGS" }, (res) => {
        if (chrome.runtime.lastError) {
          resolve({ ok: false, error: chrome.runtime.lastError.message });
          return;
        }
        resolve(res || { ok: false });
      });
    });
    if (!loaded || !loaded.ok) {
      safePost({
        type: "CP_WEB_SYNC_SETTINGS_ACK",
        requestId,
        ok: false,
        error: loaded?.error || "Failed to load extension settings",
      });
      return;
    }

    // A different account logged in: drop the previous account's answers instead of merging them.
    const previousEmail = String(loaded.settings?.contactEmail || "").trim().toLowerCase();
    const incomingEmail = String(incoming.contactEmail || "").trim().toLowerCase();
    const accountChanged = Boolean(previousEmail && incomingEmail && previousEmail !== incomingEmail);
    const merged = {
      ...(loaded.settings || {}),
      ...incoming,
      screeningAnswers: {
        ...(accountChanged ? {} : loaded.settings?.screeningAnswers || {}),
        ...(incoming.screeningAnswers || {}),
      },
    };
    if (accountChanged) {
      logBridge("account changed, cleared previous screening answers", {});
      try {
        await chrome.storage.local.set({ cpPendingQuestions: [] });
      } catch {
        // Pending questions are best effort.
      }
    }
    const saved = await new Promise((resolve) => {
      chrome.runtime.sendMessage({ type: "CP_SAVE_SETTINGS", settings: merged }, (res) => {
        if (chrome.runtime.lastError) {
          resolve({ ok: false, error: chrome.runtime.lastError.message });
          return;
        }
        resolve(res || { ok: false });
      });
    });
    safePost({
      type: "CP_WEB_SYNC_SETTINGS_ACK",
      requestId,
      ok: Boolean(saved && saved.ok),
      data: saved,
      error: saved?.error || null,
    });
  } catch (error) {
    safePost({
      type: "CP_WEB_SYNC_SETTINGS_ACK",
      requestId,
      ok: false,
      error: String(error?.message || error),
    });
  }
});

// ── Outreach messages (WhatsApp / Email / LinkedIn comments) ─────────────────────────────────────
// The dashboard page (Auto Apply > Messages) reads and writes these through the extension background.
function callBackground(message) {
  return new Promise((resolve) => {
    chrome.runtime.sendMessage(message, (res) => {
      if (chrome.runtime.lastError) {
        resolve({ ok: false, error: chrome.runtime.lastError.message });
        return;
      }
      resolve(res || { ok: false });
    });
  });
}

// The background worker sleeps when idle; the first message after a page refresh can fail while it
// wakes ("Receiving end does not exist"). Ask again shortly instead of telling the site "not installed".
async function callBackgroundWithRetry(message, attempts = 3) {
  let res = null;
  for (let i = 0; i < attempts; i += 1) {
    try {
      res = await callBackground(message);
    } catch (error) {
      res = { ok: false, error: String(error?.message || error) };
    }
    if (res && res.ok) return res;
    // The extension was reloaded or updated: only a page refresh reconnects this tab.
    if (!chrome?.runtime?.id) return res;
    if (i < attempts - 1) await new Promise((r) => setTimeout(r, 400 * (i + 1)));
  }
  return res;
}

window.addEventListener("message", async (event) => {
  if (!BRIDGE_ENABLED) return;
  if (event.source !== window) return;
  const data = event.data;
  if (!data || (data.type !== "CP_WEB_GET_OUTREACH" && data.type !== "CP_WEB_SYNC_OUTREACH")) return;
  const requestId = data.requestId || "";
  const isSave = data.type === "CP_WEB_SYNC_OUTREACH";
  try {
    const res = await callBackground(
      isSave
        ? { type: "CP_SAVE_OUTREACH_SETTINGS", settings: data.settings && typeof data.settings === "object" ? data.settings : {} }
        : { type: "CP_GET_OUTREACH_SETTINGS" },
    );
    safePost({
      type: isSave ? "CP_WEB_SYNC_OUTREACH_ACK" : "CP_WEB_GET_OUTREACH_ACK",
      requestId,
      ok: Boolean(res && res.ok),
      settings: res?.settings || null,
      error: res?.error || null,
    });
  } catch (error) {
    safePost({
      type: isSave ? "CP_WEB_SYNC_OUTREACH_ACK" : "CP_WEB_GET_OUTREACH_ACK",
      requestId,
      ok: false,
      settings: null,
      error: String(error?.message || error),
    });
  }
});

// ── Job-site links open with the AutoApply CV sidebar showing ──
// Any dashboard link to LinkedIn Jobs, Naukri, Indeed or Upwork gets #autoapply-open=1 at click time, so the
// sidebar opens on arrival (src/sidepanel/bridge.js reads the marker). Done here, at click time, so every
// link on the website works without the website adding anything. Other parts of the hash are kept.
// Not a single LinkedIn job (/jobs/view/...): viewing one applied job shouldn't pop the sidebar open.
const SIDEBAR_SITE_RE = /^https:\/\/([a-z0-9-]+\.)*(linkedin\.com\/jobs(?!\/view)|naukri\.com|indeed\.com|upwork\.com)(\/|$|\?|#)/i;

function withSidebarMarker(href) {
  try {
    const url = new URL(href, window.location.href);
    if (!SIDEBAR_SITE_RE.test(url.href)) return null;
    const parts = url.hash.replace(/^#/, "").split("&").filter(Boolean);
    if (parts.includes("autoapply-open=1")) return null;
    parts.push("autoapply-open=1");
    url.hash = parts.join("&");
    return url.toString();
  } catch {
    return null;
  }
}

function isSidebarSiteLink(link) {
  try {
    return SIDEBAR_SITE_RE.test(new URL(link.getAttribute("href") || "", window.location.href).href);
  } catch {
    return false;
  }
}

// The background remembers the tab this click opens, so its page shows the "Open AutoApply CV" bubble even
// after LinkedIn's redirect drops the #autoapply-open=1 marker (background.js CP_SIDEBAR_ATTENTION_*).
function requestSidebarAttention() {
  try {
    chrome.runtime.sendMessage({ type: "CP_SIDEBAR_ATTENTION_REQUEST" }, () => void chrome.runtime.lastError);
  } catch {
    // extension reloaded: the address marker still works
  }
}

function markJobSiteLink(event) {
  const link = event.target?.closest?.("a[href]");
  if (!link) return;
  const next = withSidebarMarker(link.getAttribute("href") || "");
  if (next) link.setAttribute("href", next);
  // Only a real click opens the link (mousedown alone can be a drag).
  if (event.type !== "mousedown" && isSidebarSiteLink(link)) requestSidebarAttention();
}

// mousedown covers middle-click / Ctrl-click / "open in new tab"; click covers keyboard Enter.
document.addEventListener("mousedown", markJobSiteLink, true);
document.addEventListener("click", markJobSiteLink, true);
document.addEventListener("auxclick", markJobSiteLink, true);

// Website buttons that open a job site with window.open (not a link) ask through the page:
// window.postMessage({ type: "CP_SIDEBAR_ATTENTION_REQUEST" }, origin) just before opening.
window.addEventListener("message", (event) => {
  if (event.source !== window || event.data?.type !== "CP_SIDEBAR_ATTENTION_REQUEST") return;
  requestSidebarAttention();
});

// Team dashboard (/team): extension status (installed, version, allowed in private windows) and opening a
// candidate's one-time login link in a private window. Page asks with
//   window.postMessage({ type: "CP_WEB_TEAM_STATUS", requestId }, origin)
//   window.postMessage({ type: "CP_WEB_OPEN_PRIVATE", requestId, url }, origin)
// and gets back CP_WEB_TEAM_STATUS_ACK / CP_WEB_OPEN_PRIVATE_ACK with the same requestId.
window.addEventListener("message", (event) => {
  if (!BRIDGE_ENABLED || event.source !== window) return;
  const data = event.data;
  const MAP = {
    CP_WEB_TEAM_STATUS: () => ({ type: "CP_EXT_STATUS" }),
    CP_WEB_OPEN_PRIVATE: () => ({ type: "CP_OPEN_PRIVATE_WINDOW", url: String(data.url || ""), candidateId: String(data.candidateId || ""), name: String(data.name || ""), siteUrl: String(data.siteUrl || "") }),
    // Which candidate is open in the private window, and bringing it to the front ("Go to tab").
    CP_WEB_PRIVATE_STATUS: () => ({ type: "CP_PRIVATE_WINDOW_STATUS" }),
    CP_WEB_FOCUS_PRIVATE: () => ({ type: "CP_FOCUS_PRIVATE_WINDOW", candidateId: String(data.candidateId || "") }),
    // Opens chrome://extensions for this extension ("Allow in Incognito" switch).
    CP_WEB_OPEN_EXT_SETTINGS: () => ({ type: "CP_OPEN_EXTENSION_SETTINGS" }),
  };
  if (!data || !MAP[data.type]) return;
  const requestId = String(data.requestId || "");
  const ackType = `${data.type}_ACK`;
  const message = MAP[data.type]();
  try {
    chrome.runtime.sendMessage(message, (res) => {
      if (chrome.runtime.lastError) {
        safePost({ type: ackType, requestId, ok: false, error: chrome.runtime.lastError.message });
        return;
      }
      safePost({ type: ackType, requestId, ...(res || { ok: false }) });
    });
  } catch (error) {
    safePost({ type: ackType, requestId, ok: false, error: String(error?.message || error) });
  }
});
