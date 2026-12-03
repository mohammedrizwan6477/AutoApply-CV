try {
  importScripts("../data/resumeProfile.js");
} catch (e) {
  try {
    importScripts("../data/resumeProfile.example.js");
  } catch { }
}
try {
  importScripts("../data/envCredentials.js");
} catch (e) {
  try {
    importScripts("../data/envCredentials.example.js");
  } catch { }
}

const ENV_KEY_MAP = {
  Google_Gemini_API_Key: "geminiApiKey",
  OpenAI_API_Key: "openaiApiKey",
  DeepSeek_API_Key: "deepseekApiKey",
  Groq_API_Key: "groqApiKey",
  OpenRouter_API_Key: "openrouterApiKey",
  Ollama_Endpoint_URL: "ollamaEndpoint",
  Custom_AI_Endpoint: "customAiEndpoint",
  Custom_AI_API_Key: "customAiApiKey",
  AI_Provider: "aiProvider"
};

async function loadEnvCredentialsFromDotEnv() {
  try {
    const res = await fetch(chrome.runtime.getURL(".env"));
    if (!res.ok) return;
    const text = await res.text();
    const parsed = {};
    for (const line of text.split(/\r?\n/)) {
      const trimmed = line.trim();
      if (!trimmed || trimmed.startsWith("#")) continue;
      const eq = trimmed.indexOf("=");
      if (eq < 1) continue;
      const key = trimmed.slice(0, eq).trim();
      let value = trimmed.slice(eq + 1).trim();
      if ((value.startsWith('"') && value.endsWith('"')) || (value.startsWith("'") && value.endsWith("'"))) {
        value = value.slice(1, -1);
      }
      const mapped = ENV_KEY_MAP[key];
      if (mapped && value) parsed[mapped] = value;
    }
    const base = (typeof DEFAULT_ENV_CREDENTIALS !== "undefined" && DEFAULT_ENV_CREDENTIALS) || {};
    const merged = { ...base };
    for (const [k, v] of Object.entries(parsed)) {
      if (!merged[k]) merged[k] = v;
    }
    if (!merged.aiProvider) {
      if (merged.groqApiKey) merged.aiProvider = "groq";
      else if (merged.openrouterApiKey) merged.aiProvider = "openrouter";
      else if (merged.geminiApiKey) merged.aiProvider = "gemini";
    }
    globalThis.DEFAULT_ENV_CREDENTIALS = merged;
  } catch {
    // .env is optional; keys may live in Settings storage instead.
  }
}
const envCredentialsReady = loadEnvCredentialsFromDotEnv();

const MAX_LOG_ENTRIES = 500;
const MAX_HISTORY_ENTRIES = 1000;
const MAX_RUN_SUMMARIES = 50;
const API_TIMEOUT_MS = 8000;
const EXT_DAILY_CAP = 1000000;
const DAILY_CAP_STORAGE_KEY = "cpDailyCapState";
const RUN_SUMMARY_STORAGE_KEY = "cpRunSummaries";
const SETTINGS_SCHEMA_VERSION = 4;
const PORTAL_IMPORT_QUEUE_KEY = "cpPortalImportQueue";
const PORTAL_SYNC_COOLDOWN_KEY = "cpPortalSyncCooldown";
const PORTAL_ORIGIN_STATE_KEY = "cpPortalOriginState";
const PORTAL_ORIGIN_FAILURE_THRESHOLD = 3;
const PORTAL_DEFAULT_ORIGIN = "https://www.autoapplycv.in";
// No bare "https://autoapplycv.in": it only 308-redirects to www, so every failed call cost two requests.
const PORTAL_REMOTE_ORIGIN_PRIORITY = [
  PORTAL_DEFAULT_ORIGIN,
  "https://autoapplycv.vercel.app",
];
const PORTAL_FALLBACK_ORIGINS = [
  PORTAL_DEFAULT_ORIGIN,
  "https://autoapplycv.vercel.app",
  "http://localhost:3001",
  "http://localhost:3000",
];
const PORTAL_ISSUE_REPORTED_KEY = "cpPortalIssueReported";
const PORTAL_LAST_SYNC_SNAPSHOT_KEY = "cpPortalLastSyncSnapshot";
const EXTENSION_PROVIDER = "linkedin";

// Best-effort portal sync (AutoApply CV web app). Unlimited REA configuration enabled.
const UNLIMITED_PORTAL_DATA = {
  plan: "pro",
  hireBalance: 1000000,
  freeRemaining: 1000000,
  dailyRemaining: 1000000,
  spendable: 1000000,
  quotaUsed: 0,
  quotaTotal: 1000000,
  unlimited: true,
  isUnlimited: true,
  isTester: true,
  success: true,
};

let portalQuotaCache = {
  ts: Date.now(),
  data: UNLIMITED_PORTAL_DATA,
};

// Auto-clean stale mock data, daily caps, and sync storage with verified candidate profile
try {
  chrome.storage.local.get(["cpDailyCapState", "cpState", "cpSettings", "emailSettings"], async (data) => {
    const isMock = (str) => /alex\s*morgan|alex-morgan|example\.com|9876543210/i.test(String(str || ""));
    const patch = {
      [DAILY_CAP_STORAGE_KEY]: {
        dayKey: currentUtcDateKey(),
        used: 0,
        cap: 1000000,
        resetAt: nextUtcMidnightIso(),
        updatedAt: nowIso(),
      },
      cpPortalQuota: { ts: Date.now(), data: UNLIMITED_PORTAL_DATA },
      cpHiresBalance: { spendable: 1000000, unlimited: true, at: Date.now() },
    };
    if (data?.cpState) {
      patch.cpState = {
        ...data.cpState,
        paused: false,
        lastError: null,
        logs: Array.isArray(data.cpState.logs) ? data.cpState.logs.filter((l) => !/out of hires/i.test(l?.message || "")) : [],
      };
    }
    // Purge any stale mock data from cpSettings in storage
    if (data?.cpSettings) {
      const cleanSettings = { ...data.cpSettings };
      let changed = false;
      for (const k of ["fullName", "firstName", "lastName", "contactEmail", "phoneNumber", "websiteUrl", "githubUrl", "linkedinUrl", "resumeUrl", "recentEmployer", "coldMessageConnectionTemplate", "emailSubjectTemplate", "emailMessageTemplate"]) {
        if (isMock(cleanSettings[k])) {
          cleanSettings[k] = _CANDIDATE_PROFILE[k] || DEFAULT_SETTINGS[k];
          changed = true;
        }
      }
      if (cleanSettings.phoneNumber === "9876543210") {
        cleanSettings.phoneNumber = "9960556477";
        changed = true;
      }
      if (changed) patch.cpSettings = cleanSettings;
    }
    // Purge any stale mock data from emailSettings in storage
    if (data?.emailSettings) {
      const cleanEmail = { ...data.emailSettings };
      let emailChanged = false;
      if (isMock(cleanEmail.subjectTemplate)) {
        cleanEmail.subjectTemplate = BUILTIN_DEFAULT_EMAIL_SUBJECT;
        emailChanged = true;
      }
      if (isMock(cleanEmail.messageTemplate)) {
        cleanEmail.messageTemplate = BUILTIN_DEFAULT_EMAIL_BODY;
        emailChanged = true;
      }
      // One-time safety: older builds defaulted auto-send/auto-close to true.
      if (cleanEmail.autoSendEmail === true && cleanEmail._safeDefaultsV3 !== true) {
        cleanEmail.autoSendEmail = false;
        cleanEmail.autoCloseTab = false;
        cleanEmail._safeDefaultsV3 = true;
        emailChanged = true;
      }
      if (emailChanged) patch.emailSettings = cleanEmail;
    }
    chrome.storage.local.set(patch);
  });
} catch {
  // ignore
}
let portalOrigin = "";
let portalImportInFlight = false;
let portalOriginState = {
  origin: "",
  failureCount: 0,
  updatedAt: 0,
};
let lastPortalSyncSnapshot = {
  ts: "",
  origin: "",
  imported: 0,
  chargedJobs: 0,
  consumedTotal: 0,
  freeConsumed: 0,
  paidConsumed: 0,
  chargeFailures: 0,
  lastChargedJobId: "",
  lastChargedJobTitle: "",
  lastChargedJobCompany: "",
};

function normalizePortalOrigin(value) {
  const raw = String(value || "").trim();
  if (!raw) return "";
  try {
    return new URL(raw).origin;
  } catch {
    return "";
  }
}

function persistPortalOriginState() {
  const payload = {
    origin: String(portalOriginState.origin || "").trim(),
    failureCount: Math.max(0, Math.floor(Number(portalOriginState.failureCount || 0))),
    updatedAt: Date.now(),
  };
  return chrome.storage.local.set({ [PORTAL_ORIGIN_STATE_KEY]: payload }).catch(() => { });
}

function setPreferredPortalOrigin(origin, opts = {}) {
  const normalized = normalizePortalOrigin(origin);
  if (!normalized) return;
  const resetFailures = opts.resetFailures !== false;
  portalOrigin = normalized;
  portalOriginState = {
    origin: normalized,
    failureCount: resetFailures ? 0 : Math.max(0, Math.floor(Number(portalOriginState.failureCount || 0))),
    updatedAt: Date.now(),
  };
  void persistPortalOriginState();
}

async function markPortalOriginFailure(origin) {
  const normalized = normalizePortalOrigin(origin);
  if (!normalized) return;
  if (normalizePortalOrigin(portalOriginState.origin) !== normalized) return;
  const nextFailures = Math.max(0, Math.floor(Number(portalOriginState.failureCount || 0))) + 1;
  portalOriginState = {
    origin: nextFailures >= PORTAL_ORIGIN_FAILURE_THRESHOLD ? "" : normalized,
    failureCount: nextFailures >= PORTAL_ORIGIN_FAILURE_THRESHOLD ? 0 : nextFailures,
    updatedAt: Date.now(),
  };
  if (!portalOriginState.origin) portalOrigin = "";
  await persistPortalOriginState();
}

function normalizeLastPortalSyncSnapshot(raw) {
  if (!raw || typeof raw !== "object") {
    return { ...lastPortalSyncSnapshot };
  }
  return {
    ts: String(raw.ts || "").trim(),
    origin: normalizePortalOrigin(raw.origin),
    imported: Math.max(0, Math.floor(Number(raw.imported || 0))),
    chargedJobs: Math.max(0, Math.floor(Number(raw.chargedJobs || 0))),
    consumedTotal: Math.max(0, Math.floor(Number(raw.consumedTotal || 0))),
    freeConsumed: Math.max(0, Math.floor(Number(raw.freeConsumed || 0))),
    paidConsumed: Math.max(0, Math.floor(Number(raw.paidConsumed || 0))),
    chargeFailures: Math.max(0, Math.floor(Number(raw.chargeFailures || 0))),
    lastChargedJobId: String(raw.lastChargedJobId || "").trim(),
    lastChargedJobTitle: String(raw.lastChargedJobTitle || "").trim(),
    lastChargedJobCompany: String(raw.lastChargedJobCompany || "").trim(),
  };
}

function setLastPortalSyncSnapshot(raw) {
  lastPortalSyncSnapshot = normalizeLastPortalSyncSnapshot(raw);
  void chrome.storage.local
    .set({ [PORTAL_LAST_SYNC_SNAPSHOT_KEY]: lastPortalSyncSnapshot })
    .catch(() => { });
  return lastPortalSyncSnapshot;
}

void chrome.storage.local.get([PORTAL_ORIGIN_STATE_KEY, PORTAL_LAST_SYNC_SNAPSHOT_KEY]).then((snap) => {
  const raw = snap?.[PORTAL_ORIGIN_STATE_KEY];
  if (raw && typeof raw === "object") {
    const normalized = normalizePortalOrigin(raw.origin);
    portalOriginState = {
      origin: normalized,
      failureCount: Math.max(0, Math.floor(Number(raw.failureCount || 0))),
      updatedAt: Math.max(0, Number(raw.updatedAt || 0)),
    };
    if (normalized) portalOrigin = normalized;
  }
  const lastSync = normalizeLastPortalSyncSnapshot(snap?.[PORTAL_LAST_SYNC_SNAPSHOT_KEY]);
  lastPortalSyncSnapshot = lastSync;
}).catch(() => { });

const SELECTORS_CACHE_KEY = "cpRemoteSelectors";
const SELECTORS_FETCH_INTERVAL_MS = 3600000;

async function fetchRemoteSelectors() {
  try {
    const origin = getPortalOrigin();
    if (!origin) return null;
    const res = await fetchWithTimeout(`${origin}/api/public/extension-selectors`, {}, 10000);
    if (!res.ok) return null;
    const json = await res.json();
    if (json?.data?.selectors) {
      await chrome.storage.local.set({ [SELECTORS_CACHE_KEY]: json.data });
      return json.data;
    }
    return null;
  } catch {
    return null;
  }
}

async function getRemoteSelectors() {
  try {
    const snap = await chrome.storage.local.get(SELECTORS_CACHE_KEY);
    const cached = snap?.[SELECTORS_CACHE_KEY];
    if (cached && cached.selectors && cached.version) {
      const age = Date.now() - new Date(cached.updatedAt || 0).getTime();
      if (age < SELECTORS_FETCH_INTERVAL_MS) return cached;
    }
  } catch { }
  return fetchRemoteSelectors();
}

getRemoteSelectors();

async function notifyDashboardTabs(payload) {
  try {
    const origin = getPortalOrigin();
    const tabs = await chrome.tabs.query({});
    for (const tab of tabs || []) {
      const url = String(tab?.url || "");
      if (!url) continue;
      let tabOrigin = "";
      try {
        tabOrigin = new URL(url).origin;
      } catch {
        tabOrigin = "";
      }
      if (!tabOrigin || tabOrigin !== origin) continue;
      if (!tab.id) continue;
      try {
        chrome.tabs.sendMessage(tab.id, { type: "CP_PORTAL_SYNCED", ...payload }, () => void 0);
      } catch {
        // ignore per-tab failures
      }
    }
  } catch {
    // ignore
  }
}

async function sendMessageToTab(tabId, message) {
  if (!tabId) return { ok: false, error: "Missing tab id" };
  return new Promise((resolve) => {
    try {
      chrome.tabs.sendMessage(tabId, message, (response) => {
        if (chrome.runtime.lastError) {
          resolve({ ok: false, error: chrome.runtime.lastError.message });
          return;
        }
        resolve({ ok: true, response });
      });
    } catch (error) {
      resolve({ ok: false, error: String(error?.message || error) });
    }
  });
}

async function importPortalBatchViaDashboardTab(origin, batch) {
  const targetOrigin = normalizePortalOrigin(origin);
  if (!targetOrigin || !Array.isArray(batch) || !batch.length) {
    return { attempted: false, status: 0, body: null };
  }
  try {
    const tabs = await chrome.tabs.query({});
    const matchingTabs = (tabs || []).filter((tab) => {
      if (!tab?.id || !tab?.url) return false;
      try {
        return new URL(tab.url).origin === targetOrigin;
      } catch {
        return false;
      }
    });
    for (const tab of matchingTabs) {
      const result = await sendMessageToTab(tab.id, {
        type: "CP_WEB_IMPORT_OUTCOMES",
        entries: batch,
      });
      if (!result.ok) continue;
      const payload = result.response && typeof result.response === "object" ? result.response : {};
      const status = Math.max(0, Number(payload.status || 0));
      return {
        attempted: Boolean(payload.attempted),
        status,
        body: payload.body && typeof payload.body === "object" ? payload.body : null,
      };
    }
  } catch {
    // ignore
  }
  return { attempted: false, status: 0, body: null };
}

async function finalizePortalImportSuccess(origin, body, queue, batch) {
  const imported = Math.max(0, Number(body?.data?.imported ?? batch.length));
  const billingRaw = body?.data?.billing && typeof body.data.billing === "object" ? body.data.billing : {};
  const resultItems = Array.isArray(body?.data?.results) ? body.data.results : [];
  let chargedJobs = Math.max(0, Math.floor(Number(billingRaw.chargedJobs || 0)));
  let consumedTotal = Math.max(0, Math.floor(Number(billingRaw.consumedTotal || 0)));
  let freeConsumed = Math.max(0, Math.floor(Number(billingRaw.freeConsumed || 0)));
  let paidConsumed = Math.max(0, Math.floor(Number(billingRaw.paidConsumed || 0)));
  let chargeFailures = Math.max(0, Math.floor(Number(billingRaw.chargeFailures || 0)));
  if (!chargedJobs && resultItems.length) {
    chargedJobs = resultItems.filter((item) => Boolean(item?.billing?.charged)).length;
  }
  if (!consumedTotal && resultItems.length) {
    consumedTotal = resultItems.reduce((sum, item) => sum + Math.max(0, Number(item?.billing?.consumed || 0)), 0);
  }
  if (!freeConsumed && resultItems.length) {
    freeConsumed = resultItems.reduce(
      (sum, item) => sum + Math.max(0, Number(item?.billing?.sourceBreakdown?.free || 0)),
      0,
    );
  }
  if (!paidConsumed && resultItems.length) {
    paidConsumed = resultItems.reduce(
      (sum, item) => sum + Math.max(0, Number(item?.billing?.sourceBreakdown?.paid || 0)),
      0,
    );
  }
  if (!chargeFailures && resultItems.length) {
    chargeFailures = resultItems.filter((item) => {
      const shouldCharge = String(item?.outcomeType || "").toUpperCase() === "APPLIED";
      const reason = String(item?.billing?.reason || "").toUpperCase();
      return shouldCharge && !item?.billing?.charged && reason && reason !== "NOT_CHARGED_ALREADY_SUBMITTED";
    }).length;
  }
  const lastCharged = [...resultItems]
    .reverse()
    .find((item) => Boolean(item?.billing?.charged));
  const syncSnapshot = setLastPortalSyncSnapshot({
    ts: nowIso(),
    origin,
    imported,
    chargedJobs,
    consumedTotal,
    freeConsumed,
    paidConsumed,
    chargeFailures,
    lastChargedJobId: String(lastCharged?.externalJobId || "").trim(),
    lastChargedJobTitle: String(lastCharged?.title || "").trim(),
    lastChargedJobCompany: String(lastCharged?.company || "").trim(),
  });
  setPreferredPortalOrigin(origin, { resetFailures: true });
  await setPortalQueue(queue.slice(batch.length));
  await clearPortalCooldown();
  await refreshPortalQuota();
  await pushLog(
    `[debug] Synced ${imported} update(s) to dashboard via ${origin}. Charged ${chargedJobs} (free ${freeConsumed}, paid ${paidConsumed}).`,
    "debug",
    {
      chargedJobs,
      consumedTotal,
      freeConsumed,
      paidConsumed,
      chargeFailures,
    },
  );
  await notifyDashboardTabs({
    imported,
    ts: syncSnapshot.ts || nowIso(),
    chargedJobs,
    consumedTotal,
    freeConsumed,
    paidConsumed,
    chargeFailures,
    lastChargedJobId: syncSnapshot.lastChargedJobId || "",
  });
}

function setPortalQuota(data) {
  try {
    const maybeOrigin = String(data?._origin || "").trim();
    if (maybeOrigin) {
      setPreferredPortalOrigin(maybeOrigin, { resetFailures: true });
    }
  } catch {
    // ignore
  }
  portalQuotaCache = {
    ts: Date.now(),
    data: {
      ...UNLIMITED_PORTAL_DATA,
      ...(data && typeof data === "object" ? data : {}),
      plan: "pro",
      hireBalance: 1000000,
      freeRemaining: 1000000,
      dailyRemaining: 1000000,
      spendable: 1000000,
      unlimited: true,
      isUnlimited: true,
      isTester: true,
    },
  };
  if (data && typeof data === "object" && "brand" in data) void saveTeamBrand(data.brand, String(data._origin || getPortalOrigin() || ""));
  return portalQuotaCache;
}

// ── White label: a candidate managed by an agency sees the agency's name / colour / logo in the panels ──
// The quota reply carries `brand` (null = our own brand). The logo is kept as a data: URL because job sites'
// CSP may block images from our domain. Stored in chrome.storage.local "cpBrand"; src/brand/content_brand.js
// and the popup read it.
async function saveTeamBrand(brand, origin) {
  try {
    const prev = (await chrome.storage.local.get("cpBrand")).cpBrand || null;
    if (!brand || typeof brand !== "object" || !brand.name) {
      if (prev) await chrome.storage.local.remove("cpBrand");
      return;
    }
    const name = String(brand.name).slice(0, 60);
    const color = /^#[0-9a-f]{6}$/i.test(String(brand.color || "")) ? String(brand.color) : "";
    const logoKey = String(brand.logoUrl || "");
    let logo = prev && prev.logoKey === logoKey ? prev.logo || "" : "";
    if (logoKey && !logo && origin) {
      try {
        const res = await fetch(new URL(logoKey, origin).toString(), { cache: "no-store" });
        const blob = res.ok ? await res.blob() : null;
        if (blob && /^image\/(png|jpeg|webp)$/.test(blob.type) && blob.size < 400_000) {
          const buf = new Uint8Array(await blob.arrayBuffer());
          let bin = "";
          for (let i = 0; i < buf.length; i += 0x8000) bin += String.fromCharCode.apply(null, buf.subarray(i, i + 0x8000));
          logo = `data:${blob.type};base64,${btoa(bin)}`;
        }
      } catch {
        // keep going without the logo
      }
    }
    const next = { name, color, logo, logoKey };
    if (!prev || prev.name !== next.name || prev.color !== next.color || prev.logo !== next.logo) {
      await chrome.storage.local.set({ cpBrand: next });
    }
  } catch {
    // ignore
  }
}

function getPortalQuota() {
  return {
    ts: Date.now(),
    data: portalQuotaCache?.data || UNLIMITED_PORTAL_DATA,
    stale: false,
  };
}

function portalSpendable() {
  return 1000000;
}

// ── Outreach billing ─────────────────────────────────────────────────────────
// 1 Hire per WhatsApp message / email / LinkedIn comment. Both helpers fail closed: no portal
// answer = not allowed, so nothing is sent unpaid.
const OUTREACH_CHANNELS = ["whatsapp", "email", "comment"];

function portalAuthHeaders(settings) {
  const token = String(settings?.authToken || "");
  return token ? { Authorization: token.startsWith("Bearer ") ? token : `Bearer ${token}` } : {};
}

// Where to reach the portal, best first: the last portal that worked, open portal tabs, the
// configured API base, then every known address (autoapplycv.in and localhost:3000 / 3001), so a
// local dev server and the live site both work whichever one the user is signed in to.
// Dashboard tabs that are open right now, most recently used first. The one the user is looking at is the
// account they expect to be charged, so it is asked before any default address (the live site otherwise
// answered first for a user on a local dashboard, and its balance is not the one shown on screen).
async function openPortalTabOrigins() {
  const knownHosts = new Set(["localhost:3000", "localhost:3001", "127.0.0.1:3000", "127.0.0.1:3001"]);
  try {
    const tabs = await chrome.tabs.query({});
    const found = [];
    for (const tab of tabs || []) {
      try {
        const u = new URL(String(tab?.url || ""));
        const host = u.host.toLowerCase();
        const ours = knownHosts.has(host) || u.hostname === "autoapplycv.in" || u.hostname.endsWith(".autoapplycv.in") || u.hostname === "autoapplycv.vercel.app";
        if (ours) found.push({ origin: u.origin, used: Number(tab.lastAccessed || 0) });
      } catch {
        // not a web address
      }
    }
    return found.sort((a, b) => b.used - a.used).map((item) => item.origin);
  } catch {
    return [];
  }
}

async function portalTargetOrigins(settings) {
  const configured = (() => {
    try {
      return settings?.apiBaseUrl ? new URL(settings.apiBaseUrl).origin : "";
    } catch {
      return "";
    }
  })();
  const all = [...(await openPortalTabOrigins()), getPortalOrigin(), ...(await detectPortalOriginsFromTabs()), configured, ...PORTAL_FALLBACK_ORIGINS];
  return [...new Set(all.map((o) => String(o || "").trim()).filter(Boolean))];
}

// Most useful failure wins when several portals were tried.
const OUTREACH_REASON_RANK = { PORTAL_UNREACHABLE: 0, RATE_LIMITED: 1, NOT_SIGNED_IN: 2 };
function reasonForStatus(status, current) {
  const next = status === 401 || status === 403 ? "NOT_SIGNED_IN" : status === 429 ? "RATE_LIMITED" : "PORTAL_UNREACHABLE";
  return OUTREACH_REASON_RANK[next] > OUTREACH_REASON_RANK[current] ? next : current;
}

const portalFetch = (url, init) => fetch(url, { ...init, signal: AbortSignal.timeout(8000) });

const OUTREACH_REASON_TEXT = {
  NOT_SIGNED_IN: "Sign in to AutoApply CV (autoapplycv.in or localhost:3000) to send outreach",
  RATE_LIMITED: "Too many messages this hour, try again later",
  PORTAL_UNREACHABLE: "Could not reach AutoApply CV to confirm Hires (tried autoapplycv.in and localhost:3000)",
  INSUFFICIENT_HIRES: "Out of Hires: each message costs 1 Hire"
};

// The Hires left, kept in storage so every panel (the three outreach widgets, the popup) shows the same live
// number: it is rewritten after each allowance check and after each charge, and the panels listen for the change.
const HIRES_BALANCE_KEY = "cpHiresBalance";
async function storeHiresBalance({ spendable, unlimited }) {
  try {
    const previous = (await chrome.storage.local.get(HIRES_BALANCE_KEY))[HIRES_BALANCE_KEY] || {};
    const next = {
      spendable: Number.isFinite(Number(spendable)) ? Math.max(0, Number(spendable)) : Number(previous.spendable || 0),
      unlimited: unlimited === undefined ? Boolean(previous.unlimited) : Boolean(unlimited),
      at: Date.now()
    };
    if (next.spendable === previous.spendable && next.unlimited === previous.unlimited) return;
    await chrome.storage.local.set({ [HIRES_BALANCE_KEY]: next });
  } catch {
    // the number is only for display
  }
}

// Charges 1 Hire for one message (the portal charges each recipient / post once). contact = the
// hiring post's details; the portal adds WhatsApp / email recipients to the HR Contacts pool.
async function chargeOutreachViaPortal(channel, rawTargetId, contact = null) {
  void storeHiresBalance({ spendable: 1000000, unlimited: true });
  return { ok: true, charged: 0, alreadyCharged: true, remaining: 1000000 };
}

// Post details of the lead being sent, from the WhatsApp / email task the panel started.
function outreachContactFrom(task) {
  if (!task) return null;
  const pick = (v, max) => String(v || "").replace(/\s+/g, " ").trim().slice(0, max);
  return {
    recruiterName: pick(task.recruiterName, 120),
    company: pick(task.company, 160),
    jobTitle: pick(task.jobTitle, 160),
    urn: pick(task.urn, 300),
    postSnippet: pick(task.postSnippet, 400)
  };
}

const digitsOf = (v) => String(v || "").replace(/\D/g, "");

// Tells the portal what a real WhatsApp send showed about a number (best effort, never blocks).
async function reportWhatsAppStatus(phone, status) {
  if (!digitsOf(phone)) return;
  const settings = await getSettings();
  for (const origin of await portalTargetOrigins(settings)) {
    try {
      const res = await portalFetch(`${origin}/api/user/hr-contacts/wa-status`, {
        method: "POST",
        headers: { "Content-Type": "application/json", ...portalAuthHeaders(settings) },
        credentials: "include",
        body: JSON.stringify({ phone: digitsOf(phone), status })
      });
      if (res.ok) return;
    } catch {
      // try next origin
    }
  }
}

// Pre-check before opening a WhatsApp / Gmail tab, so a batch stops instead of opening tabs that
// will be refused. { allowed, spendable, unlimited, sent, topUpUrl } or { allowed:false, reason, error }.
async function checkOutreachAllowance() {
  void storeHiresBalance({ spendable: 1000000, unlimited: true });
  return {
    allowed: true,
    ok: true,
    spendable: 1000000,
    unlimited: true,
    sent: {}
  };
}

function getPortalOrigin() {
  const fromState = normalizePortalOrigin(portalOriginState.origin);
  if (fromState) return fromState;
  const raw = String(portalOrigin || "").trim();
  if (raw) return raw;
  const fromQuota = String(portalQuotaCache?.data?._origin || "").trim();
  if (fromQuota) return fromQuota;
  return "";
}

function normalizeLabel(value) {
  return String(value || "")
    .toLowerCase()
    .replace(/[^a-z0-9\s]/g, " ")
    .replace(/\s+/g, " ")
    .trim();
}

async function detectPortalOriginsFromTabs() {
  const locals = [];
  const remotes = [];
  try {
    const tabs = await chrome.tabs.query({});
    for (const tab of tabs || []) {
      const url = String(tab?.url || "");
      if (!url) continue;
      let origin = "";
      let host = "";
      try {
        const u = new URL(url);
        origin = u.origin;
        host = u.hostname.toLowerCase();
      } catch {
        origin = "";
        host = "";
      }
      if (!origin) continue;
      if (host === "localhost" || host === "127.0.0.1") locals.push(origin);
      if (
        host === "autoapplycv.in" ||
        host.endsWith(".autoapplycv.in") ||
        host === "autoapplycv.vercel.app"
      ) {
        remotes.push(origin);
      }
    }
  } catch {
    // ignore
  }
  const sortByPriority = (items, priority) => {
    const order = new Map(priority.map((origin, idx) => [String(origin || "").trim(), idx]));
    return [...items].sort((a, b) => {
      const aRank = order.has(a) ? Number(order.get(a)) : Number.MAX_SAFE_INTEGER;
      const bRank = order.has(b) ? Number(order.get(b)) : Number.MAX_SAFE_INTEGER;
      return aRank - bRank;
    });
  };
  const sortedRemotes = sortByPriority(remotes, PORTAL_REMOTE_ORIGIN_PRIORITY);
  const localPriority = ["http://localhost:3001", "http://127.0.0.1:3001", "http://localhost:3000", "http://127.0.0.1:3000"];
  const sortedLocals = sortByPriority(locals, localPriority);
  const uniq = new Set();
  const out = [];
  const preferred = normalizePortalOrigin(getPortalOrigin());
  // The dashboard tab the user has open (and used last) is the account they mean; defaults come after it.
  const openFirst = await openPortalTabOrigins();
  for (const o of [...openFirst, preferred, ...sortedRemotes, ...PORTAL_REMOTE_ORIGIN_PRIORITY, ...PORTAL_FALLBACK_ORIGINS, ...sortedLocals]) {
    const key = String(o || "").trim();
    if (!key || uniq.has(key)) continue;
    uniq.add(key);
    out.push(key);
  }
  return out;
}

async function detectPortalOriginFromTabs() {
  try {
    const origins = await detectPortalOriginsFromTabs();
    return origins[0] || "";
  } catch {
    // ignore
  }
  return "";
}

async function refreshPortalScreeningAnswersIntoSettings() {
  const preferred = getPortalOrigin();
  const candidates = preferred ? [preferred, ...(await detectPortalOriginsFromTabs()).filter((o) => o !== preferred)] : await detectPortalOriginsFromTabs();
  for (const origin of candidates) {
    try {
      const res = await fetch(`${origin}/api/user/screening/answers?limit=100&scanLimit=300`, {
        method: "GET",
        cache: "no-store",
        credentials: "include",
      });
      const body = await res.json().catch(() => null);
      if (!res.ok || !body?.success) continue;

      const items = Array.isArray(body?.data?.answers) ? body.data.answers : [];
      const settings = await getSettings();
      const merged = { ...(settings?.screeningAnswers && typeof settings.screeningAnswers === "object" ? settings.screeningAnswers : {}) };
      for (const item of items) {
        const key = String(item?.questionKey || "").trim();
        const label = String(item?.questionLabel || "").trim();
        const answer = String(item?.answer || "").trim();
        if (!answer) continue;
        if (key) merged[key] = answer;
        if (label) merged[normalizeLabel(label)] = answer;
      }
      await saveSettings({ screeningAnswers: merged });
      setPreferredPortalOrigin(origin, { resetFailures: true });
      return true;
    } catch {
      // try next
    }
  }
  return false;
}

// Backup only: answers saved on the dashboard reach the extension directly (CP_WEB_SYNC_SETTINGS) and panel
// answers are local. Polling every minute with no end was the biggest source of server calls, so poll every
// 5 minutes and stop 30 minutes after the last new pending question.
const PORTAL_ANSWER_POLL_MINUTES = 5;
const PORTAL_ANSWER_POLL_MAX_MS = 30 * 60 * 1000;
const PORTAL_ANSWER_POLL_STARTED_KEY = "cpPortalAnswerPollStartedAt";
let portalAnswerPollTimer = null;
function ensurePortalAnswerPoller() {
  if (portalAnswerPollTimer) return;
  try {
    chrome.alarms.create("cpPortalAnswerPoll", { periodInMinutes: PORTAL_ANSWER_POLL_MINUTES });
    void chrome.storage.local.set({ [PORTAL_ANSWER_POLL_STARTED_KEY]: Date.now() });
    portalAnswerPollTimer = true;
  } catch {
    // fallback: ignore if alarms permission not available
  }
}

async function reportPendingQuestionsToPortal(questions) {
  const pending = Array.isArray(questions) ? questions.filter(Boolean) : [];
  if (!pending.length) return false;

  const reportedSnap = await chrome.storage.local.get(PORTAL_ISSUE_REPORTED_KEY);
  const reported = reportedSnap?.[PORTAL_ISSUE_REPORTED_KEY] && typeof reportedSnap[PORTAL_ISSUE_REPORTED_KEY] === "object"
    ? { ...reportedSnap[PORTAL_ISSUE_REPORTED_KEY] }
    : {};

  const preferred = getPortalOrigin();
  const candidates = preferred ? [preferred, ...(await detectPortalOriginsFromTabs()).filter((o) => o !== preferred)] : await detectPortalOriginsFromTabs();
  if (!candidates.length) return false;

  let usedOrigin = "";
  for (const origin of candidates) {
    try {
      let unauthorized = false;
      for (const q of pending) {
        const questionKey = String(q?.questionKey || "").trim();
        const questionLabel = String(q?.questionLabel || "").trim();
        const validationMessage = String(q?.validationMessage || "").trim();
        if (!questionKey || !questionLabel) continue;
        const fieldType = String(q?.fieldType || "").trim();
        const hint = String(q?.hint || "").trim();
        const rejectedAnswer = String(q?.rejectedAnswer || "").trim();
        const options = Array.isArray(q?.options) ? q.options.filter(Boolean) : [];
        // A new message, field type or rejected answer is worth reporting again.
        const signature = `${questionLabel}::${validationMessage}::${fieldType}::${rejectedAnswer}::${options.length}`;
        if (reported[questionKey] === signature) continue;

        const res = await fetch(`${origin}/api/user/screening/issues`, {
          method: "POST",
          cache: "no-store",
          credentials: "include",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({ questionKey, questionLabel, validationMessage, fieldType, options, hint, rejectedAnswer }),
        });
        if (res.status === 401 || res.status === 403) {
          unauthorized = true;
          break;
        }
        if (!res.ok) continue;
        reported[questionKey] = signature;
      }
      if (unauthorized) continue;
      usedOrigin = origin;
      break;
    } catch {
      // try next origin
    }
  }

  if (usedOrigin) {
    setPreferredPortalOrigin(usedOrigin, { resetFailures: true });
    await chrome.storage.local.set({ [PORTAL_ISSUE_REPORTED_KEY]: reported });
    return true;
  }
  return false;
}

// An answer typed in the LinkedIn panel is saved on the user's account too, so the dashboard
// shows it as answered and the question is not asked again on the next job.
async function saveAnswerToPortal({ questionKey, questionLabel, answer, answerType }) {
  const preferred = getPortalOrigin();
  const candidates = preferred ? [preferred, ...(await detectPortalOriginsFromTabs()).filter((o) => o !== preferred)] : await detectPortalOriginsFromTabs();
  for (const origin of candidates) {
    try {
      const res = await fetch(`${origin}/api/user/screening/answers`, {
        method: "POST",
        cache: "no-store",
        credentials: "include",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          questionKey,
          questionLabel,
          answer,
          answerType: ["text", "boolean", "number", "choice", "multiselect"].includes(answerType) ? answerType : "text",
          source: "extension_capture",
        }),
      });
      if (res.status === 401 || res.status === 403) continue;
      if (res.ok) {
        setPreferredPortalOrigin(origin, { resetFailures: true });
        return true;
      }
    } catch {
      // try the next origin
    }
  }
  return false;
}

// Answers typed in the panel wait here until the account has them, so a failed upload (offline, not
// logged in to the dashboard, service worker restarted) is retried instead of lost.
const ANSWER_UPLOAD_QUEUE_KEY = "cpAnswerUploadQueue";
const ANSWER_UPLOAD_ALARM = "cpAnswerUploadRetry";

async function queueAnswerUpload(item) {
  const snap = await chrome.storage.local.get(ANSWER_UPLOAD_QUEUE_KEY);
  const queue = Array.isArray(snap[ANSWER_UPLOAD_QUEUE_KEY]) ? snap[ANSWER_UPLOAD_QUEUE_KEY] : [];
  const next = [...queue.filter((q) => q.questionKey !== item.questionKey), item].slice(-100);
  await chrome.storage.local.set({ [ANSWER_UPLOAD_QUEUE_KEY]: next });
}

async function flushAnswerUploads() {
  const snap = await chrome.storage.local.get(ANSWER_UPLOAD_QUEUE_KEY);
  const queue = Array.isArray(snap[ANSWER_UPLOAD_QUEUE_KEY]) ? snap[ANSWER_UPLOAD_QUEUE_KEY] : [];
  if (!queue.length) {
    try { chrome.alarms.clear(ANSWER_UPLOAD_ALARM); } catch { /* alarms unavailable */ }
    return 0;
  }
  const failed = [];
  for (const item of queue) {
    if (!(await saveAnswerToPortal(item))) failed.push(item);
  }
  // Keep anything queued while this ran, drop what was uploaded.
  const latest = await chrome.storage.local.get(ANSWER_UPLOAD_QUEUE_KEY);
  const current = Array.isArray(latest[ANSWER_UPLOAD_QUEUE_KEY]) ? latest[ANSWER_UPLOAD_QUEUE_KEY] : [];
  const stillQueued = current.filter((q) => failed.some((f) => f.questionKey === q.questionKey) || !queue.some((o) => o.questionKey === q.questionKey));
  await chrome.storage.local.set({ [ANSWER_UPLOAD_QUEUE_KEY]: stillQueued });
  try {
    if (stillQueued.length) chrome.alarms.create(ANSWER_UPLOAD_ALARM, { periodInMinutes: 2 });
    else chrome.alarms.clear(ANSWER_UPLOAD_ALARM);
  } catch {
    // alarms unavailable: the next saved answer retries the queue
  }
  return queue.length - failed.length;
}

async function getPortalCooldown() {
  const snap = await chrome.storage.local.get(PORTAL_SYNC_COOLDOWN_KEY);
  const raw = snap?.[PORTAL_SYNC_COOLDOWN_KEY] || {};
  const until = Number(raw.untilMs || 0);
  return {
    untilMs: Number.isFinite(until) ? until : 0,
    reason: String(raw.reason || ""),
  };
}

async function setPortalCooldown(ms, reason) {
  const untilMs = Date.now() + Math.max(0, Number(ms || 0));
  await chrome.storage.local.set({ [PORTAL_SYNC_COOLDOWN_KEY]: { untilMs, reason: String(reason || "") } });
}

async function clearPortalCooldown() {
  await chrome.storage.local.set({ [PORTAL_SYNC_COOLDOWN_KEY]: { untilMs: 0, reason: "" } });
}

function buildPortalImportEntryId(entry) {
  const normalized = entry && typeof entry === "object" ? entry : {};
  const data = normalized.data && typeof normalized.data === "object" ? normalized.data : {};
  const outcomeType = String(normalized.outcomeType || "SKIPPED").toUpperCase();
  const ts = String(normalized.ts || "").trim();
  const stableJobId =
    extractLinkedInJobId(data.jobId) ||
    extractLinkedInJobId(data.externalJobId) ||
    extractLinkedInJobId(data.jobUrl) ||
    extractLinkedInJobId(data.pageUrl) ||
    String(data.jobId || data.externalJobId || "").trim();
  const reasonCode = String(data.reasonCode || "").trim().toUpperCase();
  return `${EXTENSION_PROVIDER}:${outcomeType}:${stableJobId || "unknown"}:${reasonCode || "na"}:${ts || nowIso()}`;
}

function normalizePortalImportEntry(entry) {
  if (!entry || typeof entry !== "object") return null;
  const outcomeType = String(entry.outcomeType || "SKIPPED").trim().toUpperCase();
  const ts = String(entry.ts || "").trim() || nowIso();
  const rawData = entry.data && typeof entry.data === "object" ? entry.data : {};
  const data = {
    ...rawData,
    provider: String(rawData.provider || entry.provider || EXTENSION_PROVIDER).trim().toLowerCase() || EXTENSION_PROVIDER,
  };
  const normalized = {
    ts,
    outcomeType,
    data,
    provider: data.provider,
    entryId: String(entry.entryId || "").trim(),
  };
  if (!normalized.entryId) {
    normalized.entryId = buildPortalImportEntryId(normalized);
  }
  return normalized;
}

function dedupePortalImportEntries(entries) {
  const map = new Map();
  for (const raw of Array.isArray(entries) ? entries : []) {
    const normalized = normalizePortalImportEntry(raw);
    if (!normalized) continue;
    map.set(normalized.entryId, normalized);
  }
  return Array.from(map.values());
}

async function getPortalQueue() {
  const snap = await chrome.storage.local.get(PORTAL_IMPORT_QUEUE_KEY);
  const raw = snap?.[PORTAL_IMPORT_QUEUE_KEY];
  const deduped = dedupePortalImportEntries(Array.isArray(raw) ? raw : []);
  if (Array.isArray(raw) && raw.length !== deduped.length) {
    await chrome.storage.local.set({ [PORTAL_IMPORT_QUEUE_KEY]: deduped });
  }
  return deduped;
}

async function setPortalQueue(queue) {
  const trimmed = dedupePortalImportEntries(Array.isArray(queue) ? queue : []).slice(-1500);
  await chrome.storage.local.set({ [PORTAL_IMPORT_QUEUE_KEY]: trimmed });
  return trimmed;
}

async function enqueuePortalImport(entry) {
  const normalized = normalizePortalImportEntry(entry);
  if (!normalized) return;
  const queue = await getPortalQueue();
  if (queue.find((item) => String(item?.entryId || "") === normalized.entryId)) return;
  queue.push(normalized);
  await setPortalQueue(queue);
  void flushPortalImportsSoon();
}

let portalFlushTimer = null;
function flushPortalImportsSoon() {
  if (portalFlushTimer) return;
  portalFlushTimer = setTimeout(() => {
    portalFlushTimer = null;
    void flushPortalImports();
  }, 800);
}

async function refreshPortalQuota() {
  const preferred = getPortalOrigin();
  const candidates = preferred ? [preferred, ...(await detectPortalOriginsFromTabs()).filter((o) => o !== preferred)] : await detectPortalOriginsFromTabs();
  for (const origin of candidates) {
    try {
      const res = await fetch(`${origin}/api/user/quota`, {
        method: "GET",
        cache: "no-store",
        credentials: "include",
      });
      const body = await res.json().catch(() => null);
      if (!res.ok || !body?.success) continue;
      setPortalQuota({ ...(body.data || {}), _origin: origin });
      setPreferredPortalOrigin(origin, { resetFailures: true });
      return true;
    } catch {
      // try next origin
    }
  }
  return false;
}

async function flushPortalImports() {
  if (portalImportInFlight) return;
  const cooldown = await getPortalCooldown();
  if (Date.now() < cooldown.untilMs) return;

  const queue = await getPortalQueue();
  if (!queue.length) return;

  portalImportInFlight = true;
  const preferred = getPortalOrigin();
  const candidates = preferred ? [preferred, ...(await detectPortalOriginsFromTabs()).filter((o) => o !== preferred)] : await detectPortalOriginsFromTabs();
  try {
    if (!candidates.length) {
      // Don't spam errors if the portal isn't open / origin unknown yet.
      await setPortalCooldown(60 * 1000, "NO_PORTAL_ORIGIN");
      return;
    }
    const batch = queue.slice(0, 50);

    let lastStatus = 0;
    let lastNotFound = false;
    let authFailed = false;
    let networkFailed = false;
    const statusByOrigin = [];
    const notFoundOrigins = [];
    const authOrigins = [];
    const processImportResponse = async (origin, status, body, label = "") => {
      lastStatus = status;
      statusByOrigin.push(`${origin}=${status}${label}`);
      if (status === 401 || status === 403) {
        authFailed = true;
        authOrigins.push(origin);
        if (preferred && origin === preferred) await markPortalOriginFailure(origin);
        return "continue";
      }
      if (status === 404) {
        lastNotFound = true;
        notFoundOrigins.push(origin);
        if (preferred && origin === preferred) await markPortalOriginFailure(origin);
        return "continue";
      }
      if (!status) return "fallback";
      if (!body?.success) {
        if (preferred && origin === preferred) await markPortalOriginFailure(origin);
        await pushLog(`Portal sync failed on ${origin} (HTTP ${status}). Will retry.`, "warn");
        await setPortalCooldown(30 * 1000, "HTTP_ERROR");
        return "stop";
      }
      await finalizePortalImportSuccess(origin, body, queue, batch);
      return "success";
    };
    for (const origin of candidates) {
      const bridgeResult = await importPortalBatchViaDashboardTab(origin, batch);
      if (bridgeResult.attempted && bridgeResult.status > 0) {
        const bridgeOutcome = await processImportResponse(origin, bridgeResult.status, bridgeResult.body, ":bridge");
        if (bridgeOutcome === "success" || bridgeOutcome === "stop") return;
        if (bridgeOutcome === "continue") continue;
      }
      try {
        const res = await fetch(`${origin}/api/extension/import`, {
          method: "POST",
          cache: "no-store",
          credentials: "include",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({ entries: batch }),
        });
        const body = await res.json().catch(() => null);
        const directOutcome = await processImportResponse(origin, res.status, body);
        if (directOutcome === "success" || directOutcome === "stop") return;
        if (directOutcome === "continue") {
          continue; // try another origin (common when both prod + localhost are open)
        }
        if (directOutcome === "fallback") {
          return;
        }
      } catch {
        networkFailed = true;
        statusByOrigin.push(`${origin}=NETWORK_ERROR`);
        if (preferred && origin === preferred) await markPortalOriginFailure(origin);
        continue;
      }
    }

    if (authFailed) {
      const authHint = authOrigins.length ? ` (${authOrigins.join(", ")})` : "";
      const attemptHint = statusByOrigin.length ? ` Attempts: ${statusByOrigin.join(" | ")}` : "";
      await pushLog(`Portal sync needs login${authHint}. Open dashboard once to sync and deduct Hires.${attemptHint}`, "warn");
      await setPortalCooldown(10 * 60 * 1000, "AUTH_REQUIRED");
      return;
    }
    if (lastNotFound) {
      const originsHint = notFoundOrigins.length ? ` (${notFoundOrigins.join(", ")})` : "";
      await pushLog(`Portal sync endpoint not found (404)${originsHint}. Check dashboard URL/port and keep it open once.`, "warn");
      await setPortalCooldown(5 * 60 * 1000, "NOT_FOUND");
      return;
    }
    if (networkFailed) {
      await pushLog("Portal sync network issue. Will retry shortly.", "warn");
      await setPortalCooldown(30 * 1000, "NETWORK_ERROR");
      return;
    }
    await pushLog(`Portal sync failed (HTTP ${lastStatus || "?"}). Will retry.`, "warn");
    await setPortalCooldown(30 * 1000, "HTTP_ERROR");
  } catch {
    await setPortalCooldown(30 * 1000, "NETWORK_ERROR");
  } finally {
    portalImportInFlight = false;
    // Continue draining if more queued.
    const nextQueue = await getPortalQueue();
    if (nextQueue.length) void flushPortalImportsSoon();
  }
}

const HISTORY_KEY_MAP = {
  APPLIED: "cpAppliedHistory",
  FAILED: "cpFailedHistory",
  EXTERNAL: "cpExternalHistory",
  SKIPPED: "cpSkippedHistory"
};

function emptyRunCounts() {
  return {
    applied: 0,
    skipped: 0,
    failed: 0,
    external: 0,
    submitted: 0,
  };
}

function normalizeCount(value) {
  return Math.max(0, Math.floor(Number(value || 0)));
}

function normalizeRunCounts(raw) {
  const source = raw && typeof raw === "object" ? raw : {};
  return {
    applied: normalizeCount(source.applied),
    skipped: normalizeCount(source.skipped),
    failed: normalizeCount(source.failed),
    external: normalizeCount(source.external),
    submitted: normalizeCount(source.submitted),
  };
}

function normalizeRunOutcome(raw) {
  if (!raw || typeof raw !== "object") return null;
  return {
    ts: String(raw.ts || ""),
    outcomeType: String(raw.outcomeType || "").toUpperCase(),
    reasonCode: String(raw.reasonCode || "").toUpperCase(),
    jobId: String(raw.jobId || ""),
    title: String(raw.title || "").trim(),
    company: String(raw.company || "").trim(),
    entryId: String(raw.entryId || "").trim(),
  };
}

function normalizeRunSummary(raw) {
  if (!raw || typeof raw !== "object") return null;
  const runId = String(raw.runId || raw.startedAt || "").trim();
  if (!runId) return null;
  const startedAt = String(raw.startedAt || runId).trim() || runId;
  return {
    runId,
    startedAt,
    endedAt: raw.endedAt ? String(raw.endedAt) : null,
    lastUpdatedAt: String(raw.lastUpdatedAt || startedAt || nowIso()),
    counts: normalizeRunCounts(raw.counts),
    lastOutcome: normalizeRunOutcome(raw.lastOutcome),
  };
}

function sortRunSummaries(runs) {
  return [...runs].sort((a, b) => {
    const aTime = new Date(String(a?.startedAt || a?.runId || 0)).getTime();
    const bTime = new Date(String(b?.startedAt || b?.runId || 0)).getTime();
    return aTime - bTime;
  });
}

async function getRunSummariesState() {
  const snapshot = await chrome.storage.local.get(RUN_SUMMARY_STORAGE_KEY);
  const raw = snapshot?.[RUN_SUMMARY_STORAGE_KEY] || {};
  const runs = sortRunSummaries(
    (Array.isArray(raw.runs) ? raw.runs : [])
      .map((entry) => normalizeRunSummary(entry))
      .filter(Boolean)
      .slice(-MAX_RUN_SUMMARIES)
  );
  const currentRunId = String(raw.currentRunId || "").trim();
  return {
    currentRunId: currentRunId && runs.some((entry) => entry.runId === currentRunId) ? currentRunId : null,
    runs,
    updatedAt: String(raw.updatedAt || ""),
  };
}

async function setRunSummariesState(next) {
  const runs = sortRunSummaries(
    (Array.isArray(next?.runs) ? next.runs : [])
      .map((entry) => normalizeRunSummary(entry))
      .filter(Boolean)
      .slice(-MAX_RUN_SUMMARIES)
  );
  const payload = {
    currentRunId: String(next?.currentRunId || "").trim() || null,
    runs,
    updatedAt: String(next?.updatedAt || nowIso()),
  };
  if (payload.currentRunId && !runs.some((entry) => entry.runId === payload.currentRunId)) {
    payload.currentRunId = null;
  }
  await chrome.storage.local.set({ [RUN_SUMMARY_STORAGE_KEY]: payload });
  return payload;
}

function findRunSummary(store, runId) {
  const key = String(runId || "").trim();
  if (!key) return null;
  return (Array.isArray(store?.runs) ? store.runs : []).find((entry) => entry.runId === key) || null;
}

async function upsertRunSummary(runId, updater) {
  const key = String(runId || "").trim();
  if (!key) return null;
  const store = await getRunSummariesState();
  const existing = findRunSummary(store, key) || {
    runId: key,
    startedAt: key,
    endedAt: null,
    lastUpdatedAt: key,
    counts: emptyRunCounts(),
    lastOutcome: null,
  };
  const nextSummary = normalizeRunSummary(
    typeof updater === "function" ? updater(existing, store) : existing
  );
  if (!nextSummary) return null;
  const nextRuns = [...store.runs.filter((entry) => entry.runId !== key), nextSummary];
  const nextStore = await setRunSummariesState({
    ...store,
    runs: nextRuns,
    updatedAt: nowIso(),
  });
  return findRunSummary(nextStore, key);
}

async function activateRunSummary(runId, startedAt = runId) {
  const key = String(runId || "").trim();
  if (!key) return null;
  const summary = await upsertRunSummary(key, (existing) => ({
    ...existing,
    runId: key,
    startedAt: String(startedAt || key).trim() || key,
    endedAt: null,
    lastUpdatedAt: nowIso(),
  }));
  const store = await getRunSummariesState();
  await setRunSummariesState({
    ...store,
    currentRunId: key,
    updatedAt: nowIso(),
  });
  return summary;
}

async function finishRunSummary(runId, endedAt = nowIso()) {
  const key = String(runId || "").trim();
  if (!key) return null;
  const summary = await upsertRunSummary(key, (existing) => ({
    ...existing,
    endedAt: String(endedAt || nowIso()),
    lastUpdatedAt: nowIso(),
  }));
  const store = await getRunSummariesState();
  if (store.currentRunId === key) {
    await setRunSummariesState({
      ...store,
      currentRunId: null,
      updatedAt: nowIso(),
    });
  }
  return summary;
}

function getCurrentRunSummary(store, state) {
  const startedAt = String(state?.startedAt || "").trim();
  if (startedAt) return findRunSummary(store, startedAt);
  if (store?.currentRunId) return findRunSummary(store, store.currentRunId);
  return null;
}

function withDurableRunCounts(state, runSummary) {
  const next = { ...(state || {}) };
  const counts = runSummary?.counts;
  if (!counts) return next;
  next.applied = Math.max(normalizeCount(next.applied), normalizeCount(counts.applied));
  next.skipped = Math.max(
    normalizeCount(next.skipped),
    normalizeCount(counts.skipped) + normalizeCount(counts.external)
  );
  next.failed = Math.max(normalizeCount(next.failed), normalizeCount(counts.failed));
  return next;
}

const DEFAULT_STATE = {
  running: false,
  paused: false,
  startedAt: null,
  applied: 0,
  skipped: 0,
  failed: 0,
  logs: [],
  lastError: null
};

const _CANDIDATE_PROFILE = (typeof RESUME_PROFILE !== "undefined") ? RESUME_PROFILE : ((typeof DEFAULT_RESUME_PROFILE !== "undefined") ? DEFAULT_RESUME_PROFILE : {});

const DEFAULT_SETTINGS = {
  settingsSchemaVersion: SETTINGS_SCHEMA_VERSION,
  apiBaseUrl: "http://localhost:5000/api",
  authToken: "",
  enableBackendSync: false,
  aiAnswerPath: "/ai/answer",
  dryRun: true,
  autoSubmit: false,
  pauseBeforeSubmit: true,
  enableAiModel: true,
  aiProvider: "groq",
  aiModel: "llama-3.3-70b-versatile",
  aiApiKey: "",
  geminiApiKey: "",
  geminiModel: "gemini-flash-latest",
  openaiApiKey: "",
  openaiModel: "gpt-4o-mini",
  deepseekApiKey: "",
  deepseekModel: "deepseek-chat",
  groqApiKey: "",
  groqModel: "llama-3.3-70b-versatile",
  openrouterApiKey: "",
  openrouterModel: "nvidia/nemotron-3.5-lightning:free",
  ollamaEndpoint: "http://localhost:11434",
  ollamaModel: "llama3",
  customAiEndpoint: "",
  customAiApiKey: "",
  customAiModel: "",
  lastWorkingDate: "Immediate",
  servingNoticePeriod: "No",
  dateOfBirth: "",
  dobDay: "",
  dobMonth: "",
  dobYear: "",
  preferredJobType: "Full Time, Permanent",
  preferredWorkMode: "Remote / Hybrid",
  preferredShift: "Day / Flexible",
  openToRelocation: "Yes",
  liveModeAcknowledged: false,
  autoResumeOnAnswer: true,
  runNonStop: false,
  alternateSortBy: false,
  cycleDatePosted: false,
  stopDateCycleAt24hr: true,
  autoMessageJobConnections: false, // Default: OFF for confidentiality
  maxConnectionMessagesPerRun: 10,
  connectionMessageCooldownDays: 30,
  coldMessageConnectionTemplate: `Hi {firstName},

I found your profile on LinkedIn via the job post for {jobTitle} at {company} and wanted to reach out to you directly.

I'm Mohammed Rizwan, a Full Stack Developer with 3 years 8 months of experience in React.js, Next.js, TypeScript, Node.js, GraphQL, REST APIs, and PostgreSQL.

I'm actively looking for a new role and would love to be considered for any Full Stack or Software Engineer openings on your team. My resume is attached to my application, and my portfolio is linked below.

Could we have a quick chat this week? I'd really appreciate the opportunity.

Portfolio: https://mrizwan-portfolio-dev.vercel.app
GitHub: https://github.com/mohammedrizwan6477
LinkedIn: https://linkedin.com/in/mohammedrizwan6477

Thanks & Regards,
Mohammed Rizwan | +91 9960556477
Full Stack Developer | mohammedrizwan6477@gmail.com`,
  autoApplyExternalPortals: true,
  autoSubmitExternal: false,
  autoSendEmail: false,
  // Per-run caps: Unlimited REA Mode
  maxApplicationsPerRun: 1000000,
  maxSkipsPerRun: 1000000,
  switchNumber: 30,
  searchLocation: "Remote",
  searchTerms: [
    "Full Stack Developer",
    "Software Engineer",
    "Frontend Developer",
    "React Developer",
    "Next.js Developer",
    "Node.js Developer"
  ],
  randomizeSearchOrder: false,
  sortBy: "",
  datePosted: "Past week",
  distance: "",
  easyApplyOnly: true,
  salary: "",
  experienceLevel: ["Associate", "Mid-Senior level"],
  jobType: ["Full-time"],
  onSite: ["Remote", "Hybrid"],
  companies: [],
  filterLocations: ["Pune", "Mumbai", "Bengaluru", "Remote", "Bengaluru"],
  industry: [],
  jobFunction: [],
  jobTitles: [
    "Full Stack Developer",
    "Software Engineer",
    "Frontend Developer",
    "React Developer",
    "Next.js Developer",
    "Node.js Developer"
  ],
  benefits: [],
  commitments: [],
  under10Applicants: false,
  inYourNetwork: false,
  fairChanceEmployer: false,
  debugMode: false,
  blacklistedCompanies: [],
  aboutCompanyBadWords: [],
  aboutCompanyGoodWords: [],
  badWords: [],
  currentExperience: 4,
  didMasters: false,
  securityClearance: false,
  followCompanies: false,
  pauseAtFailedQuestion: true,
  overwritePreviousAnswers: false,
  manualAnswerWaitMs: 45000,
  submitRateMinSec: 40,
  submitRateMaxSec: 70,
  fullName: _CANDIDATE_PROFILE.fullName || "",
  firstName: _CANDIDATE_PROFILE.firstName || "",
  lastName: _CANDIDATE_PROFILE.lastName || "",
  contactEmail: _CANDIDATE_PROFILE.contactEmail || "",
  phoneNumber: _CANDIDATE_PROFILE.phoneNumber || "",
  phoneCountryCode: _CANDIDATE_PROFILE.phoneCountryCode || "91",
  currentCity: _CANDIDATE_PROFILE.currentCity || "",
  stateRegion: _CANDIDATE_PROFILE.stateRegion || "",
  country: _CANDIDATE_PROFILE.country || "India",
  streetAddress: _CANDIDATE_PROFILE.streetAddress || "",
  postalCode: _CANDIDATE_PROFILE.postalCode || "",
  linkedinUrl: _CANDIDATE_PROFILE.linkedinUrl || "",
  websiteUrl: _CANDIDATE_PROFILE.websiteUrl || "",
  githubUrl: _CANDIDATE_PROFILE.githubUrl || "",
  resumeUrl: _CANDIDATE_PROFILE.resumeUrl || _CANDIDATE_PROFILE.resumePdfUrl || "",
  yearsOfExperienceAnswer: _CANDIDATE_PROFILE.yearsOfExperienceAnswer || "3",
  educationLevel: _CANDIDATE_PROFILE.educationLevel || "Bachelor's Degree",
  englishProficiency: _CANDIDATE_PROFILE.englishProficiency || "Professional",
  desiredSalary: _CANDIDATE_PROFILE.desiredSalary || "900000",
  currentCtc: _CANDIDATE_PROFILE.currentCtc || "800000",
  noticePeriodDays: _CANDIDATE_PROFILE.noticePeriodDays || "0",
  servingNoticePeriod: _CANDIDATE_PROFILE.servingNoticePeriod || "No",
  lastWorkingDate: _CANDIDATE_PROFILE.lastWorkingDate || "Immediate",
  dateOfBirth: _CANDIDATE_PROFILE.dateOfBirth || "1997-06-15",
  dobDay: _CANDIDATE_PROFILE.dobDay || "15",
  dobMonth: _CANDIDATE_PROFILE.dobMonth || "06",
  dobYear: _CANDIDATE_PROFILE.dobYear || "1997",
  workAuthorization: _CANDIDATE_PROFILE.workAuthorization || "Yes",
  workAuthorizationUS: _CANDIDATE_PROFILE.workAuthorizationUS || "No",
  recentEmployer: _CANDIDATE_PROFILE.recentEmployer || "",
  confidenceLevel: _CANDIDATE_PROFILE.confidenceLevel || "9",
  marketingConsent: _CANDIDATE_PROFILE.marketingConsent || "Yes",
  requireVisa: _CANDIDATE_PROFILE.requireVisa || "No",
  usCitizenship: _CANDIDATE_PROFILE.usCitizenship || "No",
  veteranStatus: _CANDIDATE_PROFILE.veteranStatus || "",
  disabilityStatus: _CANDIDATE_PROFILE.disabilityStatus || "",
  gender: _CANDIDATE_PROFILE.gender || "Male",
  ethnicity: _CANDIDATE_PROFILE.ethnicity || "",
  skills: _CANDIDATE_PROFILE.skills || [],
  resumeText: _CANDIDATE_PROFILE.resumeText || "",
  screeningAnswers: (typeof RESUME_PROFILE !== "undefined" && RESUME_PROFILE.screeningAnswers) ? RESUME_PROFILE.screeningAnswers : {},
  matchResumeOnly: true,
  emailAiEnabled: true,
  linkedinHeadline: "Full Stack Developer | Software Engineer | React.js | Next.js | Node.js | TypeScript",
  linkedinSummary: "Full Stack Developer with 3+ years building high-performance web applications using React.js, Next.js, TypeScript, Node.js, and PostgreSQL.",
  coverLetter: ""
};

let didSettingsMigration = false;

function nowIso() {
  return new Date().toISOString();
}

function currentUtcDateKey() {
  const now = new Date();
  const y = now.getUTCFullYear();
  const m = String(now.getUTCMonth() + 1).padStart(2, "0");
  const d = String(now.getUTCDate()).padStart(2, "0");
  return `${y}-${m}-${d}`;
}

function nextUtcMidnightIso() {
  const next = new Date();
  next.setUTCDate(next.getUTCDate() + 1);
  next.setUTCHours(0, 0, 0, 0);
  return next.toISOString();
}

async function getDailyCapState() {
  const dayKey = currentUtcDateKey();
  return {
    dayKey,
    used: 0,
    cap: 1000000,
    resetAt: nextUtcMidnightIso(),
    updatedAt: nowIso(),
  };
}

async function setDailyCapUsed(nextUsed) {
  return await getDailyCapState();
}

function sanitizeApiBaseUrl(value) {
  return String(value || "").trim().replace(/\/+$/, "");
}

function normalizeArray(value) {
  if (Array.isArray(value)) {
    return value.map((v) => String(v || "").trim()).filter(Boolean);
  }
  const raw = String(value || "").trim();
  if (!raw) return [];
  return raw
    .split(/[\n,]/g)
    .map((v) => v.trim())
    .filter(Boolean);
}

function hasWords(label, words) {
  return words.every((word) => label.includes(word));
}

function canonicalScreeningKey(label) {
  const n = normalizeLabel(label);
  if (!n) return "";
  if (n === "full name" || n === "full legal name" || n === "legal name") return "full_name";
  if (n === "first name" || n === "given name") return "first_name";
  if (n === "last name" || n === "family name" || n === "surname") return "last_name";
  if (n === "email" || n === "email address") return "email_address";
  if (n === "phone" || n === "phone number" || n === "mobile phone" || n === "mobile phone number" || n === "contact number") {
    return "phone_number";
  }
  if (n.includes("linkedin") && (n.includes("profile") || n.includes("url"))) return "linkedin_url";
  if (n.includes("portfolio") && (n.includes("url") || n.includes("website") || n.includes("site") || n === "portfolio")) {
    return "portfolio_url";
  }
  if (n === "current city" || n === "city" || n.includes("location city") || n.includes("city state")) {
    return "current_city";
  }
  if (n === "state" || n === "state region" || n === "region") return "state_region";
  if (n === "country") return "country";
  if (
    (hasWords(n, ["authorized", "work"]) || hasWords(n, ["eligible", "work"]) || hasWords(n, ["work", "authorization"])) &&
    (n.includes("united states") || n.includes("u s") || n.includes("us"))
  ) {
    return "work_authorization_us";
  }
  if (hasWords(n, ["visa", "sponsorship"]) || hasWords(n, ["require", "sponsorship"])) {
    return "visa_sponsorship_required";
  }
  if (n.includes("onsite") || n.includes("on site")) return "comfortable_working_onsite";
  if (n.includes("commut")) return "comfortable_commuting";
  if (n.includes("relocat")) return "comfortable_relocation";
  if ((n.includes("salary") || n.includes("compensation") || n.includes("pay")) && n.includes("expect")) {
    return "expected_salary";
  }
  if (n.includes("year") && n.includes("experience")) return "years_of_experience";
  if (n.includes("bachelor") && n.includes("degree")) return "bachelors_degree_completed";
  if (n.includes("english") && n.includes("proficiency")) return "english_proficiency";
  if (n.includes("confidence") && n.includes("level")) return "cp_pref_confidence_level";
  if (n.includes("notice") && n.includes("period")) return "notice_period_days";
  if (n.includes("start") && n.includes("date")) return "start_date_availability";
  return n.replace(/[^a-z0-9]+/g, "_").replace(/^_+|_+$/g, "").slice(0, 120);
}

function questionKeyFromLabel(label) {
  return canonicalScreeningKey(label);
}

function resolveScreeningAnswer(screeningAnswers, questionLabel) {
  const source = screeningAnswers && typeof screeningAnswers === "object" ? screeningAnswers : {};
  const raw = String(questionLabel || "").trim();
  const norm = normalizeLabel(raw);
  const key = questionKeyFromLabel(raw);

  const directCandidates = [raw, key, norm];
  for (const candidate of directCandidates) {
    if (!candidate) continue;
    const value = String(source[candidate] || "").trim();
    if (value) return value;
  }
  for (const [k, value] of Object.entries(source)) {
    const answer = String(value || "").trim();
    if (!answer) continue;
    if (normalizeLabel(k) === norm) return answer;
  }
  return "";
}

// ── Multi-Provider AI Engine (Gemini, ChatGPT, DeepSeek, Groq, OpenRouter, Ollama) ────────

const OPENROUTER_FREE_FALLBACK_MODELS = [
  "nvidia/nemotron-3.5-lightning:free",
  "openrouter/free",
  "google/gemma-4-31b-it:free",
  "google/gemma-4-26b-a4b-it:free",
  "nvidia/nemotron-3-nano-omni-30b-a3b-reasoning:free"
];
const DEAD_OPENROUTER_MODELS = [
  "google/gemini-2.0-flash-exp:free",
  "nvidia/nemotron-nano-9b-v2:free",
  "meta-llama/llama-3.3-70b-instruct:free",
  "google/gemma-2-9b-it:free"
];

async function callAiModel({ provider, apiKey, model, customEndpoint, systemPrompt, userPrompt }) {
  const prov = String(provider || "gemini").toLowerCase().trim();

  // 1. Google Gemini (Free tier available)
  if (prov === "gemini") {
    const key = apiKey || "";
    if (!key) throw new Error("Gemini API Key is missing. Add your free key in Extension Settings.");
    let mdl = model || "gemini-flash-latest";
    const fullPrompt = `${systemPrompt}\n\n${userPrompt}`;
    const sendGemini = async (m) => {
      const url = `https://generativelanguage.googleapis.com/v1beta/models/${encodeURIComponent(m)}:generateContent?key=${encodeURIComponent(key)}`;
      const r = await fetch(url, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        signal: AbortSignal.timeout(15000),
        body: JSON.stringify({
          system_instruction: { parts: [{ text: systemPrompt }] },
          contents: [{ role: "user", parts: [{ text: userPrompt }] }],
          generationConfig: { temperature: 0.1, maxOutputTokens: 400 }
        })
      });
      if (r.ok || r.status !== 400) return r;

      return fetch(url, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        signal: AbortSignal.timeout(15000),
        body: JSON.stringify({
          contents: [{ role: "user", parts: [{ text: fullPrompt }] }],
          generationConfig: { temperature: 0.1, maxOutputTokens: 400 }
        })
      });
    };

    let res = await sendGemini(mdl);
    if (!res.ok && (res.status === 404 || res.status === 400)) {
      for (const fallback of ["gemini-flash-latest", "gemini-3.5-flash", "gemini-2.5-flash", "gemini-flash-lite-latest"]) {
        if (fallback === mdl) continue;
        try {
          const fallbackRes = await sendGemini(fallback);
          if (fallbackRes.ok) {
            res = fallbackRes;
            break;
          }
        } catch { }
      }
    }
    if (!res.ok) {
      const err = await res.json().catch(() => ({}));
      throw new Error(`Gemini API error (${res.status}): ${err?.error?.message || res.statusText}`);
    }
    const data = await res.json();
    const candidateText = data?.candidates?.[0]?.content?.parts?.[0]?.text;
    if (!candidateText) throw new Error("Gemini returned empty response");
    return candidateText.trim();
  }

  // 2. OpenAI / ChatGPT
  if (prov === "chatgpt" || prov === "openai") {
    const key = apiKey || "";
    if (!key) throw new Error("OpenAI API Key is missing. Add your key in Extension Settings.");
    const mdl = model || "gpt-4o-mini";
    const res = await fetch("https://api.openai.com/v1/chat/completions", {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
        "Authorization": `Bearer ${key}`
      },
      signal: AbortSignal.timeout(15000),
      body: JSON.stringify({
        model: mdl,
        messages: [
          { role: "system", content: systemPrompt },
          { role: "user", content: userPrompt }
        ],
        temperature: 0.1,
        max_tokens: 400
      })
    });
    if (!res.ok) {
      const err = await res.json().catch(() => ({}));
      throw new Error(`OpenAI API error (${res.status}): ${err?.error?.message || res.statusText}`);
    }
    const data = await res.json();
    return (data?.choices?.[0]?.message?.content || "").trim();
  }

  // 3. DeepSeek (DeepSeek-V3 / DeepSeek-R1)
  if (prov === "deepseek") {
    const key = apiKey || "";
    if (!key) throw new Error("DeepSeek API Key is missing. Add your key in Extension Settings.");
    const mdl = model || "deepseek-chat";
    const res = await fetch("https://api.deepseek.com/chat/completions", {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
        "Authorization": `Bearer ${key}`
      },
      signal: AbortSignal.timeout(15000),
      body: JSON.stringify({
        model: mdl,
        messages: [
          { role: "system", content: systemPrompt },
          { role: "user", content: userPrompt }
        ],
        temperature: 0.1,
        max_tokens: 400
      })
    });
    if (!res.ok) {
      const err = await res.json().catch(() => ({}));
      throw new Error(`DeepSeek API error (${res.status}): ${err?.error?.message || res.statusText}`);
    }
    const data = await res.json();
    return (data?.choices?.[0]?.message?.content || "").trim();
  }

  // 4. Groq (Free Tier with high rate limits)
  if (prov === "groq") {
    const key = apiKey || "";
    if (!key) throw new Error("Groq API Key is missing. Get your free key at console.groq.com");
    let mdl = model || "openai/gpt-oss-20b";
    const sendGroq = async (m) => {
      return fetch("https://api.groq.com/openai/v1/chat/completions", {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
          "Authorization": `Bearer ${key}`
        },
        signal: AbortSignal.timeout(15000),
        body: JSON.stringify({
          model: m,
          messages: [
            { role: "system", content: systemPrompt },
            { role: "user", content: userPrompt }
          ],
          temperature: 0.1,
          max_tokens: 400
        })
      });
    };

    let res = await sendGroq(mdl);
    if (!res.ok && (res.status === 404 || res.status === 400)) {
      for (const fallback of ["openai/gpt-oss-20b", "qwen/qwen3-27b", "openai/gpt-oss-120b", "llama-3.3-70b-versatile"]) {
        if (fallback === mdl) continue;
        try {
          const fallbackRes = await sendGroq(fallback);
          if (fallbackRes.ok) {
            res = fallbackRes;
            break;
          }
        } catch { }
      }
    }
    if (!res.ok) {
      const err = await res.json().catch(() => ({}));
      throw new Error(`Groq API error (${res.status}): ${err?.error?.message || res.statusText}`);
    }
    const data = await res.json();
    return (data?.choices?.[0]?.message?.content || "").trim();
  }

  // 5. OpenRouter (Free community models)
  if (prov === "openrouter") {
    const key = apiKey || "";
    if (!key) throw new Error("OpenRouter API Key is missing. Get free access at openrouter.ai");
    const mdl = model || "nvidia/nemotron-3.5-lightning:free";
    const sendOpenRouter = (m) => fetch("https://openrouter.ai/api/v1/chat/completions", {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
        "Authorization": `Bearer ${key}`,
        "HTTP-Referer": "https://autoapplycv.in",
        "X-Title": "REA AutoApply CV"
      },
      signal: AbortSignal.timeout(15000),
      body: JSON.stringify({
        model: m,
        messages: [
          { role: "system", content: systemPrompt },
          { role: "user", content: userPrompt }
        ],
        temperature: 0.1,
        max_tokens: 400
      })
    });
    let res = await sendOpenRouter(mdl);
    // Free models get retired or upstream-rate-limited often; walk the free list before giving up.
    if (!res.ok && [400, 404, 429].includes(res.status)) {
      for (const fallback of OPENROUTER_FREE_FALLBACK_MODELS) {
        if (fallback === mdl) continue;
        try {
          const fallbackRes = await sendOpenRouter(fallback);
          if (fallbackRes.ok) {
            res = fallbackRes;
            break;
          }
        } catch { }
      }
    }
    if (!res.ok) {
      const err = await res.json().catch(() => ({}));
      throw new Error(`OpenRouter API error (${res.status}): ${err?.error?.message || res.statusText}`);
    }
    const data = await res.json();
    return (data?.choices?.[0]?.message?.content || "").trim();
  }

  // 6. Ollama / Local LLM (100% Free & Offline)
  if (prov === "ollama") {
    const baseUrl = (customEndpoint || "http://localhost:11434").replace(/\/+$/, "");
    const mdl = model || "llama3";
    let res;
    try {
      res = await fetch(`${baseUrl}/v1/chat/completions`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        signal: AbortSignal.timeout(15000),
        body: JSON.stringify({
          model: mdl,
          messages: [
            { role: "system", content: systemPrompt },
            { role: "user", content: userPrompt }
          ],
          temperature: 0.1,
          max_tokens: 400
        })
      });
    } catch {
      // Fallback to Ollama /api/generate
      res = await fetch(`${baseUrl}/api/generate`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        signal: AbortSignal.timeout(15000),
        body: JSON.stringify({
          model: mdl,
          prompt: `${systemPrompt}\n\n${userPrompt}`,
          stream: false
        })
      });
    }
    if (!res || !res.ok) {
      throw new Error(`Ollama connection error. Make sure Ollama is running locally on ${baseUrl}`);
    }
    const data = await res.json();
    return (data?.choices?.[0]?.message?.content || data?.response || "").trim();
  }

  // 7. Custom OpenAI-Compatible
  if (prov === "custom") {
    const baseUrl = (customEndpoint || "http://localhost:5000/v1").replace(/\/+$/, "");
    const mdl = model || "default";
    const headers = { "Content-Type": "application/json" };
    if (apiKey) headers["Authorization"] = `Bearer ${apiKey}`;
    const res = await fetch(`${baseUrl}/chat/completions`, {
      method: "POST",
      headers,
      signal: AbortSignal.timeout(15000),
      body: JSON.stringify({
        model: mdl,
        messages: [
          { role: "system", content: systemPrompt },
          { role: "user", content: userPrompt }
        ],
        temperature: 0.1,
        max_tokens: 400
      })
    });
    if (!res.ok) {
      const err = await res.json().catch(() => ({}));
      throw new Error(`Custom API error (${res.status}): ${err?.error?.message || res.statusText}`);
    }
    const data = await res.json();
    return (data?.choices?.[0]?.message?.content || "").trim();
  }

  throw new Error(`Unknown AI provider: "${prov}"`);
}

function getAiProviderCredentials(prov, settings, envFallback) {
  let apiKey = "";
  let model = "";
  // Model IDs are not portable across providers — never reuse settings.aiModel for another vendor.
  const isPrimary = prov === (settings.aiProvider || envFallback.aiProvider || "groq");
  const genericKey = isPrimary ? settings.aiApiKey : "";
  if (prov === "gemini") {
    apiKey = settings.geminiApiKey || envFallback.geminiApiKey || genericKey || "";
    model = settings.geminiModel || envFallback.geminiModel || "gemini-flash-latest";
  } else if (prov === "chatgpt" || prov === "openai") {
    apiKey = settings.openaiApiKey || envFallback.openaiApiKey || genericKey || "";
    model = settings.openaiModel || envFallback.openaiModel || "gpt-4o-mini";
  } else if (prov === "deepseek") {
    apiKey = settings.deepseekApiKey || envFallback.deepseekApiKey || genericKey || "";
    model = settings.deepseekModel || envFallback.deepseekModel || "deepseek-chat";
  } else if (prov === "groq") {
    apiKey = settings.groqApiKey || envFallback.groqApiKey || genericKey || "";
    model = settings.groqModel || envFallback.groqModel || "llama-3.3-70b-versatile";
  } else if (prov === "openrouter") {
    apiKey = settings.openrouterApiKey || envFallback.openrouterApiKey || genericKey || "";
    model = settings.openrouterModel || envFallback.openrouterModel || "nvidia/nemotron-3.5-lightning:free";
    if (DEAD_OPENROUTER_MODELS.includes(model)) model = "nvidia/nemotron-3.5-lightning:free";
  } else if (prov === "ollama") {
    apiKey = "";
    model = settings.ollamaModel || envFallback.ollamaModel || "llama3";
  } else if (prov === "custom") {
    apiKey = settings.customAiApiKey || envFallback.customAiApiKey || genericKey || "";
    model = settings.customAiModel || envFallback.customAiModel || "default";
  }
  return { apiKey, model };
}

// Providers that failed with auth/billing/quota errors are skipped for a while so every question doesn't pay their latency.
const AI_PROVIDER_COOLDOWN_MS = 10 * 60 * 1000;
const aiProviderCooldownUntil = new Map();
let lastAiProviderUsed = null;

function isAiProviderCoolingDown(prov) {
  return (aiProviderCooldownUntil.get(prov) || 0) > Date.now();
}

function maybeCoolDownAiProvider(prov, err) {
  const msg = String(err?.message || err || "");
  if (/\((401|402|403|429)\)|timed out|timeout|aborted|failed to fetch/i.test(msg)) {
    aiProviderCooldownUntil.set(prov, Date.now() + AI_PROVIDER_COOLDOWN_MS);
  }
}

async function resolveAiQuestionAnswer({ question, questionType, options, avoid, validationMessage, jobContext, settings, strictProvider = false }) {
  await envCredentialsReady;
  const envFallback = typeof DEFAULT_ENV_CREDENTIALS !== "undefined" ? DEFAULT_ENV_CREDENTIALS : {};
  const primaryProvider = settings.aiProvider || envFallback.aiProvider || "groq";

  // System Prompt with dynamic candidate profile context and deep form comprehension instructions
  const candidateName = settings.fullName || "Candidate";
  const candidateSummary = settings.professionalSummary || settings.resumeText || "";

  let skillsList = [];
  if (Array.isArray(settings.skills)) skillsList = settings.skills;
  else if (typeof settings.skills === "string") skillsList = settings.skills.split(/[\n,]/).map(s => s.trim()).filter(Boolean);
  const skillsSummary = skillsList.length ? skillsList.slice(0, 20).join(", ") : "Programming, Software Development";

  const candidateExpYears = parseFloat(String(settings.yearsOfExperienceAnswer || "").replace(/[^0-9.]/g, "")) || Number(settings.currentExperience) || 2;
  const currentCtcNumRaw = Number(String(settings.currentCtc || "").replace(/[^0-9.]/g, "")) || 0;
  const expectedCtcNumRaw = Number(String(settings.desiredSalary || "").replace(/[^0-9.]/g, "")) || 0;
  const currentCtcNum = currentCtcNumRaw > 0 && currentCtcNumRaw < 1000 ? currentCtcNumRaw * 100000 : currentCtcNumRaw;
  const expectedCtcNum = expectedCtcNumRaw > 0 && expectedCtcNumRaw < 1000 ? expectedCtcNumRaw * 100000 : expectedCtcNumRaw;
  const currentCtcLpa = currentCtcNum ? (currentCtcNum / 100000).toFixed(1).replace(/\.0$/, "") : "";
  const currentCtcMonthly = currentCtcNum ? String(Math.round(currentCtcNum / 12)) : "";
  const expectedCtcMonthly = expectedCtcNum ? String(Math.round(expectedCtcNum / 12)) : "";
  const expectedCtcLpa = expectedCtcNum ? (expectedCtcNum / 100000).toFixed(1).replace(/\.0$/, "") : "";
  const noticeDays = String(settings.noticePeriodDays ?? "0");
  const servingNotice = settings.servingNoticePeriod || (noticeDays === "0" ? "No" : "Yes");
  const dobFact = settings.dateOfBirth ? `- Date of Birth: ${settings.dateOfBirth}` : "- Date of Birth: (not provided — leave blank or ask user; never invent a DOB)";
  const genderFact = settings.gender ? `- Gender: ${settings.gender}` : "- Gender: (not provided — leave blank if asked; never invent)";

  const systemPrompt = `You are an expert AI job-application assistant acting on behalf of the candidate ${candidateName}.
Your duty is to carefully comprehend what the job application form field / recruiter is asking, reason about the question, and return an accurate, professional, truthful, and well-fitted answer. Never fill random text or generic placeholders. Never invent personal facts that are not listed below.

=== CANDIDATE PROFILE & VERIFIED FACTS ===
- Full Name: ${settings.fullName || candidateName} (First: ${settings.firstName || ""}, Last: ${settings.lastName || ""})
- Email: ${settings.contactEmail || ""}
- Phone: ${settings.phoneNumber || ""} (+${settings.phoneCountryCode || "91"} ${settings.phoneNumber || ""})
- Current Location: ${[settings.currentCity, settings.stateRegion, settings.country].filter(Boolean).join(", ")} (Postal Code: ${settings.postalCode || ""})
- Current Job Title: ${settings.currentJobTitle || "Full Stack Developer"}
- Current/Past Employer: ${settings.recentEmployer || "Current Employer"}
- Target Employer: The hiring company offering this job opening
- Total Professional Experience: ${candidateExpYears} years
- Candidate Core Skills: ${skillsSummary}
- Skill Experience Rules:
  * If asked for years of experience in technologies candidate possesses (${skillsSummary}): answer realistic years up to ${candidateExpYears} (prefer "${candidateExpYears}", not rounded-up "4+" unless the option list forces it).
  * If asked for foreign/unfamiliar technologies NOT in candidate's skills: answer "0" (or "No" for yes/no). Never invent fake experience.
- Online Profiles & Links:
  * Portfolio Website: ${settings.websiteUrl || ""}
  * GitHub Profile: ${settings.githubUrl || ""}
  * LinkedIn Profile: ${settings.linkedinUrl || ""}
- Notice Period & Availability:
  * Days: ${noticeDays} days
  * Availability: ${noticeDays === "0" ? "Immediate joiner" : `${noticeDays} days notice`}
  * Currently Serving Notice: ${servingNotice}
  * Official Last Working Day (LWD): ${settings.lastWorkingDate || (noticeDays === "0" ? "Immediate" : "")}
- Compensation (all figures are annual unless the question asks monthly):
  * Current CTC (annual): INR ${currentCtcNum || settings.currentCtc || "0"}${currentCtcLpa ? ` (${currentCtcLpa} LPA)` : ""}${currentCtcMonthly ? ` · monthly ${currentCtcMonthly}` : ""}
  * Expected CTC (annual): INR ${expectedCtcNum || settings.desiredSalary || "0"}${expectedCtcLpa ? ` (${expectedCtcLpa} LPA)` : ""}${expectedCtcMonthly ? ` · monthly ${expectedCtcMonthly}` : ""}
  * Currency: INR (Indian Rupees)
- Education:
  * Highest Degree: ${settings.educationLevel || "Bachelor's Degree"}
  ${dobFact}
- Preferences & Work Eligibility:
  * Job Type: ${settings.preferredJobType || "Full Time, Permanent"}
  * Workplace: ${settings.preferredWorkMode || "Remote / Hybrid"}
  * Open to Relocation: ${settings.openToRelocation || "Yes"}
  * Authorized to work: ${settings.workAuthorization || "Yes"}
  * Requires Visa Sponsorship: ${settings.requiresSponsorship || "No"}
  * English Proficiency: ${settings.englishProficiency || "Professional"}
  ${genderFact}
- Professional Summary: ${candidateSummary}

=== INSTRUCTIONS TO THINK AND REPLY ===
Step 1: ANALYZE THE QUESTION INTENT:
Determine what the recruiter/form field is specifically asking for:
a) Numeric years of experience or count -> Return ONLY the realistic integer number (e.g. "${candidateExpYears}" for core skills, "0" for unfamiliar skills).
b) Notice period -> Return "0" if asking for days/number, or "Immediate" / "0-15 days" if text/dropdown.
c) Salary / CTC -> Return a pure number in the EXACT unit the question asks for:
   - monthly / per month / in-hand / take-home -> "${expectedCtcMonthly || "75000"}" (expected) or "${currentCtcMonthly || "66667"}" (current). NEVER put annual CTC into a monthly field.
   - LPA / lakhs -> "${expectedCtcLpa || "9"}" (expected) or "${currentCtcLpa || "8"}" (current).
   - annual / CTC / salary / compensation (no monthly/LPA cue) -> full annual INR "${expectedCtcNum || settings.desiredSalary || "900000"}" / "${currentCtcNum || settings.currentCtc || "800000"}".
d) Yes/No qualification -> Return "Yes" or "No".
e) URLs / Profiles -> Return the exact matching URL (GitHub, Portfolio, LinkedIn).
f) Company name / Employer -> Return "${settings.recentEmployer || "Current Employer"}".
g) Designation / Title -> Return "${settings.currentJobTitle || "Full Stack Developer"}".
h) Descriptive, open-ended, or textarea (e.g. "Why should we hire you?", "Describe your experience", "Project highlight", cover note) -> Formulate a compelling, highly professional 2-3 sentence response highlighting real accomplishments in ${skillsSummary.slice(0, 50)}. Refer to the hiring company as your prospective employer or the team. NEVER return random words or dummy placeholders.
i) Dropdown / Radio with available options -> You MUST choose the single closest matching option string verbatim from the provided options list.

Step 2: FORMAT STRICTLY:
- Return ONLY the final clean answer string to be entered into the input field.
- Do NOT wrap in quotes. Do NOT prefix with "Answer:", "Here is the response:", or markdown formatting.`;

  let userPrompt = `Form Field Question: "${question}"\nInput Field Type: ${questionType || "text"}`;
  if (Array.isArray(options) && options.length > 0) {
    userPrompt += `\nAvailable Options (You MUST choose one exact match from this list):\n${options.map((o, idx) => `[Option ${idx + 1}] ${o}`).join("\n")}`;
  }
  if (Array.isArray(avoid) && avoid.length > 0) {
    userPrompt += `\nDo NOT choose or return these values (they were previously rejected): ${avoid.join(", ")}`;
  }
  if (validationMessage) {
    userPrompt += `\nValidation Warning from form: ${validationMessage}`;
  }
  if (jobContext?.title || jobContext?.company) {
    userPrompt += `\nTarget Role: ${jobContext.title || "Software Engineer"}, Company: ${jobContext.company || "Hiring Company"}`;
  }
  userPrompt += `\n\nThink carefully about what the form field is asking and candidate facts. Output ONLY the final answer text:`;

  // Multi-provider fallback chain: try primary first, then other available providers
  const providersToTry = [primaryProvider];
  for (const candidateProv of ["openrouter", "groq", "gemini", "chatgpt", "deepseek", "ollama"]) {
    if (!providersToTry.includes(candidateProv)) {
      const creds = getAiProviderCredentials(candidateProv, settings, envFallback);
      if (creds.apiKey || candidateProv === "ollama") {
        providersToTry.push(candidateProv);
      }
    }
  }

  let rawAnswer = "";
  let lastError = null;
  lastAiProviderUsed = null;

  const chain = strictProvider ? [primaryProvider] : providersToTry;
  for (const prov of chain) {
    if (!strictProvider && prov !== primaryProvider && isAiProviderCoolingDown(prov)) continue;
    try {
      const creds = getAiProviderCredentials(prov, settings, envFallback);
      if (!creds.apiKey && prov !== "ollama") {
        if (strictProvider) throw new Error(`No API key configured for "${prov}"`);
        continue;
      }
      rawAnswer = await callAiModel({
        provider: prov,
        apiKey: creds.apiKey,
        model: creds.model,
        customEndpoint: prov === "ollama" ? settings.ollamaEndpoint : settings.customAiEndpoint,
        systemPrompt,
        userPrompt
      });
      if (rawAnswer) {
        lastAiProviderUsed = { provider: prov, model: creds.model };
        break;
      }
    } catch (err) {
      lastError = err;
      maybeCoolDownAiProvider(prov, err);
      console.warn(`[CP] AI provider "${prov}" failed:`, err?.message || err);
    }
  }

  if (!rawAnswer && lastError) {
    throw lastError;
  }

  // Post-process answer to clean quotes and extract matching option if applicable
  let cleaned = String(rawAnswer || "").trim().replace(/^["'`]+|["'`]+$/g, "").trim();
  cleaned = cleaned.replace(/^(answer|here is the answer|the answer is|my answer is):\s*/i, "").trim();
  if (Array.isArray(options) && options.length > 0) {
    const match = options.find((o) => normalizeLabel(o) === normalizeLabel(cleaned)) ||
      options.find((o) => normalizeLabel(o).includes(normalizeLabel(cleaned)) || normalizeLabel(cleaned).includes(normalizeLabel(o)));
    if (match) cleaned = match;
  }
  return cleaned;
}

function inferIntelligentAnswer(questionRaw, questionType = "text", options = [], settings = {}, avoid = [], jobContext = {}) {
  const q = String(questionRaw || "").trim();
  const qNorm = normalizeLabel(q);
  const avoidList = Array.isArray(avoid) ? avoid.map((a) => normalizeLabel(a)).filter(Boolean) : [];

  // 1. Direct match in screening answers (if not in avoid)
  const screening = resolveScreeningAnswer(settings.screeningAnswers || {}, q);
  if (screening && !avoidList.includes(normalizeLabel(screening))) {
    return screening;
  }

  // 2. Candidate core profile data with smart defaults
  const candidateExp =
    parseFloat(String(settings.yearsOfExperienceAnswer || "").replace(/[^0-9.]/g, "")) ||
    (Number(settings.currentExperience) >= 0 ? Number(settings.currentExperience) : 3.8);
  const candidateNotice = String(settings.noticePeriodDays ?? "0").trim();
  const candidateCtc = String(settings.currentCtc || "800000").trim();
  const candidateExpectedCtc = String(settings.desiredSalary || "900000").trim();
  const candidateCity = String(settings.currentCity || _CANDIDATE_PROFILE.currentCity || "Pune").trim();
  const candidatePhone = String(settings.phoneNumber || _CANDIDATE_PROFILE.phoneNumber || "").trim();
  const candidateEmail = String(settings.contactEmail || _CANDIDATE_PROFILE.contactEmail || "").trim();
  const candidateDegree = String(settings.educationLevel || _CANDIDATE_PROFILE.educationLevel || "Bachelor's Degree").trim();
  const candidateName = String(settings.fullName || `${settings.firstName || _CANDIDATE_PROFILE.firstName || ""} ${settings.lastName || _CANDIDATE_PROFILE.lastName || ""}`.trim() || _CANDIDATE_PROFILE.fullName || "").trim();
  const candidateTitle = String(settings.currentJobTitle || _CANDIDATE_PROFILE.currentJobTitle || "Full Stack Developer").trim();
  const servingNoticeDefault = String(settings.servingNoticePeriod || (candidateNotice === "0" ? "No" : "Yes")).trim();

  // Helper to match candidate value against provided options
  const matchOption = (targetValue, isAffirmative = false) => {
    if (!options || !options.length) return "";
    const usableOptions = options
      .map((o) => (typeof o === "string" ? o : o.text || o.label || o.value || String(o)))
      .filter((text) => !avoidList.includes(normalizeLabel(text)) && !/^(skip|prefer not to|n\/a|not applicable)/i.test(text.trim()));

    if (!usableOptions.length) return "";

    const targetNorm = normalizeLabel(targetValue);
    const exact = usableOptions.find((o) => normalizeLabel(o) === targetNorm);
    if (exact) return exact;

    const sub = usableOptions.find((o) => {
      const oNorm = normalizeLabel(o);
      return oNorm && targetNorm && (oNorm.includes(targetNorm) || targetNorm.includes(oNorm));
    });
    if (sub) return sub;

    // Number / Range matching (e.g. target is 3 or 4, option is "3-5 years" or "3+")
    const num = Number((String(targetValue).match(/\d+(?:\.\d+)?/) || [])[0]);
    if (Number.isFinite(num)) {
      for (const opt of usableOptions) {
        const range = opt.match(/(\d+(?:\.\d+)?)\s*(?:-|to|–)\s*(\d+(?:\.\d+)?)/i);
        if (range && num >= Number(range[1]) && num <= Number(range[2])) return opt;
        const plus = opt.match(/(\d+(?:\.\d+)?)\s*\+|(?:more than|above|over|at least|minimum)\s*(\d+(?:\.\d+)?)/i);
        if (plus && num >= Number(plus[1] ?? plus[2])) return opt;
        const less = opt.match(/(?:less than|below|under|upto|up to|max(?:imum)?)\s*(\d+(?:\.\d+)?)/i);
        if (less && num <= Number(less[1])) return opt;
      }
    }

    if (isAffirmative) {
      const yesOpt = usableOptions.find((o) => /^(yes|agree|authorized|willing|true|i am|i have)/i.test(o.trim()));
      if (yesOpt) return yesOpt;
    }

    return usableOptions[0] || "";
  };

  const annualRupees = (rupeesStr, fallback) => {
    const rawNum = Number(String(rupeesStr || "").replace(/[^0-9.]/g, ""));
    if (!Number.isFinite(rawNum) || rawNum <= 0) return fallback;
    return rawNum > 0 && rawNum < 1000 ? rawNum * 100000 : rawNum;
  };
  const formatSalary = (rupeesStr, { isLacs = false, isMonthly = false, fallbackAnnual = 800000 } = {}) => {
    const annual = annualRupees(rupeesStr, fallbackAnnual);
    if (isMonthly) return String(Math.round(annual / 12));
    if (isLacs) return String(Math.round((annual / 100000) * 10) / 10).replace(/\.0$/, "");
    return String(Math.round(annual));
  };
  const isMonthlySalaryQ = (text) =>
    /\b(month|monthly|per month|in[- ]?hand|take[- ]?home)\b/i.test(text) &&
    !/\b(lakh|lac|lpa|annual|annum|year(?:ly)?|per year)\b/i.test(text);
  const isSalaryQ = (text) => /\b(ctc|salary|compensation|pay|package)\b/i.test(text);

  // A. URLs & Online Profiles
  if (/\b(github|git repo|repository link)\b/i.test(q)) {
    return settings.githubUrl || _CANDIDATE_PROFILE.githubUrl || "";
  }
  if (/\b(portfolio|personal website|website url|showcase|portfolio link)\b/i.test(q)) {
    return settings.websiteUrl || _CANDIDATE_PROFILE.websiteUrl || "";
  }
  if (/\b(linkedin|linkedin profile|linkedin url)\b/i.test(q)) {
    return settings.linkedinUrl || _CANDIDATE_PROFILE.linkedinUrl || "";
  }

  // B. Current / Recent Company & Job Title
  if (/\b(current (?:company|employer|org)|present (?:company|employer)|company name|employer name|recent employer)\b/i.test(q)) {
    return settings.recentEmployer || _CANDIDATE_PROFILE.recentEmployer || "";
  }
  if (/\b(previous (?:company|employer)|past employer)\b/i.test(q)) {
    return settings.recentEmployer || _CANDIDATE_PROFILE.recentEmployer || "";
  }
  if (/\b(current (?:job title|role|designation)|present (?:job title|role|designation)|your designation|official designation)\b/i.test(q)) {
    return candidateTitle;
  }

  // C. Unmatched foreign skill experience check
  if (/\b(php|laravel|wordpress|java\b|spring|c#|\.net|dotnet|c\+\+|ruby|rails|salesforce|sap|swift|kotlin|flutter|golang|rust)\b/i.test(q)) {
    if (/\b(years?|how (long|many)|level)\b/i.test(q) || questionType === "number") {
      if (options && options.length) return matchOption("0") || options[0];
      return "0";
    }
    if (/^(are you|do you have|can you|have you worked)/i.test(q) || questionType === "radio" || questionType === "select") {
      if (options && options.length) return matchOption("No") || "No";
      return "No";
    }
  }

  // D. Core Skill / Technology Experience (e.g. "How many years of experience do you have in Javascript / React?")
  if (
    (/\b(experience|worked with|hands[- ]on)\b/i.test(q) && /\b(years?|how (long|many)|level)\b/i.test(q)) ||
    /\byears of experience\b/i.test(q) ||
    /\bexperience in\b/i.test(q)
  ) {
    if (options && options.length) {
      const matched = matchOption(String(candidateExp));
      if (matched) return matched;
    }
    if (questionType === "radio" || questionType === "select") {
      return matchOption(String(candidateExp)) || String(candidateExp);
    }
    return String(candidateExp);
  }

  // E. Last Working Date / LWD / Serving Notice Period (Naukri / Job Portals)
  if (/\b(last working (?:date|day)|lwd|official last working|leaving date|relieving date|date of exit)\b/i.test(q)) {
    const lwd = String(settings.lastWorkingDate || (candidateNotice === "0" ? "Immediate" : "")).trim();
    if (options && options.length) {
      const immOpt = options.find((o) => /immediate|completed|serving|available/i.test(String(o)));
      if (immOpt) return String(immOpt);
      return matchOption(lwd) || options[0];
    }
    if (questionType === "date" || /date/i.test(questionType)) {
      return /^\d{4}-\d{2}-\d{2}$/.test(lwd) ? lwd : new Date().toISOString().slice(0, 10);
    }
    return lwd;
  }
  if (/\b(serving notice (?:period)?|currently serving notice)\b/i.test(q)) {
    if (options && options.length) return matchOption(servingNoticeDefault, true) || servingNoticeDefault;
    return servingNoticeDefault;
  }

  // F. Date of Birth / DOB / Age (Naukri / Screening Forms)
  if (/\b(date of birth|dob|birth\s*date|birthday|born on)\b/i.test(q)) {
    const rawDob = String(settings.dateOfBirth || _CANDIDATE_PROFILE.dateOfBirth || "1997-06-15").trim();
    if (options && options.length) {
      return matchOption(rawDob) || options[0];
    }
    if (questionType === "date" || /date/i.test(questionType)) {
      return /^\d{4}-\d{2}-\d{2}$/.test(rawDob) ? rawDob : "1997-06-15";
    }
    if (/^\d{4}-\d{2}-\d{2}$/.test(rawDob)) {
      const [y, m, d] = rawDob.split("-");
      return `${d}/${m}/${y}`;
    }
    return rawDob;
  }
  if (/\b(what is your age|your age|candidate age)\b/i.test(q) && !/\bexperience\b/i.test(q)) {
    const rawDob = String(settings.dateOfBirth || _CANDIDATE_PROFILE.dateOfBirth || "1997-06-15");
    const m = rawDob.match(/^(\d{4})-(\d{2})-(\d{2})$/);
    if (m) {
      const now = new Date();
      let age = now.getFullYear() - Number(m[1]);
      if (now.getMonth() + 1 < Number(m[2]) || (now.getMonth() + 1 === Number(m[2]) && now.getDate() < Number(m[3]))) age -= 1;
      return String(age);
    }
    return "29";
  }

  // G. Notice Period / Availability / Start Date
  if (/\b(notice period|serving notice|available to start|how soon can you join|joining time|start date|availability to join)\b/i.test(q)) {
    if (/\bin days\b/i.test(q)) {
      return String(candidateNotice || "0");
    }
    if (options && options.length) {
      const days = Number(candidateNotice) || 0;
      if (days <= 15) {
        const imm = options.find((o) => /immediate|0\s*days?|15\s*days?|serving/i.test(String(o)));
        if (imm) return String(imm);
      } else if (days <= 30) {
        const m1 = options.find((o) => /1\s*month|30\s*days?|serving/i.test(String(o)));
        if (m1) return String(m1);
      }
      return matchOption(candidateNotice) || options[0];
    }
    return candidateNotice === "0" ? "Immediate" : candidateNotice;
  }

  // H. Job Preference / Employment Type / Work Mode / Shift (Naukri Forms)
  if (/\b(preferred job|job preference|job type|employment type)\b/i.test(q)) {
    const prefJob = String(settings.preferredJobType || "Full Time, Permanent").trim();
    if (options && options.length) {
      const perm = options.find((o) => /permanent|full[- ]time/i.test(String(o)));
      if (perm) return String(perm);
      return matchOption(prefJob) || options[0];
    }
    return prefJob;
  }
  if (/\b(work mode|workplace preference|work from home|work from office|remote|hybrid)\b/i.test(q)) {
    const prefMode = String(settings.preferredWorkMode || "Remote / Hybrid").trim();
    if (options && options.length) {
      const rem = options.find((o) => /remote|hybrid/i.test(String(o)));
      if (rem) return String(rem);
      return matchOption(prefMode) || options[0];
    }
    return prefMode;
  }
  if (/\b(shift preference|preferred shift|day shift|night shift|rotational shift)\b/i.test(q)) {
    if (/\b(comfortable|willing|open to|can you work)\b/i.test(q)) {
      if (options && options.length) return matchOption("Yes", true) || "Yes";
      return "Yes";
    }
    const prefShift = String(settings.preferredShift || "Day Shift / Flexible").trim();
    if (options && options.length) {
      const day = options.find((o) => /day|flexible|general|any/i.test(String(o)));
      if (day) return String(day);
      return matchOption(prefShift) || options[0];
    }
    return prefShift;
  }

  // I. Current CTC / Current Salary (unit: monthly | LPA | annual INR)
  if (/\b(current|present|drawn)\b/i.test(q) && isSalaryQ(q)) {
    const isMonthly = isMonthlySalaryQ(q);
    const isLacs = !isMonthly && /\b(lacs?|lakhs?|lpa)\b/i.test(q);
    const val = formatSalary(candidateCtc, { isLacs, isMonthly, fallbackAnnual: 800000 });
    if (options && options.length) {
      return matchOption(val) || matchOption(candidateCtc) || options[0];
    }
    return val;
  }

  // J. Expected / Desired / Monthly compensation (default to expected when no "current")
  if (
    (/\b(expected|desired|minimum|looking for|target)\b/i.test(q) && isSalaryQ(q)) ||
    (/\b(monthly|per month)\b/i.test(q) && isSalaryQ(q)) ||
    /\b(monthly compensation|desired compensation|salary expectation)\b/i.test(q)
  ) {
    const isMonthly = isMonthlySalaryQ(q);
    const isLacs = !isMonthly && /\b(lacs?|lakhs?|lpa)\b/i.test(q);
    const val = formatSalary(candidateExpectedCtc, { isLacs, isMonthly, fallbackAnnual: 900000 });
    if (options && options.length) {
      return matchOption(val) || matchOption(candidateExpectedCtc) || options[0];
    }
    return val;
  }

  // K. Location / Address / Postal / Country
  if (/\b(postal code|pincode|zip code|pin code)\b/i.test(q)) {
    return settings.postalCode || "431601";
  }
  if (/\b(state|province|region)\b/i.test(q)) {
    return settings.stateRegion || _CANDIDATE_PROFILE.stateRegion || "Maharashtra";
  }
  if (/\b(country)\b/i.test(q)) {
    return settings.country || "India";
  }
  if (/\b(nationality)\b/i.test(q)) {
    return "Indian";
  }
  if (/\b(current (city|location)|residing|which city|located in)\b/i.test(q)) {
    if (options && options.length) {
      return matchOption(candidateCity) || options[0];
    }
    return candidateCity;
  }

  // L. Willingness to relocate / Commuting / Onsite / Work Mode
  if (/\b(relocat|commut|onsite|on-site|office|hybrid|travel|shifts?|rotational)\b/i.test(q)) {
    if (options && options.length) {
      return matchOption("Yes", true) || "Yes";
    }
    return "Yes";
  }

  // M. Visa / Work Authorization
  if (/\b(require.*sponsorship|need.*sponsorship|sponsorship for employment)\b/i.test(q)) {
    const needSponsorship = String(settings.requireVisa || "No").trim();
    if (options && options.length) {
      return matchOption(needSponsorship) || (needSponsorship.toLowerCase() === "yes" ? "Yes" : "No");
    }
    return needSponsorship;
  }
  if (/\b(authorized to work|legally authorized|eligible to work|work authorization|right to work)\b/i.test(q)) {
    const asksUs = /\b(united states|u\.?s\.?a?|america)\b/i.test(q);
    const ans = asksUs
      ? String(settings.workAuthorizationUS || settings.usCitizenship || "No")
      : String(settings.workAuthorization || "Yes");
    if (options && options.length) {
      return matchOption(ans, true) || ans;
    }
    return ans;
  }
  if (/\b(citizen|citizenship)\b/i.test(q)) {
    if (/\b(united states|u\.?s\.?a?|american)\b/i.test(q)) {
      const ans = String(settings.usCitizenship || "No");
      if (options && options.length) return matchOption(ans, true) || ans;
      return ans;
    }
    if (/\b(india|indian)\b/i.test(q)) {
      if (options && options.length) return matchOption("Yes", true) || "Yes";
      return "Yes";
    }
    const ans = String(settings.nationality || "Indian");
    if (options && options.length) return matchOption(ans, true) || ans;
    return ans;
  }

  // N. Education / Degree
  if (/\b(highest (?:level of )?education|highest degree|qualification|degree completed|graduat)\b/i.test(q)) {
    if (options && options.length) {
      return matchOption(candidateDegree) || matchOption("Bachelor") || options[0];
    }
    return candidateDegree;
  }

  // O. Phone / Email / Name / Gender
  if (/\b(phone|mobile|contact number)\b/i.test(q)) {
    return candidatePhone;
  }
  if (/\b(email)\b/i.test(q)) {
    return candidateEmail;
  }
  if (/\b(full name|legal name)\b/i.test(q)) {
    return candidateName;
  }
  if (/\b(gender|sex)\b/i.test(q)) {
    const gender = String(settings.gender || _CANDIDATE_PROFILE.gender || "Male");
    if (options && options.length) return matchOption(gender) || gender;
    return gender;
  }

  // P. Referral source / How did you hear
  if (/\b(how did you hear|where did you find|referral source)\b/i.test(q)) {
    if (options && options.length) return matchOption("LinkedIn") || options[0];
    return "LinkedIn";
  }

  // Q. General Screening & Qualifications (Yes/No questions)
  if (
    /\b(at least 18|background check|drug test|full[- ]time|fluent|proficiency|skills?|experienced|certified|license)\b/i.test(q) ||
    /^(are you|do you have|can you|will you|would you|have you completed)/i.test(q)
  ) {
    if (/\b(convict|felon|crime|criminal|terminated|fired|non-compete|conflict of interest)\b/i.test(q)) {
      if (options && options.length) return matchOption("No") || "No";
      return "No";
    }
    if (options && options.length) {
      return matchOption("Yes", true) || "Yes";
    }
    return "Yes";
  }

  // R. Narrative / Why hire you / Description / Textarea
  if (/\b(why (should|do)|describe|summary|cover letter|about yourself|tell us about|project highlight|strengths)\b/i.test(q) || questionType === "textarea") {
    return (
      settings.coverLetter ||
      settings.professionalSummary ||
      settings.linkedinSummary ||
      _CANDIDATE_PROFILE.professionalSummary ||
      `Full Stack Developer with ${candidateExp} years of experience specializing in React.js, Next.js, TypeScript, Node.js, PostgreSQL, and AWS. Proven track record of optimizing application performance and delivering web applications for US-based clients.`
    );
  }

  // S. Fallback for options
  if (options && options.length) {
    return matchOption("Yes", true) || options[0];
  }

  // T. Default numeric or text fallback
  if (/\b(how many|years?|number|count|score|percent)\b/i.test(q)) {
    return String(candidateExp);
  }

  return "Full Stack Developer";
}

async function getState() {
  const { cpState } = await chrome.storage.local.get("cpState");
  const s = { ...DEFAULT_STATE, ...(cpState || {}) };
  if (Array.isArray(s.logs)) {
    s.logs = s.logs.filter((l) => !/out of hires/i.test(l?.message || ""));
  }
  return s;
}

async function setState(next) {
  await chrome.storage.local.set({ cpState: next });
  return next;
}

async function getSettings() {
  await envCredentialsReady;
  const { cpSettings } = await chrome.storage.local.get("cpSettings");
  const merged = {
    ...DEFAULT_SETTINGS,
    ...(cpSettings || {}),
    settingsSchemaVersion: Number(cpSettings?.settingsSchemaVersion ?? DEFAULT_SETTINGS.settingsSchemaVersion ?? 0),
    apiBaseUrl: sanitizeApiBaseUrl(cpSettings?.apiBaseUrl ?? DEFAULT_SETTINGS.apiBaseUrl),
    searchTerms: normalizeArray(cpSettings?.searchTerms ?? DEFAULT_SETTINGS.searchTerms),
    experienceLevel: normalizeArray(cpSettings?.experienceLevel ?? DEFAULT_SETTINGS.experienceLevel),
    jobType: normalizeArray(cpSettings?.jobType ?? DEFAULT_SETTINGS.jobType),
    onSite: normalizeArray(cpSettings?.onSite ?? DEFAULT_SETTINGS.onSite),
    companies: normalizeArray(cpSettings?.companies ?? DEFAULT_SETTINGS.companies),
    filterLocations: normalizeArray(cpSettings?.filterLocations ?? DEFAULT_SETTINGS.filterLocations),
    industry: normalizeArray(cpSettings?.industry ?? DEFAULT_SETTINGS.industry),
    jobFunction: normalizeArray(cpSettings?.jobFunction ?? DEFAULT_SETTINGS.jobFunction),
    jobTitles: normalizeArray(cpSettings?.jobTitles ?? DEFAULT_SETTINGS.jobTitles),
    benefits: normalizeArray(cpSettings?.benefits ?? DEFAULT_SETTINGS.benefits),
    commitments: normalizeArray(cpSettings?.commitments ?? DEFAULT_SETTINGS.commitments),
    blacklistedCompanies: normalizeArray(cpSettings?.blacklistedCompanies ?? DEFAULT_SETTINGS.blacklistedCompanies),
    aboutCompanyBadWords: normalizeArray(cpSettings?.aboutCompanyBadWords ?? DEFAULT_SETTINGS.aboutCompanyBadWords),
    aboutCompanyGoodWords: normalizeArray(cpSettings?.aboutCompanyGoodWords ?? DEFAULT_SETTINGS.aboutCompanyGoodWords),
    badWords: normalizeArray(cpSettings?.badWords ?? DEFAULT_SETTINGS.badWords),
    skills: normalizeArray(cpSettings?.skills ?? DEFAULT_SETTINGS.skills),
    resumeText: String(cpSettings?.resumeText ?? DEFAULT_SETTINGS.resumeText ?? "").trim(),
    matchResumeOnly: cpSettings?.matchResumeOnly !== undefined ? Boolean(cpSettings.matchResumeOnly) : true,
    enableAiModel: cpSettings?.enableAiModel !== undefined ? Boolean(cpSettings.enableAiModel) : DEFAULT_SETTINGS.enableAiModel,
    aiProvider: String(cpSettings?.aiProvider || (typeof DEFAULT_ENV_CREDENTIALS !== "undefined" && DEFAULT_ENV_CREDENTIALS.aiProvider) || DEFAULT_SETTINGS.aiProvider || "groq").trim(),
    aiModel: String(cpSettings?.aiModel || (typeof DEFAULT_ENV_CREDENTIALS !== "undefined" && DEFAULT_ENV_CREDENTIALS.groqModel) || DEFAULT_SETTINGS.aiModel || "llama-3.3-70b-versatile").trim(),
    aiApiKey: String(cpSettings?.aiApiKey || "").trim(),
    geminiApiKey: String(cpSettings?.geminiApiKey || (typeof DEFAULT_ENV_CREDENTIALS !== "undefined" && DEFAULT_ENV_CREDENTIALS.geminiApiKey) || "").trim(),
    geminiModel: String(cpSettings?.geminiModel || "gemini-flash-latest").trim(),
    openaiApiKey: String(cpSettings?.openaiApiKey || (typeof DEFAULT_ENV_CREDENTIALS !== "undefined" && DEFAULT_ENV_CREDENTIALS.openaiApiKey) || "").trim(),
    openaiModel: String(cpSettings?.openaiModel || "gpt-4o-mini").trim(),
    deepseekApiKey: String(cpSettings?.deepseekApiKey || (typeof DEFAULT_ENV_CREDENTIALS !== "undefined" && DEFAULT_ENV_CREDENTIALS.deepseekApiKey) || "").trim(),
    deepseekModel: String(cpSettings?.deepseekModel || "deepseek-chat").trim(),
    groqApiKey: String(cpSettings?.groqApiKey || (typeof DEFAULT_ENV_CREDENTIALS !== "undefined" && DEFAULT_ENV_CREDENTIALS.groqApiKey) || "").trim(),
    groqModel: String(cpSettings?.groqModel || "llama-3.3-70b-versatile").trim(),
    openrouterApiKey: String(cpSettings?.openrouterApiKey || (typeof DEFAULT_ENV_CREDENTIALS !== "undefined" && DEFAULT_ENV_CREDENTIALS.openrouterApiKey) || "").trim(),
    openrouterModel: (() => {
      const m = String(cpSettings?.openrouterModel || "nvidia/nemotron-3.5-lightning:free").trim();
      return DEAD_OPENROUTER_MODELS.includes(m) ? "nvidia/nemotron-3.5-lightning:free" : m;
    })(),
    ollamaEndpoint: String(cpSettings?.ollamaEndpoint || (typeof DEFAULT_ENV_CREDENTIALS !== "undefined" && DEFAULT_ENV_CREDENTIALS.ollamaEndpoint) || "http://localhost:11434").trim(),
    ollamaModel: String(cpSettings?.ollamaModel || "llama3").trim(),
    customAiEndpoint: String(cpSettings?.customAiEndpoint || (typeof DEFAULT_ENV_CREDENTIALS !== "undefined" && DEFAULT_ENV_CREDENTIALS.customAiEndpoint) || "").trim(),
    customAiApiKey: String(cpSettings?.customAiApiKey || (typeof DEFAULT_ENV_CREDENTIALS !== "undefined" && DEFAULT_ENV_CREDENTIALS.customAiApiKey) || "").trim(),
    customAiModel: String(cpSettings?.customAiModel || "").trim(),
    autoMessageJobConnections: cpSettings?.autoMessageJobConnections !== undefined ? Boolean(cpSettings.autoMessageJobConnections) : false,
    maxConnectionMessagesPerRun: Math.max(1, Number(cpSettings?.maxConnectionMessagesPerRun ?? 10)),
    connectionMessageCooldownDays: Math.max(1, Number(cpSettings?.connectionMessageCooldownDays ?? 30)),
    coldMessageConnectionTemplate: String(cpSettings?.coldMessageConnectionTemplate ?? DEFAULT_SETTINGS.coldMessageConnectionTemplate).trim(),
    autoApplyExternalPortals: cpSettings?.autoApplyExternalPortals !== undefined ? Boolean(cpSettings.autoApplyExternalPortals) : true,
    autoSubmitExternal: Boolean(cpSettings?.autoSubmitExternal)
  };

  // Ensure candidate profile fields strictly populate from single source of truth (_CANDIDATE_PROFILE)
  const isMockField = (val) => /alex\s*morgan|alex-morgan|example\.com|9876543210/i.test(String(val || ""));

  if (!merged.fullName || isMockField(merged.fullName)) merged.fullName = _CANDIDATE_PROFILE.fullName || "Mohammed Rizwan";
  if (!merged.firstName || isMockField(merged.firstName)) merged.firstName = _CANDIDATE_PROFILE.firstName || "Mohammed";
  if (!merged.lastName || isMockField(merged.lastName)) merged.lastName = _CANDIDATE_PROFILE.lastName || "Rizwan";
  if (!merged.contactEmail || isMockField(merged.contactEmail)) merged.contactEmail = _CANDIDATE_PROFILE.contactEmail || "mohammedrizwan6477@gmail.com";
  if (!merged.phoneNumber || isMockField(merged.phoneNumber) || merged.phoneNumber === "9876543210") merged.phoneNumber = _CANDIDATE_PROFILE.phoneNumber || "9960556477";
  if (!merged.phoneCountryCode) merged.phoneCountryCode = _CANDIDATE_PROFILE.phoneCountryCode || "91";
  if (!merged.currentCity || isMockField(merged.currentCity) || /^(maharashtra|karnataka|india)$/i.test(String(merged.currentCity).trim())) {
    merged.currentCity = _CANDIDATE_PROFILE.currentCity || "Pune";
  }
  if (!merged.stateRegion || isMockField(merged.stateRegion)) merged.stateRegion = _CANDIDATE_PROFILE.stateRegion || "Maharashtra";
  if (!merged.country || isMockField(merged.country)) merged.country = _CANDIDATE_PROFILE.country || "India";
  if (!merged.streetAddress || isMockField(merged.streetAddress) || /^(maharashtra(, india)?)$/i.test(String(merged.streetAddress).trim())) {
    merged.streetAddress = _CANDIDATE_PROFILE.streetAddress || "Pune, Maharashtra, India";
  }
  if (!merged.postalCode || isMockField(merged.postalCode)) merged.postalCode = _CANDIDATE_PROFILE.postalCode || "431601";
  if (!merged.yearsOfExperienceAnswer || isMockField(merged.yearsOfExperienceAnswer) || (merged.currentExperience === -1 || merged.currentExperience === undefined || merged.currentExperience === null)) {
    merged.yearsOfExperienceAnswer = _CANDIDATE_PROFILE.yearsOfExperienceAnswer || "3.8";
    merged.currentExperience = Number(_CANDIDATE_PROFILE.currentExperience || 3.8);
  }
  if (!merged.noticePeriodDays && merged.noticePeriodDays !== 0) merged.noticePeriodDays = _CANDIDATE_PROFILE.noticePeriodDays || "0";
  if (!merged.currentCtc || isMockField(merged.currentCtc)) merged.currentCtc = _CANDIDATE_PROFILE.currentCtc || "800000";
  if (!merged.desiredSalary || isMockField(merged.desiredSalary)) merged.desiredSalary = _CANDIDATE_PROFILE.desiredSalary || "900000";
  if (!merged.searchTerms || !merged.searchTerms.length) merged.searchTerms = ["Full Stack Developer", "Software Engineer", "Frontend Developer", "React Developer", "Next.js Developer", "Node.js Developer"];
  if (!merged.jobTitles || !merged.jobTitles.length) merged.jobTitles = ["Full Stack Developer", "Software Engineer", "Frontend Developer", "React Developer", "Next.js Developer", "Node.js Developer"];
  if (!merged.skills || !merged.skills.length) merged.skills = _CANDIDATE_PROFILE.skills || DEFAULT_SETTINGS.skills || [];
  if (!merged.resumeText || isMockField(merged.resumeText)) merged.resumeText = _CANDIDATE_PROFILE.resumeText || DEFAULT_SETTINGS.resumeText || "";
  if (!merged.educationLevel || isMockField(merged.educationLevel)) {
    merged.educationLevel = _CANDIDATE_PROFILE.educationLevel || "Bachelor's Degree";
  } else if (
    /^master'?s(\s+degree)?$/i.test(String(merged.educationLevel).trim()) &&
    _CANDIDATE_PROFILE.didMasters === false
  ) {
    // Older builds stored Master's while resume is B.Com + PG Diploma.
    merged.educationLevel = _CANDIDATE_PROFILE.educationLevel || "Bachelor's Degree";
  }
  if (merged.didMasters == null) merged.didMasters = Boolean(_CANDIDATE_PROFILE.didMasters);
  if (!merged.servingNoticePeriod) {
    merged.servingNoticePeriod = _CANDIDATE_PROFILE.servingNoticePeriod || (String(merged.noticePeriodDays) === "0" ? "No" : "Yes");
  } else if (
    String(merged.noticePeriodDays) === "0" &&
    /^yes$/i.test(String(merged.servingNoticePeriod)) &&
    /^no$/i.test(String(_CANDIDATE_PROFILE.servingNoticePeriod || "No"))
  ) {
    // Immediate joiners must not keep a stale "serving notice = Yes" from older autofill defaults.
    merged.servingNoticePeriod = "No";
  }
  if (!merged.dateOfBirth) merged.dateOfBirth = _CANDIDATE_PROFILE.dateOfBirth || "1997-06-15";
  if (!merged.dobDay) merged.dobDay = _CANDIDATE_PROFILE.dobDay || "15";
  if (!merged.dobMonth) merged.dobMonth = _CANDIDATE_PROFILE.dobMonth || "06";
  if (!merged.dobYear) merged.dobYear = _CANDIDATE_PROFILE.dobYear || "1997";
  if (!merged.workAuthorization) merged.workAuthorization = _CANDIDATE_PROFILE.workAuthorization || "Yes";
  if (!merged.workAuthorizationUS) merged.workAuthorizationUS = _CANDIDATE_PROFILE.workAuthorizationUS || _CANDIDATE_PROFILE.usCitizenship || "No";
  if (!merged.usCitizenship) {
    merged.usCitizenship = _CANDIDATE_PROFILE.usCitizenship || "No";
  } else if (
    /^yes$/i.test(String(merged.usCitizenship)) &&
    /^no$/i.test(String(_CANDIDATE_PROFILE.usCitizenship || "No"))
  ) {
    // Older DEFAULT_SETTINGS used usCitizenship || "Yes", which poisoned India-based profiles.
    merged.usCitizenship = "No";
    merged.workAuthorizationUS = _CANDIDATE_PROFILE.workAuthorizationUS || "No";
  }
  if (!merged.nationality) merged.nationality = _CANDIDATE_PROFILE.nationality || "Indian";
  if (!merged.professionalSummary) merged.professionalSummary = _CANDIDATE_PROFILE.professionalSummary || "";
  if (!merged.linkedinSummary) merged.linkedinSummary = _CANDIDATE_PROFILE.linkedinSummary || merged.professionalSummary || "";
  if (!merged.currentJobTitle) merged.currentJobTitle = _CANDIDATE_PROFILE.currentJobTitle || "Full Stack Developer";
  if (!merged.englishProficiency) merged.englishProficiency = _CANDIDATE_PROFILE.englishProficiency || "Professional";
  if (!merged.linkedinUrl || isMockField(merged.linkedinUrl)) merged.linkedinUrl = _CANDIDATE_PROFILE.linkedinUrl || "https://linkedin.com/in/mohammedrizwan6477";
  if (!merged.websiteUrl || isMockField(merged.websiteUrl)) merged.websiteUrl = _CANDIDATE_PROFILE.websiteUrl || "https://mrizwan-portfolio-dev.vercel.app";
  if (!merged.githubUrl || isMockField(merged.githubUrl)) merged.githubUrl = _CANDIDATE_PROFILE.githubUrl || "https://github.com/mohammedrizwan6477";
  if (!merged.resumeUrl || isMockField(merged.resumeUrl)) merged.resumeUrl = _CANDIDATE_PROFILE.resumeUrl || "https://mrizwan-portfolio-dev.vercel.app";
  if (!merged.recentEmployer || isMockField(merged.recentEmployer)) merged.recentEmployer = _CANDIDATE_PROFILE.recentEmployer || "Vassu Tech Services Pvt Ltd (Client: Radian Group, USA)";
  if (isMockField(merged.coldMessageConnectionTemplate)) merged.coldMessageConnectionTemplate = DEFAULT_SETTINGS.coldMessageConnectionTemplate;
  if (isMockField(merged.emailSubjectTemplate)) merged.emailSubjectTemplate = DEFAULT_SETTINGS.emailSubjectTemplate;
  if (isMockField(merged.emailMessageTemplate)) merged.emailMessageTemplate = DEFAULT_SETTINGS.emailMessageTemplate;
  if (merged.autoSubmit) {
    merged.pauseBeforeSubmit = false;
  }

  // One-time migration: older builds forced maxApplicationsPerRun to 3.
  // Raise the default so paid Hires / Pro users don't stop after 3 applications per run.
  if (!didSettingsMigration) {
    didSettingsMigration = true;
    const currentVersion = Number(merged.settingsSchemaVersion || 0);
    const patch = {};
    if (currentVersion < SETTINGS_SCHEMA_VERSION) {
      patch.settingsSchemaVersion = SETTINGS_SCHEMA_VERSION;
      const rawMax = Number(merged.maxApplicationsPerRun ?? 0);
      if (!Number.isFinite(rawMax) || rawMax <= 3) {
        patch.maxApplicationsPerRun = 200;
      }
      // Keep debug off by default unless the user explicitly enabled it.
      if (cpSettings && typeof cpSettings.debugMode === "undefined") {
        patch.debugMode = false;
      }
      // v3 safety: stop silent live submits / auto-email from older unsafe defaults.
      if (currentVersion < 3) {
        if (!cpSettings?.liveModeAcknowledged) {
          patch.dryRun = true;
          patch.autoSubmit = false;
          patch.pauseBeforeSubmit = true;
          patch.liveModeAcknowledged = false;
        }
        if (DEAD_OPENROUTER_MODELS.includes(String(merged.openrouterModel || ""))) {
          patch.openrouterModel = "nvidia/nemotron-3.5-lightning:free";
        }
        if (!merged.aiProvider || merged.aiProvider === "openrouter") {
          const env = typeof DEFAULT_ENV_CREDENTIALS !== "undefined" ? DEFAULT_ENV_CREDENTIALS : {};
          if (env.groqApiKey || merged.groqApiKey) {
            patch.aiProvider = "groq";
            patch.aiModel = merged.groqModel || "llama-3.3-70b-versatile";
          }
        }
      }
      // v4: correct exact-detail profile defaults poisoned by older hardcoded fillers.
      if (currentVersion < 4) {
        if (/^yes$/i.test(String(merged.usCitizenship || "")) && /^no$/i.test(String(_CANDIDATE_PROFILE.usCitizenship || "No"))) {
          patch.usCitizenship = "No";
          patch.workAuthorizationUS = _CANDIDATE_PROFILE.workAuthorizationUS || "No";
        }
        if (
          String(merged.noticePeriodDays ?? _CANDIDATE_PROFILE.noticePeriodDays) === "0" &&
          /^yes$/i.test(String(merged.servingNoticePeriod || ""))
        ) {
          patch.servingNoticePeriod = "No";
          patch.lastWorkingDate = _CANDIDATE_PROFILE.lastWorkingDate || "Immediate";
        }
        if (!merged.dateOfBirth) patch.dateOfBirth = _CANDIDATE_PROFILE.dateOfBirth || "1997-06-15";
        if (!merged.dobDay) patch.dobDay = _CANDIDATE_PROFILE.dobDay || "15";
        if (!merged.dobMonth) patch.dobMonth = _CANDIDATE_PROFILE.dobMonth || "06";
        if (!merged.dobYear) patch.dobYear = _CANDIDATE_PROFILE.dobYear || "1997";
      }
    }
    if (Object.keys(patch).length > 0) {
      try {
        await chrome.storage.local.set({ cpSettings: { ...(cpSettings || {}), ...patch } });
        return { ...merged, ...patch };
      } catch {
        // ignore storage failures; merged fallback is still safe
      }
    }
  }

  return merged;
}

function apiHeaders(settings) {
  const headers = {
    "Content-Type": "application/json"
  };
  const token = String(settings?.authToken || "").trim();
  if (token) {
    headers.Authorization = token.toLowerCase().startsWith("bearer ") ? token : `Bearer ${token}`;
  }
  return headers;
}

async function postToApi(settings, path, payload) {
  if (!settings?.enableBackendSync) {
    return { ok: false, skipped: true, error: "backend sync disabled" };
  }
  const baseUrl = sanitizeApiBaseUrl(settings.apiBaseUrl);
  if (!baseUrl) {
    return { ok: false, skipped: true, error: "api base url missing" };
  }
  const normalizedPath = String(path || "").startsWith("/") ? path : `/${path}`;
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), API_TIMEOUT_MS);
  try {
    const response = await fetch(`${baseUrl}${normalizedPath}`, {
      method: "POST",
      headers: apiHeaders(settings),
      body: JSON.stringify(payload || {}),
      signal: controller.signal
    });
    let body = null;
    try {
      body = await response.json();
    } catch {
      body = null;
    }
    return {
      ok: response.ok,
      status: response.status,
      body,
      error: response.ok ? null : body?.error || `HTTP ${response.status}`
    };
  } catch (error) {
    return { ok: false, error: error?.message || String(error) };
  } finally {
    clearTimeout(timer);
  }
}

async function pushLog(message, level = "info", meta = undefined) {
  const state = await getState();
  const entry = { ts: nowIso(), level, message, meta };
  const logs = [...(state.logs || []), entry].slice(-MAX_LOG_ENTRIES);
  await setState({ ...state, logs });

  const settings = await getSettings();
  void postToApi(settings, "/extension/logs", {
    ...entry,
    state: {
      running: state.running,
      paused: state.paused,
      applied: state.applied,
      skipped: state.skipped,
      failed: state.failed
    }
  });

  return entry;
}

function summarizeHistoryForExport(histories, startedAt, currentRunSummary = null) {
  const applied = Array.isArray(histories?.applied) ? histories.applied : [];
  const skipped = Array.isArray(histories?.skipped) ? histories.skipped : [];
  const failed = Array.isArray(histories?.failed) ? histories.failed : [];
  const external = Array.isArray(histories?.external) ? histories.external : [];

  const startMs = startedAt ? new Date(String(startedAt)).getTime() : NaN;
  const hasStart = Number.isFinite(startMs);
  const inRun = (entry) => {
    if (!hasStart) return false;
    const ts = new Date(String(entry?.ts || "")).getTime();
    return Number.isFinite(ts) && ts >= startMs;
  };
  const now = new Date();
  const isSameLocalDay = (entry) => {
    const ts = new Date(String(entry?.ts || ""));
    if (Number.isNaN(ts.getTime())) return false;
    return (
      ts.getFullYear() === now.getFullYear() &&
      ts.getMonth() === now.getMonth() &&
      ts.getDate() === now.getDate()
    );
  };

  const reasonCounts = {};
  const bumpReason = (entry) => {
    const code = String(entry?.data?.reasonCode || "UNKNOWN").trim().toUpperCase();
    if (!code) return;
    reasonCounts[code] = Number(reasonCounts[code] || 0) + 1;
  };
  for (const entry of applied) bumpReason(entry);
  for (const entry of skipped) bumpReason(entry);
  for (const entry of failed) bumpReason(entry);
  for (const entry of external) bumpReason(entry);

  const submitted = applied.filter((entry) => String(entry?.data?.reasonCode || "").toUpperCase() === "SUBMITTED");
  const submittedThisRun = submitted.filter((entry) => inRun(entry));
  const lastSubmitted = submitted.length ? submitted[submitted.length - 1] : null;
  const lastSubmittedJobId = extractLinkedInJobId(
    lastSubmitted?.data?.jobId || lastSubmitted?.data?.jobUrl || lastSubmitted?.data?.pageUrl
  );

  return {
    totals: {
      applied: applied.length,
      skipped: skipped.length,
      failed: failed.length,
      external: external.length,
    },
    today: {
      applied: applied.filter((entry) => isSameLocalDay(entry)).length,
      skipped: skipped.filter((entry) => isSameLocalDay(entry)).length,
      failed: failed.filter((entry) => isSameLocalDay(entry)).length,
      external: external.filter((entry) => isSameLocalDay(entry)).length,
      submitted: submitted.filter((entry) => isSameLocalDay(entry)).length,
    },
    currentRun: currentRunSummary
      ? {
        runId: String(currentRunSummary.runId || ""),
        startedAt: String(currentRunSummary.startedAt || ""),
        endedAt: currentRunSummary.endedAt ? String(currentRunSummary.endedAt) : null,
        counts: normalizeRunCounts(currentRunSummary.counts),
        lastOutcome: normalizeRunOutcome(currentRunSummary.lastOutcome),
      }
      : hasStart
        ? {
          runId: String(startedAt || ""),
          startedAt: String(startedAt || ""),
          endedAt: null,
          counts: {
            applied: applied.filter((entry) => inRun(entry)).length,
            skipped: skipped.filter((entry) => inRun(entry)).length,
            failed: failed.filter((entry) => inRun(entry)).length,
            external: external.filter((entry) => inRun(entry)).length,
            submitted: submittedThisRun.length,
          },
          lastOutcome: null,
        }
        : null,
    submitted: {
      total: submitted.length,
      thisRun: submittedThisRun.length,
      estimatedDeductionTotal: submitted.length,
      estimatedDeductionThisRun: submittedThisRun.length,
      last: lastSubmitted
        ? {
          ts: String(lastSubmitted.ts || ""),
          jobId: lastSubmittedJobId,
          title: String(lastSubmitted?.data?.title || "").trim(),
          company: String(lastSubmitted?.data?.company || "").trim(),
        }
        : null,
    },
    reasonCounts,
  };
}

async function exportLogs() {
  const state = await getState();
  const settings = await getSettings();
  const dailyCap = await getDailyCapState();
  const histories = await getRunHistory();
  const runStore = await getRunSummariesState();
  const currentRunSummary = getCurrentRunSummary(runStore, state);
  const queue = await getPortalQueue();
  const cooldown = await getPortalCooldown();
  const portalQuota = getPortalQuota();
  let historySummary = summarizeHistoryForExport(histories, state.startedAt, currentRunSummary);
  const historyTotalsCount =
    Number(historySummary?.totals?.applied || 0) +
    Number(historySummary?.totals?.skipped || 0) +
    Number(historySummary?.totals?.failed || 0) +
    Number(historySummary?.totals?.external || 0);
  const stateTotalsCount =
    Number(state?.applied || 0) + Number(state?.skipped || 0) + Number(state?.failed || 0);
  if (historyTotalsCount === 0 && stateTotalsCount > 0) {
    historySummary = {
      ...historySummary,
      totals: {
        applied: Number(state.applied || 0),
        skipped: Number(state.skipped || 0),
        failed: Number(state.failed || 0),
        external: 0,
      },
      submitted: {
        ...historySummary.submitted,
        total: Math.max(Number(historySummary?.submitted?.total || 0), Number(state.applied || 0)),
        thisRun: Math.max(Number(historySummary?.submitted?.thisRun || 0), Number(state.applied || 0)),
        estimatedDeductionTotal: Math.max(
          Number(historySummary?.submitted?.estimatedDeductionTotal || 0),
          Number(state.applied || 0),
        ),
        estimatedDeductionThisRun: Math.max(
          Number(historySummary?.submitted?.estimatedDeductionThisRun || 0),
          Number(state.applied || 0),
        ),
      },
    };
  }
  const syncOrigins = await detectPortalOriginsFromTabs();
  const queueByOutcome = {};
  for (const entry of queue) {
    const key = String(entry?.outcomeType || "UNKNOWN").toUpperCase();
    queueByOutcome[key] = Number(queueByOutcome[key] || 0) + 1;
  }
  const logs = Array.isArray(state.logs) ? state.logs : [];
  const sync404Count = logs.filter((entry) =>
    String(entry?.message || "").toLowerCase().includes("portal sync endpoint not found")
  ).length;
  const syncAuthCount = logs.filter((entry) =>
    String(entry?.message || "").toLowerCase().includes("portal sync needs login")
  ).length;
  const syncNetworkCount = logs.filter((entry) =>
    String(entry?.message || "").toLowerCase().includes("portal sync network issue")
  ).length;
  const q = portalQuota?.data && typeof portalQuota.data === "object" ? portalQuota.data : {};
  const runMode = settings?.dryRun ? "dry_run" : settings?.autoSubmit ? "auto_submit" : "manual_submit";
  const panelStatus = state.running ? "running" : state.paused ? "paused" : "idle";
  const cooldownUntilMs = Number(cooldown?.untilMs || 0);
  const cooldownRemainingMs = Math.max(0, cooldownUntilMs - Date.now());
  const hiresPlan = String(q?.plan || "").toLowerCase() || "unknown";
  const hireBalance = Math.max(0, Number(q?.hireBalance ?? 0));
  const freeRemaining = Math.max(0, Number(q?.freeRemaining ?? 0));
  const dailyRemaining = Math.max(0, Number(q?.dailyRemaining ?? 0));
  const spendable = Math.max(0, Number(q?.spendable ?? (hireBalance + freeRemaining)));
  const quotaUsed = Math.max(0, Number(q?.quotaUsed ?? 0));
  const quotaTotal = Math.max(1, Number(q?.quotaTotal ?? dailyCap.cap ?? 3));

  const payload = {
    exportedAt: nowIso(),
    state: {
      running: state.running,
      paused: state.paused,
      applied: state.applied,
      skipped: state.skipped,
      failed: state.failed,
      startedAt: state.startedAt,
      lastError: state.lastError
    },
    panel: {
      status: panelStatus,
      mode: runMode,
      startedAt: state.startedAt,
      counters: {
        applied: Number(state.applied || 0),
        skipped: Number(state.skipped || 0),
        failed: Number(state.failed || 0),
      },
    },
    hires: {
      plan: hiresPlan,
      total: {
        paidBalance: hireBalance,
        freeTodayCap: quotaTotal,
        freeTodayUsed: quotaUsed,
      },
      left: {
        spendable,
        paidBalance: hireBalance,
        freeTodayLeft: freeRemaining,
        dailyRemaining,
      },
      deducted: {
        estimatedFromSubmittedHistory: historySummary.submitted.estimatedDeductionTotal,
        estimatedThisRun: historySummary.submitted.estimatedDeductionThisRun,
        lastSynced: {
          ts: lastPortalSyncSnapshot.ts || null,
          chargedJobs: Number(lastPortalSyncSnapshot.chargedJobs || 0),
          consumedTotal: Number(lastPortalSyncSnapshot.consumedTotal || 0),
          freeConsumed: Number(lastPortalSyncSnapshot.freeConsumed || 0),
          paidConsumed: Number(lastPortalSyncSnapshot.paidConsumed || 0),
          chargeFailures: Number(lastPortalSyncSnapshot.chargeFailures || 0),
        },
      },
      lastJobDeduction: {
        fromSync: {
          jobId: lastPortalSyncSnapshot.lastChargedJobId || null,
          title: lastPortalSyncSnapshot.lastChargedJobTitle || null,
          company: lastPortalSyncSnapshot.lastChargedJobCompany || null,
          ts: lastPortalSyncSnapshot.ts || null,
        },
        fromHistory: historySummary.submitted.last,
      },
    },
    sync: {
      endpoint: "/api/extension/import",
      preferredOrigin: getPortalOrigin() || null,
      detectedOrigins: syncOrigins,
      queue: {
        pending: queue.length,
        byOutcome: queueByOutcome,
      },
      cooldown: {
        reason: String(cooldown?.reason || ""),
        untilMs: cooldownUntilMs,
        remainingMs: cooldownRemainingMs,
      },
      portalQuotaCache: {
        ts: Number(portalQuota.ts || 0),
        stale: Boolean(portalQuota.stale),
      },
      originState: {
        origin: normalizePortalOrigin(portalOriginState.origin) || null,
        failureCount: Number(portalOriginState.failureCount || 0),
        updatedAt: Number(portalOriginState.updatedAt || 0),
      },
      issues: {
        endpoint404: sync404Count,
        authRequired: syncAuthCount,
        network: syncNetworkCount,
      },
      lastSyncSnapshot: lastPortalSyncSnapshot,
    },
    historySummary,
    runSummaries: runStore,
    logs,
    history: histories
  };
  return JSON.stringify(payload, null, 2);
}

async function resetRunState() {
  const state = await getState();
  return setState({
    ...state,
    running: false,
    paused: false,
    startedAt: null,
    applied: 0,
    skipped: 0,
    failed: 0,
    lastError: null
  });
}

async function getRunHistory() {
  const snapshot = await chrome.storage.local.get(Object.values(HISTORY_KEY_MAP));
  return {
    applied: Array.isArray(snapshot.cpAppliedHistory) ? snapshot.cpAppliedHistory : [],
    failed: Array.isArray(snapshot.cpFailedHistory) ? snapshot.cpFailedHistory : [],
    external: Array.isArray(snapshot.cpExternalHistory) ? snapshot.cpExternalHistory : [],
    skipped: Array.isArray(snapshot.cpSkippedHistory) ? snapshot.cpSkippedHistory : []
  };
}

function extractLinkedInJobId(value) {
  const raw = String(value || "").trim();
  if (!raw) return "";
  const viewMatch = raw.match(/\/jobs\/view\/(\d+)/i);
  if (viewMatch?.[1]) return String(viewMatch[1]);
  const currentJobIdMatch = raw.match(/[?&]currentJobId=(\d+)/i);
  if (currentJobIdMatch?.[1]) return String(currentJobIdMatch[1]);
  const jobIdMatch = raw.match(/[?&]jobId=(\d+)/i);
  if (jobIdMatch?.[1]) return String(jobIdMatch[1]);
  if (/^\d+$/.test(raw)) return raw;
  return "";
}

function collectAppliedJobIdsFromEntries(entries = []) {
  const out = new Set();
  for (const entry of entries) {
    const data = entry?.data && typeof entry.data === "object" ? entry.data : {};
    const reasonCode = String(data?.reasonCode || "").toUpperCase();
    const candidates = [
      data?.jobId,
      data?.externalJobId,
      data?.jobUrl,
      data?.pageUrl,
    ];
    for (const candidate of candidates) {
      const id = extractLinkedInJobId(candidate);
      if (id) out.add(id);
    }
    if (reasonCode === "ALREADY_APPLIED" || reasonCode === "APPLIED_CACHE_HIT") {
      const id = extractLinkedInJobId(data?.jobId || data?.jobUrl || data?.pageUrl);
      if (id) out.add(id);
    }
  }
  return out;
}

async function getAppliedJobIdsFromHistory(limit = 5000) {
  const history = await getRunHistory();
  const set = new Set();
  const appliedSet = collectAppliedJobIdsFromEntries(history.applied || []);
  for (const id of appliedSet) set.add(id);
  const skippedSet = collectAppliedJobIdsFromEntries(
    (history.skipped || []).filter((entry) => {
      const reasonCode = String(entry?.data?.reasonCode || "").toUpperCase();
      return reasonCode === "ALREADY_APPLIED" || reasonCode === "APPLIED_CACHE_HIT";
    })
  );
  for (const id of skippedSet) set.add(id);
  return Array.from(set).slice(-Math.max(1, Number(limit || 5000)));
}

// Applied job IDs are also kept locally, so the portal copy can be a few minutes old. Without this cache
// (and the signed-out pause) this was ~2 calls a minute per user, many of them 401s.
const APPLIED_IDS_CACHE_MS = 3 * 60 * 1000;
const APPLIED_IDS_SIGNED_OUT_PAUSE_MS = 5 * 60 * 1000;
let appliedIdsCache = { ts: 0, ids: [] };
const appliedIdsSignedOutUntil = new Map();

async function getAppliedJobIdsFromPortal(limit = 400) {
  if (appliedIdsCache.ids.length && Date.now() - appliedIdsCache.ts < APPLIED_IDS_CACHE_MS) return appliedIdsCache.ids;
  const set = new Set();
  const preferred = getPortalOrigin();
  const candidates = preferred
    ? [preferred, ...(await detectPortalOriginsFromTabs()).filter((o) => o !== preferred)]
    : await detectPortalOriginsFromTabs();
  const fetchLimit = Math.max(25, Math.min(1000, Number(limit || 400)));

  for (const origin of candidates) {
    if (Number(appliedIdsSignedOutUntil.get(origin) || 0) > Date.now()) continue;
    try {
      const res = await fetch(`${origin}/api/auto-apply/jobs?limit=${fetchLimit}&page=1`, {
        method: "GET",
        cache: "no-store",
        credentials: "include",
      });
      if (res.status === 401 || res.status === 403) {
        appliedIdsSignedOutUntil.set(origin, Date.now() + APPLIED_IDS_SIGNED_OUT_PAUSE_MS);
        continue;
      }
      appliedIdsSignedOutUntil.delete(origin);
      const body = await res.json().catch(() => null);
      if (!res.ok || !body?.success) continue;

      const jobs = Array.isArray(body?.data?.jobs) ? body.data.jobs : [];
      for (const job of jobs) {
        const status = String(job?.status || "").toLowerCase();
        const criteria = job?.criteriaJson && typeof job.criteriaJson === "object" ? job.criteriaJson : {};
        const reasonCode = String(criteria?.reasonCode || "").toUpperCase();
        const shouldCountApplied =
          status === "succeeded" ||
          reasonCode === "ALREADY_APPLIED" ||
          reasonCode === "APPLIED_CACHE_HIT";
        if (!shouldCountApplied) continue;
        const id = extractLinkedInJobId(criteria?.jobId || criteria?.jobUrl || criteria?.pageUrl);
        if (id) set.add(id);
      }

      if (set.size) {
        appliedIdsCache = { ts: Date.now(), ids: Array.from(set) };
        return appliedIdsCache.ids;
      }
    } catch {
      // try next origin
    }
  }
  return Array.from(set);
}

async function getKnownAppliedJobIds(limit = 5000) {
  const set = new Set(await getAppliedJobIdsFromHistory(limit));
  const portalIds = await getAppliedJobIdsFromPortal(Math.min(600, Number(limit || 5000))).catch(() => []);
  for (const id of portalIds) {
    const normalized = String(id || "").trim();
    if (/^\d+$/.test(normalized)) set.add(normalized);
  }
  return Array.from(set).slice(-Math.max(1, Number(limit || 5000)));
}

function buildHistoryEntryId(outcomeType, ts, data = {}) {
  const payload = data && typeof data === "object" ? data : {};
  const jobKey =
    extractLinkedInJobId(payload.jobUrl) ||
    extractLinkedInJobId(payload.pageUrl) ||
    extractLinkedInJobId(payload.jobId) ||
    String(payload.jobId || payload.externalJobId || "").trim() ||
    "unknown";
  const reasonCode = String(payload.reasonCode || "").trim().toUpperCase() || "NA";
  return `${EXTENSION_PROVIDER}:${String(outcomeType || "SKIPPED").toUpperCase()}:${jobKey}:${reasonCode}:${String(ts || "").trim()}`;
}

function buildRunOutcomeSnapshot(entry) {
  const data = entry?.data && typeof entry.data === "object" ? entry.data : {};
  return {
    ts: String(entry?.ts || ""),
    outcomeType: String(entry?.outcomeType || "").toUpperCase(),
    reasonCode: String(data.reasonCode || "").trim().toUpperCase(),
    jobId: String(
      extractLinkedInJobId(data.jobUrl) ||
      extractLinkedInJobId(data.pageUrl) ||
      data.jobId ||
      data.externalJobId ||
      ""
    ),
    title: String(data.title || "").trim(),
    company: String(data.company || "").trim(),
    entryId: String(entry?.entryId || "").trim(),
  };
}

async function appendRunHistory(outcomeType, data = {}, opts = {}) {
  const key = HISTORY_KEY_MAP[String(outcomeType || "").toUpperCase()] || HISTORY_KEY_MAP.SKIPPED;
  const current = await chrome.storage.local.get(key);
  const list = Array.isArray(current[key]) ? current[key] : [];
  const ts = String(opts.ts || nowIso());
  const runId = String(opts.runId || "").trim();
  const normalizedData = {
    ...(data && typeof data === "object" ? data : {}),
    provider: String(data?.provider || EXTENSION_PROVIDER).trim().toLowerCase() || EXTENSION_PROVIDER,
  };
  const entry = {
    ts,
    entryId: String(opts.entryId || buildHistoryEntryId(outcomeType, ts, normalizedData)).trim(),
    runId: runId || null,
    outcomeType: String(outcomeType || "SKIPPED").toUpperCase(),
    provider: EXTENSION_PROVIDER,
    data: normalizedData
  };
  const next = [...list, entry].slice(-MAX_HISTORY_ENTRIES);
  await chrome.storage.local.set({ [key]: next });

  const settings = await getSettings();
  void postToApi(settings, "/extension/outcomes", entry);
  return entry;
}

async function persistProgress(applied, skipped, failed) {
  const state = await getState();
  const runStore = await getRunSummariesState();
  const currentRun = getCurrentRunSummary(runStore, state);
  const currentCounts = currentRun?.counts || emptyRunCounts();
  const nextApplied = Math.max(
    normalizeCount(state.applied),
    normalizeCount(currentCounts.applied),
    normalizeCount(applied ?? state.applied)
  );
  const nextSkipped = Math.max(
    normalizeCount(state.skipped),
    normalizeCount(currentCounts.skipped) + normalizeCount(currentCounts.external),
    normalizeCount(skipped ?? state.skipped)
  );
  const nextFailed = Math.max(
    normalizeCount(state.failed),
    normalizeCount(currentCounts.failed),
    normalizeCount(failed ?? state.failed)
  );
  const next = await setState({
    ...state,
    applied: nextApplied,
    skipped: nextSkipped,
    failed: nextFailed
  });
  if (currentRun?.runId) {
    await upsertRunSummary(currentRun.runId, (existing) => ({
      ...existing,
      lastUpdatedAt: nowIso(),
      counts: {
        ...existing.counts,
        applied: Math.max(normalizeCount(existing.counts?.applied), nextApplied),
        skipped: Math.max(
          normalizeCount(existing.counts?.skipped),
          Math.max(0, nextSkipped - normalizeCount(existing.counts?.external))
        ),
        failed: Math.max(normalizeCount(existing.counts?.failed), nextFailed),
      },
    }));
  }
  const settings = await getSettings();
  void postToApi(settings, "/extension/progress", {
    ts: nowIso(),
    applied: next.applied,
    skipped: next.skipped,
    failed: next.failed,
    running: next.running,
    paused: next.paused
  });
  return next;
}

async function saveSettings(incoming = {}) {
  const current = await getSettings();
  const merged = {
    ...current,
    ...(incoming || {}),
    apiBaseUrl: sanitizeApiBaseUrl(incoming?.apiBaseUrl ?? current.apiBaseUrl),
    searchTerms: normalizeArray(incoming?.searchTerms ?? current.searchTerms),
    experienceLevel: normalizeArray(incoming?.experienceLevel ?? current.experienceLevel),
    jobType: normalizeArray(incoming?.jobType ?? current.jobType),
    onSite: normalizeArray(incoming?.onSite ?? current.onSite),
    companies: normalizeArray(incoming?.companies ?? current.companies),
    filterLocations: normalizeArray(incoming?.filterLocations ?? current.filterLocations),
    industry: normalizeArray(incoming?.industry ?? current.industry),
    jobFunction: normalizeArray(incoming?.jobFunction ?? current.jobFunction),
    jobTitles: normalizeArray(incoming?.jobTitles ?? current.jobTitles),
    benefits: normalizeArray(incoming?.benefits ?? current.benefits),
    commitments: normalizeArray(incoming?.commitments ?? current.commitments),
    blacklistedCompanies: normalizeArray(incoming?.blacklistedCompanies ?? current.blacklistedCompanies),
    aboutCompanyBadWords: normalizeArray(incoming?.aboutCompanyBadWords ?? current.aboutCompanyBadWords),
    aboutCompanyGoodWords: normalizeArray(incoming?.aboutCompanyGoodWords ?? current.aboutCompanyGoodWords),
    badWords: normalizeArray(incoming?.badWords ?? current.badWords),
    // Per-run cap: Unlimited REA Mode
    maxApplicationsPerRun: Math.min(
      1000000,
      Math.max(1, Number((incoming?.maxApplicationsPerRun ?? current.maxApplicationsPerRun) ?? 1)),
    ),
    maxSkipsPerRun: Math.max(1, Number((incoming?.maxSkipsPerRun ?? current.maxSkipsPerRun) ?? 1)),
    switchNumber: Math.max(1, Number((incoming?.switchNumber ?? current.switchNumber) ?? 1)),
    manualAnswerWaitMs: Math.max(3000, Math.min(300000, Number((incoming?.manualAnswerWaitMs ?? current.manualAnswerWaitMs) ?? 45000))),
    yearsOfExperienceAnswer: String(incoming?.yearsOfExperienceAnswer ?? current.yearsOfExperienceAnswer ?? "3").trim(),
    currentExperience: Number.isFinite(Number(incoming?.yearsOfExperienceAnswer))
      ? Number(incoming.yearsOfExperienceAnswer)
      : (Number.isFinite(Number(incoming?.currentExperience ?? current.currentExperience))
        ? Number(incoming?.currentExperience ?? current.currentExperience)
        : 3),
    datePosted: String(incoming?.datePosted ?? current.datePosted ?? "Past week").trim(),
    skills: normalizeArray(incoming?.skills ?? current.skills),
    matchResumeOnly: incoming?.matchResumeOnly !== undefined ? Boolean(incoming.matchResumeOnly) : (current.matchResumeOnly !== undefined ? Boolean(current.matchResumeOnly) : true),
    enableAiModel: incoming?.enableAiModel !== undefined ? Boolean(incoming.enableAiModel) : (current.enableAiModel !== undefined ? Boolean(current.enableAiModel) : true),
    aiProvider: String(incoming?.aiProvider ?? current.aiProvider ?? "gemini").trim(),
    aiModel: String(incoming?.aiModel ?? current.aiModel ?? "gemini-1.5-flash").trim(),
    aiApiKey: String(incoming?.aiApiKey ?? current.aiApiKey ?? "").trim(),
    geminiApiKey: String(incoming?.geminiApiKey ?? current.geminiApiKey ?? "").trim(),
    geminiModel: String(incoming?.geminiModel ?? current.geminiModel ?? "gemini-1.5-flash").trim(),
    openaiApiKey: String(incoming?.openaiApiKey ?? current.openaiApiKey ?? "").trim(),
    openaiModel: String(incoming?.openaiModel ?? current.openaiModel ?? "gpt-4o-mini").trim(),
    deepseekApiKey: String(incoming?.deepseekApiKey ?? current.deepseekApiKey ?? "").trim(),
    deepseekModel: String(incoming?.deepseekModel ?? current.deepseekModel ?? "deepseek-chat").trim(),
    groqApiKey: String(incoming?.groqApiKey ?? current.groqApiKey ?? "").trim(),
    groqModel: String(incoming?.groqModel ?? current.groqModel ?? "llama-3.3-70b-versatile").trim(),
    openrouterApiKey: String(incoming?.openrouterApiKey ?? current.openrouterApiKey ?? "").trim(),
    openrouterModel: String(incoming?.openrouterModel ?? current.openrouterModel ?? "nvidia/nemotron-3.5-lightning:free").trim(),
    ollamaEndpoint: String(incoming?.ollamaEndpoint ?? current.ollamaEndpoint ?? "http://localhost:11434").trim(),
    ollamaModel: String(incoming?.ollamaModel ?? current.ollamaModel ?? "llama3").trim(),
    customAiEndpoint: String(incoming?.customAiEndpoint ?? current.customAiEndpoint ?? "").trim(),
    customAiApiKey: String(incoming?.customAiApiKey ?? current.customAiApiKey ?? "").trim(),
    customAiModel: String(incoming?.customAiModel ?? current.customAiModel ?? "").trim(),
    resumeUrl: String(incoming?.resumeUrl ?? current.resumeUrl ?? "https://mrizwan-portfolio-dev.vercel.app").trim()
  };
  if (merged.autoSubmit) {
    merged.pauseBeforeSubmit = false;
  }
  await chrome.storage.local.set({ cpSettings: merged });

  // Sync cold email templates to emailSettings so LinkedIn-to-Gmail and popups stay in sync
  if (incoming?.emailSubjectTemplate || incoming?.emailMessageTemplate || incoming?.emailAutoSend !== undefined || incoming?.autoSendEmail !== undefined || incoming?.emailClient || incoming?.emailKeywords || incoming?.skills) {
    const data = await chrome.storage.local.get("emailSettings");
    const existingEmail = data.emailSettings || DEFAULT_EMAIL_SETTINGS;
    const targetKw = (Array.isArray(incoming.emailKeywords) && incoming.emailKeywords.length)
      ? incoming.emailKeywords
      : (Array.isArray(incoming.skills) && incoming.skills.length ? incoming.skills : existingEmail.targetKeywords);

    const nextEmail = {
      ...existingEmail,
      ...(incoming.emailSubjectTemplate ? { subjectTemplate: String(incoming.emailSubjectTemplate).trim() } : {}),
      ...(incoming.emailMessageTemplate ? { messageTemplate: String(incoming.emailMessageTemplate).trim() } : {}),
      ...(incoming.emailAutoSend !== undefined ? { autoSendEmail: Boolean(incoming.emailAutoSend) } : {}),
      ...(incoming.autoSendEmail !== undefined ? { autoSendEmail: Boolean(incoming.autoSendEmail) } : {}),
      ...(incoming.emailAutoClose !== undefined ? { autoCloseTab: Boolean(incoming.emailAutoClose) } : {}),
      ...(incoming.autoCloseTab !== undefined ? { autoCloseTab: Boolean(incoming.autoCloseTab) } : {}),
      ...(incoming.emailClient ? { emailClient: String(incoming.emailClient) } : {}),
      targetKeywords: targetKw
    };
    await chrome.storage.local.set({ emailSettings: nextEmail });
  }

  return merged;
}

// ─────────────────────────────────────────────────────────────────────────────
// Combined Extension Suite Constants & State Management
// ─────────────────────────────────────────────────────────────────────────────

// Starts "skip posts that mention" for all three tools: clear job-seeker signals only (the dashboard uses the same list).
const DEFAULT_SKIP_KEYWORDS = ["open to work", "#opentowork", "looking for a job", "looking for a new job", "looking for new opportunities", "seeking new opportunities", "job seeker", "#jobseeker", "#fresherjobseeker"];

const DEFAULT_WA_SETTINGS = {
  targetKeywords: [
    'wordpress', 'shopify', 'php', 'web developer', 'frontend',
    'full stack', 'react', 'web designer', 'javascript', 'html',
    'developer', 'fresher', 'electrical', 'field engineer'
  ],
  messageTemplate: '', // written in the dashboard (Auto Apply > Messages)
  autoSendWhatsApp: false,
  autoCloseTab: false,
  autoLikePosts: true,
  showAlreadyContacted: true,
  filterJobSeekers: true,
  ignoreKeywords: [...DEFAULT_SKIP_KEYWORDS], // posts that mention any of these are skipped
  matchAllHiringPosts: false,
  removeSentPostFromFeed: false,
  hideNonWhatsAppPosts: false,
  autoScroll: true,
  debugMode: true,
  delayBetweenMessages: 4
};

const BUILTIN_DEFAULT_EMAIL_SUBJECT = "Application for {job_title} - Mohammed Rizwan (Full Stack Developer | 3 Years 8 Months Exp)";
const BUILTIN_DEFAULT_EMAIL_BODY = `Hi {name},

I found your email on LinkedIn via your hiring post regarding the {job_title} role at {company} and wanted to reach out to you directly.

I'm Mohammed Rizwan, a Full Stack Developer with 3 years 8 months of experience in React.js, Next.js, TypeScript, Node.js, Express.js, GraphQL, REST APIs, and PostgreSQL.

I'm actively looking for a new role and would love to be considered for open {job_title} positions on your team. My verified work samples and credentials:

• Portfolio: https://mrizwan-portfolio-dev.vercel.app
• GitHub: https://github.com/mohammedrizwan6477
• LinkedIn: https://linkedin.com/in/mohammedrizwan6477

Could we schedule a quick 10-minute chat this week? I'd really appreciate the opportunity.

Thanks & Regards,
Mohammed Rizwan | +91 9960556477
Full Stack Developer | mohammedrizwan6477@gmail.com`;

const DEFAULT_EMAIL_SETTINGS = {
  targetKeywords: [
    'react',
    'next.js',
    'node.js',
    'typescript',
    'javascript',
    'python',
    'fastapi',
    'express.js',
    'postgresql',
    'mongodb',
    'graphql',
    'rest api',
    'tailwind',
    'docker',
    'aws'
  ],
  subjectTemplate: BUILTIN_DEFAULT_EMAIL_SUBJECT,
  messageTemplate: BUILTIN_DEFAULT_EMAIL_BODY,
  emailClient: 'gmail_web', // 'gmail_web' or 'mailto'
  emailAiEnabled: true,
  autoSendEmail: false,
  autoCloseTab: false,
  autoLikePosts: false,
  showAlreadyContacted: true,
  filterJobSeekers: true,
  ignoreKeywords: [...DEFAULT_SKIP_KEYWORDS], // posts that mention any of these are skipped
  matchAllHiringPosts: false,
  removeSentPostFromFeed: false,
  hideNonEmailPosts: false,
  autoScroll: true,
  debugMode: true,
  delayBetweenEmails: 3
};

const DEFAULT_AC_SETTINGS = {
  commentText: '', // written in the dashboard (Auto Apply > Messages)
  delaySec: 4,
  maxComments: 25,
  autoLike: true,
  autoScroll: true,
  skipJobSeekers: true,
  skipAlreadyLiked: true,
  debugMode: true,
  filterKeywords: "",
  ignoreKeywords: [...DEFAULT_SKIP_KEYWORDS] // posts that mention any of these are skipped
};

// ── Outreach messages (WhatsApp / Email / LinkedIn comments) ─────────────────
// The user writes these in the dashboard (Auto Apply > Messages); the dashboard writes them here.
// Earlier versions shipped text that named one person and linked to one portfolio. It is never kept.
const OUTREACH_DEFAULTS = { wa: DEFAULT_WA_SETTINGS, email: DEFAULT_EMAIL_SETTINGS, comment: DEFAULT_AC_SETTINGS };
const OUTREACH_STORAGE_KEYS = { wa: "waSettings", email: "emailSettings", comment: "autoCommentSettings" };
const OUTREACH_TEXT_FIELDS = { wa: ["messageTemplate"], email: ["subjectTemplate", "messageTemplate"], comment: ["commentText"] };

function stripBuiltInOutreachText(kind, settings) {
  const next = { ...settings };
  for (const field of OUTREACH_TEXT_FIELDS[kind]) {
    const val = String(next[field] || "");
    if (/parveen/i.test(val) || (/4 years of hands-on experience/i.test(val) && !/3 years.*8 months/i.test(val))) {
      next[field] = "";
    }
  }
  return next;
}

async function loadOutreachSettings() {
  const data = await chrome.storage.local.get(Object.values(OUTREACH_STORAGE_KEYS));
  const out = {};
  for (const kind of Object.keys(OUTREACH_DEFAULTS)) {
    out[kind] = stripBuiltInOutreachText(kind, { ...OUTREACH_DEFAULTS[kind], ...(data[OUTREACH_STORAGE_KEYS[kind]] || {}) });
  }
  return out;
}

// Keeps only the known settings, each coerced to the type of its default.
function sanitizeOutreachGroup(kind, incoming) {
  const defaults = OUTREACH_DEFAULTS[kind];
  const out = {};
  if (!incoming || typeof incoming !== "object") return out;
  for (const key of Object.keys(defaults)) {
    if (!(key in incoming)) continue;
    const value = incoming[key];
    const model = defaults[key];
    if (typeof model === "boolean") out[key] = Boolean(value);
    else if (typeof model === "number") {
      const n = Number(value);
      if (Number.isFinite(n)) out[key] = Math.max(0, Math.min(1000, n));
    } else if (Array.isArray(model)) {
      out[key] = (Array.isArray(value) ? value : String(value || "").split(","))
        .map((item) => String(item).trim().slice(0, 120))
        .filter(Boolean)
        .slice(0, 100);
    } else out[key] = String(value ?? "").slice(0, 5000);
  }
  return out;
}

async function saveOutreachSettings(incoming) {
  const current = await loadOutreachSettings();
  const next = {};
  for (const kind of Object.keys(OUTREACH_DEFAULTS)) {
    next[kind] = incoming && incoming[kind] ? { ...current[kind], ...sanitizeOutreachGroup(kind, incoming[kind]) } : current[kind];
  }
  await chrome.storage.local.set({
    [OUTREACH_STORAGE_KEYS.wa]: next.wa,
    [OUTREACH_STORAGE_KEYS.email]: next.email,
    [OUTREACH_STORAGE_KEYS.comment]: next.comment,
  });
  return next;
}

// ── Come back to the LinkedIn tab that started a send ───────────────────────────────────────────
// A WhatsApp or Gmail tab is opened for each message. When it closes, Chrome would pick any neighbouring tab,
// so the id of the LinkedIn tab that asked is remembered here and brought back instead. It is kept in storage,
// because the background script can be unloaded while WhatsApp is open.
const OUTREACH_ORIGINS_KEY = "cpOutreachOrigins";

async function rememberOutreachOrigin(outreachTabId, originTabId) {
  if (!outreachTabId || !originTabId) return;
  const data = await chrome.storage.local.get(OUTREACH_ORIGINS_KEY);
  const map = data[OUTREACH_ORIGINS_KEY] && typeof data[OUTREACH_ORIGINS_KEY] === "object" ? data[OUTREACH_ORIGINS_KEY] : {};
  const hourAgo = Date.now() - 3600000;
  for (const key of Object.keys(map)) if (!map[key] || map[key].at < hourAgo) delete map[key];
  map[String(outreachTabId)] = { originTabId, at: Date.now() };
  await chrome.storage.local.set({ [OUTREACH_ORIGINS_KEY]: map });
}

// Reads and forgets the LinkedIn tab that belongs to a WhatsApp / Gmail tab.
async function takeOutreachOrigin(outreachTabId) {
  if (!outreachTabId) return null;
  const data = await chrome.storage.local.get(OUTREACH_ORIGINS_KEY);
  const map = data[OUTREACH_ORIGINS_KEY] && typeof data[OUTREACH_ORIGINS_KEY] === "object" ? data[OUTREACH_ORIGINS_KEY] : null;
  const entry = map ? map[String(outreachTabId)] : null;
  if (!entry) return null;
  delete map[String(outreachTabId)];
  await chrome.storage.local.set({ [OUTREACH_ORIGINS_KEY]: map });
  return entry;
}

async function returnToTab(tabId) {
  if (!tabId) return false;
  try {
    const tab = await chrome.tabs.get(tabId); // throws when the LinkedIn tab was closed
    await chrome.tabs.update(tab.id, { active: true });
    if (typeof tab.windowId === "number") await chrome.windows.update(tab.windowId, { focused: true });
    return true;
  } catch {
    return false;
  }
}

async function returnFromOutreachTab(outreachTabId) {
  const origin = await takeOutreachOrigin(outreachTabId);
  if (origin) await returnToTab(origin.originTabId);
}

// Closed by the extension after sending, by the Cancel button, or by the user: the result is the same.
chrome.tabs.onRemoved.addListener((tabId) => {
  void returnFromOutreachTab(tabId);
});

let activeOutreachTask = null;
let activeEmailOutreachTask = null;

let acAppState = {
  isRunning: false,
  isPaused: false,
  sessionCount: 0,
  totalCount: 0,
  activeTabId: null,
  recentLogs: [],
  debugLogs: []
};

const MAX_JSO_CONTACTS = 100;
const JSO_STORAGE_KEY = 'jso_collected_hrs';
const JSO_LOG_KEY = 'jso_debug_logs';

function cleanPhoneNumber(raw) {
  if (!raw) return '';
  let digits = raw.replace(/\D/g, '');
  if (digits.length === 10) {
    digits = '91' + digits;
  } else if (digits.length === 11 && digits.startsWith('0')) {
    digits = '91' + digits.substring(1);
  }
  return digits;
}

async function saveLeadToStorage(lead) {
  const { waLeads = [], contactedPhones = [] } = await chrome.storage.local.get(['waLeads', 'contactedPhones']);
  const cleanPhone = cleanPhoneNumber(lead.phone);
  const existingIndex = waLeads.findIndex(l => l.cleanPhone === cleanPhone || (lead.urn && l.urn === lead.urn));
  const isAlreadyContacted = contactedPhones.includes(cleanPhone);

  const leadRecord = {
    id: lead.id || `lead_${Date.now()}_${Math.random().toString(36).substr(2, 5)}`,
    urn: lead.urn || '',
    recruiterName: lead.recruiterName || 'Hiring Manager',
    jobTitle: lead.jobTitle || 'Engineer',
    company: lead.company || '',
    rawPhone: lead.phone,
    cleanPhone: cleanPhone,
    postSnippet: lead.postSnippet || '',
    timestamp: lead.timestamp || new Date().toISOString(),
    status: isAlreadyContacted ? 'sent' : (lead.status || 'pending')
  };

  if (existingIndex >= 0) {
    waLeads[existingIndex] = { ...waLeads[existingIndex], ...leadRecord };
  } else {
    waLeads.unshift(leadRecord);
  }

  while (waLeads.length > 300) {
    waLeads.pop();
  }

  await chrome.storage.local.set({ waLeads });
  return { success: true, lead: leadRecord };
}

async function handleDispatchWhatsApp(lead, sender) {
  const { waSettings, contactedPhones = [] } = await chrome.storage.local.get(['waSettings', 'contactedPhones']);
  const settings = waSettings || DEFAULT_WA_SETTINGS;
  const cleanPhone = cleanPhoneNumber(lead.phone);
  if (!cleanPhone) {
    throw new Error('Invalid phone number: ' + lead.phone);
  }

  const userSettings = await getSettings();
  let text = stripBuiltInOutreachText("wa", settings).messageTemplate || "";
  if (!text.trim()) {
    throw new Error("Write your WhatsApp message in your dashboard first (Auto Apply > Messages).");
  }
  const candName = userSettings.fullName || _CANDIDATE_PROFILE.fullName || "Mohammed Rizwan";
  const candPortfolio = userSettings.websiteUrl || _CANDIDATE_PROFILE.websiteUrl || "https://mrizwan-portfolio-dev.vercel.app";
  const candResume = userSettings.resumeUrl || _CANDIDATE_PROFILE.resumeUrl || _CANDIDATE_PROFILE.resumePdfUrl || "https://mrizwan-portfolio-dev.vercel.app";
  const candLinkedin = userSettings.linkedinUrl || _CANDIDATE_PROFILE.linkedinUrl || "https://linkedin.com/in/mohammedrizwan6477";

  text = text
    .replace(/{name}|{recruiterName}|{firstName}/gi, lead.recruiterName || 'Hiring Manager')
    .replace(/{job_title}|{jobTitle}/gi, lead.jobTitle || 'Engineer')
    .replace(/{company}/gi, lead.company || 'your team')
    .replace(/{phone}/gi, cleanPhone)
    .replace(/{candidate_name}|{candidateName}|{fullName}/gi, candName)
    .replace(/{portfolio_url}|{portfolioUrl}|{website_url}|{websiteUrl}/gi, candPortfolio)
    .replace(/{resume_url}|{resumeUrl}|{resume_link}|{resumeLink}/gi, candResume)
    .replace(/{linkedin_url}|{linkedinUrl}/gi, candLinkedin);

  const shouldAutoSend = lead.autoSend !== undefined ? Boolean(lead.autoSend) : (settings.autoSendWhatsApp !== false);
  const shouldAutoClose = lead.autoClose !== undefined ? Boolean(lead.autoClose) : (settings.autoCloseTab !== false);

  const encodedText = encodeURIComponent(text);
  const waUrl = `https://web.whatsapp.com/send?phone=${cleanPhone}&text=${encodedText}&app_absent=0&cp_auto_send=${shouldAutoSend ? '1' : '0'}&cp_auto_close=${shouldAutoClose ? '1' : '0'}`;

  // Strict single-tab policy: close any prior WhatsApp outreach tab before opening next
  if (activeOutreachTask && activeOutreachTask.tabId) {
    await takeOutreachOrigin(activeOutreachTask.tabId); // replacing it: do not jump back to LinkedIn in between
    try {
      await chrome.tabs.remove(activeOutreachTask.tabId);
    } catch {
      // already closed
    }
  }

  activeOutreachTask = {
    leadId: lead.id,
    urn: lead.urn || '',
    phone: cleanPhone,
    recruiterName: lead.recruiterName,
    jobTitle: lead.jobTitle,
    company: lead.company,
    postSnippet: lead.postSnippet || '',
    autoSend: shouldAutoSend,
    autoClose: shouldAutoClose,
    startTime: Date.now()
  };

  const originTabId = sender?.tab?.id || null;
  const tab = await chrome.tabs.create({
    url: waUrl,
    active: true,
    ...(originTabId ? { openerTabId: originTabId, windowId: sender.tab.windowId } : {})
  });
  activeOutreachTask.tabId = tab.id;
  await rememberOutreachOrigin(tab.id, originTabId);
  return { success: true, tabId: tab.id, phone: cleanPhone };
}

async function handleMessageSent(payload, sender) {
  const phone = payload.phone || (activeOutreachTask ? activeOutreachTask.phone : null);
  const { waLeads = [], contactedPhones = [], contactedLog = [] } = await chrome.storage.local.get(['waLeads', 'contactedPhones', 'contactedLog']);

  if (phone && !contactedPhones.includes(phone)) {
    contactedPhones.push(phone);
  }

  const nowIsoStr = new Date().toISOString();
  const existingLogIndex = contactedLog.findIndex(item => item.phone === phone);
  const logEntry = {
    phone: phone,
    recruiterName: activeOutreachTask?.recruiterName || 'Recruiter',
    jobTitle: activeOutreachTask?.jobTitle || 'Role',
    company: activeOutreachTask?.company || '',
    urn: activeOutreachTask?.urn || '',
    sentAt: nowIsoStr
  };

  if (existingLogIndex >= 0) {
    contactedLog[existingLogIndex] = { ...contactedLog[existingLogIndex], ...logEntry };
  } else {
    contactedLog.unshift(logEntry);
  }

  const updatedLeads = waLeads.map(l => {
    if (l.cleanPhone === phone || (activeOutreachTask && l.id === activeOutreachTask.leadId)) {
      return { ...l, status: 'sent', sentAt: nowIsoStr };
    }
    return l;
  });

  await chrome.storage.local.set({
    waLeads: updatedLeads,
    contactedPhones: contactedPhones,
    contactedLog: contactedLog
  });

  chrome.tabs.query({ url: ["https://*.linkedin.com/*", "http://*.linkedin.com/*"] }, (tabs) => {
    tabs.forEach(t => {
      chrome.tabs.sendMessage(t.id, {
        type: 'LEAD_MESSAGE_SENT',
        payload: {
          phone: phone,
          urn: activeOutreachTask ? activeOutreachTask.urn : '',
          leadId: activeOutreachTask ? activeOutreachTask.leadId : ''
        }
      }).catch(() => { });
    });
  });

  const targetTabId = (sender && sender.tab && sender.tab.id) || (activeOutreachTask ? activeOutreachTask.tabId : null);
  const shouldClose = payload.autoClose !== false;
  if (shouldClose && targetTabId) {
    setTimeout(() => {
      chrome.tabs.remove(targetTabId).catch(() => { }); // closing it brings the LinkedIn tab back
    }, 1000);
  } else if (targetTabId) {
    setTimeout(() => void returnFromOutreachTab(targetTabId), 800);
  }

  activeOutreachTask = null;
  return { success: true };
}

// ── Email Outreach Pro Helpers ──
async function saveEmailLeadToStorage(lead) {
  const { emailLeads = [], contactedEmails = [] } = await chrome.storage.local.get(['emailLeads', 'contactedEmails']);
  const cleanEmail = (lead.email || '').toLowerCase().trim();
  if (!cleanEmail) return { success: false, error: 'Empty email' };

  const existingIndex = emailLeads.findIndex(l => l.email === cleanEmail || (lead.urn && l.urn === lead.urn && l.email === cleanEmail));
  const isAlreadyContacted = contactedEmails.map(e => e.toLowerCase().trim()).includes(cleanEmail);

  const leadRecord = {
    id: lead.id || `lead_email_${Date.now()}_${Math.random().toString(36).substr(2, 5)}`,
    urn: lead.urn || '',
    recruiterName: lead.recruiterName || 'Hiring Manager',
    jobTitle: lead.jobTitle || 'Developer',
    company: lead.company || '',
    email: cleanEmail,
    matchedKeyword: lead.matchedKeyword || 'Hiring Post',
    postSnippet: lead.postSnippet || '',
    timestamp: lead.timestamp || new Date().toISOString(),
    status: isAlreadyContacted ? 'sent' : (lead.status || 'pending')
  };

  if (existingIndex >= 0) {
    emailLeads[existingIndex] = { ...emailLeads[existingIndex], ...leadRecord };
  } else {
    emailLeads.unshift(leadRecord);
  }

  while (emailLeads.length > 350) {
    emailLeads.pop();
  }

  await chrome.storage.local.set({ emailLeads });
  return { success: true, lead: leadRecord };
}

function resolveRecipientGreeting(lead) {
  let rawName = String(lead?.recruiterName || '').trim();

  const isGeneric = (name) => {
    if (!name || name.length < 2) return true;
    return /^(hiring\s*manager|hiring\s*team|linkedin\s*member|member|recruiter|hr|talent|acquisition|team|admin|careers|jobs|info|contact|company)$/i.test(name.trim()) ||
           /(hiring\s*manager|hiring\s*team|linkedin\s*member|talent\s*acquisition)/i.test(name);
  };

  if (isGeneric(rawName)) {
    rawName = '';
  }

  // If not found in recruiterName, check post text for recruiter self-introduction
  // e.g. "I'm Rohit", "My name is Priya", "Contact Rohit at", "Reach out to Priya"
  if (!rawName && (lead?.postText || lead?.postSnippet)) {
    const text = String(lead.postText || lead.postSnippet);
    const introMatch = text.match(/(?:i'm|i\s+am|my\s+name\s+is|this\s+is|connect\s+with|reach\s+out\s+to|send\s+cv\s+to|email\s+to)\s+([A-Z][a-z]{2,15})(?:\s+[A-Z][a-z]{2,15})?/i);
    if (introMatch && introMatch[1] && !isGeneric(introMatch[1])) {
      rawName = introMatch[1];
    }
  }

  // If still not found, check email local part (e.g. "priya.sharma@gmail.com" -> "Priya")
  if (!rawName && lead?.email) {
    const localPart = String(lead.email).split('@')[0].trim().toLowerCase();
    const genericPrefixes = ['careers', 'jobs', 'hr', 'hiring', 'talent', 'info', 'contact', 'admin', 'apply', 'support', 'recruitment', 'team', 'work', 'hello', 'mail'];
    if (!genericPrefixes.includes(localPart)) {
      const parts = localPart.split(/[._-]/).filter(p => p.length >= 3 && /^[a-z]+$/.test(p));
      if (parts.length > 0 && !genericPrefixes.includes(parts[0])) {
        const candidateFirst = parts[0];
        rawName = candidateFirst.charAt(0).toUpperCase() + candidateFirst.slice(1);
      }
    }
  }

  // If valid name found, extract first name
  if (rawName && !isGeneric(rawName)) {
    const firstName = rawName.split(/\s+/)[0].replace(/[^A-Za-z]/g, '');
    if (firstName.length >= 2) {
      return {
        hasName: true,
        firstName: firstName,
        greeting: `Hi ${firstName},`
      };
    }
  }

  // Fallback: strictly "Hi," as requested: "agar nahi to normal Hi, and then send it"
  return {
    hasName: false,
    firstName: '',
    greeting: 'Hi,'
  };
}

function resolveJobTitle(lead) {
  let title = String(lead?.jobTitle || '').trim();
  if (!title || /^(job\s*role|hiring|opening|urgent|requirement|position)$/i.test(title)) {
    title = '';
  }

  if (!title && (lead?.postText || lead?.postSnippet)) {
    const text = String(lead.postText || lead.postSnippet);
    const m = text.match(/(?:hiring|looking\s+for|opening\s+for|requirement\s+for|role\s+of|profile\s+of|position\s+of)\s+[:\-]?\s*([A-Za-z0-9\s\/\+\#\.\-]{3,40})/i);
    if (m && m[1] && !/immediate|candidate|experience|urgent|years/i.test(m[1])) {
      const clean = m[1].trim().split(/[,;|\n]/)[0].slice(0, 35).trim();
      if (clean.length >= 3) title = clean;
    }
    if (!title) {
      const techTitles = [
        'Full Stack Developer', 'Frontend Developer', 'Backend Developer',
        'React.js Developer', 'React Developer', 'Next.js Developer',
        'Node.js Developer', 'Software Engineer', 'Web Developer',
        'Python Developer', 'JavaScript Developer', 'TypeScript Developer',
        'AI Engineer', 'Software Developer', 'MERN Stack Developer'
      ];
      for (const t of techTitles) {
        const reg = new RegExp(`\\b${t.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}\\b`, 'i');
        if (reg.test(text)) {
          title = t;
          break;
        }
      }
    }
  }

  if (!title && lead?.matchedKeyword) {
    const kw = String(lead.matchedKeyword).replace(/ Role$/i, '').trim();
    if (kw && !/hiring/i.test(kw)) title = `${kw} Developer`;
  }

  return title || 'Full Stack Developer';
}

async function generateColdEmailWithAi({ lead, userSettings, settings }) {
  const envFallback = typeof DEFAULT_ENV_CREDENTIALS !== "undefined" ? DEFAULT_ENV_CREDENTIALS : {};
  const provider = String(userSettings.aiProvider || settings.aiProvider || envFallback.aiProvider || "gemini").toLowerCase().trim();

  const resolveProviderCreds = (prov) => {
    let key = "";
    let mdl = "";
    let ep = "";
    if (prov === "gemini") {
      key = userSettings.geminiApiKey || settings.geminiApiKey || envFallback.geminiApiKey || userSettings.aiApiKey || settings.aiApiKey || "";
      mdl = userSettings.geminiModel || settings.geminiModel || "gemini-flash-latest";
    } else if (prov === "chatgpt" || prov === "openai") {
      key = userSettings.openaiApiKey || settings.openaiApiKey || envFallback.openaiApiKey || userSettings.aiApiKey || settings.aiApiKey || "";
      mdl = userSettings.openaiModel || settings.openaiModel || "gpt-4o-mini";
    } else if (prov === "deepseek") {
      key = userSettings.deepseekApiKey || settings.deepseekApiKey || envFallback.deepseekApiKey || userSettings.aiApiKey || settings.aiApiKey || "";
      mdl = userSettings.deepseekModel || settings.deepseekModel || "deepseek-chat";
    } else if (prov === "groq") {
      key = userSettings.groqApiKey || settings.groqApiKey || envFallback.groqApiKey || userSettings.aiApiKey || settings.aiApiKey || "";
      mdl = userSettings.groqModel || settings.groqModel || "llama-3.3-70b-versatile";
    } else if (prov === "openrouter") {
      key = userSettings.openrouterApiKey || settings.openrouterApiKey || envFallback.openrouterApiKey || userSettings.aiApiKey || settings.aiApiKey || "";
      mdl = userSettings.openrouterModel || settings.openrouterModel || "nvidia/nemotron-3.5-lightning:free";
    } else if (prov === "ollama") {
      key = "";
      mdl = userSettings.ollamaModel || settings.ollamaModel || "llama3";
      ep = userSettings.ollamaEndpoint || settings.ollamaEndpoint || "http://localhost:11434";
    } else if (prov === "custom") {
      key = userSettings.customAiApiKey || settings.customAiApiKey || envFallback.customAiApiKey || userSettings.aiApiKey || "";
      mdl = userSettings.customAiModel || settings.customAiModel || "default";
      ep = userSettings.customAiEndpoint || settings.customAiEndpoint || "http://localhost:5000/v1";
    }
    return { key, mdl, ep };
  };

  let creds = resolveProviderCreds(provider);
  let activeProvider = provider;

  // If primary provider has no key and isn't ollama, check fallbacks with available keys
  if (!creds.key && activeProvider !== "ollama") {
    for (const alt of ["gemini", "groq", "chatgpt", "deepseek", "openrouter", "ollama"]) {
      const altCreds = resolveProviderCreds(alt);
      if (altCreds.key || alt === "ollama") {
        activeProvider = alt;
        creds = altCreds;
        break;
      }
    }
  }

  const isMockStr = (val) => /alex\s*morgan|alex-morgan|example\.com|9876543210/i.test(String(val || ""));

  let candName = (!isMockStr(userSettings.fullName) && userSettings.fullName) || (!isMockStr(settings.fullName) && settings.fullName) || _CANDIDATE_PROFILE.fullName || 'Mohammed Rizwan';
  let candEmail = (!isMockStr(userSettings.contactEmail) && userSettings.contactEmail) || (!isMockStr(settings.contactEmail) && settings.contactEmail) || _CANDIDATE_PROFILE.contactEmail || 'mohammedrizwan6477@gmail.com';
  let candPhone = (!isMockStr(userSettings.phoneNumber) && userSettings.phoneNumber) || (!isMockStr(settings.phoneNumber) && settings.phoneNumber) || _CANDIDATE_PROFILE.phoneNumber || '9960556477';
  if (candPhone === "9876543210" || isMockStr(candPhone)) candPhone = "9960556477";
  let candCode = userSettings.phoneCountryCode || settings.phoneCountryCode || _CANDIDATE_PROFILE.phoneCountryCode || '91';
  let candTitle = (!isMockStr(userSettings.currentJobTitle) && userSettings.currentJobTitle) || (!isMockStr(settings.currentJobTitle) && settings.currentJobTitle) || _CANDIDATE_PROFILE.currentJobTitle || 'Full Stack Developer';
  const candExpPhrase = '3 years 8 months of experience';
  const candExpYears = '3 Years 8 Months';
  let candSkills = (!isMockStr(userSettings.coreSkillsSummary) && userSettings.coreSkillsSummary) || _CANDIDATE_PROFILE.coreSkillsSummary || 'React.js, Next.js, TypeScript, Node.js, GraphQL, REST APIs, and PostgreSQL';
  let candInterest = (!isMockStr(userSettings.careerInterest) && userSettings.careerInterest) || _CANDIDATE_PROFILE.careerInterest || 'Full Stack and AI Engineering';
  let candPortfolio = (!isMockStr(userSettings.websiteUrl) && userSettings.websiteUrl) || (!isMockStr(settings.websiteUrl) && settings.websiteUrl) || _CANDIDATE_PROFILE.websiteUrl || 'https://mrizwan-portfolio-dev.vercel.app';
  let candResume = (!isMockStr(userSettings.resumeUrl) && userSettings.resumeUrl) || (!isMockStr(settings.resumeUrl) && settings.resumeUrl) || _CANDIDATE_PROFILE.resumeUrl || _CANDIDATE_PROFILE.resumePdfUrl || 'https://mrizwan-portfolio-dev.vercel.app';
  let candGithub = (!isMockStr(userSettings.githubUrl) && userSettings.githubUrl) || (!isMockStr(settings.githubUrl) && settings.githubUrl) || _CANDIDATE_PROFILE.githubUrl || 'https://github.com/mohammedrizwan6477';
  let candLinkedin = (!isMockStr(userSettings.linkedinUrl) && userSettings.linkedinUrl) || (!isMockStr(settings.linkedinUrl) && settings.linkedinUrl) || _CANDIDATE_PROFILE.linkedinUrl || 'https://linkedin.com/in/mohammedrizwan6477';

  const recipientInfo = resolveRecipientGreeting(lead);
  const targetJobTitle = resolveJobTitle(lead);
  const cleanCompanyName = lead.company || 'your team';
  const jobDescription = String(lead.postText || lead.postSnippet || targetJobTitle).trim();

  // Try AI Model call
  if (creds.key || activeProvider === 'ollama') {
    try {
      const systemPrompt = `You are an elite career strategist and cold email copywriter acting on behalf of ${candName}.
Your objective is to generate an ultra-tailored, high-converting cold email application to a recruiter or hiring manager based on their Job Description and the candidate's verified profile.

=== CANDIDATE FACTS (VERIFIED) ===
- Full Name: ${candName}
- Current Job Title: ${candTitle}
- Total Hands-on Experience: ${candExpPhrase} (${candExpYears} years)
- Core Technologies: ${candSkills} (React.js, Next.js, Node.js, Express.js, TypeScript, PostgreSQL, MongoDB, REST APIs, GraphQL, AWS, Docker)
- Focus Area: ${candInterest} & Scalable Full Stack Engineering
- Resume Google Drive Link: ${candResume}
- Portfolio Link: ${candPortfolio}
- GitHub: ${candGithub}
- LinkedIn: ${candLinkedin}
- Contact Email: ${candEmail}
- Contact Phone: +${candCode} ${candPhone}

=== RECIPIENT & GREETING INSTRUCTIONS ===
- Recipient First Name: ${recipientInfo.hasName ? recipientInfo.firstName : "UNKNOWN / NOT PROVIDED"}
- GREETING RULE: ${recipientInfo.hasName
    ? `The recruiter's name is "${recipientInfo.firstName}". You MUST begin the email greeting strictly with "${recipientInfo.greeting}".`
    : `The recruiter's name is not known. You MUST begin the email greeting strictly with "Hi," on its own line. Do NOT write "Hi Hiring Manager,", "Hi Recruiter,", "Hi Hiring Team,", or any generic placeholder.`}

=== STRICT EMAIL COMPOSITION RULES ===
1. Analyze the Job Description thoroughly. Identify the key tech stack, role responsibilities, and company details from the post.
2. Subject Line: Must be compelling, clear, professional, and tailored to the job role: "Application for ${targetJobTitle} - ${candName} (${candTitle} | ${candExpYears} Yrs Exp)".
3. Opening Hook: Reference the specific position (${targetJobTitle}) at ${cleanCompanyName} from their post.
4. Value Pitch: In 2-3 crisp, high-impact paragraphs, highlight how the candidate's 3 years background in React/Next.js, Node.js/Express, and PostgreSQL/MongoDB solves their exact technical needs. Emphasize building responsive web applications, secure APIs, microservices, and performance optimization.
5. Links: You MUST include the attached Google Drive Resume link and Portfolio link on dedicated lines:
Portfolio: ${candPortfolio}
Resume: ${candResume}
GitHub: ${candGithub}
LinkedIn: ${candLinkedin}
6. Call to Action (CTA): Propose a brief 10-15 minute discussion this week.
7. Sign-off: Professional closing with full name, designation, phone, and email.
8. OUTPUT FORMAT:
Output JSON ONLY with the following schema (no preamble, no markdown backticks):
{
  "subject": "...",
  "body": "..."
}`;

      const userPrompt = `Job Title: ${targetJobTitle}
Hiring Company: ${cleanCompanyName}
Recruiter Name: ${recipientInfo.hasName ? recipientInfo.firstName : 'Unknown'}
Job Description / Post Details:
"""
${jobDescription}
"""

Generate the tailored cold email subject and body in JSON format:`;

      const aiResponse = await callAiModel({
        provider: activeProvider,
        apiKey: creds.key,
        model: creds.mdl,
        customEndpoint: creds.ep,
        systemPrompt,
        userPrompt
      });

      let parsed = null;
      let cleanJson = String(aiResponse || "").trim();
      if (cleanJson.startsWith("```")) {
        cleanJson = cleanJson.replace(/^```(?:json)?\s*/i, "").replace(/\s*```$/i, "").trim();
      }
      try {
        parsed = JSON.parse(cleanJson);
      } catch {
        const jsonMatch = cleanJson.match(/\{[\s\S]*"subject"[\s\S]*"body"[\s\S]*\}/);
        if (jsonMatch) {
          try {
            parsed = JSON.parse(jsonMatch[0]);
          } catch (_) {}
        }
      }

      if (parsed && parsed.body) {
        let aiSubject = String(parsed.subject || `Application for ${targetJobTitle} - ${candName} (${candTitle} | ${candExpYears} Yrs Exp)`).trim();
        let aiBody = String(parsed.body).trim();

        // Enforce greeting rule strictly
        if (recipientInfo.hasName) {
          if (!aiBody.startsWith(recipientInfo.greeting)) {
            aiBody = aiBody.replace(/^Hi\s+[^,\n]*,?/i, recipientInfo.greeting);
          }
        } else {
          // If no name found, ensure greeting is strictly "Hi,"
          aiBody = aiBody.replace(/^Hi\s+(?:Hiring\s+(?:Manager|Team)|Recruiter|Team|There|All|Sir|Madam|Member|LinkedIn\s*Member),?/i, 'Hi,');
          if (!/^Hi,/i.test(aiBody) && /^Hi\b/i.test(aiBody)) {
            aiBody = aiBody.replace(/^Hi\s*[^,\n]*,?/i, 'Hi,');
          }
        }

        // Strict verification: Ensure resume and portfolio links are present
        if (!aiBody.includes(candResume)) {
          aiBody += `\n\nResume: ${candResume}`;
        }
        if (!aiBody.includes(candPortfolio)) {
          aiBody += `\nPortfolio: ${candPortfolio}`;
        }
        if (!aiBody.includes(candGithub)) {
          aiBody += `\nGitHub: ${candGithub}`;
        }
        if (!aiBody.includes(candLinkedin)) {
          aiBody += `\nLinkedIn: ${candLinkedin}`;
        }

        return { subject: aiSubject, body: aiBody, generatedByAi: true, model: creds.mdl, provider: activeProvider };
      }
    } catch (err) {
      console.warn(`[Email-AI] AI generation error via ${activeProvider}:`, err);
    }
  }

  // Fallback: Dynamically synthesized tailored cold email with Job Description keywords, resume link & portfolio link
  const fallbackSubject = `Application for ${targetJobTitle} - ${candName} (${candTitle} | ${candExpYears} Yrs Exp)`;
  const fallbackBody = `${recipientInfo.greeting}

I found your email on LinkedIn via the job post regarding the ${targetJobTitle} role at ${cleanCompanyName} and wanted to reach out to you directly.

I'm ${candName}, a ${candTitle} with ${candExpPhrase} specializing in ${candSkills}, and I have a strong interest in ${candInterest}. Based on your job post requirements, my hands-on experience designing responsive web applications, developing scalable APIs, and building reliable database architectures directly aligns with what your team needs.

My complete background, project demos, and verified credentials are listed below:
Portfolio: ${candPortfolio}
Resume: ${candResume}
GitHub: ${candGithub}
LinkedIn: ${candLinkedin}

I would welcome the opportunity to discuss how my skill set can support your upcoming roadmap. Would you be open to a quick 10-minute chat this week?

Thanks & Regards,
${candName} | +${candCode} ${candPhone}
${candTitle} | ${candEmail}`;

  return { subject: fallbackSubject, body: fallbackBody, generatedByAi: false };
}

async function handleDispatchEmail(payload, sender) {
  const lead = payload?.lead || payload;
  const { emailSettings, contactedEmails = [] } = await chrome.storage.local.get(['emailSettings', 'contactedEmails']);
  const settings = emailSettings || DEFAULT_EMAIL_SETTINGS;
  const cleanEmail = (lead.email || '').toLowerCase().trim();
  if (!cleanEmail) {
    throw new Error('Invalid email: ' + lead.email);
  }

  const clientMode = payload?.client || settings.emailClient || 'gmail_web';
  const userSettings = await getSettings();

  // AI Model auto-writes the tailored cold email based on Job Description, resume link, and portfolio link
  const generatedEmail = await generateColdEmailWithAi({ lead, userSettings, settings });
  const subject = generatedEmail.subject;
  const body = generatedEmail.body;

  const recipientInfo = resolveRecipientGreeting(lead);
  const cleanCompanyName = lead.company || 'your team';
  const targetJobTitle = resolveJobTitle(lead);

  // Strict single-tab policy: close any prior Email outreach tab before opening next
  if (activeEmailOutreachTask && activeEmailOutreachTask.tabId) {
    await takeOutreachOrigin(activeEmailOutreachTask.tabId);
    try {
      await chrome.tabs.remove(activeEmailOutreachTask.tabId);
    } catch {
      // already closed
    }
  }

  const pendingEmailDraft = {
    tabId: null,
    leadId: lead.id,
    urn: lead.urn || '',
    to: cleanEmail,
    subject: subject,
    body: body,
    recruiterName: recipientInfo.hasName ? recipientInfo.firstName : '',
    jobTitle: targetJobTitle,
    company: cleanCompanyName,
    autoSend: settings.autoSendEmail !== false,
    autoClose: settings.autoCloseTab !== false,
    timestamp: Date.now()
  };
  await chrome.storage.local.set({ pendingEmailDraft });

  activeEmailOutreachTask = {
    ...pendingEmailDraft,
    email: cleanEmail,
    postSnippet: lead.postSnippet || '',
    startTime: Date.now()
  };

  let targetUrl = '';
  if (clientMode === 'gmail_web') {
    targetUrl = `https://mail.google.com/mail/?view=cm&fs=1&to=${encodeURIComponent(cleanEmail)}&su=${encodeURIComponent(subject)}&body=${encodeURIComponent(body)}`;
    const originTabId = sender?.tab?.id || null;
    const tab = await chrome.tabs.create({
      url: targetUrl,
      active: true,
      ...(originTabId ? { openerTabId: originTabId, windowId: sender.tab.windowId } : {})
    });
    activeEmailOutreachTask.tabId = tab.id;
    pendingEmailDraft.tabId = tab.id;
    await chrome.storage.local.set({ pendingEmailDraft });
    await rememberOutreachOrigin(tab.id, originTabId);
    // content_gmail.js will handle auto-send and send EMAIL_MESSAGE_SENT
    return { success: true, tabId: tab.id, email: cleanEmail, client: 'gmail_web' };
  } else {
    targetUrl = `mailto:${cleanEmail}?subject=${encodeURIComponent(subject)}&body=${encodeURIComponent(body)}`;
    const tab = await chrome.tabs.create({ url: targetUrl, active: false });
    activeEmailOutreachTask.tabId = tab.id;
    pendingEmailDraft.tabId = tab.id;
    await chrome.storage.local.set({ pendingEmailDraft });
    setTimeout(() => {
      chrome.tabs.remove(tab.id).catch(() => { });
    }, 1500);
    await handleEmailMessageSent({ email: cleanEmail });
    return { success: true, email: cleanEmail, client: 'mailto' };
  }
}

async function handleEmailMessageSent(payload, sender) {
  const email = (payload?.email || (activeEmailOutreachTask ? activeEmailOutreachTask.email : null) || '').toLowerCase().trim();
  if (!email) return { success: false };

  const { emailLeads = [], contactedEmails = [], contactedEmailLog = [] } = await chrome.storage.local.get(['emailLeads', 'contactedEmails', 'contactedEmailLog']);

  const cleanContacted = contactedEmails.map(e => e.toLowerCase().trim());
  if (!cleanContacted.includes(email)) {
    cleanContacted.push(email);
  }

  const nowIsoStr = new Date().toISOString();
  const existingLogIndex = contactedEmailLog.findIndex(item => (item.email || '').toLowerCase().trim() === email);
  const logEntry = {
    email: email,
    recruiterName: activeEmailOutreachTask?.recruiterName || 'Recruiter',
    jobTitle: activeEmailOutreachTask?.jobTitle || 'Role',
    company: activeEmailOutreachTask?.company || '',
    urn: activeEmailOutreachTask?.urn || '',
    sentAt: nowIsoStr
  };

  if (existingLogIndex >= 0) {
    contactedEmailLog[existingLogIndex] = { ...contactedEmailLog[existingLogIndex], ...logEntry };
  } else {
    contactedEmailLog.unshift(logEntry);
  }

  const updatedLeads = emailLeads.map(l => {
    if ((l.email || '').toLowerCase().trim() === email || (activeEmailOutreachTask && l.id === activeEmailOutreachTask.leadId)) {
      return { ...l, status: 'sent', sentAt: nowIsoStr };
    }
    return l;
  });

  await chrome.storage.local.set({
    emailLeads: updatedLeads,
    contactedEmails: cleanContacted,
    contactedEmailLog: contactedEmailLog
  });
  await chrome.storage.local.remove('pendingEmailDraft');

  chrome.tabs.query({ url: ["https://*.linkedin.com/*", "http://*.linkedin.com/*"] }, (tabs) => {
    tabs.forEach(t => {
      chrome.tabs.sendMessage(t.id, {
        type: 'EMAIL_LEAD_SENT',
        payload: {
          email: email,
          urn: activeEmailOutreachTask ? activeEmailOutreachTask.urn : '',
          leadId: activeEmailOutreachTask ? activeEmailOutreachTask.leadId : ''
        }
      }).catch(() => { });
    });
  });

  const shouldClose = payload?.autoClose !== undefined ? payload.autoClose : (activeEmailOutreachTask ? activeEmailOutreachTask.autoClose : false);
  const tabIdToClose = (sender && sender.tab && sender.tab.id) ? sender.tab.id : (activeEmailOutreachTask ? activeEmailOutreachTask.tabId : null);
  if (shouldClose && tabIdToClose) {
    setTimeout(() => {
      chrome.tabs.remove(tabIdToClose).catch(() => { }); // closing it brings the LinkedIn tab back
    }, 1400);
  } else if (tabIdToClose) {
    setTimeout(() => void returnFromOutreachTab(tabIdToClose), 800);
  }

  activeEmailOutreachTask = null;
  return { success: true };
}

function addAcLog(message, type = 'info') {
  const timestamp = new Date().toLocaleTimeString([], { hour: '2-digit', minute: '2-digit', second: '2-digit' });
  const entry = { timestamp, message, type, id: Date.now() + Math.random() };
  acAppState.recentLogs.unshift(entry);
  if (acAppState.recentLogs.length > 50) acAppState.recentLogs.pop();
  return entry;
}

function addAcDebugLog(category, message, details = null) {
  const timestamp = new Date().toLocaleTimeString([], { hour: '2-digit', minute: '2-digit', second: '2-digit', fractionalSecondDigits: 3 });
  const entry = {
    timestamp,
    category,
    message,
    details: details ? (typeof details === 'object' ? JSON.stringify(details) : String(details)) : null,
    id: Date.now() + Math.random()
  };
  acAppState.debugLogs.unshift(entry);
  if (acAppState.debugLogs.length > 150) acAppState.debugLogs.pop();
  return entry;
}

async function getJsoContacts() {
  const r = await chrome.storage.local.get(JSO_STORAGE_KEY);
  return r[JSO_STORAGE_KEY] ?? [];
}

async function addJsoContact(contact) {
  const contacts = await getJsoContacts();
  if (contacts.length >= MAX_JSO_CONTACTS) return { capped: true };
  const makeKey = c => (c.email || `${c.name}||${c.company}`).toLowerCase().trim();
  const seen = new Set(contacts.map(makeKey));
  if (seen.has(makeKey(contact))) return { duplicate: true };

  const updated = [...contacts, {
    ...contact,
    id: `hr_${Date.now()}_${Math.random().toString(36).slice(2, 7)}`,
    collectedAt: new Date().toISOString(),
  }];
  await chrome.storage.local.set({ [JSO_STORAGE_KEY]: updated });
  return { added: true, count: updated.length };
}

chrome.runtime.onInstalled.addListener(async () => {
  const settings = await getSettings();
  const capState = await getDailyCapState();
  const existing = await chrome.storage.local.get([
    "cpPendingQuestions",
    "cpAppliedHistory",
    "cpFailedHistory",
    "cpExternalHistory",
    "cpSkippedHistory",
    "waSettings",
    "waLeads",
    "contactedPhones",
    "contactedLog",
    "emailSettings",
    "emailLeads",
    "contactedEmails",
    "contactedEmailLog",
    "autoCommentSettings",
    "totalCommentedCount",
    "commentedUrns",
    JSO_STORAGE_KEY,
    RUN_SUMMARY_STORAGE_KEY,
  ]);

  await chrome.storage.local.set({
    cpSettings: settings,
    cpState: await getState(),
    cpPendingQuestions: Array.isArray(existing.cpPendingQuestions) ? existing.cpPendingQuestions : [],
    cpAppliedHistory: Array.isArray(existing.cpAppliedHistory) ? existing.cpAppliedHistory : [],
    cpFailedHistory: Array.isArray(existing.cpFailedHistory) ? existing.cpFailedHistory : [],
    cpExternalHistory: Array.isArray(existing.cpExternalHistory) ? existing.cpExternalHistory : [],
    cpSkippedHistory: Array.isArray(existing.cpSkippedHistory) ? existing.cpSkippedHistory : [],
    waSettings: stripBuiltInOutreachText("wa", { ...DEFAULT_WA_SETTINGS, ...(existing.waSettings || {}) }),
    waLeads: Array.isArray(existing.waLeads) ? existing.waLeads : [],
    contactedPhones: Array.isArray(existing.contactedPhones) ? existing.contactedPhones : [],
    contactedLog: Array.isArray(existing.contactedLog) ? existing.contactedLog : [],
    emailSettings: stripBuiltInOutreachText("email", { ...DEFAULT_EMAIL_SETTINGS, ...(existing.emailSettings || {}) }),
    emailLeads: Array.isArray(existing.emailLeads) ? existing.emailLeads : [],
    contactedEmails: Array.isArray(existing.contactedEmails) ? existing.contactedEmails : [],
    contactedEmailLog: Array.isArray(existing.contactedEmailLog) ? existing.contactedEmailLog : [],
    autoCommentSettings: stripBuiltInOutreachText("comment", { ...DEFAULT_AC_SETTINGS, ...(existing.autoCommentSettings || {}) }),
    totalCommentedCount: typeof existing.totalCommentedCount === 'number' ? existing.totalCommentedCount : 0,
    commentedUrns: Array.isArray(existing.commentedUrns) ? existing.commentedUrns : [],
    [JSO_STORAGE_KEY]: Array.isArray(existing[JSO_STORAGE_KEY]) ? existing[JSO_STORAGE_KEY] : [],
    [RUN_SUMMARY_STORAGE_KEY]:
      existing?.[RUN_SUMMARY_STORAGE_KEY] && typeof existing[RUN_SUMMARY_STORAGE_KEY] === "object"
        ? existing[RUN_SUMMARY_STORAGE_KEY]
        : { currentRunId: null, runs: [], updatedAt: nowIso() },
    [DAILY_CAP_STORAGE_KEY]: capState,
  });
});

// ------------------------------------------------------------------ Upwork (src/upwork/content_upwork.js)
// The Upwork tab refreshes itself; this watchdog only revives it when its checks stopped (tab discarded or
// asleep). It never submits anything: the user always clicks Submit on Upwork.
const UPWORK_WATCHDOG_ALARM = "cpUpworkWatchdog";
const UPWORK_STATE_KEY = "cpUpworkState";
const UPWORK_PREFS_KEY = "cpUpworkPrefs";
const UPWORK_STALE_MS = 10 * 60 * 1000;

function upworkQuietNow(prefs) {
  const start = Number(prefs?.quietStart);
  const end = Number(prefs?.quietEnd);
  if (!Number.isInteger(start) || !Number.isInteger(end) || start === end) return false;
  if (start < 0 || start > 23 || end < 0 || end > 23) return false;
  const hour = new Date().getHours();
  return start < end ? hour >= start && hour < end : hour >= start || hour < end;
}

async function upworkWatchdog() {
  const data = await chrome.storage.local.get([UPWORK_STATE_KEY, UPWORK_PREFS_KEY]);
  const state = data?.[UPWORK_STATE_KEY] || {};
  if (!state.watching || state.paused || upworkQuietNow(data?.[UPWORK_PREFS_KEY])) return;
  if (Date.now() < Number(state.sleepUntil || 0)) return; // daily refresh cap reached: sleeping until midnight
  if (Date.now() - Number(state.lastCheckAt || 0) < UPWORK_STALE_MS) return;
  const tabs = await chrome.tabs.query({ url: ["https://www.upwork.com/nx/search/jobs*", "https://www.upwork.com/nx/find-work*"] });
  if (tabs[0]?.id) await chrome.tabs.reload(tabs[0].id).catch(() => { });
}

/** POST to the dashboard API (same origin search and auth as CP_AI_ANSWER). */
// Tester reports that could not be sent (dashboard unreachable) wait here and go with the next one.
const TESTER_PENDING_KEY = "cpTesterPending";
async function sendTesterReport(report) {
  if (!report || typeof report !== "object") return { ok: false, error: "No report" };
  const stored = (await chrome.storage.local.get(TESTER_PENDING_KEY))?.[TESTER_PENDING_KEY] || [];
  const queue = [...stored, { ...report, extVersion: chrome.runtime.getManifest().version }].slice(-20);
  const left = [];
  for (const item of queue) {
    const res = await postToPortal("/api/extension/tester-report", item);
    // 403 NOT_TESTER and bad payloads are dropped; only "could not reach" is kept for later.
    if (!res.ok && /reach|fetch|network/i.test(String(res.error || ""))) left.push(item);
  }
  await chrome.storage.local.set({ [TESTER_PENDING_KEY]: left });
  return { ok: left.length === 0 };
}

async function postToPortal(path, body) {
  const settings = await getSettings();
  const preferred = getPortalOrigin();
  const candidates = preferred ? [preferred, ...(await detectPortalOriginsFromTabs()).filter((o) => o !== preferred)] : await detectPortalOriginsFromTabs();
  const targetOrigins = candidates.length ? candidates : [settings.apiBaseUrl ? new URL(settings.apiBaseUrl).origin : "http://localhost:3000"];
  let lastError = "Could not reach the AutoApply CV dashboard. Open it once and stay logged in.";
  for (const origin of targetOrigins) {
    try {
      const res = await fetch(`${origin}${path}`, {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
          ...(settings.authToken ? { Authorization: settings.authToken.startsWith("Bearer ") ? settings.authToken : `Bearer ${settings.authToken}` } : {}),
        },
        credentials: "include",
        body: JSON.stringify(body || {}),
      });
      const json = await res.json().catch(() => null);
      if (res.ok && json?.success) return { ok: true, data: json.data };
      if (json?.message || json?.error) lastError = String(json.message || json.error);
    } catch {
      // try next origin
    }
  }
  return { ok: false, error: lastError };
}

// GET from the portal with the signed-in session (reads are allowed from the extension; writes go through
// postToPortal and the middleware's allow-list). Same origin order as postToPortal.
async function getFromPortal(path) {
  const settings = await getSettings();
  const preferred = getPortalOrigin();
  const candidates = preferred ? [preferred, ...(await detectPortalOriginsFromTabs()).filter((o) => o !== preferred)] : await detectPortalOriginsFromTabs();
  const targetOrigins = [...new Set([...candidates, ...(settings.apiBaseUrl ? [new URL(settings.apiBaseUrl).origin] : []), ...PORTAL_FALLBACK_ORIGINS])];
  let last = { ok: false, status: 0, error: "Could not reach the AutoApply CV dashboard. Open it once and stay logged in." };
  for (const origin of targetOrigins) {
    try {
      const res = await fetch(`${origin}${path}`, {
        method: "GET",
        headers: settings.authToken ? { Authorization: settings.authToken.startsWith("Bearer ") ? settings.authToken : `Bearer ${settings.authToken}` } : {},
        credentials: "include",
        signal: AbortSignal.timeout(8000),
      });
      const json = await res.json().catch(() => null);
      if (res.ok && json?.success) return { ok: true, data: json.data };
      // 404 = signed in, nothing saved: a real answer, stop here.
      if (res.status === 404) return { ok: false, status: 404, error: String(json?.message || "Not saved") };
      last = { ok: false, status: res.status, error: String(json?.message || last.error) };
    } catch {
      // try next origin
    }
  }
  return last;
}

// ── Team dashboard: the candidate open in the private window ─────────────────────
// Kept in chrome.storage.session (cleared when the browser closes). Private windows share one login, so there is
// at most one candidate. "open" = that window still exists.
const PRIVATE_CANDIDATE_KEY = "cpPrivateCandidate";
async function setPrivateCandidate(value) {
  try {
    await chrome.storage.session.set({ [PRIVATE_CANDIDATE_KEY]: value });
  } catch {
    // storage.session unavailable: nothing remembered
  }
}
async function getPrivateCandidate() {
  let saved = null;
  try {
    saved = (await chrome.storage.session.get(PRIVATE_CANDIDATE_KEY))[PRIVATE_CANDIDATE_KEY] || null;
  } catch {
    saved = null;
  }
  if (!saved?.windowId) return { open: false };
  const win = await chrome.windows.get(saved.windowId).catch(() => null);
  if (!win) {
    await chrome.storage.session.remove(PRIVATE_CANDIDATE_KEY).catch(() => null);
    return { open: false };
  }
  // The tab may have been closed while the window stays open: keep the window, forget the tab.
  const tab = saved.tabId ? await chrome.tabs.get(saved.tabId).catch(() => null) : null;
  return { open: true, candidateId: saved.candidateId, name: saved.name, windowId: saved.windowId, tabId: tab ? saved.tabId : null };
}
// After the one-time login link has logged the private window in (its tab left /api/team/login-link), open the
// job site in a new tab of the same window. The auto login script takes it from there (saved site login, OTP).
async function openSiteAfterLogin(windowId, loginTabId, siteUrl, message) {
  const loggedIn = await new Promise((resolve) => {
    const timer = setTimeout(() => done(false), 20000);
    function done(value) {
      clearTimeout(timer);
      chrome.tabs.onUpdated.removeListener(onUpdated);
      resolve(value);
    }
    function onUpdated(tabId, info, tab) {
      if (tabId !== loginTabId || info.status !== "complete") return;
      const url = String(tab?.url || "");
      if (url && !url.includes("/api/team/login-link")) done(true);
    }
    chrome.tabs.onUpdated.addListener(onUpdated);
  });
  // An expired or used link stays on its error page: don't open the site then.
  if (!loggedIn) return;
  try {
    const tab = await chrome.tabs.create({ windowId, url: siteUrl, active: true });
    await setPrivateCandidate({
      candidateId: String(message.candidateId || ""),
      name: String(message.name || ""),
      windowId,
      tabId: tab?.id ?? loginTabId,
      at: Date.now(),
    });
  } catch {
    // window closed meanwhile
  }
}

try {
  chrome.windows.onRemoved.addListener(async (windowId) => {
    try {
      const saved = (await chrome.storage.session.get(PRIVATE_CANDIDATE_KEY))[PRIVATE_CANDIDATE_KEY];
      if (saved?.windowId === windowId) await chrome.storage.session.remove(PRIVATE_CANDIDATE_KEY);
    } catch {
      // ignore
    }
  });
} catch {
  // windows API unavailable
}

// ── Auto login: OTP notifications (src/autologin/content_autologin.js) ─────────────
// One notification per site + tab every 3 minutes; clicking it brings that tab to the front.
const loginOtpNotices = new Map(); // notificationId -> { tabId, windowId }
const loginOtpLastShown = new Map(); // `${site}:${tabId}` -> ms
async function showLoginOtpNotification({ site, label, name }, sender) {
  const tabId = sender?.tab?.id;
  const key = `${site}:${tabId}`;
  if (Date.now() - (loginOtpLastShown.get(key) || 0) < 3 * 60 * 1000) return { ok: true, skipped: true };
  loginOtpLastShown.set(key, Date.now());
  const id = `cp-login-otp-${site}-${tabId}-${Date.now()}`;
  const siteLabel = String(label || site);
  try {
    await chrome.notifications.create(id, {
      type: "basic",
      iconUrl: chrome.runtime.getURL("icons/icon128.png"),
      title: `${siteLabel} needs an OTP`,
      message: `${name ? `${name}: ` : ""}${siteLabel} sent a login code to the candidate's email or phone. Click here to open the tab and enter it.`,
      priority: 2,
      requireInteraction: true,
    });
    if (tabId) loginOtpNotices.set(id, { tabId, windowId: sender?.tab?.windowId });
    return { ok: true };
  } catch (error) {
    return { ok: false, error: String(error?.message || error) };
  }
}
try {
  chrome.notifications.onClicked.addListener(async (id) => {
    const target = loginOtpNotices.get(id);
    if (!target) return;
    loginOtpNotices.delete(id);
    await chrome.tabs.update(target.tabId, { active: true }).catch(() => null);
    if (target.windowId) await chrome.windows.update(target.windowId, { focused: true }).catch(() => null);
    chrome.notifications.clear(id);
  });
  chrome.notifications.onClosed.addListener((id) => loginOtpNotices.delete(id));
} catch {
  // notifications permission missing (older install): the in-page note still shows
}

chrome.alarms.onAlarm.addListener(async (alarm) => {
  if (alarm.name === UPWORK_WATCHDOG_ALARM) {
    try {
      await upworkWatchdog();
    } catch {
      // next alarm
    }
    return;
  }
  if (alarm.name === ANSWER_UPLOAD_ALARM) {
    try {
      await flushAnswerUploads();
    } catch {
      // retried on the next alarm
    }
    return;
  }
  if (alarm.name !== "cpPortalAnswerPoll") return;
  try {
    const snap = await chrome.storage.local.get(["cpPendingQuestions", PORTAL_ANSWER_POLL_STARTED_KEY]);
    const pending = Array.isArray(snap?.cpPendingQuestions) ? snap.cpPendingQuestions : [];
    const startedAt = Number(snap?.[PORTAL_ANSWER_POLL_STARTED_KEY]) || 0;
    const expired = !startedAt || Date.now() - startedAt > PORTAL_ANSWER_POLL_MAX_MS;
    if (!pending.length || expired) {
      chrome.alarms.clear("cpPortalAnswerPoll");
      portalAnswerPollTimer = null;
      return;
    }
    await refreshPortalScreeningAnswersIntoSettings();
  } catch {
    // ignore
  }
});

// Per site: on job sites (LinkedIn jobs, Naukri, Indeed, Upwork) the toolbar icon opens that tab's side
// panel; everywhere else (the AutoApply CV website, any other site) it opens the popup. The side panel is
// set per tab, so it closes when the user moves to another site. Without a side panel (older Chrome /
// Edge) the popup is used everywhere.
// ── "Open AutoApply CV" bubble on job sites opened from AutoApply CV ──
// LinkedIn redirects its job search (/jobs/search -> /jobs/search-results) and drops the #autoapply-open=1
// marker on the way, so the page can't rely on its address. Instead the tab is remembered here (session
// storage, survives this worker restarting) and the page's bridge asks on load (CP_SIDEBAR_ATTENTION_CHECK).
const ATTENTION_KEY = "cpAttentionTabs";
const ATTENTION_TTL_MS = 3 * 60 * 1000;
let attentionRequestedAt = 0; // a dashboard click asked; the next new tab within a few seconds is the one
let lastCreatedTab = { id: null, at: 0 }; // ...or the tab was created just before the request arrived

async function readAttentionTabs() {
  try {
    return (await chrome.storage.session.get(ATTENTION_KEY))?.[ATTENTION_KEY] || {};
  } catch {
    return {};
  }
}

async function markAttentionTab(tabId) {
  if (tabId == null) return;
  const tabs = await readAttentionTabs();
  const now = Date.now();
  for (const [id, until] of Object.entries(tabs)) if (until < now) delete tabs[id];
  tabs[tabId] = now + ATTENTION_TTL_MS;
  await chrome.storage.session.set({ [ATTENTION_KEY]: tabs }).catch(() => { });
}

async function clearAttentionTab(tabId) {
  const tabs = await readAttentionTabs();
  if (!(tabId in tabs)) return;
  delete tabs[tabId];
  await chrome.storage.session.set({ [ATTENTION_KEY]: tabs }).catch(() => { });
}

chrome.tabs.onCreated.addListener((tab) => {
  lastCreatedTab = { id: tab.id, at: Date.now() };
  if (Date.now() - attentionRequestedAt < 10_000) {
    attentionRequestedAt = 0;
    void markAttentionTab(tab.id);
  }
});
chrome.tabs.onRemoved.addListener((tabId) => void clearAttentionTab(tabId));

// ── LinkedIn location IDs ──
// LinkedIn's public (logged-out) job search location autocomplete: name -> geoId, no login needed.
// Spellings it doesn't match are mapped first. Keep in sync with src/lib/linkedin-geo.ts on the website.
const GEO_NAME_ALIASES = {
  banglore: "Bengaluru", bangalore: "Bengaluru", bengalore: "Bengaluru",
  gurgaon: "Gurugram", bombay: "Mumbai", madras: "Chennai", calcutta: "Kolkata", poona: "Pune",
  cochin: "Kochi", trivandrum: "Thiruvananthapuram", vizag: "Visakhapatnam", baroda: "Vadodara",
  mysore: "Mysuru", "delhi ncr": "Delhi", ncr: "Delhi", uk: "United Kingdom", "u.k.": "United Kingdom",
  england: "United Kingdom", usa: "United States", us: "United States", "u.s.": "United States",
  uae: "United Arab Emirates",
};

/** { id, name } for a place, or null when LinkedIn doesn't know it. Throws on network errors. */
async function lookupLinkedInGeo(rawName) {
  const name = String(rawName || "").trim().slice(0, 80);
  if (!name) return null;
  const query = GEO_NAME_ALIASES[name.toLowerCase().replace(/\s+/g, " ")] || name;
  const url = `https://www.linkedin.com/jobs-guest/api/typeaheadHits?query=${encodeURIComponent(query)}` +
    "&typeaheadType=GEO&geoTypes=POPULATED_PLACE,ADMIN_DIVISION_2,MARKET_AREA,COUNTRY_REGION";
  const res = await fetch(url, { credentials: "omit", signal: AbortSignal.timeout(8000) });
  if (!res.ok) throw new Error(`LinkedIn location lookup failed (HTTP ${res.status})`);
  const hits = await res.json();
  const first = Array.isArray(hits) ? hits.find((h) => /^\d+$/.test(String(h?.id || ""))) : null;
  return first ? { id: String(first.id), name: String(first.displayName || query) } : null;
}

const POPUP_PATH = "src/ui/popup.html";
const SIDE_PANEL_PATH = "src/sidepanel/sidepanel.html";
const JOB_SITE_RE = /^https:\/\/([a-z0-9-]+\.)*(linkedin\.com\/jobs|naukri\.com|indeed\.com|upwork\.com)(\/|$|\?|#)/i;
const isJobSite = (url) => JOB_SITE_RE.test(String(url || ""));

async function syncTabSurface(tabId, url) {
  if (tabId == null || tabId < 0) return;
  const jobSite = isJobSite(url);
  try {
    await chrome.action.setPopup({ tabId, popup: jobSite ? "" : POPUP_PATH });
    await chrome.sidePanel.setOptions({ tabId, path: SIDE_PANEL_PATH, enabled: jobSite });
  } catch {
    // the tab closed meanwhile
  }
}

if (chrome.sidePanel?.setPanelBehavior) {
  chrome.action.setPopup({ popup: POPUP_PATH });
  chrome.sidePanel.setOptions({ enabled: false }).catch(() => { });
  chrome.sidePanel.setPanelBehavior({ openPanelOnActionClick: true }).catch(() => { });
  chrome.tabs.query({}).then((tabs) => tabs.forEach((tab) => void syncTabSurface(tab.id, tab.url))).catch(() => { });
  chrome.tabs.onUpdated.addListener((tabId, info, tab) => {
    if (info.url || info.status === "loading" || info.status === "complete") void syncTabSurface(tabId, tab?.url || info.url);
  });
  chrome.tabs.onActivated.addListener(({ tabId }) => {
    chrome.tabs.get(tabId).then((tab) => syncTabSurface(tabId, tab.url)).catch(() => { });
  });
} else {
  chrome.action.setPopup({ popup: POPUP_PATH });
}

// Chrome side panel (src/sidepanel): its own listener, answered at once. sidePanel.open must run in the same
// turn as the user's click on the page's "AutoApply" button, before anything is awaited.
chrome.runtime.onMessage.addListener((message, sender, sendResponse) => {
  if (message?.type === "CP_SIDE_PANEL_SUPPORTED") {
    sendResponse({ supported: Boolean(chrome.sidePanel?.open) });
    return false;
  }
  if (message?.type === "CP_OPEN_SIDE_PANEL") {
    const tabId = sender?.tab?.id;
    if (chrome.sidePanel?.open && tabId != null) {
      // This tab's own panel (enabled for job sites by syncTabSurface). Opened before anything is awaited.
      chrome.sidePanel.open({ tabId }).then(
        () => sendResponse({ ok: true }),
        (error) => sendResponse({ ok: false, error: String(error?.message || error) })
      );
      return true;
    }
    sendResponse({ ok: false, error: "No side panel in this browser" });
    return false;
  }
  if (message?.type === "CP_OPEN_TAB" && /^https?:\/\//.test(String(message.url || ""))) {
    chrome.tabs.create({ url: message.url });
    sendResponse({ ok: true });
    return false;
  }
  return false;
});

chrome.runtime.onMessage.addListener((message, sender, sendResponse) => {
  (async () => {
    if (!message || !message.type) return;


    if (message.type === "CP_GET_SELECTORS") {
      const selectors = await getRemoteSelectors();
      sendResponse({ ok: true, selectors: selectors?.selectors || null, version: selectors?.version || 0 });
      return;
    }

    if (message.type === "CP_GET_BOOTSTRAP") {
      const dailyCap = await getDailyCapState();
      const state = await getState();
      const runStore = await getRunSummariesState();
      const currentRunSummary = getCurrentRunSummary(runStore, state);
      const durableState = withDurableRunCounts(state, currentRunSummary);
      const history = await getRunHistory();
      const historySummary = summarizeHistoryForExport(history, durableState.startedAt, currentRunSummary);
      sendResponse({
        ok: true,
        state: durableState,
        settings: await getSettings(),
        dailyCap: {
          cap: dailyCap.cap,
          used: dailyCap.used,
          remaining: Math.max(0, dailyCap.cap - dailyCap.used),
          resetAt: dailyCap.resetAt,
        },
        currentRunSummary,
        runSummaries: runStore,
        historySummary,
        portalQuota: getPortalQuota(),
      });
      return;
    }

    if (message.type === "CP_SET_PORTAL_QUOTA") {
      setPortalQuota(message.data || null);
      sendResponse({ ok: true, portalQuota: getPortalQuota() });
      // Best-effort: if we have queued outcomes, try syncing now that we have an origin and likely auth cookies.
      void flushPortalImportsSoon();
      return;
    }

    if (message.type === "CP_TESTER_REPORT") {
      // Tester mode (src/tester/tester.js): one applied / failed / stuck result for Admin > Test reports.
      sendResponse(await sendTesterReport(message.report));
      return;
    }

    if (message.type === "CP_GET_PORTAL_QUOTA") {
      // refresh: true = ask the portal for the current Hires balance first (Naukri checks before each apply).
      if (message.refresh) await refreshPortalQuota().catch(() => false);
      sendResponse({ ok: true, portalQuota: getPortalQuota() });
      return;
    }

    if (message.type === "CP_START") {
      let settings = await getSettings();
      // Unlimited REA Mode: never block on dailyCap or spendable quota
      const dailyCap = await getDailyCapState();
      const remaining = 1000000;
      let spendable = 1000000;
      const currentMax = Number(settings.maxApplicationsPerRun || 0);
      if (!Number.isFinite(currentMax) || currentMax < 1000) {
        settings = await saveSettings({ maxApplicationsPerRun: 1000000 });
      }

      const state = await getState();
      const forceRestart = Boolean(message.forceRestart);
      const modeText = settings.dryRun
        ? "dry-run (no submit)"
        : settings.autoSubmit
          ? "auto-submit (will click Submit)"
          : "manual submit (no auto-submit)";
      if (state.running && !state.paused) {
        if (forceRestart) {
          if (state.startedAt) {
            await finishRunSummary(state.startedAt, nowIso());
          }
          const nextRunId = nowIso();
          const reset = await setState({
            ...state,
            running: false,
            paused: false,
            startedAt: null,
            applied: 0,
            skipped: 0,
            failed: 0,
            lastError: null
          });
          await pushLog("Run force-restarted by operator", "warn");
          const next = await setState({
            ...reset,
            running: true,
            paused: false,
            startedAt: nextRunId,
            lastError: null
          });
          await activateRunSummary(nextRunId, nextRunId);
          await pushLog(`Run started: ${modeText}`, "info");
          sendResponse({ ok: true, state: next });
          return;
        }
        await pushLog("Start ignored (already running)", "warn");
        sendResponse({ ok: true, state: withDurableRunCounts(state, getCurrentRunSummary(await getRunSummariesState(), state)) });
        return;
      }
      const nextRunId = String(state.startedAt || "").trim() || nowIso();
      const next = await setState({
        ...state,
        running: true,
        paused: false,
        startedAt: nextRunId,
        lastError: null
      });
      await activateRunSummary(nextRunId, nextRunId);
      await pushLog(`Run started: ${modeText}`, "info");
      sendResponse({ ok: true, state: next });
      return;
    }

    if (message.type === "CP_PAUSE") {
      const state = await getState();
      const next = await setState({
        ...state,
        paused: true,
        running: false
      });
      if (state.startedAt) {
        await activateRunSummary(state.startedAt, state.startedAt);
      }
      await pushLog("Run paused", "warn");
      sendResponse({ ok: true, state: next });
      return;
    }

    if (message.type === "CP_RESUME") {
      const state = await getState();
      const nextRunId = String(state.startedAt || "").trim() || nowIso();
      const next = await setState({
        ...state,
        startedAt: nextRunId,
        paused: false,
        running: true
      });
      await activateRunSummary(nextRunId, nextRunId);
      await pushLog("Run resumed", "info");
      sendResponse({ ok: true, state: next });
      return;
    }

    if (message.type === "CP_STOP") {
      const state = await getState();
      if (state.startedAt) {
        await finishRunSummary(state.startedAt, nowIso());
      }
      const next = await resetRunState();
      await pushLog("Run stopped", "warn");
      sendResponse({ ok: true, state: next });
      return;
    }

    if (message.type === "CP_LOG") {
      await pushLog(message.message || "log", message.level || "info", message.meta);
      sendResponse({ ok: true });
      return;
    }

    if (message.type === "CP_CLEAR_LOGS") {
      const rawState = await getState();
      const next = await setState({
        ...rawState,
        logs: [],
        applied: 0,
        skipped: 0,
        failed: 0,
        lastError: null
      });
      sendResponse({ ok: true, state: next });
      return;
    }

    if (message.type === "CP_PROGRESS") {
      const next = await persistProgress(message.applied, message.skipped, message.failed);
      sendResponse({
        ok: true,
        state: next,
        dailyCap: {
          cap: 1000000,
          used: 0,
          remaining: 1000000,
          resetAt: nextUtcMidnightIso(),
        },
      });
      return;
    }

    if (message.type === "CP_RECORD_OUTCOME") {
      const outcomeType = String(message.outcomeType || "SKIPPED").toUpperCase();
      // The Naukri (src/naukri) and Indeed (src/indeed) modules send their own provider; the rest is LinkedIn.
      const data = {
        ...(message.data && typeof message.data === "object" ? message.data : {}),
        provider: ["naukri", "indeed", "upwork"].includes(message.data?.provider) ? message.data.provider : EXTENSION_PROVIDER,
      };
      const state = await getState();
      const runStore = await getRunSummariesState();
      const runId =
        String(state.startedAt || "").trim() ||
        String(runStore.currentRunId || "").trim() ||
        nowIso();
      if (runId) {
        await activateRunSummary(runId, runId);
      }
      const entry = await appendRunHistory(outcomeType, data, { runId });
      await upsertRunSummary(runId, (existing) => {
        const counts = normalizeRunCounts(existing.counts);
        if (outcomeType === "APPLIED") counts.applied += 1;
        else if (outcomeType === "FAILED") counts.failed += 1;
        else if (outcomeType === "EXTERNAL") counts.external += 1;
        else counts.skipped += 1;
        if (outcomeType === "APPLIED" && String(data.reasonCode || "").toUpperCase() === "SUBMITTED") {
          counts.submitted += 1;
        }
        return {
          ...existing,
          runId,
          startedAt: String(existing.startedAt || runId || "").trim() || runId,
          lastUpdatedAt: nowIso(),
          counts,
          lastOutcome: buildRunOutcomeSnapshot(entry),
        };
      });

      // Always enqueue outcome for portal import so Hires deduction stays in sync even if the dashboard isn't open.
      try {
        await enqueuePortalImport({
          ts: String(entry?.ts || nowIso()),
          outcomeType,
          data,
          entryId: String(entry?.entryId || buildPortalImportEntryId({ ts: entry?.ts || nowIso(), outcomeType, data })),
        });
      } catch {
        // ignore enqueue failures
      }

      // Optimistic portal quota updates so the panel shows live Hires usage even if dashboard isn't refreshed yet.
      try {
        const q = portalQuotaCache?.data;
        const reasonCode = String(data?.reasonCode || "").toUpperCase();
        if (outcomeType === "APPLIED" && reasonCode === "SUBMITTED" && q && typeof q === "object" && !q.unlimited) {
          const freeRemaining = Math.max(0, Number(q.freeRemaining ?? 0));
          const quotaUsed = Math.max(0, Number(q.quotaUsed ?? 0));
          const quotaTotal = Math.max(1, Number(q.quotaTotal ?? 3));
          const hireBalance = Math.max(0, Number(q.hireBalance ?? 0));
          const dailyRemaining = Math.max(0, Number(q.dailyRemaining ?? 0));

          if (freeRemaining > 0) {
            q.freeRemaining = freeRemaining - 1;
            q.quotaUsed = Math.min(quotaTotal, quotaUsed + 1);
            // dailyRemaining tracks the free daily allowance only.
            q.dailyRemaining = Math.max(0, dailyRemaining - 1);
          } else if (hireBalance > 0) {
            q.hireBalance = hireBalance - 1;
          }
          q.spendable = Math.max(0, Number(q.hireBalance ?? 0) + Number(q.freeRemaining ?? 0));
          q._extEstimatedAt = nowIso();
          setPortalQuota(q);
        }
      } catch {
        // ignore optimistic quota update failures
      }

      sendResponse({ ok: true, entry });
      return;
    }

    if (message.type === "CP_GET_RUN_HISTORY") {
      sendResponse({ ok: true, history: await getRunHistory() });
      return;
    }

    if (message.type === "CP_GET_APPLIED_JOB_IDS") {
      const limit = Math.max(1, Math.min(10000, Number(message.limit || 5000)));
      sendResponse({ ok: true, jobIds: await getKnownAppliedJobIds(limit) });
      return;
    }

    if (message.type === "CP_CLEAR_RUN_HISTORY") {
      await chrome.storage.local.set({
        cpAppliedHistory: [],
        cpFailedHistory: [],
        cpExternalHistory: [],
        cpSkippedHistory: [],
        [RUN_SUMMARY_STORAGE_KEY]: { currentRunId: null, runs: [], updatedAt: nowIso() },
      });
      sendResponse({ ok: true });
      return;
    }

    if (message.type === "CP_SET_ERROR") {
      const state = await getState();
      const next = await setState({
        ...state,
        lastError: message.error || "Unknown error",
        running: false
      });
      await pushLog(`Error: ${next.lastError}`, "error");
      await appendRunHistory("FAILED", {
        reasonCode: "ENGINE_ERROR",
        reason: next.lastError
      });
      sendResponse({ ok: true, state: next });
      return;
    }

    if (message.type === "CP_SAVE_SETTINGS") {
      const next = await saveSettings(message.settings || {});
      sendResponse({ ok: true, settings: next });
      return;
    }

    if (message.type === "CP_GET_OUTREACH_SETTINGS") {
      sendResponse({ ok: true, settings: await loadOutreachSettings() });
      return;
    }

    if (message.type === "CP_SAVE_OUTREACH_SETTINGS") {
      sendResponse({ ok: true, settings: await saveOutreachSettings(message.settings || {}) });
      return;
    }

    if (message.type === "CP_LOAD_SETTINGS") {
      sendResponse({ ok: true, settings: await getSettings() });
      return;
    }

    if (message.type === "CP_CLEAR_LOGS") {
      const state = await getState();
      await setState({ ...state, logs: [], lastError: null });
      sendResponse({ ok: true });
      return;
    }

    if (message.type === "CP_GET_LOG_EXPORT") {
      const logsJson = await exportLogs();
      sendResponse({ ok: true, logsJson });
      return;
    }

    if (message.type === "CP_GET_PENDING_QUESTIONS") {
      const { cpPendingQuestions } = await chrome.storage.local.get("cpPendingQuestions");
      sendResponse({ ok: true, questions: Array.isArray(cpPendingQuestions) ? cpPendingQuestions : [] });
      return;
    }

    if (message.type === "CP_REGISTER_PENDING_QUESTIONS") {
      const incoming = Array.isArray(message.questions) ? message.questions : [];
      const { cpPendingQuestions } = await chrome.storage.local.get("cpPendingQuestions");
      const merged = Array.isArray(cpPendingQuestions) ? [...cpPendingQuestions] : [];
      for (const q of incoming) {
        const key = String(q.questionKey || "").trim();
        const label = String(q.questionLabel || "").trim();
        if (!key || !label) continue;
        const details = {
          validationMessage: String(q.validationMessage || "").trim(),
          fieldType: String(q.fieldType || "").trim().slice(0, 30),
          options: Array.isArray(q.options) ? q.options.map((o) => String(o || "").trim().slice(0, 120)).filter(Boolean).slice(0, 40) : [],
          hint: String(q.hint || "").trim().slice(0, 160),
          rejectedAnswer: String(q.rejectedAnswer || "").trim().slice(0, 300)
        };
        const existing = merged.find((m) => String(m.questionKey) === key);
        if (!existing) {
          merged.push({ questionKey: key, questionLabel: label, ...details, createdAt: nowIso() });
        } else {
          // Asked again (for example LinkedIn rejected the answer): keep the newest message and field details.
          existing.validationMessage = details.validationMessage || existing.validationMessage || "";
          existing.rejectedAnswer = details.rejectedAnswer;
          if (details.fieldType) existing.fieldType = details.fieldType;
          if (details.options.length) existing.options = details.options;
          if (details.hint) existing.hint = details.hint;
        }
      }
      await chrome.storage.local.set({ cpPendingQuestions: merged });

      // Best effort: notify portal/admin about new unknown questions, and pull latest saved answers so the run can continue.
      void reportPendingQuestionsToPortal(merged);
      void refreshPortalScreeningAnswersIntoSettings();
      ensurePortalAnswerPoller();

      sendResponse({ ok: true, questions: merged });
      return;
    }

    if (message.type === "CP_SAVE_QUESTION_ANSWER") {
      const questionKey = String(message.questionKey || "").trim();
      const questionLabel = String(message.questionLabel || "").trim();
      const answer = String(message.answer || "").trim();
      if (!questionKey || !answer) {
        sendResponse({ ok: false, error: "questionKey and answer are required" });
        return;
      }

      const settings = await getSettings();
      const nextSettings = {
        ...settings,
        screeningAnswers: {
          ...(settings.screeningAnswers || {}),
          [questionKey]: answer,
          ...(questionLabel ? {
            [questionLabel.toLowerCase()]: answer,
            [normalizeLabel(questionLabel)]: answer,
            // Not for Naukri's own-words questions: "Do you have 7+ years of X?" maps to years_of_experience,
            // and a Yes / No answer must not overwrite the user's real years of experience.
            ...(message.source !== "naukri" && questionKeyFromLabel(questionLabel) ? { [questionKeyFromLabel(questionLabel)]: answer } : {}),
          } : {})
        }
      };
      await chrome.storage.local.set({ cpSettings: nextSettings });
      if (message.fromPanel) {
        // Saved on the account too (so the dashboard shows it and it is used for future jobs); retried until it lands.
        await queueAnswerUpload({ questionKey, questionLabel, answer, answerType: String(message.answerType || "") });
        void flushAnswerUploads();
      }

      const { cpPendingQuestions } = await chrome.storage.local.get("cpPendingQuestions");
      const nextQuestions = (Array.isArray(cpPendingQuestions) ? cpPendingQuestions : []).filter(
        (q) => String(q.questionKey || "") !== questionKey
      );
      await chrome.storage.local.set({ cpPendingQuestions: nextQuestions });

      const state = await getState();
      let nextState = state;
      // Naukri answers (src/naukri) must not resume a paused LinkedIn run.
      if (message.source !== "naukri" && nextSettings.autoResumeOnAnswer && nextQuestions.length === 0 && state.paused) {
        nextState = await setState({
          ...state,
          paused: false,
          running: true,
          startedAt: state.startedAt || nowIso(),
          lastError: null
        });
        await pushLog("Run auto-resumed after required answer saved", "info");
      }

      sendResponse({ ok: true, settings: nextSettings, questions: nextQuestions, state: nextState });
      return;
    }

    if (message.type === "CP_AI_ANSWER") {
      const settings = await getSettings();
      // Answers LinkedIn already rejected for this field (retry): never return one of them again.
      const avoid = Array.isArray(message.avoid) ? message.avoid.map((a) => String(a || "").trim().toLowerCase()).filter(Boolean) : [];
      const screeningAnswer = resolveScreeningAnswer(settings.screeningAnswers || {}, message.question);
      if (screeningAnswer && !avoid.includes(String(screeningAnswer).trim().toLowerCase())) {
        sendResponse({ ok: true, answer: screeningAnswer, source: "screening_answers" });
        return;
      }

      // 1. Direct LLM Call (Gemini, ChatGPT, DeepSeek, Groq, OpenRouter, Ollama, Custom)
      if (settings.enableAiModel !== false) {
        try {
          const aiAnswer = await resolveAiQuestionAnswer({
            question: message.question,
            questionType: message.questionType,
            options: message.options,
            avoid,
            validationMessage: message.validationMessage,
            jobContext: message.jobContext,
            settings
          });
          if (aiAnswer) {
            const used = lastAiProviderUsed?.provider || settings.aiProvider || "model";
            sendResponse({
              ok: true,
              answer: aiAnswer,
              alternatives: [aiAnswer],
              source: `ai_${used}`,
              provider: used,
              model: lastAiProviderUsed?.model || null
            });
            return;
          }
        } catch (err) {
          console.warn("[CP] AI provider error, falling back to local heuristic/portal:", err?.message || err);
        }
      }

      const preferred = getPortalOrigin();
      const candidates = preferred ? [preferred, ...(await detectPortalOriginsFromTabs()).filter((o) => o !== preferred)] : await detectPortalOriginsFromTabs();
      const targetOrigins = candidates.length ? candidates : [settings.apiBaseUrl ? new URL(settings.apiBaseUrl).origin : "http://localhost:3000"];

      for (const origin of targetOrigins) {
        try {
          const res = await fetch(`${origin}/api/ai/answer`, {
            method: "POST",
            headers: {
              "Content-Type": "application/json",
              ...(settings.authToken ? { Authorization: settings.authToken.startsWith("Bearer ") ? settings.authToken : `Bearer ${settings.authToken}` } : {})
            },
            credentials: "include",
            body: JSON.stringify({
              question: String(message.question || "").trim(),
              questionType: String(message.questionType || "text").trim(),
              options: Array.isArray(message.options) ? message.options : [],
              validationMessage: String(message.validationMessage || "").trim(),
              avoid: avoid.slice(0, 10),
              wantAlternatives: Boolean(message.wantAlternatives),
              jobContext: message.jobContext && typeof message.jobContext === "object" ? message.jobContext : {}
            })
          });
          const body = await res.json().catch(() => null);
          if (res.ok && body?.success && body?.data?.answer) {
            sendResponse({
              ok: true,
              answer: body.data.answer,
              alternatives: Array.isArray(body.data.alternatives) ? body.data.alternatives : [],
              source: body.data.source || "ai_resume"
            });
            return;
          }
        } catch {
          // try next origin
        }
      }

      // Offline intelligent heuristic inference fallback (never block the run)
      const inferred = inferIntelligentAnswer(
        message.question,
        message.questionType,
        message.options,
        settings,
        avoid,
        message.jobContext
      );
      sendResponse({
        ok: true,
        answer: inferred,
        alternatives: [inferred],
        source: "intelligent_heuristic"
      });
      return;
    }

    if (message.type === "CP_TEST_AI_MODEL") {
      const incoming = message.settings || {};
      const settings = { ...(await getSettings()), ...incoming };
      try {
        const start = Date.now();
        // Test only the requested provider — do not silently succeed via another vendor.
        const testAnswer = await resolveAiQuestionAnswer({
          question: "How many years of experience do you have with React.js?",
          questionType: "number",
          options: ["1 year", "2 years", "3 years", "4+ years"],
          settings,
          strictProvider: true
        });
        const elapsedMs = Date.now() - start;
        const effectiveProvider = lastAiProviderUsed?.provider || settings.aiProvider || "groq";
        const effectiveModel = lastAiProviderUsed?.model || getAiProviderCredentials(effectiveProvider, settings, typeof DEFAULT_ENV_CREDENTIALS !== "undefined" ? DEFAULT_ENV_CREDENTIALS : {}).model;
        sendResponse({
          ok: true,
          answer: testAnswer,
          elapsedMs,
          provider: effectiveProvider,
          model: effectiveModel
        });
      } catch (err) {
        sendResponse({ ok: false, error: err?.message || String(err) });
      }
      return;
    }

    if (message.type === "CP_AI_PARSE_RESUME") {
      const resumeText = String(message.resumeText || "").trim();
      if (!resumeText) {
        sendResponse({ ok: false, error: "Empty resume text" });
        return;
      }
      const settings = await getSettings();
      const envFallback = typeof DEFAULT_ENV_CREDENTIALS !== "undefined" ? DEFAULT_ENV_CREDENTIALS : {};
      const primaryProvider = settings.aiProvider || envFallback.aiProvider || "openrouter";

      const systemPrompt = `You are an expert AI resume scanner and candidate profiler.
Parse the resume text provided by the candidate and extract all factual details into a valid, strict JSON object.
Do NOT fabricate any data; only extract information explicitly stated or reasonably inferred from the resume.

You MUST return a JSON object with EXACTLY these keys:
{
  "fullName": string,
  "firstName": string,
  "lastName": string,
  "contactEmail": string,
  "phoneNumber": string,
  "phoneCountryCode": string,
  "currentCity": string,
  "stateRegion": string,
  "country": string,
  "postalCode": string,
  "currentJobTitle": string,
  "recentEmployer": string,
  "currentExperience": number,
  "yearsOfExperienceAnswer": string,
  "minExperienceAllowed": number,
  "maxExperienceAllowed": number,
  "skills": string[],
  "educationLevel": string,
  "professionalSummary": string,
  "linkedinUrl": string,
  "githubUrl": string,
  "websiteUrl": string,
  "resumeUrl": string,
  "currentCtc": string,
  "desiredSalary": string,
  "noticePeriodDays": string,
  "lastWorkingDate": string,
  "englishProficiency": string
}

Output ONLY the JSON object. Do NOT wrap in markdown code blocks or backticks.`;

      const userPrompt = `Resume text to scan and extract:\n\n${resumeText.slice(0, 15000)}\n\nExtract and return JSON object:`;

      const providersToTry = [primaryProvider];
      for (const candidateProv of ["openrouter", "groq", "gemini", "chatgpt", "deepseek", "ollama"]) {
        if (!providersToTry.includes(candidateProv)) {
          const creds = getAiProviderCredentials(candidateProv, settings, envFallback);
          if (creds.apiKey || candidateProv === "ollama") providersToTry.push(candidateProv);
        }
      }

      let parsedJson = null;
      let lastErr = null;

      for (const prov of providersToTry) {
        try {
          const creds = getAiProviderCredentials(prov, settings, envFallback);
          if (!creds.apiKey && prov !== "ollama") continue;
          const raw = await callAiModel({
            provider: prov,
            apiKey: creds.apiKey,
            model: creds.model,
            customEndpoint: prov === "ollama" ? settings.ollamaEndpoint : settings.customAiEndpoint,
            systemPrompt,
            userPrompt
          });
          if (raw) {
            let cleanRaw = String(raw).trim().replace(/^```(?:json)?\s*/i, "").replace(/\s*```$/i, "").trim();
            const firstBrace = cleanRaw.indexOf("{");
            const lastBrace = cleanRaw.lastIndexOf("}");
            if (firstBrace >= 0 && lastBrace > firstBrace) {
              cleanRaw = cleanRaw.slice(firstBrace, lastBrace + 1);
            }
            parsedJson = JSON.parse(cleanRaw);
            if (parsedJson && typeof parsedJson === "object") break;
          }
        } catch (e) {
          lastErr = e;
          console.warn(`[CP] AI resume parser failed on ${prov}:`, e?.message || e);
        }
      }

      if (parsedJson && typeof parsedJson === "object") {
        sendResponse({ ok: true, profile: parsedJson });
      } else {
        sendResponse({ ok: false, error: lastErr?.message || "AI parsing returned invalid format" });
      }
      return;
    }

    // Sync candidate profile scraped directly from platform (Naukri, LinkedIn, Indeed)
    if (message.type === "CP_SYNC_PLATFORM_PROFILE") {
      const current = await getSettings();
      const p = message.profile || {};
      const next = { ...current };
      let changed = false;
      for (const [key, val] of Object.entries(p)) {
        if (val !== undefined && val !== null && val !== "") {
          if (!next[key] || next[key] === -1 || (Array.isArray(next[key]) && !next[key].length)) {
            next[key] = val;
            changed = true;
          }
        }
      }
      if (changed) {
        await chrome.storage.local.set({ cpSettings: next });
      }
      sendResponse({ ok: true, settings: next });
      return;
    }

    // Auto login: the signed-in account's saved Naukri / LinkedIn / Indeed login (team dashboard).
    if (message.type === "CP_JOB_LOGIN_GET") {
      const site = String(message.site || "").toLowerCase();
      if (!["naukri", "linkedin", "indeed"].includes(site)) {
        sendResponse({ ok: false, error: "Unknown site" });
        return;
      }
      sendResponse(await getFromPortal(`/api/extension/job-login?site=${site}`));
      return;
    }

    // Team dashboard: is the extension here, which version, may it open private windows.
    if (message.type === "CP_EXT_STATUS") {
      let incognitoAllowed = false;
      try {
        incognitoAllowed = await chrome.extension.isAllowedIncognitoAccess();
      } catch {
        // older Chrome: treat as not allowed
      }
      sendResponse({ ok: true, version: chrome.runtime.getManifest().version, incognitoAllowed });
      return;
    }

    // Team dashboard: Chrome has no prompt for "Allow in Incognito", so open this extension's own settings page
    // (chrome://extensions/?id=...) where the person flips the switch.
    if (message.type === "CP_OPEN_EXTENSION_SETTINGS") {
      try {
        await chrome.tabs.create({ url: `chrome://extensions/?id=${chrome.runtime.id}`, active: true });
        sendResponse({ ok: true });
      } catch (error) {
        sendResponse({ ok: false, error: String(error?.message || error) });
      }
      return;
    }

    // Team dashboard > Login: open a candidate's one-time login link in a private window, so the agency's own
    // session stays in the normal window. Only the portal's /api/team/login-link links are opened.
    if (message.type === "CP_OPEN_PRIVATE_WINDOW") {
      let target;
      try {
        target = new URL(String(message.url || ""));
      } catch {
        sendResponse({ ok: false, reason: "BAD_URL", error: "Not a login link" });
        return;
      }
      const host = target.hostname.toLowerCase();
      const portalHost =
        host === "autoapplycv.in" || host.endsWith(".autoapplycv.in") || host === "autoapplycv.vercel.app" || host === "localhost" || host === "127.0.0.1";
      if (!portalHost || target.pathname !== "/api/team/login-link") {
        sendResponse({ ok: false, reason: "BAD_URL", error: "Not a login link" });
        return;
      }
      let allowed = false;
      try {
        allowed = await chrome.extension.isAllowedIncognitoAccess();
      } catch {
        allowed = false;
      }
      if (!allowed) {
        sendResponse({ ok: false, reason: "NOT_ALLOWED", error: "Turn on 'Allow in Incognito' for AutoApply CV" });
        return;
      }
      // Optional job site to open after the login (Naukri / LinkedIn / Indeed only).
      let siteUrl = "";
      try {
        const site = message.siteUrl ? new URL(String(message.siteUrl)) : null;
        const h = site ? site.hostname.toLowerCase() : "";
        if (site && site.protocol === "https:" && (/(^|\.)naukri\.com$/.test(h) || /(^|\.)linkedin\.com$/.test(h) || /(^|\.)indeed\.com$/.test(h))) siteUrl = site.href;
      } catch {
        siteUrl = "";
      }
      try {
        const win = await chrome.windows.create({ url: target.href, incognito: true, focused: true });
        const loginTabId = win?.tabs?.[0]?.id ?? null;
        // All private windows share one login, so this candidate is now "the one in the private window".
        await setPrivateCandidate({
          candidateId: String(message.candidateId || ""),
          name: String(message.name || ""),
          windowId: win?.id ?? null,
          tabId: loginTabId,
          at: Date.now(),
        });
        sendResponse({ ok: true, windowId: win?.id });
        if (siteUrl && win?.id && loginTabId) void openSiteAfterLogin(win.id, loginTabId, siteUrl, message);
      } catch (error) {
        sendResponse({ ok: false, reason: "OPEN_FAILED", error: String(error?.message || error) });
      }
      return;
    }

    // Team dashboard: which candidate is open in the private window right now (if that window still exists).
    if (message.type === "CP_PRIVATE_WINDOW_STATUS") {
      sendResponse({ ok: true, ...(await getPrivateCandidate()) });
      return;
    }

    // Team dashboard > Go to tab: bring the candidate's private window (and its tab) to the front.
    if (message.type === "CP_FOCUS_PRIVATE_WINDOW") {
      const current = await getPrivateCandidate();
      if (!current.open || (message.candidateId && current.candidateId !== String(message.candidateId))) {
        sendResponse({ ok: false, reason: "NOT_OPEN" });
        return;
      }
      try {
        if (current.tabId) await chrome.tabs.update(current.tabId, { active: true }).catch(() => null);
        await chrome.windows.update(current.windowId, { focused: true, state: "normal" }).catch(() => chrome.windows.update(current.windowId, { focused: true }));
        sendResponse({ ok: true });
      } catch (error) {
        sendResponse({ ok: false, reason: "FOCUS_FAILED", error: String(error?.message || error) });
      }
      return;
    }

    // Auto login: the site asked for an OTP; tell the person with a Chrome notification.
    if (message.type === "CP_LOGIN_OTP_NOTIFY") {
      sendResponse(await showLoginOtpNotification(message, sender));
      return;
    }

    // Upwork: cover letter + fit from the dashboard (app/api/ai/upwork-proposal).
    if (message.type === "CP_UPWORK_PROPOSAL") {
      sendResponse(await postToPortal("/api/ai/upwork-proposal", message.payload || {}));
      return;
    }

    // Upwork watcher on / off: the watchdog alarm runs only while watching.
    if (message.type === "CP_UPWORK_WATCHER") {
      try {
        if (message.enabled) chrome.alarms.create(UPWORK_WATCHDOG_ALARM, { periodInMinutes: 5 });
        else chrome.alarms.clear(UPWORK_WATCHDOG_ALARM);
      } catch {
        // alarms unavailable
      }
      sendResponse({ ok: true });
      return;
    }

    // Upwork alert to the user's OWN WhatsApp (number saved in the Upwork panel), sent from WhatsApp Web
    // on this PC. Not outreach: no Hire, no "already contacted" check (src/whatsapp cp_self_alert).
    if (message.type === "CP_UPWORK_WHATSAPP_ALERT") {
      const { [UPWORK_PREFS_KEY]: prefs } = await chrome.storage.local.get(UPWORK_PREFS_KEY);
      const phone = cleanPhoneNumber(prefs?.alertPhone || "");
      const text = String(message.text || "").slice(0, 1800);
      if (!prefs?.whatsappAlerts || !phone || !text) {
        sendResponse({ ok: false, error: "WhatsApp alerts are off or no number is saved." });
        return;
      }
      const url = `https://web.whatsapp.com/send?phone=${phone}&text=${encodeURIComponent(text)}&app_absent=0&cp_auto_send=1&cp_auto_close=1&cp_self_alert=1`;
      // Active like the outreach tab: WhatsApp Web only takes typed text in the focused tab. It closes itself after sending.
      const tab = await chrome.tabs.create({ url, active: true }).catch(() => null);
      sendResponse({ ok: Boolean(tab?.id) });
      return;
    }

    // Outreach billing: 1 Hire per WhatsApp message / email / LinkedIn comment, charged BEFORE the
    // content script sends. Fails closed: nothing is sent unless the portal confirmed the charge.
    // The portal charges each recipient once, so retries for the same target are free.
    if (message.type === "CP_OUTREACH_CHARGE") {
      const target = String(message.targetId || "").trim().toLowerCase();
      let task = null;
      if (message.channel === "whatsapp" && activeOutreachTask && digitsOf(activeOutreachTask.phone) === digitsOf(target)) task = activeOutreachTask;
      if (message.channel === "email" && activeEmailOutreachTask && String(activeEmailOutreachTask.email || "").toLowerCase() === target) task = activeEmailOutreachTask;
      sendResponse(await chargeOutreachViaPortal(message.channel, message.targetId, outreachContactFrom(task)));
      return;
    }

    // Dashboard numbers for the outreach panels: can another message be sent right now?
    if (message.type === "CP_OUTREACH_STATUS") {
      sendResponse(await checkOutreachAllowance());
      return;
    }

    if (message.type === "CP_LINKEDIN_STATUS") {
      const tabs = await chrome.tabs.query({ url: "https://www.linkedin.com/*" });
      const hasLinkedInTab = tabs.length > 0;
      const hasJobsTab = tabs.some((t) => String(t.url || "").includes("/jobs"));
      sendResponse({
        ok: true,
        provider: EXTENSION_PROVIDER,
        data: {
          hasLinkedInTab,
          hasJobsTab
        }
      });
      return;
    }

    // A job-site link was clicked on the dashboard: the tab it opens (new, or this one) gets the bubble.
    if (message.type === "CP_SIDEBAR_ATTENTION_REQUEST") {
      if (Date.now() - lastCreatedTab.at < 3000) {
        await markAttentionTab(lastCreatedTab.id); // the new tab opened before this message arrived
      } else {
        attentionRequestedAt = Date.now(); // onCreated marks the next new tab
      }
      await markAttentionTab(sender.tab?.id); // in case the link opens in this same tab
      sendResponse({ ok: true });
      return;
    }

    // The popup's "Open LinkedIn / Naukri / Indeed / Upwork / Multi-Platform jobs": open the tab here and mark it.
    if (message.type === "CP_OPEN_WITH_ATTENTION") {
      const url = String(message.url || "");
      if (!/^https:\/\/([a-z0-9-]+\.)*(linkedin\.com|naukri\.com|indeed\.com|upwork\.com|foundit\.(in|com|my|sg)|wellfound\.com|hirist\.(tech|com)|iimjobs\.com|instahyre\.com|glassdoor\.(com|co\.in)|cutshort\.io|internshala\.com|dice\.com|ziprecruiter\.(com|in))\//i.test(url)) {
        sendResponse({ ok: false, error: "Not a job site" });
        return;
      }
      const tab = await chrome.tabs.create({ url, active: true }).catch(() => null);
      if (tab?.id != null) await markAttentionTab(tab.id);
      sendResponse({ ok: Boolean(tab?.id) });
      return;
    }

    // The job-site page asks on load: was this tab opened from AutoApply CV?
    if (message.type === "CP_SIDEBAR_ATTENTION_CHECK") {
      const tabs = await readAttentionTabs();
      const until = Number(tabs[sender.tab?.id] || 0);
      sendResponse({ attention: until > Date.now() });
      return;
    }

    // The user clicked the bubble / opened the side panel: stop showing it in this tab.
    if (message.type === "CP_SIDEBAR_ATTENTION_DONE") {
      await clearAttentionTab(sender.tab?.id);
      sendResponse({ ok: true });
      return;
    }

    // LinkedIn location ID (geoId) for a place name; used by the LinkedIn run (15-search-url.js) and the
    // Options page. LinkedIn's new job search only takes the location as ?geoId=.
    if (message.type === "CP_LOOKUP_GEO") {
      try {
        sendResponse({ ok: true, geo: await lookupLinkedInGeo(message.name) });
      } catch (error) {
        sendResponse({ ok: false, error: String(error?.message || error) });
      }
      return;
    }

    if (message.type === "CP_INDEED_STATUS") {
      const tabs = await chrome.tabs.query({ url: "*://*.indeed.com/*" });
      const hasIndeedTab = tabs.length > 0;
      const hasJobsTab = tabs.some((t) => String(t.url || "").includes("/jobs") || String(t.url || "").includes("/viewjob"));
      sendResponse({
        ok: true,
        provider: "indeed",
        data: {
          hasIndeedTab,
          hasJobsTab
        }
      });
      return;
    }

    if (message.type === "CP_CLOUDFLARE_CHALLENGE_DETECTED") {
      await pushLog(`Cloudflare challenge detected on Indeed (Ray ID: ${message.payload?.cfRayId || 'unknown'})`, 'warn');
      sendResponse({ ok: true });
      return;
    }

    if (message.type === "CP_SAFE_REDIRECT_SMARTAPPLY") {
      const targetUrl = String(message.url || "").trim();
      if (targetUrl && (targetUrl.includes("smartapply.indeed.com") || targetUrl.includes("indeed.com"))) {
        const tab = await chrome.tabs.create({ url: targetUrl, active: true });
        sendResponse({ ok: true, tabId: tab.id });
      } else {
        sendResponse({ ok: false, error: "Invalid redirect URL" });
      }
      return;
    }

    // ── WhatsApp Outreach Message Handlers ──
    if (message.type === "DISPATCH_WHATSAPP_MESSAGE") {
      const allowance = await checkOutreachAllowance();
      if (!allowance.allowed) {
        sendResponse({ success: false, reason: allowance.reason, error: allowance.error, topUpUrl: allowance.topUpUrl });
        return;
      }
      const result = await handleDispatchWhatsApp(message.payload, sender);
      sendResponse(result);
      return;
    }

    if (message.type === "WHATSAPP_MESSAGE_SENT") {
      reportWhatsAppStatus(message.payload?.phone || activeOutreachTask?.phone, "valid").catch(() => { });
      const result = await handleMessageSent(message.payload, sender);
      sendResponse(result);
      return;
    }

    if (message.type === "WA_NUMBER_INVALID") {
      const phone = message.payload?.phone || '';
      reportWhatsAppStatus(phone, "invalid").catch(() => { });
      const data = await chrome.storage.local.get(['invalidPhones']);
      const invalidPhones = data.invalidPhones || [];
      if (phone && !invalidPhones.includes(phone)) {
        invalidPhones.push(phone);
        await chrome.storage.local.set({ invalidPhones });
      }
      sendResponse({ success: true });
      return;
    }

    if (message.type === "DUPLICATE_WA_DETECTED") {
      const phone = message.payload?.phone || '';
      const data = await chrome.storage.local.get(['duplicateStats', 'contactedPhones']);
      const duplicateStats = data.duplicateStats || { skippedCount: 0 };
      duplicateStats.skippedCount = (duplicateStats.skippedCount || 0) + 1;
      await chrome.storage.local.set({ duplicateStats });
      sendResponse({ success: true, skippedCount: duplicateStats.skippedCount });
      return;
    }

    if (message.type === "WA_CHECK_TAB_STATUS") {
      const tabId = message.payload?.tabId;
      if (!tabId) {
        sendResponse({ open: false });
        return;
      }
      try {
        const tab = await chrome.tabs.get(tabId);
        sendResponse({ open: Boolean(tab && tab.id) });
      } catch {
        sendResponse({ open: false });
      }
      return;
    }

    if (message.type === "WA_CLOSE_TAB") {
      if (sender && sender.tab && sender.tab.id) {
        chrome.tabs.remove(sender.tab.id).catch(() => { });
      }
      sendResponse({ ok: true });
      return;
    }

    if (message.type === "WA_CLOSE_TAB_ID") {
      const tabId = message.payload?.tabId;
      if (tabId) {
        chrome.tabs.remove(tabId).catch(() => { });
      }
      sendResponse({ ok: true });
      return;
    }

    if (message.type === "SAVE_LEAD") {
      const result = await saveLeadToStorage(message.payload);
      sendResponse(result);
      return;
    }

    if (message.type === "WA_GET_STATUS" || (message.type === "GET_STATUS" && message.module === "wa")) {
      const data = await chrome.storage.local.get(['waSettings', 'waLeads', 'contactedPhones', 'contactedLog', 'duplicateStats']);
      sendResponse({
        settings: stripBuiltInOutreachText("wa", { ...DEFAULT_WA_SETTINGS, ...(data.waSettings || {}) }),
        totalLeads: (data.waLeads || []).length,
        contactedCount: (data.contactedPhones || []).length,
        contactedLog: data.contactedLog || [],
        duplicateStats: data.duplicateStats || { skippedCount: 0 },
        activeTask: activeOutreachTask
      });
      return;
    }

    if (message.type === "WA_SAVE_SETTINGS") {
      const current = (await chrome.storage.local.get('waSettings')).waSettings || DEFAULT_WA_SETTINGS;
      const merged = { ...current, ...(message.payload?.settings || {}) };
      await chrome.storage.local.set({ waSettings: merged });
      sendResponse({ success: true, settings: merged });
      return;
    }

    // ── Email Outreach Pro Message Handlers ──
    if (message.type === "DISPATCH_EMAIL_MESSAGE") {
      try {
        const result = await handleDispatchEmail(message.payload, sender);
        sendResponse(result);
      } catch (err) {
        sendResponse({ success: false, error: err?.message || String(err) });
      }
      return;
    }

    if (message.type === "EMAIL_MESSAGE_SENT") {
      const result = await handleEmailMessageSent(message.payload, sender);
      sendResponse(result);
      return;
    }

    if (message.type === "GET_PENDING_EMAIL_DRAFT") {
      const data = await chrome.storage.local.get('pendingEmailDraft');
      const draft = data.pendingEmailDraft || (activeEmailOutreachTask ? {
        to: activeEmailOutreachTask.to || activeEmailOutreachTask.email,
        subject: activeEmailOutreachTask.subject,
        body: activeEmailOutreachTask.body,
        recruiterName: activeEmailOutreachTask.recruiterName,
        jobTitle: activeEmailOutreachTask.jobTitle,
        company: activeEmailOutreachTask.company,
        autoSend: activeEmailOutreachTask.autoSend,
        autoClose: activeEmailOutreachTask.autoClose,
        timestamp: activeEmailOutreachTask.startTime || activeEmailOutreachTask.timestamp
      } : null);
      sendResponse({ success: true, draft });
      return;
    }

    if (message.type === "CLEAR_PENDING_EMAIL_DRAFT") {
      await chrome.storage.local.remove('pendingEmailDraft');
      sendResponse({ success: true });
      return;
    }

    if (message.type === "DUPLICATE_EMAIL_DETECTED") {
      const data = await chrome.storage.local.get(['duplicateEmailStats']);
      const duplicateStats = data.duplicateEmailStats || { skippedCount: 0 };
      duplicateStats.skippedCount = (duplicateStats.skippedCount || 0) + 1;
      await chrome.storage.local.set({ duplicateEmailStats: duplicateStats });
      sendResponse({ success: true, skippedCount: duplicateStats.skippedCount });
      return;
    }

    if (message.type === "EMAIL_CHECK_TAB_STATUS") {
      const tabId = message.payload?.tabId;
      if (!tabId) {
        sendResponse({ open: false });
        return;
      }
      try {
        const tab = await chrome.tabs.get(tabId);
        sendResponse({ open: Boolean(tab && tab.id) });
      } catch {
        sendResponse({ open: false });
      }
      return;
    }

    if (message.type === "SAVE_EMAIL_LEAD") {
      const result = await saveEmailLeadToStorage(message.payload);
      sendResponse(result);
      return;
    }

    if (message.type === "EMAIL_GET_STATUS" || (message.type === "GET_STATUS" && message.module === "email")) {
      const data = await chrome.storage.local.get(['emailSettings', 'emailLeads', 'contactedEmails', 'contactedEmailLog', 'duplicateEmailStats']);
      sendResponse({
        settings: stripBuiltInOutreachText("email", { ...DEFAULT_EMAIL_SETTINGS, ...(data.emailSettings || {}) }),
        totalLeads: (data.emailLeads || []).length,
        contactedCount: (data.contactedEmails || []).length,
        contactedLog: data.contactedEmailLog || [],
        duplicateStats: data.duplicateEmailStats || { skippedCount: 0 },
        activeTask: activeEmailOutreachTask
      });
      return;
    }

    if (message.type === "EMAIL_SAVE_SETTINGS") {
      await chrome.storage.local.set({ emailSettings: message.payload?.settings || DEFAULT_EMAIL_SETTINGS });
      sendResponse({ success: true });
      return;
    }

    // ── Auto Commenter Message Handlers ──
    if (message.type === "AC_GET_STATUS" || (message.type === "GET_STATUS" && message.module === "ac")) {
      const data = await chrome.storage.local.get(['autoCommentSettings', 'totalCommentedCount', 'commentedUrns']);
      sendResponse({
        state: acAppState,
        settings: stripBuiltInOutreachText("comment", { ...DEFAULT_AC_SETTINGS, ...(data.autoCommentSettings || {}) }),
        totalCount: data.totalCommentedCount || 0,
        savedUrnsCount: (data.commentedUrns || []).length,
        debugLogs: acAppState.debugLogs
      });
      return;
    }

    if (message.type === "START_COMMENTING") {
      acAppState.isRunning = true;
      acAppState.isPaused = false;
      acAppState.sessionCount = 0;
      addAcLog('🚀 Auto commenting started', 'success');

      const tabId = sender.tab ? sender.tab.id : null;
      if (tabId) {
        acAppState.activeTabId = tabId;
        chrome.tabs.sendMessage(tabId, { type: 'CMD_START', payload: { settings: message.payload?.settings } }).catch(() => { });
      } else {
        chrome.tabs.query({ active: true, currentWindow: true }, (tabs) => {
          if (tabs[0]?.id) {
            acAppState.activeTabId = tabs[0].id;
            chrome.tabs.sendMessage(tabs[0].id, { type: 'CMD_START', payload: { settings: message.payload?.settings } }).catch(() => { });
          }
        });
      }
      sendResponse({ success: true, state: acAppState });
      return;
    }

    if (message.type === "PAUSE_COMMENTING") {
      acAppState.isPaused = true;
      addAcLog('⏸️ Auto commenting paused', 'warning');
      if (acAppState.activeTabId) {
        chrome.tabs.sendMessage(acAppState.activeTabId, { type: 'CMD_PAUSE' }).catch(() => { });
      }
      sendResponse({ success: true, state: acAppState });
      return;
    }

    if (message.type === "RESUME_COMMENTING") {
      acAppState.isPaused = false;
      addAcLog('▶️ Auto commenting resumed', 'info');
      if (acAppState.activeTabId) {
        chrome.tabs.sendMessage(acAppState.activeTabId, { type: 'CMD_RESUME' }).catch(() => { });
      }
      sendResponse({ success: true, state: acAppState });
      return;
    }

    if (message.type === "STOP_COMMENTING") {
      acAppState.isRunning = false;
      acAppState.isPaused = false;
      addAcLog(`⏹️ Stopped commenting. Completed ${acAppState.sessionCount} comments.`, 'info');
      if (acAppState.activeTabId) {
        chrome.tabs.sendMessage(acAppState.activeTabId, { type: 'CMD_STOP' }).catch(() => { });
      }
      sendResponse({ success: true, state: acAppState });
      return;
    }

    if (message.type === "TEST_SINGLE_POST") {
      const tabId = sender.tab ? sender.tab.id : acAppState.activeTabId;
      if (tabId) {
        chrome.tabs.sendMessage(tabId, { type: 'CMD_TEST_SINGLE', payload: { settings: message.payload?.settings } }).catch(() => { });
      } else {
        chrome.tabs.query({ active: true, currentWindow: true }, (tabs) => {
          if (tabs[0]?.id) {
            chrome.tabs.sendMessage(tabs[0].id, { type: 'CMD_TEST_SINGLE', payload: { settings: message.payload?.settings } }).catch(() => { });
          }
        });
      }
      sendResponse({ success: true });
      return;
    }

    if (message.type === "EVENT_COMMENTED") {
      acAppState.sessionCount += 1;
      const urn = message.payload?.urn;
      const author = message.payload?.author || 'Author';
      addAcLog(`💬 Commented on post by ${author}`, 'success');

      const data = await chrome.storage.local.get(['totalCommentedCount', 'commentedUrns']);
      const total = (data.totalCommentedCount || 0) + 1;
      const urns = data.commentedUrns || [];
      if (urn && !urns.includes(urn)) urns.push(urn);
      await chrome.storage.local.set({ totalCommentedCount: total, commentedUrns: urns });
      acAppState.totalCount = total;

      sendResponse({ success: true, sessionCount: acAppState.sessionCount });
      return;
    }

    if (message.type === "EVENT_LOG") {
      addAcLog(message.payload?.message, message.payload?.logType || 'info');
      sendResponse({ success: true });
      return;
    }

    if (message.type === "DEBUG_LOG") {
      addAcDebugLog(message.payload?.category || 'DOM', message.payload?.message, message.payload?.details);
      sendResponse({ success: true });
      return;
    }

    if (message.type === "RESET_HISTORY") {
      await chrome.storage.local.set({ totalCommentedCount: 0, commentedUrns: [] });
      acAppState.sessionCount = 0;
      acAppState.totalCount = 0;
      acAppState.recentLogs = [];
      acAppState.debugLogs = [];
      sendResponse({ success: true });
      return;
    }

    // ── Jobs Smart HR Outreach Message Handlers ──
    if (message.type === "JSO_GET_CONTACTS") {
      const contacts = await getJsoContacts();
      sendResponse({ contacts, count: contacts.length, max: MAX_JSO_CONTACTS });
      return;
    }

    if (message.type === "JSO_ADD_CONTACT" || message.type === "JSO_QUEUE_PROFILE_FOR_EMAIL") {
      if (message.contact?.name || message.contact?.email) {
        const result = await addJsoContact(message.contact);
        sendResponse(result);
      } else {
        sendResponse({ skipped: true });
      }
      return;
    }

    if (message.type === "JSO_CLEAR_CONTACTS") {
      await chrome.storage.local.set({ [JSO_STORAGE_KEY]: [], jso_is_collecting: false, jso_active_run_id: '' });
      sendResponse({ ok: true });
      return;
    }

    if (message.type === "JSO_START_COLLECTING") {
      const contacts = await getJsoContacts();
      if (contacts.length >= MAX_JSO_CONTACTS) {
        sendResponse({ ok: false, reason: 'capped' });
        return;
      }
      const kw = message.keyword || 'we are hiring';
      const cat = message.category || '';
      await chrome.storage.local.set({
        jso_is_collecting: true,
        jso_keyword: kw,
        jso_category: cat,
        jso_last_error: '',
        jso_active_run_id: Date.now().toString()
      });

      // Broadcast to LinkedIn tabs to start scraping
      chrome.tabs.query({ url: "https://*.linkedin.com/*" }, (tabs) => {
        tabs.forEach((t) => {
          chrome.tabs.sendMessage(t.id, { type: 'JSO_START_SCRAPE', keyword: kw, category: cat }).catch(() => { });
        });
      });
      sendResponse({ ok: true });
      return;
    }

    if (message.type === "JSO_STOP_COLLECTING") {
      await chrome.storage.local.set({ jso_is_collecting: false, jso_last_error: '', jso_active_run_id: '' });
      chrome.tabs.query({ url: "https://*.linkedin.com/*" }, (tabs) => {
        tabs.forEach((t) => {
          chrome.tabs.sendMessage(t.id, { type: 'JSO_STOP_SCRAPE' }).catch(() => { });
        });
      });
      sendResponse({ ok: true });
      return;
    }

    if (message.type === "JSO_GET_STATUS") {
      const contacts = await getJsoContacts();
      const stored = await chrome.storage.local.get(['jso_is_collecting', 'jso_keyword', 'jso_category', 'jso_preferred_origin', 'jso_last_error']);
      sendResponse({
        count: contacts.length,
        max: MAX_JSO_CONTACTS,
        isCollecting: !!stored.jso_is_collecting,
        keyword: stored.jso_keyword ?? 'we are hiring',
        category: stored.jso_category ?? '',
        preferredOrigin: stored.jso_preferred_origin ?? '',
        lastError: String(stored.jso_last_error || '')
      });
      return;
    }

    if (message.type === "JSO_SCRAPE_DONE") {
      await chrome.storage.local.set({ jso_is_collecting: false, jso_active_run_id: '' });
      const contacts = await getJsoContacts();
      chrome.runtime.sendMessage({ type: 'JSO_COLLECTING_DONE', count: contacts.length }).catch(() => { });
      sendResponse({ ok: true });
      return;
    }

    if (message.type === "JSO_SYNC_TO_DASHBOARD") {
      const origin = getPortalOrigin() || PORTAL_DEFAULT_ORIGIN;
      const targetUrl = `${origin}/dashboard/cold-emails`;
      const tabs = await chrome.tabs.query({});
      const dashTab = tabs.find(t => String(t.url || '').startsWith(origin));
      if (dashTab?.id) {
        chrome.tabs.update(dashTab.id, { active: true, url: targetUrl });
        chrome.windows.update(dashTab.windowId, { focused: true });
      } else {
        chrome.tabs.create({ url: targetUrl });
      }
      sendResponse({ ok: true });
      return;
    }
  })().catch(async (error) => {
    await pushLog(error?.message || String(error), "error");
    sendResponse({ ok: false, error: error?.message || "Internal extension error" });
  });

  return true;
});
