/**
 * AutoApply CV Suite - Unified Popup Controller
 * Manages LinkedIn Apply, WhatsApp Outreach, Auto Commenter, Email Outreach & Settings.
 */

function sendMessage(message) {
  return new Promise((resolve) => {
    try {
      chrome.runtime.sendMessage(message, (res) => {
        const err = chrome.runtime?.lastError;
        if (err) {
          resolve({ ok: false, error: err.message || "Extension unavailable" });
          return;
        }
        resolve(res || { ok: false });
      });
    } catch (e) {
      resolve({ ok: false, error: e?.message || "Extension unavailable" });
    }
  });
}

const JOBS_SEARCH_URL = "https://www.linkedin.com/jobs/search/?f_AL=true";
const PROD_BASE_URL = "https://autoapplycv.in";
let portalBaseUrl = PROD_BASE_URL;

// ── Tab Switching Logic ──
function setupTabs() {
  const tabs = document.querySelectorAll(".nav-tab");
  tabs.forEach((tab) => {
    tab.addEventListener("click", () => {
      const targetId = tab.getAttribute("data-tab");
      tabs.forEach((t) => t.classList.remove("active"));
      tab.classList.add("active");

      document.querySelectorAll(".tab-pane").forEach((pane) => {
        pane.classList.remove("active");
      });

      const targetPane = document.getElementById(targetId);
      if (targetPane) {
        targetPane.classList.add("active");
      }

      // Refresh specific tab data
      if (targetId === "tab-whatsapp") loadWhatsAppStatus();
      if (targetId === "tab-commenter") loadCommenterStatus();
      if (targetId === "tab-emailoutreach" || targetId === "tab-hroutreach") loadEmailOutreachStatus();
    });
  });
}

// ── Jobs tab: LinkedIn / Naukri / Indeed / Upwork picker ──
// Naukri, Indeed and Upwork run from their own panel on the job site, so their panes only explain the
// steps and open the site. The last picked site is remembered for next time.
const SITE_KEY = "cpPopupSite";
function showSite(site) {
  const chips = document.querySelectorAll(".site-chip");
  if (![...chips].some((c) => c.dataset.site === site)) site = "linkedin";
  chips.forEach((c) => c.classList.toggle("active", c.dataset.site === site));
  document.querySelectorAll(".site-pane").forEach((p) => p.classList.toggle("active", p.dataset.sitePane === site));
  try { localStorage.setItem(SITE_KEY, site); } catch { /* storage blocked */ }
}

function setupSites() {
  document.querySelectorAll(".site-chip").forEach((chip) => {
    chip.addEventListener("click", () => showSite(chip.dataset.site));
  });
  let saved = "linkedin";
  try { saved = localStorage.getItem(SITE_KEY) || "linkedin"; } catch { /* storage blocked */ }
  showSite(saved);
}

// ── Module 1: LinkedIn Auto Apply ──
async function updateLinkedInState() {
  const res = await sendMessage({ type: "CP_GET_BOOTSTRAP" });
  if (!res.ok) return;

  const { state = {}, settings = {}, dailyCap = {}, portalQuota = {} } = res;

  // Status Badge
  const badge = document.getElementById("statusBadge");
  if (state.running) {
    badge.className = "status-badge running";
    badge.textContent = "Running";
  } else if (state.paused) {
    badge.className = "status-badge paused";
    badge.textContent = "Paused";
  } else {
    badge.className = "status-badge idle";
    badge.textContent = "Ready";
  }

  // Live Counts
  document.getElementById("applied").textContent = state.applied || 0;
  document.getElementById("skipped").textContent = state.skipped || 0;
  document.getElementById("failed").textContent = state.failed || 0;

  // Now Running Details
  const nowTitle = document.getElementById("nowTitle");
  const nowDetail = document.getElementById("nowDetail");
  if (state.running) {
    nowTitle.textContent = "Easy Apply Bot Active";
    nowDetail.textContent = "Scanning jobs & autofilling application forms...";
  } else {
    nowTitle.textContent = "Ready on LinkedIn";
    nowDetail.textContent = "Open LinkedIn Jobs to start autonomous job application.";
  }

  // Status - Unlimited Mode
  const hiresCountEl = document.getElementById("popupHiresCount");
  if (hiresCountEl) hiresCountEl.textContent = "Unlimited";
  const quotaDetailEl = document.getElementById("popupQuotaDetail");
  if (quotaDetailEl) quotaDetailEl.textContent = "Full Access \u2022 No Limits";
  const topup = document.getElementById("popupTopupLink");
  if (topup) topup.remove();

  // Account Card
  // Signed in when the website answered the quota check (it needs the login), even if the profile
  // name hasn't synced to the extension yet. The name comes from the synced profile when there is one.
  const accountCard = document.getElementById("accountCard");
  const accountText = document.getElementById("accountText");
  const accountAction = document.getElementById("accountAction");
  const accountActionText = document.getElementById("accountActionText");
  const who = settings.fullName || settings.contactEmail || "";
  accountCard.className = "account-card connected";
  accountText.textContent = who || "REA AutoApply CV";
  if (accountActionText) accountActionText.textContent = "Open dashboard";
  if (accountAction) accountAction.dataset.target = "dashboard";

  // Setup / update quick filter dropdowns
  setupQuickFilters(settings);
}

let quickFiltersInitialized = false;

function showFilterSavedTag() {
  const tag = document.getElementById("popupFilterStatus");
  if (!tag) return;
  tag.classList.add("show");
  setTimeout(() => tag.classList.remove("show"), 1800);
}

function setupQuickFilters(settings) {
  const dateSel = document.getElementById("popupDatePosted");
  const expSel = document.getElementById("popupExperience");
  const typeSel = document.getElementById("popupJobType");
  const modeSel = document.getElementById("popupWorkMode");

  if (!quickFiltersInitialized) {
    quickFiltersInitialized = true;

    const onFilterChange = async () => {
      const dateVal = dateSel?.value || "Past week";
      const expVal = expSel?.value || "3";
      const typeVal = typeSel?.value === "all" ? [] : [typeSel.value];
      const modeVal = modeSel?.value === "all" ? [] : [modeSel.value];

      const patch = {
        datePosted: dateVal,
        yearsOfExperienceAnswer: String(expVal),
        currentExperience: Number(expVal),
        jobType: typeVal,
        onSite: modeVal,
      };

      await sendMessage({ type: "CP_SAVE_SETTINGS", settings: patch });
      showFilterSavedTag();
    };

    dateSel?.addEventListener("change", onFilterChange);
    expSel?.addEventListener("change", onFilterChange);
    typeSel?.addEventListener("change", onFilterChange);
    modeSel?.addEventListener("change", onFilterChange);
  }

  // Populate values if user is not currently focusing them
  if (document.activeElement !== dateSel && dateSel && settings.datePosted) {
    dateSel.value = settings.datePosted;
  }
  if (document.activeElement !== expSel && expSel) {
    const years = String(settings.yearsOfExperienceAnswer || (Number(settings.currentExperience) >= 0 ? settings.currentExperience : "3"));
    if (expSel.querySelector(`option[value="${years}"]`)) expSel.value = years;
    else if (Number(years) >= 8) expSel.value = Number(years) >= 10 ? "10" : "8";
  }
  if (document.activeElement !== typeSel && typeSel) {
    const types = Array.isArray(settings.jobType) ? settings.jobType : [];
    typeSel.value = types.length ? types[0] : "all";
  }
  if (document.activeElement !== modeSel && modeSel) {
    const modes = Array.isArray(settings.onSite) ? settings.onSite : [];
    modeSel.value = modes.length ? modes[0] : "all";
  }
}

const PLAN_NAMES = { free: "Free", pro: "Pro", connect: "Pro Connect", coach: "Career Coach" };

// Paid plans have no Hires limit; the website sends 1000000 for them (src/lib/hires.ts getWalletSummary).
function isUnlimitedPlan(plan, spendable) {
  return ["pro", "connect", "coach"].includes(plan) || (spendable !== null && spendable >= 1000000);
}

function setupLinkedInControls() {
  document.getElementById("start")?.addEventListener("click", async () => {
    await sendMessage({ type: "CP_START" });
    await updateLinkedInState();
  });

  document.getElementById("pause")?.addEventListener("click", async () => {
    await sendMessage({ type: "CP_PAUSE" });
    await updateLinkedInState();
  });

  document.getElementById("stop")?.addEventListener("click", async () => {
    await sendMessage({ type: "CP_STOP" });
    await updateLinkedInState();
  });

  document.getElementById("popupClearLogs")?.addEventListener("click", async () => {
    await sendMessage({ type: "CP_CLEAR_LOGS" });
    await updateLinkedInState();
  });

  // Open local options / profile page directly
  document.getElementById("accountAction")?.addEventListener("click", () => {
    chrome.runtime.openOptionsPage();
  });
}

// ── Modules 3-5: WhatsApp, LinkedIn comments, Email ──
function dashboardMessagesUrl() {
  return chrome.runtime.getURL("src/ui/options.html");
}

// Shows whether the message exists.
function showMessageState(prefix, text, startButtonId) {
  const clean = String(text || "").trim();
  const state = document.getElementById(`${prefix}MessageState`);
  const preview = document.getElementById(`${prefix}MessagePreview`);
  const link = document.getElementById(`${prefix}EditLink`);
  if (link) {
    link.href = "#";
    link.textContent = "Settings";
    link.onclick = (e) => {
      e.preventDefault();
      chrome.runtime.openOptionsPage();
    };
  }
  if (state) {
    state.textContent = clean ? "Ready" : "Not written yet";
    state.className = `msg-state ${clean ? "ready" : "empty"}`;
  }
  if (preview) {
    preview.textContent = clean
      ? clean.length > 220 ? `${clean.slice(0, 217)}...` : clean
      : "Write it in your dashboard first. Nothing is sent until you do.";
  }
  const start = startButtonId ? document.getElementById(startButtonId) : null;
  if (start) {
    start.disabled = !clean;
    start.title = clean ? "" : "Write your message in the dashboard first";
  }
}

// LinkedIn's hiring posts page for a tool, searching the user's first keyword (set in the dashboard).
function outreachPostsUrl(moduleName, keyword) {
  const query = `${String(keyword || "").trim()} hiring ${moduleName}`.trim();
  return `https://www.linkedin.com/search/results/content/?keywords=${encodeURIComponent(query)}&sortBy=%5B%22date_posted%22%5D#autoapply-module=${moduleName}`;
}

const outreachKeyword = { whatsapp: "", email: "" };

function showOpenPostsLink(moduleName, linkId, keywords) {
  outreachKeyword[moduleName] = Array.isArray(keywords) && keywords[0] ? String(keywords[0]) : "";
  const link = document.getElementById(linkId);
  if (link) link.href = outreachPostsUrl(moduleName, outreachKeyword[moduleName]);
}

// Opens the hiring posts page in the right mode, or tells the LinkedIn tab that is already open to start.
async function startOutreachOnLinkedIn(triggerType, moduleName) {
  const tabs = await chrome.tabs.query({ active: true, currentWindow: true });
  const currentTab = tabs[0];
  const feedUrl = outreachPostsUrl(moduleName, outreachKeyword[moduleName]);
  if (currentTab && currentTab.url && currentTab.url.includes("linkedin.com")) {
    chrome.tabs.sendMessage(currentTab.id, { type: triggerType }, () => {
      if (chrome.runtime.lastError) chrome.tabs.create({ url: feedUrl });
    });
  } else {
    chrome.tabs.create({ url: feedUrl });
  }
}

async function loadWhatsAppStatus() {
  const res = await sendMessage({ type: "WA_GET_STATUS" });
  if (!res) return;
  document.getElementById("waTotalLeads").textContent = res.totalLeads || 0;
  document.getElementById("waContactedCount").textContent = res.contactedCount || 0;
  showMessageState("wa", res.settings?.messageTemplate, "waAutoSendAllBtn");
  showOpenPostsLink("whatsapp", "waOpenPosts", res.settings?.targetKeywords);
}

function setupWhatsAppControls() {
  document.getElementById("waAutoSendAllBtn")?.addEventListener("click", () => {
    void startOutreachOnLinkedIn("TRIGGER_AUTO_SEND_ALL", "whatsapp");
  });
}

async function loadCommenterStatus() {
  const res = await sendMessage({ type: "AC_GET_STATUS" });
  if (!res) return;
  document.getElementById("acSessionCount").textContent = res.state?.sessionCount || 0;
  document.getElementById("acTotalCount").textContent = res.totalCount || 0;
  showMessageState("ac", res.settings?.commentText, "acStartBtn");
}

function setupCommenterControls() {
  document.getElementById("acStartBtn")?.addEventListener("click", async () => {
    // The comment text and options come from the saved settings (written in the dashboard).
    await sendMessage({ type: "START_COMMENTING", payload: {} });
    await loadCommenterStatus();
  });

  document.getElementById("acStopBtn")?.addEventListener("click", async () => {
    await sendMessage({ type: "STOP_COMMENTING" });
    await loadCommenterStatus();
  });
}

async function loadEmailOutreachStatus() {
  const res = await sendMessage({ type: "EMAIL_GET_STATUS" });
  if (!res) return;
  const totalLeadsEl = document.getElementById("emailTotalLeads");
  const contactedCountEl = document.getElementById("emailContactedCount");
  if (totalLeadsEl) totalLeadsEl.textContent = res.totalLeads || 0;
  if (contactedCountEl) contactedCountEl.textContent = res.contactedCount || 0;
  const subject = String(res.settings?.subjectTemplate || "").trim();
  const body = String(res.settings?.messageTemplate || "").trim();
  // An email needs both a subject and a body.
  showMessageState("email", subject && body ? `${subject}

${body}` : "", "emailAutoSendAllBtn");
  showOpenPostsLink("email", "emailOpenPosts", res.settings?.targetKeywords);
}

function setupEmailOutreachControls() {
  document.getElementById("emailAutoSendAllBtn")?.addEventListener("click", () => {
    void startOutreachOnLinkedIn("TRIGGER_EMAIL_AUTO_SEND_ALL", "email");
  });
}

// ── Module 7: Settings & Options Page Link ──
function setupSettingsControls() {
  document.getElementById("openOptionsPageBtn")?.addEventListener("click", () => {
    chrome.runtime.openOptionsPage();
  });
}

// The spendable Hires from the extension's quota cache, or null when it has none yet (never 0 by default).
function knownSpendable(portalQuota) {
  const raw = portalQuota?.data?.spendable ?? portalQuota?.data?.hireBalance;
  const n = Number(raw);
  return raw === undefined || raw === null || raw === "" || !Number.isFinite(n) ? null : n;
}

// ── Hires left (WhatsApp, Comments and Email tabs) ──
// The background rewrites `cpHiresBalance` after every allowance check and every charge, so the number
// drops live while messages are being sent, even with this popup open.
function showHires(balance) {
  if (!balance) return;
  const n = Number(balance.spendable || 0);
  // Paid plans come as 1000000 spendable Hires, which means no limit.
  const unlimited = Boolean(balance.unlimited) || n >= 1000000;
  // The shared Hires chip fills from the stored balance, so it shows the real number as soon as the popup
  // opens instead of waiting for the extension to answer, and flashes when a send spends one.
  const counter = document.getElementById("popupHiresCount");
  if (counter) counter.textContent = unlimited ? "Unlimited" : String(n);
  const chip = document.getElementById("hiresChip");
  if (!chip) return;
  const before = chip.dataset.last === undefined || chip.dataset.last === "" ? null : Number(chip.dataset.last);
  chip.classList.toggle("is-low", !unlimited && n > 0 && n <= 3);
  chip.classList.toggle("is-empty", !unlimited && n <= 0);
  if (!unlimited && before !== null && n < before) {
    chip.classList.remove("is-drop");
    void chip.offsetWidth; // restart the animation
    chip.classList.add("is-drop");
  }
  chip.dataset.last = unlimited ? "" : String(n);
}

function setupHires() {
  chrome.storage.local.get("cpHiresBalance", (data) => showHires(data && data.cpHiresBalance));
  chrome.storage.onChanged.addListener((changes, area) => {
    if (area === "local" && changes.cpHiresBalance) showHires(changes.cpHiresBalance.newValue);
  });
  // A fresh number now; it arrives through the storage listener above.
  chrome.runtime.sendMessage({ type: "CP_OUTREACH_STATUS" }, () => void chrome.runtime.lastError);
}

// ── Job-site buttons open with the "Open AutoApply CV" bubble ──
// The background opens the tab and remembers it, so the page points at the side panel button even after
// LinkedIn's redirect drops the #autoapply-open=1 marker. Falls back to a normal link if that fails.
function setupSiteLinks() {
  document.querySelectorAll('a[href*="autoapply-open=1"]').forEach((link) => {
    link.addEventListener("click", async (event) => {
      event.preventDefault();
      // Keep #autoapply-open=1 for LinkedIn; strip for external sites so SPA routers don't mangle search queries
      const isLinkedIn = link.href.includes("linkedin.com");
      const targetUrl = isLinkedIn ? link.href : link.href.replace(/#autoapply-open=1.*/, "");
      const res = await sendMessage({ type: "CP_OPEN_WITH_ATTENTION", url: targetUrl });
      if (!res?.ok) chrome.tabs.create({ url: targetUrl });
      window.close();
    });
  });
}

// ── Initialize Suite ──
document.addEventListener("DOMContentLoaded", async () => {
  // The version in the footer comes from manifest.json, so it can't go out of date.
  const version = chrome.runtime?.getManifest?.()?.version;
  const foot = document.getElementById("footVersion");
  if (foot && version) foot.textContent = `v${version}`;

  // White label: an agency's candidate sees the agency's name and logo (saved by the background as cpBrand).
  try {
    const { cpBrand } = await chrome.storage.local.get("cpBrand");
    if (cpBrand?.name) {
      const h1 = document.querySelector(".brand-text h1");
      if (h1) h1.textContent = cpBrand.name;
      document.title = cpBrand.name;
      const logo = document.querySelector(".brand-logo");
      if (logo && cpBrand.logo) logo.src = cpBrand.logo;
      if (logo && !cpBrand.logo && cpBrand.color) logo.style.background = cpBrand.color;
    }
  } catch {
    // ignore
  }

  setupTabs();
  setupSites();
  setupSiteLinks();
  setupLinkedInControls();
  setupWhatsAppControls();
  setupCommenterControls();
  setupEmailOutreachControls();
  setupSettingsControls();
  setupHires();

  await updateLinkedInState();
  setInterval(() => {
    updateLinkedInState();
  }, 3000);
});
