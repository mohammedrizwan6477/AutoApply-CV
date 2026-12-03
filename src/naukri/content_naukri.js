/*
 * Naukri Jobs copilot - sidebar + auto-apply
 *
 * The LinkedIn-style docked sidebar on Naukri. It reuses the LinkedIn panel's ids and panel.css (same
 * look) and the ICONS / PANEL_ID / TOGGLE_ID constants from src/linkedin/jobs/01-config.js, which
 * manifest.json loads first.
 *
 * Card banners: every job card says Easy Apply / Easy Apply + recruiter questions / Company site. The type
 * comes from Naukri's search responses, read by search-data-main.js (page world) and posted here.
 *
 * Run (all in the SAME tab, always live: on Naukri, Apply sends the application at once). Start searches
 * this page's term, then every target job title from the dashboard, up to NAUKRI_PAGES_PER_SEARCH pages
 * each. On each results page it queues the Easy Apply jobs that fit the dashboard filters (skills /
 * keywords, exclude words, blacklisted companies, experience), then for each one:
 *   highlight the card --> job page --(click Apply, answer the recruiter chatbot)--> Naukri's confirmation
 *   page (/myapply/saveApply, result in the URL) --> back to the results --(20-45 s)--> next job.
 * The run state lives in chrome.storage.local (shared across Naukri tabs) with an in-memory cache
 * for synchronous reads — so switching Chrome tabs or opening another Naukri listing does not
 * "turn off" the run. sessionStorage is only a same-tab boot cache.
 * Selectors and limits: docs/NAUKRI_RESEARCH.md.
 */

const NAUKRI_PREFS_KEY = "cpNaukriPanelPrefs";
const NAUKRI_DAILY_KEY = "cpNaukriDaily";
const NAUKRI_RUN_KEY = "cpNaukriRun";
const NAUKRI_PANEL_WIDTH = 410;
const NAUKRI_PACE_MS = [20000, 45000];
// Results pages per search term before moving on to the next target job title.
const NAUKRI_PAGES_PER_SEARCH = 5;
// Visible, human-paced steps: highlight the card before opening it, "read" the job before Apply.
const NAUKRI_FOCUS_CARD_MS = 2500;
const NAUKRI_READ_JOB_MS = [2000, 3500];
// Human pace in the recruiter chat: reading each question, then a short pause before pressing Save.
const NAUKRI_READ_QUESTION_MS = [1200, 2500];
const NAUKRI_BEFORE_SAVE_MS = [600, 1200];
// Time spent on Naukri's "Applied to …" confirmation page before going back to the results.
const NAUKRI_CONFIRMATION_WAIT_MS = [3000, 4000];
const NAUKRI_BLOCKED_TEXT = /captcha|verify you are (a )?human|unusual activity|too many requests|temporarily blocked|access denied|you have been blocked/i;

let naukriPanel = null;
let naukriJobs = [];
let naukriTab = "jobs";
let naukriBusy = false;
// Set once this page has started navigating away (to the next job or back to the results), so the
// 1-second tick does nothing more on it.
let naukriLeaving = false;
let naukriLastApplyMessage = null;
/** jobId -> { companyApply, redirectHost, questions, walkin } from Naukri's search responses. */
const naukriApplyTypes = new Map();

// ------------------------------------------------------------------ page detection
/** Search results (/react-developer-jobs, -jobs-2, -jobs-in-pune), location jobs, and recommended jobs. */
function isNaukriJobsListPage() {
  const path = location.pathname.toLowerCase();
  if (path.includes("/job-listings-")) return false;
  if (/-jobs(-in-[a-z0-9-]+)?(-\d+)?\/?$/.test(path)) return true;
  if (/^\/jobs(-in-[a-z0-9-]+)?(-\d+)?\/?$/.test(path)) return true;
  if (path.startsWith("/mnjuser/recommendedjobs")) return true;
  if (path.includes("-jobs") || path.includes("/jobs") || path.includes("job-search") || path.includes("/search")) return true;
  if (document.querySelector(".srp-jobtuple-wrapper, .cust-job-tuple, article.jobTuple, [class*='jobTuple' i], [data-job-id]")) return true;
  return false;
}

function isNaukriJobPage() {
  return /\/job-listings-/i.test(location.pathname);
}

/**
 * After Apply, Naukri loads a confirmation page whose URL carries the result:
 *   /myapply/saveApply?strJobsarr=[221026928288]&...&multiApplyResp={"221026928288":200}
 */
function isNaukriApplyConfirmationPage() {
  return /\/myapply\/saveapply/i.test(location.pathname);
}

/** { jobIds: ["221026928288"], statuses: { "221026928288": 200 } } from the confirmation page URL. */
function readNaukriApplyConfirmation() {
  const params = new URLSearchParams(location.search);
  const jobIds = (String(params.get("strJobsarr") || "").match(/\d{6,}/g) || []).map(String);
  let statuses = {};
  try {
    statuses = JSON.parse(params.get("multiApplyResp") || "{}") || {};
  } catch {
    statuses = {};
  }
  return { jobIds, statuses };
}

function naukriJobIdFromUrl(url) {
  return (String(url || "").split("?")[0].match(/-(\d{6,})\/?$/) || [])[1] || "";
}

// ------------------------------------------------------------------ helpers
function naukriEscape(text) {
  return String(text ?? "")
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;")
    .replace(/'/g, "&#039;");
}

const naukriClean = (text) => String(text || "").replace(/\s+/g, " ").trim();
const naukriTime = () => new Date().toTimeString().slice(0, 8);
const naukriSleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));
const naukriRandom = ([min, max]) => Math.round(min + Math.random() * (max - min));
const naukriToday = () => new Date().toISOString().slice(0, 10);

function naukriAssetUrl(path) {
  try {
    return chrome.runtime.getURL(path);
  } catch {
    return "";
  }
}

function naukriRead(storage, key, fallback) {
  try {
    const value = JSON.parse(storage.getItem(key) || "null");
    return value ?? fallback;
  } catch {
    return fallback;
  }
}

function naukriWrite(storage, key, value) {
  try {
    if (value === null) storage.removeItem(key);
    else storage.setItem(key, JSON.stringify(value));
  } catch {
    // storage blocked: the run can't survive page changes, but the page still works
  }
}

// ------------------------------------------------------------------ run state (chrome.storage.local, cached)
// Shared across every Naukri tab in the browser — sessionStorage alone made the run look "off"
// when the user switched tabs. Writes flush async; navigation waits for the last write.
const naukriStore = { run: null, writes: Promise.resolve() };
const NAUKRI_PAGE_ID = `${Date.now()}-${Math.random().toString(36).slice(2)}`;

function loadNaukriStore() {
  return new Promise((resolve) => {
    try {
      chrome.storage.local.get([NAUKRI_RUN_KEY], (data) => {
        void chrome.runtime.lastError;
        let run = data?.[NAUKRI_RUN_KEY] || null;
        // Migrate an in-progress same-tab run from the older sessionStorage key once.
        if (!run) {
          const legacy = naukriRead(sessionStorage, NAUKRI_RUN_KEY, null);
          if (legacy && (legacy.status === "running" || legacy.status === "paused")) {
            run = legacy;
            try {
              chrome.storage.local.set({ [NAUKRI_RUN_KEY]: legacy }, () => void chrome.runtime.lastError);
            } catch {}
          }
        }
        naukriStore.run = run;
        if (run) naukriWrite(sessionStorage, NAUKRI_RUN_KEY, run);
        resolve();
      });
    } catch {
      naukriStore.run = naukriRead(sessionStorage, NAUKRI_RUN_KEY, null);
      resolve();
    }
  });
}

function naukriPersist(key, value) {
  naukriStore.writes = naukriStore.writes.then(
    () =>
      new Promise((resolve) => {
        try {
          if (value === null) chrome.storage.local.remove(key, () => resolve());
          else chrome.storage.local.set({ [key]: value }, () => resolve());
        } catch {
          resolve();
        }
      })
  );
}

const loadNaukriRun = () => naukriStore.run;

function saveNaukriRun(run) {
  if (run) run.writer = NAUKRI_PAGE_ID;
  naukriStore.run = run || null;
  naukriWrite(sessionStorage, NAUKRI_RUN_KEY, run);
  try {
    naukriPersist(NAUKRI_RUN_KEY, run ? JSON.parse(JSON.stringify(run)) : null);
  } catch {
    naukriPersist(NAUKRI_RUN_KEY, run || null);
  }
}

/** Live applications sent today (resets each day). */
function naukriAppliedToday() {
  const daily = naukriRead(localStorage, NAUKRI_DAILY_KEY, {});
  return daily.date === naukriToday() ? Number(daily.applied || 0) : 0;
}

function countNaukriAppliedToday() {
  naukriWrite(localStorage, NAUKRI_DAILY_KEY, { date: naukriToday(), applied: naukriAppliedToday() + 1 });
}

/** Naukri's own count from its apply call (quotaDetails.dailyApplied): includes jobs applied by hand. */
function syncNaukriAppliedToday(dailyApplied) {
  const count = Number(dailyApplied);
  if (Number.isFinite(count) && count > naukriAppliedToday()) naukriWrite(localStorage, NAUKRI_DAILY_KEY, { date: naukriToday(), applied: count });
}

// ------------------------------------------------------------------ smart waits
// No fixed timers for page / element / Naukri answers: wait for what Naukri is actually doing, so a slow
// connection makes the run slower, never skip a step. Built on CPLinkedInWait (src/linkedin/core/wait.js,
// loaded before this file) plus:
//   speed factor   how slow Naukri is right now (page load timing + how long recent waits took), 1-4,
//                  remembered across pages; every timeout is stretched by it
//   network        Naukri requests in flight (all / chatbot / apply) and when the last apply request
//                  started, published by search-data-main.js as data-cp-* attributes on <html>
//   page problems  offline (waits for the connection), Naukri error page (reload, then move on),
//                  logged out (pause), captcha (stop), job expired (skip)
// Human pacing (highlight, reading, gaps between jobs) stays random on top of this.
const NaukriWait = window.CPLinkedInWait;
const NAUKRI_SPEED_KEY = "cpNaukriSpeed";
const NAUKRI_ERROR_PAGE_TEXT = /oops!? something went wrong|error loading the page|this page (isn'?t|is not) working|site can'?t be reached/i;
const NAUKRI_EXPIRED_TEXT = /no longer (available|accepting applications)|job (has )?expired|this job is closed|job is not available/i;
const NAUKRI_NO_RESULTS_TEXT = /no (jobs|results) found|we couldn'?t find (any )?(matching )?jobs|0 jobs? found|no matching jobs/i;

/** 1 = Naukri is quick; up to 4 when slow. */
function naukriSpeed() {
  const remembered = Number(naukriRead(sessionStorage, NAUKRI_SPEED_KEY, 1)) || 1;
  const nav = performance.getEntriesByType?.("navigation")?.[0];
  const loadMs = nav ? Number(nav.domContentLoadedEventEnd || nav.responseEnd || 0) : 0;
  const fromLoad = loadMs > 0 ? loadMs / 3000 : 1; // ~3 s to load a Naukri page is normal
  return Math.min(4, Math.max(1, remembered, fromLoad));
}

/** Learn from a wait that took waitedMs where expectedMs is normal (moving average, 1-4). */
function noteNaukriLatency(waitedMs, expectedMs) {
  const sample = Math.min(4, Math.max(0.5, waitedMs / expectedMs));
  const previous = Number(naukriRead(sessionStorage, NAUKRI_SPEED_KEY, 1)) || 1;
  naukriWrite(sessionStorage, NAUKRI_SPEED_KEY, Math.min(4, Math.max(1, previous * 0.7 + sample * 0.3)));
}

/** A timeout stretched by the speed factor. */
const naukriTimeout = (baseMs, maxMs = baseMs * 4) => Math.min(maxMs, Math.round(baseMs * naukriSpeed()));

/** Naukri requests in flight, from search-data-main.js. */
function naukriNet() {
  const data = document.documentElement?.dataset || {};
  return {
    inflight: Number(data.cpNetInflight || 0),
    chat: Number(data.cpNetChat || 0),
    apply: Number(data.cpNetApply || 0),
    applyStartedAt: Number(data.cpApplyStartedAt || 0),
  };
}

/** "" or what stops the page from being used: offline | login | blocked | error | expired. */
function naukriPageProblem() {
  if (navigator.onLine === false) return "offline";
  if (/^login\./i.test(location.hostname) || /^\/nlogin/i.test(location.pathname)) return "login";
  const text = document.body?.innerText || "";
  if (NAUKRI_BLOCKED_TEXT.test(text)) return "blocked";
  if (NAUKRI_ERROR_PAGE_TEXT.test(text) && text.length < 3000) return "error";
  if (isNaukriJobPage() && NAUKRI_EXPIRED_TEXT.test(text) && !document.querySelector("#apply-button, #company-site-button")) return "expired";
  return "";
}

const naukriOnline = () => new Promise((resolve) => (navigator.onLine ? resolve() : window.addEventListener("online", () => resolve(), { once: true })));

/**
 * Wait until check() is truthy AND the page has settled (no loaders, DOM quiet), stretching baseMs by
 * the speed factor up to maxMs, and longer while Naukri still has requests in flight (never past maxMs).
 * Offline time does not count. Returns { ok, value, problem, waitedMs } (problem: "" | "timeout" |
 * offline/login/blocked/error/expired from naukriPageProblem).
 */
async function naukriWhenReady(check, { baseMs = 10000, maxMs = 60000, expectedMs = 0 } = {}) {
  const start = Date.now();
  let offlineMs = 0;
  for (;;) {
    let problem = naukriPageProblem();
    if (problem === "offline") {
      setNaukriStatus("Offline…");
      setNaukriWait("Waiting for the internet connection", 60000);
      const since = Date.now();
      await naukriOnline();
      offlineMs += Date.now() - since;
      await naukriSleep(1500); // let the page recover
      continue;
    }
    if (problem) return { ok: false, value: null, problem, waitedMs: Date.now() - start };
    const spent = Date.now() - start - offlineMs;
    const budget = naukriTimeout(baseMs, maxMs) - spent;
    // Past the normal budget: keep going only while Naukri is still answering requests, never past maxMs.
    if (budget <= 0 && (naukriNet().inflight === 0 || spent >= maxMs)) return { ok: false, value: null, problem: "timeout", waitedMs: Date.now() - start };
    const slice = Math.max(1000, Math.min(budget > 0 ? budget : 2000, 5000));
    const result = NaukriWait
      ? await NaukriWait.settled(document.body, () => (naukriPageProblem() ? "problem" : check()), { timeoutMs: slice, quietMs: 400, maxQuietWaitMs: 1500, loaderGraceMs: 2500 })
      : { ok: Boolean(check()), value: check() };
    if (result.ok && result.value === "problem") continue;
    if (result.ok) {
      if (expectedMs) noteNaukriLatency(Date.now() - start - offlineMs, expectedMs);
      return { ok: true, value: result.value, problem: "", waitedMs: Date.now() - start };
    }
  }
}

/**
 * Wait for read() (no "settled" requirement: for answers from Naukri such as a new chatbot question or a
 * confirmation). Same stretching: baseMs x speed, longer while busy() (default: any Naukri request in
 * flight), at most maxMs; offline time does not count.
 */
async function naukriWaitWhileBusy(read, { baseMs, maxMs, busy = () => naukriNet().inflight > 0, everyMs = 400, expectedMs = 0 }) {
  const start = Date.now();
  let offlineMs = 0;
  for (;;) {
    const value = read();
    if (value) {
      if (expectedMs) noteNaukriLatency(Date.now() - start - offlineMs, expectedMs);
      return value;
    }
    if (navigator.onLine === false) {
      const since = Date.now();
      setNaukriWait("Waiting for the internet connection", 60000);
      await naukriOnline();
      offlineMs += Date.now() - since;
      continue;
    }
    const spent = Date.now() - start - offlineMs;
    if (spent >= maxMs || (spent >= naukriTimeout(baseMs, maxMs) && !busy())) return null;
    await naukriSleep(everyMs);
  }
}

/** Visible, enabled and not hidden: an element a person could click now. */
function naukriActionable(el) {
  if (!el?.isConnected) return false;
  const rect = el.getBoundingClientRect();
  if (!(rect.width > 0 && rect.height > 0)) return false;
  const style = getComputedStyle(el);
  if (style.visibility === "hidden" || style.display === "none" || Number(style.opacity) === 0 || style.pointerEvents === "none") return false;
  return !(el.disabled || el.getAttribute("aria-disabled") === "true" || /\bdisabled\b/.test(el.className || ""));
}

/**
 * Smart locator: find() an element, wait until it is actionable, scroll it into view, wait until it stops
 * moving (layout settling) and nothing covers its centre (Naukri overlays). Returns the live element.
 */
async function naukriLocate(find, { baseMs = 8000, maxMs = 30000 } = {}) {
  const found = await naukriWhenReady(() => {
    const el = find();
    return naukriActionable(el) ? el : null;
  }, { baseMs, maxMs });
  if (!found.ok) return found;
  let el = found.value;
  el.scrollIntoView({ behavior: "smooth", block: "center" });
  if (NaukriWait) await NaukriWait.stable(() => {
    const r = (el.isConnected ? el : find())?.getBoundingClientRect();
    return r ? `${Math.round(r.top)}|${Math.round(r.left)}|${Math.round(r.width)}|${Math.round(r.height)}` : "";
  }, { stableMs: 300, timeoutMs: naukriTimeout(3000, 8000), intervalMs: 100 });
  await naukriWaitWhileBusy(() => {
    el = el.isConnected ? el : find();
    if (!el) return null;
    const r = el.getBoundingClientRect();
    const hit = document.elementFromPoint(r.left + r.width / 2, r.top + r.height / 2);
    // Our own sidebar never counts as covering (it sits beside the page).
    return !hit || hit === el || el.contains(hit) || hit.contains(el) || hit.closest?.(`#${PANEL_ID}`) ? el : null;
  }, { baseMs: 3000, maxMs: 8000, busy: () => false, everyMs: 200 });
  el = el?.isConnected ? el : find();
  return el && naukriActionable(el) ? { ok: true, value: el, problem: "" } : { ok: false, value: null, problem: "timeout" };
}

/**
 * React to a page problem during a run. Returns true when it took over (reload / pause / stop / skip).
 *   error   Naukri's error page: reload (up to 2 times for this URL), then skip the job / move on
 *   login   pause: log in to Naukri, then Resume
 *   blocked stop (captcha / unusual activity)
 *   expired skip the job
 */
function handleNaukriProblem(run, problem) {
  if (problem === "blocked") {
    pauseNaukriRun("Naukri is showing a security check (captcha / unusual activity). Please complete the verification in this tab, then press <strong>Resume</strong> to continue.");
    return true;
  }
  if (problem === "login") {
    pauseNaukriRun("Naukri logged you out. Log in to Naukri in this tab, open your search again and press <strong>Resume</strong>.");
    return true;
  }
  const job = run.queue?.[run.index];
  if (problem === "expired" && isNaukriJobPage() && job) {
    finishNaukriJob(run, job, "skipped", "This job is no longer available on Naukri.");
    return true;
  }
  if (problem === "error") {
    const tries = run.reloadUrl === location.href ? Number(run.reloadTries || 0) : 0;
    if (tries < 2) {
      run.reloadUrl = location.href;
      run.reloadTries = tries + 1;
      if (isNaukriJobPage()) run.phase = null; // nothing was clicked on an error page
      saveNaukriRun(run);
      addNaukriFeed(ICONS.alert, `Naukri showed an error page, reloading (${tries + 1}/2)…`);
      naukriLeaving = true;
      setTimeout(() => location.reload(), naukriTimeout(3000, 10000));
      return true;
    }
    if (isNaukriJobPage() && job) {
      finishNaukriJob(run, job, "failed", "Naukri kept showing an error page for this job.");
      return true;
    }
    addNaukriFeed(ICONS.alert, "Naukri kept showing an error page here, moving on.");
    advanceNaukriSearch(run);
    return true;
  }
  return false;
}

// ------------------------------------------------------------------ job cards
/**
 * Job cards on the page. Known wrappers first (search: .srp-jobtuple-wrapper, recommended:
 * article.jobTuple); otherwise the smallest element holding exactly one /job-listings- link.
 */
function findNaukriCards() {
  // Known wrappers first (search: .srp-jobtuple-wrapper, .cust-job-tuple, article.jobTuple, [data-job-id])
  const known = Array.from(document.querySelectorAll(
    ".srp-jobtuple-wrapper, .cust-job-tuple, article.jobTuple, [class*='jobTuple' i], [class*='job-tuple' i], [class*='sjw__tuple' i], [data-job-id]"
  ));
  if (known.length) return known.filter((el) => !known.some((other) => other !== el && other.contains(el)));
  const cards = new Set();
  for (const link of document.querySelectorAll("a.title, a[href*='/job-listings-']")) {
    let card = link;
    for (let node = link.parentElement; node && node !== document.body; node = node.parentElement) {
      const urls = new Set(Array.from(node.querySelectorAll("a[href*='/job-listings-']")).map((a) => a.href.split("?")[0]));
      if (urls.size > 1) break;
      card = node;
    }
    if (card !== link) cards.add(card);
  }
  return Array.from(cards);
}

function readNaukriCard(card) {
  const text = (selector) => naukriClean(card.querySelector(selector)?.textContent);
  const link = card.querySelector("a.title, a[href*='/job-listings-']");
  const url = link?.href || "";
  const jobId = card.getAttribute("data-job-id") || naukriJobIdFromUrl(url);
  // Applied cards carry an "Applied" label (a leaf element with just that text) or an *applied* class.
  const applied =
    Boolean(card.querySelector("[class*='applied' i]:not(.cp-naukri-flag)")) ||
    Array.from(card.querySelectorAll("span, div, p, i")).some((el) => el.children.length === 0 && /^applied$/i.test(naukriClean(el.textContent)));
  const cardSkills = Array.from(card.querySelectorAll(".tags-gt .tag-li, .tags .tag-li, [class*='tag-li'], [class*='tag-item'], .dot-gt .tag-li, .chip")).map((el) => naukriClean(el.textContent)).filter(Boolean);
  const snippet = text(".job-desc, [class*='job-desc'], [class*='job-description'], .ellipsis");
  return {
    jobId,
    url,
    type: naukriApplyType(jobId),
    redirectHost: naukriApplyTypes.get(jobId)?.redirectHost || "",
    title: naukriClean(link?.getAttribute("title") || link?.textContent),
    company: text(".comp-name, a[href*='-jobs-careers-'], [class*='comp-name'], [class*='companyName']"),
    experience: text(".exp-wrap, .expwdth, [class*='exp-wrap'], [title*='Yrs']"),
    location: text(".loc-wrap, .locWdth, [class*='loc-wrap']"),
    posted: text(".job-post-day, [class*='job-post-day']"),
    skills: cardSkills,
    snippet,
    applied,
  };
}

function readNaukriPageJobs() {
  const seen = new Set();
  const jobs = [];
  for (const card of findNaukriCards()) {
    const job = readNaukriCard(card);
    const key = job.jobId || job.url.split("?")[0] || job.title;
    if (!key || seen.has(key)) continue;
    seen.add(key);
    jobs.push(job);
  }
  return jobs;
}

// ------------------------------------------------------------------ apply type + card banners
/** "easy" | "easy-questions" | "company" | "unknown" (no search data for this job yet). */
function naukriApplyType(jobId) {
  const info = naukriApplyTypes.get(String(jobId || ""));
  if (!info) return "unknown";
  if (info.companyApply) return "company";
  return info.questions ? "easy-questions" : "easy";
}

// Line icons for the card banners (Lucide style, like the site's icons), drawn in the banner's colour.
const NAUKRI_FLAG_ICONS = {
  bolt: '<path d="M13 2 3 14h9l-1 8 10-12h-9l1-8z"/>',
  chat: '<path d="M21 15a2 2 0 0 1-2 2H7l-4 4V5a2 2 0 0 1 2-2h14a2 2 0 0 1 2 2z"/><path d="M8 9h8M8 13h5"/>',
  external: '<path d="M15 3h6v6"/><path d="M10 14 21 3"/><path d="M18 13v6a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2V8a2 2 0 0 1 2-2h6"/>',
  check: '<circle cx="12" cy="12" r="10"/><path d="m8 12 3 3 5-6"/>',
  skip: '<circle cx="12" cy="12" r="10"/><path d="m10 8 4 4-4 4"/>',
  alert: '<circle cx="12" cy="12" r="10"/><path d="M12 8v4M12 16h.01"/>',
};
const naukriFlagIcon = (name, color) =>
  `<svg width="15" height="15" viewBox="0 0 24 24" fill="none" stroke="${color}" stroke-width="2.2" stroke-linecap="round" stroke-linejoin="round" style="flex:none" aria-hidden="true">${NAUKRI_FLAG_ICONS[name]}</svg>`;

// Card banners in the AutoApply CV colours: brand purple (#6047f5, as on the site and the sidebar) for
// what the run will apply to, emerald for applied, grey for what it skips.
const NAUKRI_FLAG_STYLES = {
  easy: { text: "Easy Apply", sub: "AutoApply CV can apply", color: "#4f38e0", bg: "#f4f2ff", border: "#d4ccff", icon: "bolt", iconColor: "#6047f5" },
  "easy-questions": { text: "Easy Apply · recruiter questions", sub: "answered from your answer bank", color: "#4f38e0", bg: "#f4f2ff", border: "#d4ccff", icon: "chat", iconColor: "#6047f5" },
  company: { text: "Company site · Held", sub: "Open Company tab to apply manually", color: "#1d4ed8", bg: "#eff6ff", border: "#bfdbfe", icon: "external", iconColor: "#2563eb" },
  applied: { text: "Already applied", sub: "", color: "#047857", bg: "#ecfdf5", border: "#a7f3d0", icon: "check", iconColor: "#10b981" },
  "applied-run": { text: "Applied by AutoApply CV", sub: "", color: "#047857", bg: "#ecfdf5", border: "#a7f3d0", icon: "check", iconColor: "#10b981" },
  // This run's result for the job, with its reason ("Needs 6+ years (you have 4)").
  "skipped-run": { text: "AutoApply · Skipped", sub: "", color: "#111827", bg: "#f9fafb", border: "#e5e7eb", icon: "skip", iconColor: "#9ca3af" },
  "failed-run": { text: "AutoApply · Failed", sub: "", color: "#111827", bg: "#fef2f2", border: "#fecaca", icon: "alert", iconColor: "#ef4444" },
};

/** Put a banner at the top of every job card whose apply type or run result is known. Safe to call repeatedly. */
function flagNaukriCards() {
  const results = new Map((loadNaukriRun()?.results || []).map((r) => [r.jobId, r]));
  for (const card of findNaukriCards()) {
    const job = readNaukriCard(card);
    const result = results.get(job.jobId);
    const runKind = result ? { applied: "applied-run", skipped: "skipped-run", failed: "failed-run" }[result.outcome] : "";
    const baseKind = runKind || (job.applied ? "applied" : job.type);
    const detail = runKind && runKind !== "applied-run" ? String(result.detail || "").replace(/\.$/, "") : "";
    const kind = detail ? `${baseKind}:${detail}` : baseKind;
    const style = NAUKRI_FLAG_STYLES[baseKind] && (detail ? { ...NAUKRI_FLAG_STYLES[baseKind], sub: detail } : NAUKRI_FLAG_STYLES[baseKind]);
    const existing = card.querySelector(":scope > .cp-naukri-flag");
    if (!style) {
      existing?.remove();
      continue;
    }
    if (existing?.dataset.kind === kind) continue;
    existing?.remove();
    const host = kind === "company" ? job.redirectHost : "";
    const flag = document.createElement("div");
    flag.className = "cp-naukri-flag";
    flag.dataset.kind = kind;
    flag.style.cssText = `display:flex;align-items:center;gap:8px;flex-wrap:wrap;margin:0 0 8px;padding:5px 10px;border-radius:8px;border:1px solid ${style.border};background:${style.bg};color:${style.color};font:600 12px/1.4 system-ui,-apple-system,Segoe UI,sans-serif`;
    flag.innerHTML = `${naukriFlagIcon(style.icon, style.iconColor)}<span>${naukriEscape(style.text)}</span>${style.sub || host ? `<span style="font-weight:400;color:#374151">${naukriEscape([host, style.sub].filter(Boolean).join(" · "))}</span>` : ""}`;
    card.prepend(flag);
  }
}

/** Scroll a job's card into view and ring it: "next" (purple), "applied" (green), "done" (grey). */
function spotlightNaukriCard(jobId, kind, label) {
  const card = findNaukriCards().find((c) => readNaukriCard(c).jobId === jobId);
  if (!card) return null;
  const colors = { next: "#6047f5", applied: "#10b981", done: "#9ca3af" };
  card.scrollIntoView({ behavior: "smooth", block: "center" });
  card.style.transition = "box-shadow .4s ease";
  card.style.boxShadow = `0 0 0 3px ${colors[kind]}, 0 8px 24px rgba(0,0,0,.12)`;
  card.style.borderRadius = card.style.borderRadius || "12px";
  card.querySelector(":scope > .cp-naukri-spot")?.remove();
  if (label) {
    const tag = document.createElement("div");
    tag.className = "cp-naukri-spot";
    tag.style.cssText = `display:inline-block;margin:0 0 6px;padding:3px 10px;border-radius:999px;background:${colors[kind]};color:#fff;font:700 12px/1.5 system-ui,-apple-system,Segoe UI,sans-serif`;
    tag.textContent = label;
    card.prepend(tag);
  }
  return card;
}

function clearNaukriSpotlight(card) {
  if (!card) return;
  card.style.boxShadow = "";
  card.querySelector(":scope > .cp-naukri-spot")?.remove();
}

window.addEventListener("message", (event) => {
  if (event.source !== window) return;
  if (event.data?.source === "cp-naukri-search" && Array.isArray(event.data.jobs)) {
    for (const job of event.data.jobs) {
      if (job?.jobId) naukriApplyTypes.set(String(job.jobId), job);
    }
    if (naukriPanel) flagNaukriCards();
  } else if (event.data?.source === "cp-naukri-apply") {
    naukriLastApplyMessage = { ...event.data, at: Date.now() };
    if (event.data.dailyApplied != null) syncNaukriAppliedToday(event.data.dailyApplied);
    // Naukri's own words about this job (e.g. why it refused it), kept for the result after its page change.
    const run = loadNaukriRun();
    const job = run?.queue?.[run.index];
    const mine = job && (event.data.jobs || []).find((j) => j.jobId === job.jobId);
    const said = naukriClean(mine?.message || event.data.message || "");
    if (run && job && said) {
      run.naukriSaid = { jobId: job.jobId, text: said.slice(0, 200), status: mine?.status ?? event.data.httpStatus };
      saveNaukriRun(run);
    }
  }
});
// Ask search-data-main.js for the responses it saw before this script loaded.
window.postMessage({ source: "cp-naukri-request" }, location.origin);

// ------------------------------------------------------------------ activity feed (kept in the run)
function addNaukriFeed(icon, html) {
  const run = loadNaukriRun() || { feed: [] };
  run.feed = [...(run.feed || []), { icon, html, time: naukriTime() }].slice(-80);
  run.progressAt = Date.now(); // every logged step counts as progress (stuck watchdog)
  saveNaukriRun(run);
  renderNaukriPanel();
}

// ------------------------------------------------------------------ Hires (same billing as LinkedIn)
// Each Naukri-confirmed application is reported to the portal as APPLIED (reasonCode SUBMITTED), which
// uses one free daily application, then one Hire, once per job (app/api/extension/import). Skipped and
// failed jobs are reported too (tracker) but cost nothing.
const NAUKRI_OUT_OF_HIRES_HTML = "";
const NAUKRI_QUOTA_KEY = "cpNaukriQuota";
let naukriQuota = naukriRead(sessionStorage, NAUKRI_QUOTA_KEY, null);

/**
 * Take a balance (setAt = when the background got it). After a confirmed apply the sidebar has already
 * deducted it, so a HIGHER balance is only believed when it is real portal data (not the background's own
 * estimate, marked _extEstimatedAt) fetched after that apply: a stale figure can't undo a charge, while
 * Hires bought mid-run still show up once the portal reports them.
 */
function setNaukriQuota(data, setAt = Date.now()) {
  if (!data) return;
  const lastApplied = Number(loadNaukriRun()?.lastAppliedAt || 0);
  if (lastApplied && naukriQuota && !data.unlimited && Number(data.spendable) > Number(naukriQuota.spendable)) {
    const freshFromPortal = Number(setAt) > lastApplied && !data._extEstimatedAt;
    if (!freshFromPortal) return;
  }
  naukriQuota = data;
  naukriWrite(sessionStorage, NAUKRI_QUOTA_KEY, data);
}

function naukriMessage(message, timeoutMs = 8000) {
  return new Promise((resolve) => {
    const timer = setTimeout(() => resolve(null), timeoutMs);
    try {
      chrome.runtime.sendMessage(message, (response) => {
        void chrome.runtime.lastError;
        clearTimeout(timer);
        resolve(response || null);
      });
    } catch {
      clearTimeout(timer);
      resolve(null);
    }
  });
}

/**
 * Free applications or Hires left? Uses the balance the extension already has (the background answers
 * { ts, data, stale }) and refreshes it from the portal in the background; it only waits for that refresh
 * (up to 6 s) when there is no balance yet. Unknown balance (portal not reachable) does not block.
 */
async function naukriHasHires() {
  return true;
}

/** Unlimited (REA Pro) balance for Naukri. */
function naukriHiresLabel() {
  return "Unlimited (REA Pro)";
}

/**
 * Keep the pill live: the background updates its balance as soon as an application is reported and
 * again when the portal confirms the charge, so re-read it every 10 s and ask the portal every 2 min.
 */
let naukriQuotaReadAt = 0;
let naukriQuotaRefreshAt = 0;
function pollNaukriQuota() {
  const now = Date.now();
  const justApplied = now - Number(loadNaukriRun()?.lastAppliedAt || 0) < 30000;
  if (now - naukriQuotaReadAt < (justApplied ? 2000 : 10000)) return;
  naukriQuotaReadAt = now;
  const refresh = now - naukriQuotaRefreshAt > 120000;
  if (refresh) naukriQuotaRefreshAt = now;
  void naukriMessage({ type: "CP_GET_PORTAL_QUOTA", refresh }, refresh ? 30000 : 3000).then((r) => {
    if (r?.portalQuota?.data) {
      setNaukriQuota(r.portalQuota.data, r.portalQuota.ts);
      renderNaukriPanel();
    }
  });
}

/** Send a result to the portal (Applications tracker; APPLIED is what gets charged). */
function reportNaukriOutcome(job, outcome, detail) {
  const isCompany = outcome === "external" || outcome === "company";
  const outcomeType = { applied: "APPLIED", failed: "FAILED", external: "EXTERNAL", company: "EXTERNAL" }[outcome] || "SKIPPED";
  const jobUrl = String(job.url || "").split("?")[0] || (job.jobId ? `https://www.naukri.com/job-listings-${job.jobId}` : "");
  void naukriMessage({
    type: "CP_RECORD_OUTCOME",
    outcomeType,
    data: {
      provider: "naukri",
      jobId: job.jobId,
      externalJobId: job.jobId,
      jobUrl,
      pageUrl: jobUrl,
      title: job.title || "",
      company: job.company || "",
      reasonCode: outcome === "applied" ? "SUBMITTED" : outcome === "failed" ? "FAILED" : isCompany ? "HELD_COMPANY_SITE" : "SKIPPED",
      reason: String(detail || "").slice(0, 200),
    },
  }).then(() => {
    // The background already lowered its balance for this application: show it now.
    if (outcome === "applied") {
      naukriQuotaReadAt = 0;
      pollNaukriQuota();
    }
  });
  // Show the charge at once (same rule as the portal: a free application first, then a Hire); the
  // background's figure replaces this within seconds.
  if (outcome === "applied" && naukriQuota && !naukriQuota.unlimited) {
    const q = { ...naukriQuota };
    if (Number(q.freeRemaining) > 0) q.freeRemaining = Number(q.freeRemaining) - 1;
    else if (Number(q.hireBalance) > 0) q.hireBalance = Number(q.hireBalance) - 1;
    if (Number.isFinite(Number(q.spendable))) q.spendable = Math.max(0, Number(q.spendable) - 1);
    setNaukriQuota(q);
    renderNaukriPanel();
  }
}

// ------------------------------------------------------------------ dashboard filters (synced to the extension)
// The dashboard syncs the user's job preferences to the extension (src/lib/sync-profile.ts -> cpSettings):
// searchTerms (target job titles), skills + oneWordKeywords + twoWordsKeywords (tech they want), badWords
// (exclude words), blacklistedCompanies, currentExperience, searchLocation. Same settings LinkedIn uses.
let naukriUserSettings = null;
let naukriProfileScraped = false;

async function scrapeAndSyncNaukriProfile() {
  if (naukriProfileScraped) return;
  naukriProfileScraped = true;

  try {
    const profile = {};

    // 1. Check window/session/localStorage
    try {
      const keys = ["userData", "user", "userInfo", "profile", "naukriUser", "candidateProfile"];
      for (const k of keys) {
        const item = sessionStorage.getItem(k) || localStorage.getItem(k);
        if (item) {
          try {
            const data = JSON.parse(item);
            if (data && typeof data === "object") {
              if (data.name || data.fullName) profile.fullName = data.name || data.fullName;
              if (data.email) profile.contactEmail = data.email;
              if (data.mobile || data.phone) profile.phoneNumber = data.mobile || data.phone;
              if (data.city || data.location) profile.currentCity = data.city || data.location;
              if (data.totalExp || data.experience) {
                profile.yearsOfExperienceAnswer = String(data.totalExp || data.experience);
                profile.currentExperience = Number(data.totalExp || data.experience);
              }
            }
          } catch {}
        }
      }
    } catch {}

    // 2. Fetch Naukri internal profile service
    try {
      const res = await fetch("https://www.naukri.com/ni/service/profile/v1/profile", {
        headers: { "clientid": "d3skt0p", "appid": "109" },
        credentials: "include"
      });
      if (res.ok) {
        const json = await res.json();
        const d = json?.data || json;
        if (d) {
          const pd = d.personalDetails || {};
          const ed = d.experienceDetails || {};
          const sd = d.salaryDetails || {};
          if (pd.name) profile.fullName = pd.name;
          if (pd.mobile) profile.phoneNumber = pd.mobile;
          if (pd.email) profile.contactEmail = pd.email;
          if (pd.currentLocation) profile.currentCity = pd.currentLocation;
          if (ed.totalExp != null) {
            profile.currentExperience = Number(ed.totalExp);
            profile.yearsOfExperienceAnswer = String(ed.totalExp);
          }
          if (sd.annualSalary) {
            profile.currentCtc = String(sd.annualSalary);
            profile.desiredSalary = String(Math.round(Number(sd.annualSalary) * 1.3));
          }
          if (ed.currentRole || ed.designation || d.designation) {
            profile.designation = ed.currentRole || ed.designation || d.designation;
            profile.jobTitles = [profile.designation];
            profile.searchTerms = [profile.designation];
          }
          if (d.noticePeriod) profile.noticePeriodDays = String(d.noticePeriod);
          if (Array.isArray(d.keySkills)) {
            profile.skills = d.keySkills.map((s) => (typeof s === "string" ? s : s.text || s.skill || "")).filter(Boolean);
          }
        }
      }
    } catch {}

    // 3. Fallback: Parse visible DOM elements (header drawer, profile elements)
    if (!profile.fullName) {
      const nameEl = document.querySelector(".nI-gNb-header__user-name, .user-name, .info__user-name, [class*='userName'], [class*='user-name'], [class*='profile-name']");
      if (nameEl && nameEl.textContent) profile.fullName = nameEl.textContent.trim();
    }
    if (!profile.designation) {
      const desigEl = document.querySelector(".info__user-designation, [class*='designation'], [class*='job-title']");
      if (desigEl && desigEl.textContent) {
        profile.designation = desigEl.textContent.trim();
        profile.jobTitles = [profile.designation];
        profile.searchTerms = [profile.designation];
      }
    }
    if (!profile.skills || !profile.skills.length) {
      const skillEls = Array.from(document.querySelectorAll("[class*='chip'], [class*='skill'], .key-skills a, .widgetHead .chip")).map((e) => naukriClean(e.textContent)).filter(Boolean);
      if (skillEls.length) profile.skills = skillEls;
    }
    if (!profile.yearsOfExperienceAnswer) {
      const expEl = document.querySelector(".info__user-experience, [class*='user-exp'], [class*='experience'], [class*='exp-text']");
      if (expEl && expEl.textContent) {
        const m = expEl.textContent.match(/(\d+)\s*(?:years?|y)/i);
        if (m) {
          profile.yearsOfExperienceAnswer = m[1];
          profile.currentExperience = Number(m[1]);
        }
      }
    }
    if (!profile.currentCity) {
      const cityEl = document.querySelector(".info__user-location, [class*='user-city'], [class*='location']");
      if (cityEl && cityEl.textContent) profile.currentCity = cityEl.textContent.trim();
    }
    if (!profile.currentCtc) {
      const salEl = document.querySelector(".info__user-salary, [class*='user-salary'], [class*='ctc']");
      if (salEl && salEl.textContent) {
        const m = salEl.textContent.replace(/[^0-9]/g, "");
        if (m) profile.currentCtc = m;
      }
    }

    // Sync to background and local settings
    if (Object.keys(profile).length > 0) {
      chrome.runtime.sendMessage({
        type: "CP_SYNC_PLATFORM_PROFILE",
        platform: "naukri",
        profile
      }, () => void chrome.runtime.lastError);
      if (naukriUserSettings) {
        naukriUserSettings = { ...naukriUserSettings, ...profile };
      }
    }
  } catch {}
}

function loadNaukriUserSettings() {
  void scrapeAndSyncNaukriProfile();
  return new Promise((resolve) => {
    const timer = setTimeout(() => resolve(naukriUserSettings || {}), 5000);
    try {
      chrome.runtime.sendMessage({ type: "CP_GET_BOOTSTRAP" }, (response) => {
        void chrome.runtime.lastError;
        clearTimeout(timer);
        if (response?.settings) naukriUserSettings = response.settings;
        resolve(naukriUserSettings || {});
      });
    } catch {
      clearTimeout(timer);
      resolve(naukriUserSettings || {});
    }
  });
}

const naukriList = (value) =>
  (Array.isArray(value) ? value : String(value || "").split(/[,\n]/))
    .map((item) => String(item || "").trim())
    .filter(Boolean);

/** Words for whole-word matching; keeps tech characters (c++, c#, node.js -> "node js"). */
const naukriWords = (value) => ` ${String(value || "").replace(/([a-z])([A-Z])/g, "$1 $2").toLowerCase().replace(/[^a-z0-9+#]+/g, " ").trim()} `;
// Both sides lowercased first: "JavaScript" in a job must match the skill "javascript" (not split to "java script").
const naukriHasWord = (text, word) => {
  const w = naukriWords(String(word || "").toLowerCase()).trim();
  return Boolean(w) && naukriWords(String(text || "").toLowerCase()).includes(` ${w} `);
};

/** The user's tech: skills + 1-word + 2-word keywords from settings or profile. */
function naukriWantedTech(settings) {
  const fromSettings = [
    ...naukriList(settings?.skills),
    ...naukriList(settings?.oneWordKeywords),
    ...naukriList(settings?.twoWordsKeywords),
  ];
  const fromProfile = Array.isArray(naukriUserSettings?.skills) ? naukriUserSettings.skills : [];
  const combined = [...fromSettings, ...fromProfile];
  return [...new Set(combined.map((w) => String(w || "").trim().toLowerCase()).filter(Boolean))];
}

function naukriTargetRoles(settings) {
  const fromSettings = [
    ...naukriList(settings?.searchTerms),
    ...naukriList(settings?.jobTitles),
  ];
  const fromCurrent = naukriCurrentTerm();
  const fromProfile = naukriUserSettings?.profile?.jobTitle || naukriUserSettings?.jobTitle || "";
  const combined = [...fromSettings, fromCurrent, fromProfile];
  return [...new Set(combined.map((w) => String(w || "").trim().toLowerCase()).filter(Boolean))];
}

const NAUKRI_IRRELEVANT_ROLES = [
  "sales", "telecaller", "tele sales", "telemarketing", "bpo", "call center", "customer support",
  "customer care", "accountant", "audit", "tally", "finance executive", "civil engineer",
  "site engineer", "mechanical engineer", "electrician", "plumber", "receptionist", "front desk",
  "office assistant", "back office", "data entry", "nursing", "nurse", "medical officer",
  "pharmacist", "delivery boy", "driver", "security guard", "store keeper", "cook", "chef"
];

function extractNaukriExpRange(text) {
  const t = String(text || "").toLowerCase().replace(/,/g, "").trim();
  const range = t.match(/(\d+(?:\.\d+)?)\s*(?:-|to|–)\s*(\d+(?:\.\d+)?)/i);
  if (range) return { min: Number(range[1]), max: Number(range[2]) };
  const plus = t.match(/(\d+(?:\.\d+)?)\s*\+/i);
  if (plus) return { min: Number(plus[1]), max: Infinity };
  const single = t.match(/(\d+(?:\.\d+)?)\s*(?:years?|yrs?)/i);
  if (single) return { min: Number(single[1]), max: Number(single[1]) };
  return null;
}

/** Why a job doesn't fit the user's dashboard filters ("" = it fits). Also sets job.matched. */
function naukriFilterReason(job, settings) {
  const info = naukriApplyTypes.get(job.jobId) || {};
  const title = info.title || job.title || "";
  const company = info.company || job.company || "";
  const blacklisted = naukriList(settings?.blacklistedCompanies).find((name) => company && naukriWords(company).includes(naukriWords(name)));
  if (blacklisted) return `Company on your blacklist (${blacklisted})`;
  const bad = naukriList(settings?.badWords).find((word) => naukriHasWord(title, word));
  if (bad) return `"${bad}" is in the title (your exclude keywords)`;

  const candidateYears = typeof parseCandidateExperience === "function"
    ? parseCandidateExperience(settings)
    : (parseFloat(String(settings?.yearsOfExperienceAnswer || "").replace(/[^0-9.]/g, "")) || Number(settings?.currentExperience) || 3);

  // Experience requirement: from card DOM (job.experience), search API info, or unified matcher
  const cardExp = extractNaukriExpRange(job.experience);
  const minExp = cardExp?.min ?? (info.minExp != null ? Number(info.minExp) : null);
  const maxExp = cardExp?.max ?? (info.maxExp != null ? Number(info.maxExp) : null);

  if (typeof evaluateExperienceMatch === "function") {
    const unifiedExp = cardExp || (minExp != null ? { min: minExp, max: maxExp ?? minExp + 3 } : null);
    const expEval = evaluateExperienceMatch(candidateYears, unifiedExp, title, settings);
    if (!expEval.match) return expEval.reason;
  } else if (Number.isFinite(candidateYears) && candidateYears >= 0) {
    if (minExp != null && minExp > candidateYears + 0.8) {
      return `Needs ${minExp}+ years experience (you have ${candidateYears})`;
    }
    if (maxExp != null && maxExp < candidateYears - 2) {
      return `For ${minExp}-${maxExp} years (you have ${candidateYears})`;
    }
    if (candidateYears < 3 && /\b(senior|sr\.?|lead|principal|architect|manager|director|head|staff)\b/i.test(title)) {
      return `Senior role ("${title}"), you have ${candidateYears} years experience`;
    }
    if (candidateYears >= 3.5 && /\b(intern|internship|fresher|trainee)\b/i.test(title)) {
      return `Fresher / intern role ("${title}"), you have ${candidateYears} years experience`;
    }
  }

  const tech = naukriWantedTech(settings);
  const targetRoles = naukriTargetRoles(settings);
  const isStrictMatch = settings?.matchResumeOnly !== false;

  // 1. Irrelevant Role Exclusion: if candidate is looking for tech/dev roles, reject completely unrelated job categories
  const candidateIsTech = tech.length > 0 || targetRoles.some((r) => /developer|engineer|software|programmer|frontend|backend|full stack|web|analyst|qa|test|ui|ux|data|cloud|devops/i.test(r));
  if (candidateIsTech) {
    const irrelevantHit = NAUKRI_IRRELEVANT_ROLES.find((irr) => naukriHasWord(title, irr) && !targetRoles.some((r) => naukriHasWord(r, irr)));
    if (irrelevantHit) {
      return `Irrelevant job role ("${irrelevantHit}") does not match your resume profile`;
    }
  }

  // 2. Aggregate all available job text (title, card tags, search API skills, job snippet)
  const cardSkills = Array.isArray(job.skills) ? job.skills.join(" ") : "";
  const apiSkills = info.skills || "";
  const snippet = `${job.snippet || ""} ${info.snippet || ""}`;
  const haystack = `${title} ${cardSkills} ${apiSkills} ${snippet}`.toLowerCase();

  // Conflicting Domain Rejection on Naukri
  const NAUKRI_CONFLICTING_DOMAINS = [
    { name: "PHP / WordPress", regex: /\b(php|laravel|wordpress|woocommerce|drupal|joomla|magento|codeigniter|symfony)\b/i },
    { name: "Java / Spring Boot", regex: /\b(java\s+(?:developer|engineer|fullstack|backend)|spring\s*boot|hibernate|j2ee|core\s+java)\b/i },
    { name: "C# / .NET", regex: /\b(c#|\.net|dotnet|asp\.net|aspnet)\b/i },
    { name: "C / C++", regex: /\b(c\+\+|embedded\s+c|microcontroller)\b/i },
    { name: "Salesforce / SAP", regex: /\b(salesforce|apex|sap\s+abap|abap|servicenow)\b/i },
    { name: "Native Mobile", regex: /\b(swift|swiftui|kotlin|flutter|dart|objective-c|android\s+studio)\b/i },
    { name: "QA / Testing Only", regex: /\b(manual\s+tester|qa\s+tester|automation\s+tester|selenium|appium|sdet)\b/i }
  ];
  const hasNaukriCoreStack = /\b(react|react\.js|reactjs|next\.js|nextjs|node|node\.js|nodejs|typescript|javascript|full\s*stack|fullstack|mern|frontend|express|graphql|postgresql|mongodb)\b/i.test(haystack);
  for (const c of NAUKRI_CONFLICTING_DOMAINS) {
    if (c.regex.test(haystack) && !hasNaukriCoreStack) {
      return `Job requires ${c.name}, which is outside your resume tech stack`;
    }
  }

  // Find matching skills
  const matched = tech.filter((word) => naukriHasWord(haystack, word));
  job.matched = matched.slice(0, 5);

  // Check target role match
  const matchesRole = targetRoles.length > 0 && targetRoles.some((role) => {
    if (!role) return false;
    if (naukriHasWord(title, role)) return true;
    const roleWords = role.split(/\s+/).filter((w) => w.length >= 3 && !/developer|engineer|executive|lead|senior|junior|specialist/i.test(w));
    return roleWords.length > 0 && roleWords.some((w) => naukriHasWord(title, w));
  });

  // 3. Strict Skill Matching: Job must match at least one of candidate's skills
  const GENERIC_UTILITIES = new Set([
    "git", "github", "gitlab", "html", "html5", "css", "css3", "sql", "agile", "scrum",
    "jira", "postman", "rest", "rest apis", "rest api", "api testing", "testing",
    "performance optimization", "web accessibility"
  ]);
  const coreTech = tech.filter((s) => !GENERIC_UTILITIES.has(s.toLowerCase().trim()));
  const techToCheck = coreTech.length > 0 ? coreTech : tech;

  if (techToCheck.length > 0) {
    const hasCoreMatch = techToCheck.some((word) => naukriHasWord(haystack, word));
    if (!hasCoreMatch && !hasNaukriCoreStack) {
      return `Job does not match any of your core skills (${techToCheck.slice(0, 5).join(", ")})`;
    }
  } else if (isStrictMatch && targetRoles.length > 0) {
    if (!matchesRole) {
      return "Job does not match your target roles";
    }
  }

  return "";
}

// Naukri's filter parameters (seen on a real filtered search):
//   /full-stack-developer-jobs-in-palampur?experience=4&wfhType=0&ctcFilter=6to10&ctcFilter=3to6&jobAge=15
// City goes in the path; wfhType 0 = office, 2 = remote, 3 = hybrid; ctcFilter = salary range in lakhs;
// jobAge = posted within N days. The dashboard's "Open Naukri Jobs" button builds the same URL (Jobs.tsx).
const NAUKRI_CTC_RANGES = [[0, 3], [3, 6], [6, 10], [10, 15], [15, 25], [25, 50], [50, 75], [75, 100]];
const NAUKRI_WFH_TYPES = { onsite: "0", "on-site": "0", office: "0", remote: "2", hybrid: "3" };
const NAUKRI_JOB_AGE = { "past 24 hours": "1", "past week": "7", "past month": "30" };

/** A salary preference in lakhs: "6", "6 LPA" or rupees per year ("600000"). */
function naukriLakhs(value) {
  const amount = Number.parseFloat(String(value ?? "").replace(/[^0-9.]/g, ""));
  if (!Number.isFinite(amount) || amount <= 0) return null;
  return amount >= 1000 ? amount / 100000 : amount;
}

/** Naukri's own filtered search URL for a job title, from the dashboard filters. */
function naukriSearchUrl(term, settings, page = 1) {
  const query = String(term || "").trim().toLowerCase().replace(/\s+/g, " ");
  const slug = query.replace(/[^a-z0-9]+/g, "-").replace(/^-+|-+$/g, "");
  const workModes = naukriList(settings?.onSite).map((mode) => mode.toLowerCase());
  const city = String(settings?.searchLocation || naukriList(settings?.filterLocations)[0] || "").trim().toLowerCase();
  const citySlug = city && !workModes.includes("remote") && !/remote|anywhere|india/.test(city) ? city.replace(/[^a-z0-9]+/g, "-").replace(/^-+|-+$/g, "") : "";
  const params = new URLSearchParams({ k: query });
  const years = Number(settings?.currentExperience);
  if (Number.isFinite(years) && years >= 0) params.set("experience", String(years));
  for (const type of new Set(workModes.map((mode) => NAUKRI_WFH_TYPES[mode]).filter(Boolean))) params.append("wfhType", type);
  const low = naukriLakhs(settings?.salaryMin);
  const high = naukriLakhs(settings?.salaryMax);
  if (low !== null || high !== null) {
    for (const [from, to] of NAUKRI_CTC_RANGES) {
      if ((low === null || to > low) && (high === null || from < high)) params.append("ctcFilter", `${from}to${to}`);
    }
  }
  const jobAge = NAUKRI_JOB_AGE[String(settings?.datePosted || "").trim().toLowerCase()];
  if (jobAge) params.set("jobAge", jobAge);
  params.set("nignbevent_src", "jobsearchDeskGNB");
  return `https://www.naukri.com/${slug}-jobs${citySlug ? `-in-${citySlug}` : ""}${page > 1 ? `-${page}` : ""}?${params.toString()}`;
}

/** Same search, next results page (/x-jobs -> /x-jobs-2 -> /x-jobs-3), or "" when there are no pages. */
function naukriNextPageUrl(url) {
  try {
    const u = new URL(url);
    const match = u.pathname.match(/^(.*-jobs(?:-in-[a-z0-9-]+)?)(?:-(\d+))?\/?$/i);
    if (!match) return "";
    u.pathname = `${match[1]}-${Number(match[2] || 1) + 1}`;
    return u.toString();
  } catch {
    return "";
  }
}

/** The search term of the current results page (?k=..., else from the path). */
function naukriCurrentTerm() {
  const k = new URLSearchParams(location.search).get("k");
  if (k) return k.trim().toLowerCase();
  const match = location.pathname.match(/^\/(.+?)-jobs/i);
  return match ? match[1].replace(/-/g, " ") : "";
}

function naukriFiltersSummary(settings) {
  const titles = naukriList(settings?.searchTerms);
  const tech = naukriWantedTech(settings);
  const exclude = naukriList(settings?.badWords);
  const years = Number(settings?.currentExperience);
  return [
    titles.length ? `${titles.length} job title${titles.length === 1 ? "" : "s"}` : "no job titles",
    tech.length ? `${tech.length} skills` : "any skills",
    exclude.length ? `${exclude.length} exclude words` : "",
    Number.isFinite(years) && years >= 0 ? `${years} yrs exp` : "",
  ]
    .filter(Boolean)
    .join(" · ");
}

// ------------------------------------------------------------------ run: start / pause / stop
async function startNaukriRun() {
  const existing = loadNaukriRun();
  if (existing?.status === "paused") return resumeNaukriRun();
  if (existing?.status === "running") return;
  if (!isNaukriJobsListPage()) return;
  if (!(await naukriHasHires())) {
    addNaukriFeed(ICONS.alert, NAUKRI_OUT_OF_HIRES_HTML);
    return;
  }
  const settings = await loadNaukriUserSettings();
  const candidateYears = Number(settings?.yearsOfExperienceAnswer) || (Number(settings?.currentExperience) >= 0 ? Number(settings.currentExperience) : (Number(naukriUserSettings?.yearsOfExperienceAnswer) || (Number(naukriUserSettings?.currentExperience) >= 0 ? Number(naukriUserSettings.currentExperience) : 3)));

  // Auto-apply experience filter in URL if on a list page and missing experience parameter
  if (isNaukriJobsListPage() && Number.isFinite(candidateYears) && candidateYears >= 0) {
    try {
      const u = new URL(location.href);
      if (!u.searchParams.has("experience")) {
        u.searchParams.set("experience", String(candidateYears));
        addNaukriFeed(ICONS.target, `Auto-applying your experience filter: <strong>${candidateYears} years</strong>...`);
        location.replace(u.toString());
        return;
      }
    } catch {}
  }

  // This page's search first, then every target job title from the dashboard.
  const terms = [...new Set([naukriCurrentTerm(), ...naukriList(settings.searchTerms).map((t) => t.toLowerCase())].filter(Boolean))];

  const run = {
    status: "running",
    returnUrl: location.href,
    queue: [],
    index: 0,
    needsQueue: true,
    plan: { terms, termIndex: 0, pagesDone: 0 },
    nextAt: Date.now(),
    results: [],
    feed: (existing?.feed || []).slice(-40),
    startedAt: Date.now(),
    progressAt: Date.now(),
    hiddenAt: null,
    companyHeld: Array.isArray(existing?.companyHeld) ? existing.companyHeld : [],
  };
  saveNaukriRun(run);
  addNaukriFeed(
    ICONS.play,
    `Run started with your dashboard filters: ${naukriEscape(naukriFiltersSummary(settings))}. Searching: ${terms.map((t) => `<strong>${naukriEscape(t)}</strong>`).join(", ") || "this page"}.`
  );
  naukriTab = "feed";
  renderNaukriPanel();
}

/** On a results page: queue the Easy Apply jobs that fit the user's filters. */
async function queueNaukriPage(run) {
  const settings = await loadNaukriUserSettings();
  // Cards and their apply types (Naukri's search answer) arrive after the page loads, later on a slow
  // connection. The page only counts as empty when Naukri itself says there are no jobs.
  setNaukriStatus("Loading jobs…");
  const ready = await naukriWhenReady(() => {
    if (NAUKRI_NO_RESULTS_TEXT.test(document.body?.innerText || "") && !findNaukriCards().length) return "no-results";
    const jobs = readNaukriPageJobs();
    return jobs.length ? "jobs" : null;
  }, { baseMs: 6000, maxMs: 25000, expectedMs: 2000 });
  if (!ready.ok && ready.problem !== "timeout" && handleNaukriProblem(run, ready.problem)) return;
  if (!ready.ok && !findNaukriCards().length) {
    // Neither jobs nor Naukri's "no jobs" message: reload this page once before treating it as empty.
    if (run.emptyReloadUrl !== location.href) {
      run.emptyReloadUrl = location.href;
      saveNaukriRun(run);
      addNaukriFeed(ICONS.alert, "The results didn't load, reloading the page once…");
      naukriLeaving = true;
      location.reload();
      return;
    }
  }
  naukriJobs = readNaukriPageJobs();

  const done = new Set(run.results.map((r) => r.jobId));
  const queue = [];
  let company = 0;
  let filtered = 0;
  for (const job of naukriJobs) {
    if (!job.jobId || done.has(job.jobId) || queue.some((q) => q.jobId === job.jobId) || job.applied) continue;
    if (job.type === "company") {
      company += 1;
      holdNaukriCompanyJob(run, job);
      continue;
    }
    const reason = naukriFilterReason(job, settings);
    if (reason) {
      filtered += 1;
      run.results.push({ jobId: job.jobId, url: job.url, title: job.title, company: job.company, outcome: "skipped", detail: reason, ts: naukriTime() });
      reportNaukriOutcome(job, "skipped", reason);
      continue;
    }
    queue.push({ jobId: job.jobId, url: job.url, title: job.title, company: job.company, type: job.type, matched: job.matched || [] });
  }
  run.queue = queue;
  run.index = 0;
  run.needsQueue = false;
  run.returnUrl = location.href;
  run.shownResult = run.results.length;
  run.nextAt = Date.now() + 1500;
  run.emptyPage = naukriJobs.length === 0;
  saveNaukriRun(run);
  const term = run.plan?.terms?.[run.plan.termIndex] || naukriCurrentTerm();
  addNaukriFeed(
    queue.length ? ICONS.target : ICONS.skip,
    `<strong>${naukriEscape(term || "This page")}</strong>, page ${(run.plan?.pagesDone || 0) + 1}: <strong>${queue.length}</strong> to apply` +
      `${filtered ? `, ${filtered} skipped by your filters` : ""}${company ? `, ${company} company site` : ""}.`
  );
}

/** Done with this page: next results page, then the next job title; finish after the last one. */
function advanceNaukriSearch(run) {
  const plan = run.plan || { terms: [], termIndex: 0, pagesDone: 0 };
  plan.pagesDone += 1;
  let url = "";
  if (!run.emptyPage && plan.pagesDone < NAUKRI_PAGES_PER_SEARCH) url = naukriNextPageUrl(run.returnUrl);
  if (!url) {
    plan.termIndex += 1;
    plan.pagesDone = 0;
    if (plan.termIndex < plan.terms.length) url = naukriSearchUrl(plan.terms[plan.termIndex], naukriUserSettings, 1);
  }
  run.plan = plan;
  if (!url) {
    saveNaukriRun(run);
    finishNaukriRun();
    return;
  }
  run.needsQueue = true;
  run.queue = [];
  run.index = 0;
  saveNaukriRun(run);
  addNaukriFeed(ICONS.search, plan.pagesDone ? `Next page of <strong>${naukriEscape(plan.terms[plan.termIndex] || "this search")}</strong>…` : `Next job title: <strong>${naukriEscape(plan.terms[plan.termIndex])}</strong>…`);
  naukriGoTo(url);
}

function pauseNaukriRun(reason) {
  const run = loadNaukriRun();
  if (!run || run.status !== "running") return;
  run.status = "paused";
  run.phase = null;
  saveNaukriRun(run);
  addNaukriFeed(ICONS.pause, reason || "Paused. Press Resume to continue.");
}

function resumeNaukriRun() {
  const run = loadNaukriRun();
  if (!run || run.status !== "paused") return;
  run.status = "running";
  run.nextAt = Date.now();
  run.progressAt = Date.now();
  run.hiddenAt = null;
  saveNaukriRun(run);
  addNaukriFeed(ICONS.play, "Resumed.");
  if (isNaukriJobPage() && run.returnUrl) void naukriGoTo(run.returnUrl);
}

function stopNaukriRun(reason) {
  const run = loadNaukriRun();
  if (!run || run.status === "done" || run.status === "stopped") return;
  run.status = "stopped";
  run.phase = null;
  run.endedAt = Date.now();
  saveNaukriRun(run);
  addNaukriFeed(ICONS.stop, reason || "Stopped.");
}

function finishNaukriRun() {
  const run = loadNaukriRun();
  if (!run) return;
  run.status = "done";
  run.endedAt = Date.now();
  saveNaukriRun(run);
  const count = (outcome) => run.results.filter((r) => r.outcome === outcome).length;
  addNaukriFeed(
    ICONS.check,
    `Run finished: <strong>${count("applied")}</strong> applied, ${count("skipped")} skipped, ${count("failed")} failed. Every job title from your dashboard was searched.`
  );
}

function recordNaukriResult(run, job, outcome, detail) {
  run.results.push({ jobId: job.jobId, url: job.url, title: job.title, company: job.company, outcome, detail, ts: naukriTime() });
  // EXTERNAL already reported by holdNaukriCompanyJob — avoid double portal history.
  if (outcome !== "external" && outcome !== "company") reportNaukriOutcome(job, outcome, detail);
  run.index += 1;
  run.phase = null;
  run.nextAt = Date.now() + naukriRandom(NAUKRI_PACE_MS);
  if (outcome === "applied") run.lastAppliedAt = Date.now(); // pill re-checks the balance quickly for 30 s
  run.wait = null;
  run.naukriSaid = null;
  // Tester mode (src/tester/tester.js): a failure pauses the run on the broken page.
  if (typeof cpTesterNoteOutcome === "function" && cpTesterNoteOutcome(outcome, job, detail)) run.status = "paused";
  saveNaukriRun(run);
}

/** Persist a company-site job into the Company tab (once per jobId). */
function holdNaukriCompanyJob(run, job) {
  if (!run || !job?.jobId) return;
  if (!Array.isArray(run.companyHeld)) run.companyHeld = [];
  if (run.companyHeld.some((j) => j.jobId === job.jobId)) return;
  run.companyHeld.unshift({
    jobId: job.jobId,
    url: job.url || "",
    title: job.title || "",
    company: job.company || "",
    redirectHost: job.redirectHost || "",
    type: "company",
    ts: naukriTime(),
  });
  run.companyHeld = run.companyHeld.slice(0, 120);
  reportNaukriOutcome(job, "external", job.redirectHost ? `Applies on ${job.redirectHost}` : "Company website job held for manual apply");
  saveNaukriRun(run);
}

// ------------------------------------------------------------------ Naukri elements under the sidebar
/**
 * Naukri pins its chatbot drawer and some floating buttons to the right edge (position: fixed), where
 * the docked sidebar covers them. Move those left of the sidebar while it is open.
 */
function keepNaukriOverlaysVisible() {
  const docked = naukriPanel && !naukriPanel.classList.contains("cp-sidebar-collapsed") && !cpSidePanelMode();
  for (const el of document.querySelectorAll("[data-cp-shifted]")) {
    if (!docked) {
      el.style.removeProperty("right");
      delete el.dataset.cpShifted;
    }
  }
  if (!docked) return;
  const candidates = new Set(document.querySelectorAll(".chatbot_Drawer, [id*='ChatbotContainer'], .chatbot_DrawerContentWrapper, body > div, body > section, body > aside, body > button, body > a"));
  for (const start of candidates) {
    for (let el = start; el && el !== document.body; el = el.parentElement) {
      if (el.id === PANEL_ID || el.id === TOGGLE_ID || el.dataset.cpShifted) break;
      const style = getComputedStyle(el);
      if (style.position !== "fixed") continue;
      const rect = el.getBoundingClientRect();
      // Only drawers and floating buttons on the right: not full-width bars.
      if (rect.width > 0 && rect.width < 700 && rect.right > window.innerWidth - NAUKRI_PANEL_WIDTH) {
        el.style.setProperty("right", `${NAUKRI_PANEL_WIDTH + Math.max(0, parseFloat(style.right) || 0)}px`, "important");
        el.dataset.cpShifted = "1";
      }
      break;
    }
  }
}

// ------------------------------------------------------------------ recruiter chatbot (questions after Apply)
// Markup (seen live): .chatbot_DrawerContentWrapper > .chatbot_MessageContainer > ul.list > li.botItem .botMsg
// (questions); answers as radio (.ssrc__radio + label.ssrc__label), checkboxes (.mcc__label), chips
// (.chatbot_Chip) or text (.textArea[contenteditable]); Save = .sendMsg inside #sendMsg__… which has the
// class "disabled" until an answer is picked.
const NAUKRI_DONE_TEXT = /successfully applied|applied successfully|thank you for your responses|application (has been )?(sent|submitted)/i;

function naukriChatbot() {
  const root = document.querySelector(".chatbot_DrawerContentWrapper") || document.querySelector("[id*='ChatbotContainer'], .chatbot_Drawer");
  const rect = root?.getBoundingClientRect();
  return rect && rect.width > 0 && rect.height > 0 ? root : null;
}

const naukriShown = (el) => {
  if (!el) return false;
  const rect = el.getBoundingClientRect();
  return rect.width > 0 && rect.height > 0 && !el.closest(".d-none");
};

/** The current question and how it is answered: { text, count, type, options: [{ text, el }], input }. */
function readNaukriQuestion(root) {
  const bots = Array.from(root.querySelectorAll(".botItem .botMsg, .chatbot_ListItem .botMsg"))
    .map((el) => naukriClean(el.textContent))
    .filter(Boolean);
  const question = { text: bots[bots.length - 1] || "", count: bots.length, type: "", options: [], input: null };

  const radios = Array.from(root.querySelectorAll("input.ssrc__radio")).filter((input) => naukriShown(input.closest(".ssrc__radio-btn-container") || input));
  const checkboxes = Array.from(root.querySelectorAll(".multicheckboxes-container input[type='checkbox'], .multiselectcheckboxes input[type='checkbox']")).filter((input) => naukriShown(input.closest("div") || input));
  const chips = Array.from(root.querySelectorAll(".chatbot_Chip, .chipsContainer .chip")).filter(naukriShown);
  const selects = Array.from(root.querySelectorAll("select")).filter(naukriShown);
  const select = selects[0];
  const text = Array.from(root.querySelectorAll("input[type='text'], input[type='date'], input[type='number'], input[type='tel'], input:not([type]), textarea, .textArea, [contenteditable='true'], [placeholder*='message' i], [placeholder*='type' i]")).find(naukriShown);
  const labelOf = (input) =>
    naukriClean(input.closest(".ssrc__radio-btn-container, div")?.querySelector("label")?.textContent || input.value || input.id);

  if (selects.length >= 2 && /\b(birth|dob|born|date of birth)\b/i.test(question.text)) {
    question.type = "dob-dropdowns";
    question.selects = selects;
  } else if (radios.length) {
    question.type = "radio";
    question.options = radios.map((input) => ({ text: labelOf(input), el: input.closest(".ssrc__radio-btn-container")?.querySelector("label") || input }));
  } else if (checkboxes.length) {
    question.type = "checkbox";
    question.options = checkboxes.map((input) => ({ text: labelOf(input), el: input.closest("div")?.querySelector("label.mcc__label, label") || input }));
  } else if (chips.length) {
    question.type = "radio";
    question.options = chips.map((chip) => ({ text: naukriClean(chip.textContent), el: chip }));
  } else if (select) {
    question.type = "select";
    question.input = select;
    question.options = Array.from(select.options).filter((o) => o.value).map((o) => ({ text: naukriClean(o.textContent), el: o }));
  } else if (text) {
    question.type = "text";
    question.input = text;
  }
  return question;
}

const naukriNorm = (value) => String(value || "").toLowerCase().replace(/[^a-z0-9]+/g, " ").trim();

// "Skip this question" / "Prefer not to say" leave a mandatory question unanswered: Naukri then rejects the
// whole application (406 "incomplete information"). Never picked automatically; the user is asked instead.
const NAUKRI_SKIP_OPTION = /^(skip|skip this( question)?|prefer not to (say|answer)|i'?d rather not (say|answer)|not applicable|n\/?a)$/i;

/** The number range an option stands for: "3-5 years" -> [3, 5], "5+" -> [5, inf), "less than 2" -> [-inf, 2). */
function naukriOptionRange(text) {
  const t = String(text || "").toLowerCase();
  const range = t.match(/(\d+(?:\.\d+)?)\s*(?:-|to|–)\s*(\d+(?:\.\d+)?)/);
  if (range) return [Number(range[1]), Number(range[2])];
  const plus = t.match(/(\d+(?:\.\d+)?)\s*\+|(?:more than|above|over|at least|minimum)\s*(\d+(?:\.\d+)?)/);
  if (plus) return [Number(plus[1] ?? plus[2]), Infinity];
  const less = t.match(/(?:less than|below|under|upto|up to|max(?:imum)?)\s*(\d+(?:\.\d+)?)/);
  if (less) return [-Infinity, Number(less[1]) - 1e-9];
  return null;
}

/**
 * Best option for an answer, strictest first: exact text; the option as a whole word/phrase in the answer
 * ("Yes, I have" -> "Yes") or the answer as a whole phrase in the option ("30" -> "30 Days"); then a number
 * inside the option's range ("4" -> "3-5 years"). Skip-style options only when allowSkip (the user chose it).
 */
function matchNaukriOption(options, answer, { allowSkip = false } = {}) {
  const target = naukriNorm(answer);
  if (!target) return null;
  const usable = options.filter((o) => allowSkip || !NAUKRI_SKIP_OPTION.test(naukriClean(o.text)));
  if (!usable.length) return null;
  const padded = (v) => ` ${naukriNorm(v)} `;
  const exact = usable.find((o) => naukriNorm(o.text) === target);
  if (exact) return exact;
  const optionInAnswer = usable.filter((o) => naukriNorm(o.text).length > 1 && padded(target).includes(padded(o.text)));
  if (optionInAnswer.length) return optionInAnswer.sort((a, b) => naukriNorm(b.text).length - naukriNorm(a.text).length)[0];
  const answerInOption = usable.find((o) => padded(o.text).includes(padded(target)));
  if (answerInOption) return answerInOption;
  const number = Number((String(answer).match(/-?\d+(?:\.\d+)?/) || [])[0]);
  if (Number.isFinite(number)) {
    const inRange = usable.find((o) => {
      const r = naukriOptionRange(o.text);
      return r && number >= r[0] && number <= r[1];
    });
    if (inRange) return inRange;
  }
  // Affirmative match (Yes / Agree / Authorized)
  if (/^(yes|y|agree|authorized|true)/i.test(target)) {
    const yes = usable.find((o) => /^(yes|agree|authorized|true)/i.test(naukriNorm(o.text)));
    if (yes) return yes;
  }
  if (/^(no|n|disagree|false)/i.test(target)) {
    const no = usable.find((o) => /^(no|disagree|false)/i.test(naukriNorm(o.text)));
    if (no) return no;
  }
  return null;
}

const NAUKRI_UNMATCHED_SKILLS = [
  { name: "PHP / WordPress", regex: /\b(php|laravel|codeigniter|symfony|wordpress|drupal|joomla|magento)\b/i },
  { name: "Java / Spring Boot", regex: /\b(java\b|spring\s*boot|hibernate|j2ee|struts)\b/i, exclude: /\b(javascript)\b/i },
  { name: "C# / .NET", regex: /\b(c#|\.net\b|dotnet|asp\.net|aspnet|entity\s+framework|vb\.net)\b/i },
  { name: "C / C++", regex: /\b(c\+\+|embedded\s+c|microcontroller|firmware)\b/i },
  { name: "Ruby on Rails", regex: /\b(ruby|rails|ruby\s+on\s+rails)\b/i },
  { name: "Salesforce / SAP", regex: /\b(salesforce|apex|visualforce|sap\s+abap|abap|sap\s+hana|servicenow)\b/i },
  { name: "Native Mobile", regex: /\b(swift|swiftui|kotlin|flutter|dart|objective-c|xcode|android\s+sdk)\b/i, exclude: /\b(react\s*native)\b/i },
  { name: "Angular / Vue", regex: /\b(angular|angularjs|vue|vue\.js|vuejs|svelte)\b/i },
  { name: "Golang / Rust", regex: /\b(golang|go\s+lang|rust|scala|perl)\b/i },
  { name: "QA / Testing Only", regex: /\b(manual\s+testing|selenium|appium|cypress\s+automation|cucumber|jmeter|sdet)\b/i },
  { name: "Django / Celery", regex: /\b(django|drf|django\s*rest|celery)\b/i, exclude: /\b(python|postgresql|postgres|redis|rest\s*api)\b/i }
];

/** Named technologies we can score from profile / screeningAnswers. */
const NAUKRI_SKILL_ALIASES = [
  { keys: ["javascript", "js", "es6"], answers: ["javascript_experience"], skills: ["javascript", "javascript (es6+)"] },
  { keys: ["typescript", "ts"], answers: ["typescript_experience"], skills: ["typescript"] },
  { keys: ["react", "react.js", "reactjs"], answers: ["react_experience"], skills: ["react.js", "react", "reactjs"] },
  { keys: ["next", "next.js", "nextjs"], answers: ["nextjs_experience"], skills: ["next.js", "nextjs"] },
  { keys: ["node", "node.js", "nodejs"], answers: ["nodejs_experience"], skills: ["node.js", "nodejs"] },
  { keys: ["python"], answers: ["python_experience"], skills: ["python"] },
  { keys: ["sql", "postgresql", "postgres", "psql"], answers: ["sql_experience", "postgresql_experience", "postgres_experience"], skills: ["postgresql", "sql", "postgres"] },
  { keys: ["mongodb", "mongo"], answers: ["mongodb_experience"], skills: ["mongodb", "mongo"] },
  { keys: ["graphql"], answers: ["graphql_experience"], skills: ["graphql"] },
  { keys: ["rest", "rest api", "rest apis", "api"], answers: ["rest_experience", "api_experience"], skills: ["rest apis", "rest api", "api"] },
  { keys: ["aws"], answers: ["aws_experience"], skills: ["aws"] },
  { keys: ["docker"], answers: ["docker_experience"], skills: ["docker"] },
  { keys: ["redux"], answers: ["redux_experience"], skills: ["redux", "redux toolkit"] },
  { keys: ["django", "drf", "django rest"], answers: ["django_experience"], skills: ["django"] },
  { keys: ["celery"], answers: ["celery_experience"], skills: ["celery"] },
  { keys: ["redis"], answers: ["redis_experience"], skills: ["redis"] },
  { keys: ["fastapi"], answers: ["fastapi_experience"], skills: ["fastapi"] },
  { keys: ["express"], answers: ["express_experience"], skills: ["express.js", "express"] }
];

function naukriTotalExpYears(settings) {
  const s = settings || {};
  const fromAnswer = Number(String(s.yearsOfExperienceAnswer || "").replace(/[^\d.]/g, ""));
  if (Number.isFinite(fromAnswer) && fromAnswer > 0) return fromAnswer;
  const fromCurrent = Number(s.currentExperience);
  if (Number.isFinite(fromCurrent) && fromCurrent > 0) return fromCurrent;
  return 3.8;
}

function naukriUserSkillSet(settings) {
  const s = settings || {};
  return new Set(
    (Array.isArray(s.skills) ? s.skills : [])
      .map((x) => naukriNorm(x))
      .filter(Boolean)
  );
}

function naukriYearsForSkillToken(token, settings) {
  const s = settings || {};
  const bank = s.screeningAnswers && typeof s.screeningAnswers === "object" ? s.screeningAnswers : {};
  const total = naukriTotalExpYears(s);
  const skillSet = naukriUserSkillSet(s);
  const t = naukriNorm(token);
  if (!t) return 0;

  for (const row of NAUKRI_SKILL_ALIASES) {
    if (!row.keys.some((k) => t === naukriNorm(k) || t.includes(naukriNorm(k)) || naukriNorm(k).includes(t))) continue;
    for (const key of row.answers) {
      const raw = bank[key];
      const n = Number(String(raw || "").replace(/[^\d.]/g, ""));
      if (Number.isFinite(n) && n >= 0) return Math.min(n, total);
    }
    if (row.skills.some((sk) => skillSet.has(naukriNorm(sk)) || [...skillSet].some((u) => u.includes(naukriNorm(sk)) || naukriNorm(sk).includes(u)))) {
      return Math.min(total, total);
    }
    return 0;
  }

  // Generic: skill present in profile → total years; otherwise 0
  if ([...skillSet].some((u) => u === t || u.includes(t) || t.includes(u))) return total;
  return 0;
}

/** Pull technology names from a recruiter chat question. */
function naukriExtractSkillTokens(question) {
  const q = String(question || "");
  const found = [];
  const push = (raw) => {
    const t = naukriNorm(raw);
    if (!t || t.length < 2) return;
    if (found.some((f) => f === t)) return;
    found.push(t);
  };
  for (const row of NAUKRI_SKILL_ALIASES) {
    for (const key of row.keys) {
      const re = new RegExp(`\\b${String(key).replace(/[.*+?^${}()|[\]\\]/g, "\\$&").replace(/\s+/g, "\\s+")}\\b`, "i");
      if (re.test(q)) push(key);
    }
  }
  // Catch leftover Title-Case / dotted tech tokens (e.g. "Kafka", "Next.js")
  const extras = q.match(/\b[A-Z][A-Za-z0-9+#.]{1,24}\b/g) || [];
  for (const extra of extras) {
    if (/^(how|many|years|have|with|and|the|you|your|this|that|from|for|are|does|do|in|of|to|a|an|or)$/i.test(extra)) continue;
    push(extra);
  }
  return found;
}

/**
 * Profile-backed answer for skill years / Yes-No tech questions in the Naukri chatbot.
 * Returns "" when the question is not a skill question.
 */
function naukriSkillQuestionAnswer(question, type, settings) {
  const q = String(question || "");
  if (!/\b(experience|worked with|hands[- ]on|knowledge of|proficien|familiar|integrated|years?)\b/i.test(q)) {
    return "";
  }
  const tokens = naukriExtractSkillTokens(q);
  if (!tokens.length) return "";

  const years = tokens.map((t) => naukriYearsForSkillToken(t, settings));
  const known = years.filter((n) => n > 0);
  const unknownCount = years.length - known.length;
  const wantsYears = /\b(how many years|years? of|years'? experience|hands[- ]on experience)\b/i.test(q) || type === "number";
  const wantsYesNo =
    /^(do you|have you|are you|can you)\b/i.test(q.trim()) ||
    /\b(do you have|have you|are you familiar|can you)\b/i.test(q);

  if (wantsYears) {
    if (!known.length) return "0";
    // If most named skills are unknown (e.g. PostgreSQL + Celery + Redis with only Postgres known),
    // answer 0 instead of over-claiming the whole stack.
    if (tokens.length >= 2 && unknownCount / tokens.length > 0.5) return "0";
    const value = Math.min(...known);
    return String(Math.round(value * 10) / 10).replace(/\.0$/, "");
  }

  if (wantsYesNo || type === "radio" || type === "select") {
    if (!known.length) return "No";
    if (tokens.length >= 2 && unknownCount / tokens.length > 0.5) return "No";
    return "Yes";
  }

  if (!known.length) return "0";
  return String(Math.round(Math.min(...known) * 10) / 10).replace(/\.0$/, "");
}

function isNaukriUnmatchedSkillQuestion(text, settings) {
  if (!text) return null;
  const q = String(text).toLowerCase().trim();
  const isSkill = /\b(experience|worked with|hands[- ]on|knowledge of|proficien|familiar with|certified|years of work|years with)\b/i.test(q) ||
                  /^(how many years|do you have experience|have you worked)/i.test(q);
  if (!isSkill) return null;

  // If the profile already scores at least one named skill, do not treat as unmatched skip.
  const skillAnswer = naukriSkillQuestionAnswer(text, "text", settings || {});
  if (skillAnswer && skillAnswer !== "0" && skillAnswer !== "No") return null;

  for (const item of NAUKRI_UNMATCHED_SKILLS) {
    if (item.exclude && item.exclude.test(q)) continue;
    if (item.regex.test(q)) {
      const mentionsCore = /\b(react|next\.js|node|typescript|javascript|python|mongodb|postgresql|postgres|graphql|rest\s*apis?)\b/i.test(q);
      if (!mentionsCore) return item.name;
    }
  }

  return null;
}

/** Profile / skill bank first, then AI (background CP_AI_ANSWER). */
async function askNaukriAnswer(question, type, options) {
  const s = naukriUserSettings || {};
  const exp = String(naukriTotalExpYears(s));
  const toAnnual = (raw, fallback) => {
    const n = Number(String(raw || "").replace(/[^0-9.]/g, ""));
    if (!Number.isFinite(n) || n <= 0) return fallback;
    return n > 0 && n < 1000 ? n * 100000 : n;
  };
  const currentCtc = toAnnual(s.currentCtc, 800000);
  const expectedCtc = toAnnual(s.desiredSalary, 900000);
  const toLpa = (n) => String(Math.round((n / 100000) * 10) / 10).replace(/\.0$/, "");
  const salaryForQuestion = (annual, question) => {
    const q = String(question || "");
    const monthly = /\b(month|monthly|per month|in[- ]?hand|take[- ]?home)\b/i.test(q) && !/\b(lakh|lac|lpa|annual|annum|year)\b/i.test(q);
    if (monthly) return String(Math.round(annual / 12));
    if (/\blpa|lacs?|lakhs?\b/i.test(q)) return toLpa(annual);
    return String(Math.round(annual));
  };
  const noticeDays = String(s.noticePeriodDays ?? "0");
  const servingNotice = String(s.servingNoticePeriod || (noticeDays === "0" ? "No" : "Yes")).trim();
  const preferredCities = Array.isArray(s.filterLocations) && s.filterLocations.length
    ? s.filterLocations.join(", ")
    : String(s.screeningAnswers?.preferred_locations || "Pune, Mumbai, Hyderabad, Bengaluru, Remote");

  // Exact skill / years answers from profile before AI — stops inventing Django/Celery years.
  const skillAnswer = naukriSkillQuestionAnswer(question, type, s);
  if (skillAnswer !== "") return skillAnswer;

  // Check unmatched foreign skills before AI
  if (isNaukriUnmatchedSkillQuestion(question, s)) {
    if (/\b(years?|how (many|long))\b/i.test(question) || type === "number") return "0";
    return "No";
  }

  // URLs & Online Profiles
  if (/\b(github|git repo|repository link)\b/i.test(question)) {
    return s.githubUrl || "https://github.com/mohammedrizwan6477";
  }
  if (/\b(portfolio|personal website|website url|showcase|portfolio link)\b/i.test(question)) {
    return s.websiteUrl || "https://mrizwan-portfolio-dev.vercel.app";
  }
  if (/\b(linkedin|linkedin profile|linkedin url)\b/i.test(question)) {
    return s.linkedinUrl || "https://linkedin.com/in/mohammedrizwan6477";
  }

  // Current Employer & Title
  if (/\b(current (?:company|employer|org)|present (?:company|employer)|company name|employer name|recent employer)\b/i.test(question)) {
    return s.recentEmployer || "Vassu Tech Services Pvt Ltd (Client: Radian Group, USA)";
  }
  if (/\b(current (?:job title|role|designation)|present (?:job title|role|designation)|your designation|official designation)\b/i.test(question)) {
    return s.currentJobTitle || "Full Stack Developer";
  }

  // Specific profile facts BEFORE the broad "years/experience" catch-all
  // 1. Last working date / day / LWD / Serving notice
  if (/\b(last working (?:date|day)|lwd|official last working|leaving date|relieving date|date of exit)\b/i.test(question)) {
    return String(s.lastWorkingDate || (noticeDays === "0" ? "Immediate" : ""));
  }
  if (/\b(serving notice (?:period)?|currently serving notice)\b/i.test(question)) {
    return servingNotice;
  }
  // 2. Date of birth / DOB / age
  if (/\b(date of birth|dob|birth\s*date|birthday|born on)\b/i.test(question)) {
    const dob = String(s.dateOfBirth || "1997-06-15").trim();
    if (/^\d{4}-\d{2}-\d{2}$/.test(dob) && type !== "date") {
      const [y, m, d] = dob.split("-");
      return `${d}/${m}/${y}`;
    }
    return dob;
  }
  if (/\b(what is your age|your age|candidate age)\b/i.test(question) && !/\bexperience\b/i.test(question)) {
    const dob = String(s.dateOfBirth || "1997-06-15");
    const m = dob.match(/^(\d{4})-(\d{2})-(\d{2})$/);
    if (m) {
      const now = new Date();
      let age = now.getFullYear() - Number(m[1]);
      if (now.getMonth() + 1 < Number(m[2]) || (now.getMonth() + 1 === Number(m[2]) && now.getDate() < Number(m[3]))) age -= 1;
      return String(age);
    }
    return "29";
  }
  // 3. Notice period / joining
  if (/\b(notice period|notice days|days of notice|how soon can you join|availability to join|available to start|immediate joiner)\b/i.test(question)) {
    if (/\bin days\b/i.test(question) || type === "number") return noticeDays;
    return noticeDays === "0" ? "Immediate" : `${noticeDays} Days`;
  }
  // 4. CTC / salary — match unit (monthly / LPA / annual). Never put annual into a monthly field.
  if (/\b(current ctc|current salary|present (?:ctc|salary)|current (?:pay|compensation))\b/i.test(question)) {
    return salaryForQuestion(currentCtc, question);
  }
  if (
    /\b(expected ctc|expected salary|desired (?:ctc|salary)|expected (?:pay|compensation)|monthly compensation|desired compensation|salary expectation)\b/i.test(question) ||
    (/\b(monthly|per month)\b/i.test(question) && /\b(ctc|salary|compensation|pay)\b/i.test(question))
  ) {
    return salaryForQuestion(expectedCtc, question);
  }
  // 5. Job Preferences
  if (/\b(preferred job|job preference|job type|employment type)\b/i.test(question)) {
    return String(s.preferredJobType || "Full Time, Permanent");
  }
  if (/\b(work mode|workplace preference|work from home|work from office|remote|hybrid)\b/i.test(question)) {
    return String(s.preferredWorkMode || "Remote / Hybrid");
  }
  if (/\b(shift preference|preferred shift|rotational shift|day shift)\b/i.test(question)) {
    if (/\b(comfortable|willing|open to|can you work)\b/i.test(question)) return "Yes";
    return String(s.preferredShift || "Day / Flexible");
  }
  if (/\b(relocat|relocation|open to relocate|willing to relocate)\b/i.test(question)) {
    return String(s.openToRelocation || "Yes");
  }
  if (/\b(preferred (?:work )?location|preferred cit(?:y|ies))\b/i.test(question)) {
    return preferredCities;
  }
  if (/\b(gender)\b/i.test(question)) {
    return String(s.gender || "Male");
  }
  if (/\b(current city|current location|residing|located in)\b/i.test(question)) {
    const city = String(s.currentCity || "Pune").trim();
    const state = String(s.stateRegion || "Maharashtra").trim();
    return city.includes(state) ? city : `${city}, ${state}`;
  }
  if (type === "textarea" || /\b(describe|summary|about yourself|why should)\b/i.test(question)) {
    return (
      s.professionalSummary ||
      s.linkedinSummary ||
      `Full Stack Developer with ${exp} years of experience building scalable web applications with React.js, Next.js, TypeScript, Node.js, PostgreSQL, and AWS.`
    );
  }

  // AI only after exact profile / skill answers — keeps chatbot details truthful.
  const bgAnswer = await new Promise((resolve) => {
    const timer = setTimeout(() => resolve(""), 12000);
    try {
      chrome.runtime.sendMessage(
        { type: "CP_AI_ANSWER", question, questionType: type, options, jobContext: { source: "naukri" } },
        (response) => {
          void chrome.runtime.lastError;
          clearTimeout(timer);
          resolve(response?.ok ? String(response.answer || "").trim() : "");
        }
      );
    } catch {
      clearTimeout(timer);
      resolve("");
    }
  });
  if (bgAnswer) return bgAnswer;

  // Broad experience catch-all LAST so notice/CTC/DOB/skills are not overwritten
  if (/\b(experience|worked|years?)\b/i.test(question)) {
    return exp;
  }
  return "Yes";
}

/**
 * Fill the answer into the chatbot. Returns what was entered, or "" when it doesn't fit the question.
 * Chips (".chatbot_Chip") send the answer as soon as one is pressed; when none fits, "Load more" shows
 * the rest of them.
 */
async function fillNaukriAnswer(question, answer, { allowSkip = false } = {}) {
  if (question.type === "dob-dropdowns" && question.selects) {
    const rawDob = String(naukriUserSettings?.dateOfBirth || "1997-06-15").trim();
    let day = "15", month = "06", year = "1997";
    const parts = rawDob.split(/[-/.]/);
    if (parts.length === 3) {
      if (parts[0].length === 4) { year = parts[0]; month = parts[1]; day = parts[2]; }
      else { day = parts[0]; month = parts[1]; year = parts[2]; }
    }
    const months = ["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"];
    const monthName = months[parseInt(month, 10) - 1] || "Jun";

    for (const sel of question.selects) {
      const opts = Array.from(sel.options);
      const yrMatch = opts.find((o) => o.value === year || o.textContent.trim() === year);
      const moMatch = opts.find((o) => o.textContent.toLowerCase().includes(monthName.toLowerCase()) || parseInt(o.value, 10) === parseInt(month, 10));
      const dyMatch = opts.find((o) => parseInt(o.value, 10) === parseInt(day, 10) || parseInt(o.textContent.trim(), 10) === parseInt(day, 10));

      if (yrMatch) {
        sel.value = yrMatch.value;
      } else if (moMatch) {
        sel.value = moMatch.value;
      } else if (dyMatch) {
        sel.value = dyMatch.value;
      }
      sel.dispatchEvent(new Event("change", { bubbles: true }));
    }
    return `${day}/${month}/${year}`;
  }
  if (question.type === "radio") {
    let option = matchNaukriOption(question.options, answer, { allowSkip });
    for (let more = 0; !option && more < 3; more += 1) {
      const loadMore = Array.from(naukriChatbot()?.querySelectorAll("._link, .chatbot_Chips [class*='link']") || []).find(
        (el) => /load more/i.test(el.textContent || "") && naukriShown(el)
      );
      if (!loadMore) break;
      const before = readNaukriQuestion(naukriChatbot() || document).options.length;
      naukriPress(loadMore);
      await naukriWaitWhileBusy(() => readNaukriQuestion(naukriChatbot() || document).options.length > before, { baseMs: 3000, maxMs: 15000, busy: () => naukriNet().chat > 0 });
      option = matchNaukriOption(readNaukriQuestion(naukriChatbot() || document).options, answer, { allowSkip });
    }
    if (!option) {
      option = question.options.find((o) => !NAUKRI_SKIP_OPTION.test(naukriClean(o.text))) || question.options[0];
    }
    if (!option) return "";
    naukriPress(option.el);
    return option.text;
  }
  if (question.type === "checkbox") {
    let picked = String(answer)
      .split(/\s*(?:,|;|\band\b)\s*/i)
      .map((part) => matchNaukriOption(question.options, part, { allowSkip }))
      .filter(Boolean);
    if (!picked.length) {
      picked = [question.options.find((o) => !NAUKRI_SKIP_OPTION.test(naukriClean(o.text))) || question.options[0]].filter(Boolean);
    }
    for (const option of new Set(picked)) {
      naukriPress(option.el);
      await naukriSleep(250);
    }
    return picked.map((o) => o.text).join(", ");
  }
  if (question.type === "select") {
    let option = matchNaukriOption(question.options, answer, { allowSkip });
    if (!option) {
      option = question.options.find((o) => !NAUKRI_SKIP_OPTION.test(naukriClean(o.text))) || question.options[0];
    }
    if (!option) return "";
    question.input.value = option.el.value;
    question.input.dispatchEvent(new Event("change", { bubbles: true }));
    return option.text;
  }
  if (question.type === "text") {
    // Enter sends the message, so keep it on one line.
    let value = String(answer).replace(/[\r\n]+/g, " ").trim().slice(0, 300);
    const box = question.input;
    if (!box) return "";

    // "Expected CTC in Lacs per annum?" with an answer in rupees ("800000") -> "8".
    const rupees = Number(value.replace(/[,\s]/g, "").replace(/(inr|rs\.?|₹)/gi, ""));
    if (/\b(lacs?|lakhs?|lpa)\b/i.test(question.text) && Number.isFinite(rupees) && rupees >= 1000) {
      value = String(Math.round((rupees / 100000) * 10) / 10);
    }

    // Years questions often expect a bare number ("2"), not "2 years".
    if (/\b(how many years|years? of|hands[- ]on experience)\b/i.test(question.text)) {
      const yearsOnly = value.match(/-?\d+(?:\.\d+)?/);
      if (yearsOnly) value = yearsOnly[0];
    }

    // If input is type="date", ensure format is YYYY-MM-DD
    if (box.type === "date") {
      const m = value.match(/(\d{1,2})[-/.](\d{1,2})[-/.](\d{4})/);
      if (m) {
        value = `${m[3]}-${String(m[2]).padStart(2, "0")}-${String(m[1]).padStart(2, "0")}`;
      } else if (!/^\d{4}-\d{2}-\d{2}$/.test(value)) {
        value = String(naukriUserSettings?.dateOfBirth || "1997-06-15");
      }
    }

    box.focus();
    box.click?.();

    const isEditable = box.isContentEditable || box.getAttribute?.("contenteditable") === "true" || box.classList?.contains("textArea");
    if (isEditable) {
      // Naukri chatbot uses a contenteditable "Type message here..." box — native value setters do nothing.
      try {
        const selection = window.getSelection();
        const range = document.createRange();
        range.selectNodeContents(box);
        selection?.removeAllRanges();
        selection?.addRange(range);
      } catch {}
      let inserted = false;
      try {
        inserted = document.execCommand("insertText", false, value);
      } catch {
        inserted = false;
      }
      if (!inserted) {
        box.textContent = value;
        box.innerText = value;
      }
      box.dispatchEvent(new InputEvent("input", { bubbles: true, cancelable: true, inputType: "insertText", data: value }));
      box.dispatchEvent(new Event("input", { bubbles: true }));
      box.dispatchEvent(new Event("change", { bubbles: true }));
      box.dispatchEvent(new Event("blur", { bubbles: true }));
    } else if ("value" in box) {
      const proto = box instanceof HTMLTextAreaElement ? HTMLTextAreaElement.prototype : HTMLInputElement.prototype;
      const setter = Object.getOwnPropertyDescriptor(proto, "value")?.set;
      if (setter) setter.call(box, value);
      else box.value = value;
      box.dispatchEvent(new Event("input", { bubbles: true }));
      box.dispatchEvent(new Event("change", { bubbles: true }));
      box.dispatchEvent(new Event("blur", { bubbles: true }));
    } else {
      box.textContent = value;
      box.dispatchEvent(new InputEvent("input", { bubbles: true, data: value }));
    }

    // Confirm the box actually holds the answer; retry once if Naukri wiped it.
    const readBack = () => naukriClean(box.value || box.innerText || box.textContent || "");
    if (!readBack()) {
      if (isEditable) {
        box.textContent = value;
        box.innerText = value;
      } else if ("value" in box) {
        box.value = value;
      }
      box.dispatchEvent(new InputEvent("input", { bubbles: true, data: value }));
      box.dispatchEvent(new Event("input", { bubbles: true }));
    }
    return readBack() || value;
  }
  return "";
}

/** Your replies so far in the chat (each sent answer adds one). */
const naukriUserReplies = (root) => (root || naukriChatbot() || document).querySelectorAll(".chatbot_ListItem.userItem, .userMsg").length;

/** The Save wrapper (#sendMsg__…) of the chat that is open now: visible ones first, never a stale one. */
function naukriSendWrapper(root) {
  const container = root || naukriChatbot() || document;
  const all = [
    ...(container.querySelectorAll("[id^='sendMsg__']") || []),
    ...(container.querySelectorAll(".sendMsg, .saveBtn, .save-btn, button.sendMsg, .sendMsgbtn_container button") || []),
    ...Array.from(container.querySelectorAll("button, [role='button'], .btn, a")).filter((b) => {
      const txt = naukriClean(b.textContent || b.getAttribute?.("aria-label") || "");
      return /^(save|send|submit|continue|next)$/i.test(txt);
    }),
    ...document.querySelectorAll("[id^='sendMsg__']")
  ];
  return all.find((el) => {
    const rect = el.getBoundingClientRect();
    return rect.width > 0 && rect.height > 0 && !el.classList?.contains("disabled") && !el.disabled;
  }) || all.find((el) => el.getBoundingClientRect().width > 0) || all[0] || null;
}

/**
 * Press Save once Naukri enables it (#sendMsg__… loses "disabled") and confirm Naukri took the answer
 * (a new reply of yours appears or the question moves on). If a press doesn't take: a native click, then
 * Enter in the text box. For chip questions Naukri hides Save (.sendMsgbtn_container.visibility-hidden):
 * pressing the chip already sent the answer. Returns true when the answer was sent.
 */
async function sendNaukriAnswer(root, question) {
  const repliesBefore = naukriUserReplies(root);
  const sent = () => {
    const now = naukriChatbot();
    if (!now || isNaukriApplyConfirmationPage()) return true;
    if (naukriUserReplies(now) > repliesBefore) return true;
    const q = readNaukriQuestion(now);
    return Boolean(question) && (q.count !== question.count || q.text !== question.text);
  };
  const wrapper = naukriSendWrapper(root);
  const container = wrapper?.closest(".sendMsgbtn_container");
  if (!wrapper || (container && (container.classList.contains("visibility-hidden") || getComputedStyle(container).visibility === "hidden"))) {
    // Chips: the answer goes on press. Give Naukri a moment to show it.
    return Boolean(await naukriWaitWhileBusy(sent, { baseMs: 3000, maxMs: 12000, busy: () => naukriNet().chat > 0 }));
  }
  const enabled = await naukriWaitWhileBusy(() => {
    const el = naukriSendWrapper(naukriChatbot() || root);
    return el && !el.classList.contains("disabled") ? el : null;
  }, { baseMs: 5000, maxMs: 20000, everyMs: 200, busy: () => naukriNet().chat > 0 });
  if (!enabled) return Boolean(sent());
  const attempts = [
    (w) => naukriPress(w.querySelector(".sendMsg") || w),
    (w) => (w.querySelector(".sendMsg") || w).click(),
    (w) => w.click(),
    () => {
      const box = Array.from(document.querySelectorAll(".textArea[contenteditable='true']")).find(naukriShown);
      if (!box) return;
      box.focus();
      for (const type of ["keydown", "keypress", "keyup"]) box.dispatchEvent(new KeyboardEvent(type, { key: "Enter", code: "Enter", keyCode: 13, which: 13, bubbles: true }));
    },
  ];
  for (const attempt of attempts) {
    const current = naukriSendWrapper(naukriChatbot() || root);
    if (!current || sent()) break;
    if (current.classList.contains("disabled")) {
      // Disabled again right after a press usually means Naukri is sending it.
      if (await naukriWaitWhileBusy(sent, { baseMs: 3000, maxMs: 15000, busy: () => naukriNet().chat > 0 })) return true;
      break;
    }
    attempt(current);
    if (await naukriWaitWhileBusy(sent, { baseMs: 2500, maxMs: 15000, busy: () => naukriNet().chat > 0 })) return true;
  }
  return Boolean(sent());
}

/**
 * The chatbot drawer, waiting through the moment Naukri re-draws it between questions: only "gone"
 * after it has been missing for 3 s in a row (or the confirmation page has loaded).
 */
async function naukriChatbotSettled() {
  const until = Date.now() + naukriTimeout(3000, 10000);
  while (Date.now() < until) {
    if (isNaukriApplyConfirmationPage()) return null;
    const root = naukriChatbot();
    if (root) return root;
    await naukriSleep(300);
  }
  return null;
}

/** Wait until the chatbot moves on from this question (or closes / the confirmation page loads). */
/**
 * Whose turn it is in the recruiter chat:
 *   "asking"    a bot question is the last message, Naukri has no chatbot request in flight and the
 *               answer controls are drawn: answer it
 *   "thinking"  your reply is the last message or a chatbot request is in flight. Naukri briefly
 *               re-enables Save here (~1 s) before the next question: that is NOT a question to answer
 *   "done"      "Thank you for your responses" / applied text
 */
function naukriChatTurn(root) {
  if (!root) return "thinking";
  if (NAUKRI_DONE_TEXT.test(root.innerText || "")) return "done";
  if (naukriNet().chat > 0) return "thinking";
  const items = Array.from(root.querySelectorAll(".chatbot_ListItem")).filter((li) => !li.classList.contains("botLogo"));
  const last = items[items.length - 1];
  if (!last || !last.classList.contains("botItem")) return "thinking";
  const q = readNaukriQuestion(root);
  return q.type && q.text ? "asking" : "thinking";
}

/**
 * Wait for Naukri's turn to ask, steady for a moment (the question and its controls fully drawn).
 * Resolves "asking" | "done" | "confirmation" | null (timeout).
 */
function naukriWaitForQuestion() {
  let since = 0;
  let lastKey = "";
  return naukriWaitWhileBusy(() => {
    if (isNaukriApplyConfirmationPage()) return "confirmation";
    const root = naukriChatbot();
    if (!root) return null;
    const turn = naukriChatTurn(root);
    if (turn === "done") return "done";
    if (turn !== "asking") {
      since = 0;
      return null;
    }
    const q = readNaukriQuestion(root);
    const key = `${q.count}|${q.text}|${q.type}|${q.options.length}`;
    if (key !== lastKey) {
      lastKey = key;
      since = Date.now();
      return null;
    }
    return Date.now() - since >= 600 ? "asking" : null;
  }, { baseMs: 15000, maxMs: 60000, everyMs: 200, busy: () => naukriNet().chat > 0 });
}

function naukriQuestionChanged(question, timeoutMs, { manual = false } = {}) {
  let missingSince = 0;
  const read = () => {
    if (isNaukriApplyConfirmationPage()) return "confirmation";
    const root = naukriChatbot();
    if (!root) {
      // Naukri re-draws the drawer between questions; only call it closed after it stays gone a while.
      missingSince ||= Date.now();
      return Date.now() - missingSince > naukriTimeout(3000, 10000) && naukriNet().chat === 0 ? "closed" : null;
    }
    missingSince = 0;
    const turn = naukriChatTurn(root);
    if (turn === "done") return "done";
    const now = readNaukriQuestion(root);
    // Moved on only once Naukri asks the next question (not during its "thinking" moment, when the old
    // question is still the last bot message and Save flickers on).
    return (now.count !== question.count || now.text !== question.text) && turn === "asking" ? "next" : null;
  };
  // Waiting for the person to answer: a plain time limit. Waiting for Naukri: stretched, and longer while
  // its chatbot request is still in flight.
  if (manual) return naukriWaitWhileBusy(read, { baseMs: timeoutMs, maxMs: timeoutMs, busy: () => false });
  return naukriWaitWhileBusy(read, { baseMs: timeoutMs, maxMs: timeoutMs * 4, busy: () => naukriNet().chat > 0, expectedMs: 2000 });
}

/** Save an answer to the answer bank (extension + dashboard), so the question is automatic next time. */
function saveNaukriAnswer(question, answer) {
  const value = naukriClean(answer);
  if (!question?.text || !value) return;
  void naukriMessage({
    type: "CP_SAVE_QUESTION_ANSWER",
    questionKey: naukriNorm(question.text).replace(/\s+/g, "_").slice(0, 120),
    questionLabel: question.text,
    answer: value,
    answerType: question.type === "text" ? "text" : "choice",
    fromPanel: true,
    source: "naukri",
  });
}

/** The last answer you sent in the chat (to save what you answered in Naukri yourself). */
function naukriLastUserReply() {
  const replies = (naukriChatbot() || document).querySelectorAll(".chatbot_ListItem.userItem, .userMsg");
  return naukriClean(replies[replies.length - 1]?.textContent || "");
}

/**
 * Ask the user in the sidebar: the question with Naukri's options as buttons (checkboxes as toggles, then
 * Answer) or a text box, the suggestion pre-filled. The answer goes into the Naukri chat (Save pressed) and
 * into the answer bank. Answering in the Naukri chat directly also works (and is saved too).
 * Resolves "next" | "closed" | "done" | "confirmation" | null (3 minutes without an answer).
 */
function askNaukriInSidebar(question, suggestion) {
  const panel = naukriPanel;
  if (!panel) return naukriQuestionChanged(question, 180000, { manual: true });
  let card = panel.querySelector("#cp-ask");
  if (!card) {
    card = document.createElement("div");
    card.id = "cp-ask";
    card.className = "cp-ask";
    // Keystrokes in the card must not reach Naukri's own handlers (Enter would send its chat).
    for (const type of ["keydown", "keyup", "keypress"]) card.addEventListener(type, (event) => event.stopPropagation());
    const anchor = panel.querySelector(".cp-tab-bar");
    if (anchor) anchor.parentNode.insertBefore(card, anchor);
    else panel.appendChild(card);
  }
  naukriTab = "feed";
  const kind = { radio: "Pick one", select: "Pick one", checkbox: "Pick one or more", text: "Text" }[question.type] || "Text";
  const picked = new Set();

  return new Promise((resolve) => {
    let done = false;
    let busy = false;
    let autoTimer = null;
    const cancelAuto = () => {
      if (autoTimer) {
        clearTimeout(autoTimer);
        autoTimer = null;
      }
    };
    const finish = (result) => {
      if (done) return;
      done = true;
      cancelAuto();
      clearInterval(watch);
      card.hidden = true;
      card.innerHTML = "";
      resolve(result);
    };
    const show = (error = "") => {
      const options = readNaukriQuestion(naukriChatbot() || document).options.map((o) => o.text);
      const choices = question.type === "text" ? [] : options;
      const chipStyle = (c) => (picked.has(c) ? ' style="outline:2px solid #6047f5;outline-offset:1px"' : "");
      card.innerHTML = `
        <div class="cp-ask-head"><span class="cp-ask-count">Recruiter question</span><span class="cp-ask-kind">${naukriEscape(kind)}</span></div>
        <div class="cp-ask-label">${naukriEscape(question.text)}</div>
        <div class="cp-ask-hint">Auto-answering from profile / settings. Type or pick to override:</div>
        ${error ? `<div class="cp-ask-error">${naukriEscape(error)}</div>` : ""}
        ${choices.length ? `<div class="cp-ask-chips">${choices.map((c) => `<button type="button" class="cp-ask-chip" data-value="${naukriEscape(c)}"${chipStyle(c)}>${naukriEscape(c)}</button>`).join("")}</div>` : ""}
        ${question.type === "text" ? `<div class="cp-ask-row"><input id="cp-ask-input" type="text" autocomplete="off" value="${naukriEscape(suggestion || "")}" /><button type="button" id="cp-ask-submit" class="cp-ask-submit">Answer</button></div>` : ""}
        ${question.type === "checkbox" ? `<div class="cp-ask-row"><button type="button" id="cp-ask-submit" class="cp-ask-submit">Answer</button></div>` : ""}
        <div class="cp-ask-hint">Proceeding automatically in 3 seconds…</div>`;
      card.hidden = false;
      const input = card.querySelector("#cp-ask-input");
      input?.focus();

      // Auto-submit after 3.5s so run is not stalled if user is away
      cancelAuto();
      const autoVal = suggestion || (choices.length ? choices[0] : (naukriUserSettings?.yearsOfExperienceAnswer || "3"));
      if (autoVal) {
        autoTimer = setTimeout(() => {
          if (!done && !busy) {
            void submit(autoVal);
          }
        }, 3500);
      }

      input?.addEventListener("input", cancelAuto);
      input?.addEventListener("keydown", (event) => {
        cancelAuto();
        if (event.key === "Enter") {
          event.preventDefault();
          void submit(input.value);
        }
      });
      card.querySelector("#cp-ask-submit")?.addEventListener("click", () => {
        cancelAuto();
        void submit(question.type === "checkbox" ? [...picked].join(", ") : input?.value || "");
      });
      for (const chip of card.querySelectorAll(".cp-ask-chip")) {
        chip.addEventListener("click", () => {
          cancelAuto();
          const value = chip.getAttribute("data-value") || "";
          if (question.type === "checkbox") {
            if (picked.has(value)) picked.delete(value);
            else picked.add(value);
            show();
          } else void submit(value);
        });
      }
    };
    const submit = async (value) => {
      const answer = naukriClean(value);
      if (done || busy) return;
      if (!answer) return show("Type or pick an answer first.");
      const root = naukriChatbot();
      const live = root ? readNaukriQuestion(root) : null;
      if (!live || live.text !== question.text) return; // already moved on (answered in the chat)
      busy = true;
      const entered = await fillNaukriAnswer(live, answer, { allowSkip: true });
      if (!entered) {
        busy = false;
        return show(`"${answer}" doesn't fit this question. Pick one of the options.`);
      }
      addNaukriFeed(ICONS.check, `You answered: ${naukriEscape(entered)} (saved to your answer bank)`);
      saveNaukriAnswer(question, entered);
      await naukriSleep(300);
      await sendNaukriAnswer(root, live);
      const moved = await naukriQuestionChanged(live, 15000);
      busy = false;
      if (moved) finish(moved);
      else show("Naukri didn't take that answer. Try again, or answer in the Naukri chat.");
    };
    // Answered in the Naukri chat instead: save what was sent and carry on.
    const deadline = Date.now() + 180000;
    const watch = setInterval(() => {
      if (done || busy) return;
      if (isNaukriApplyConfirmationPage()) return finish("confirmation");
      const root = naukriChatbot();
      if (!root) return;
      const now = readNaukriQuestion(root);
      const turn = naukriChatTurn(root);
      if ((now.count !== question.count || now.text !== question.text || turn === "done") && turn !== "thinking") {
        const reply = naukriLastUserReply();
        if (reply) {
          saveNaukriAnswer(question, reply);
          addNaukriFeed(ICONS.check, `You answered in the chat: ${naukriEscape(reply)} (saved to your answer bank)`);
        }
        finish(NAUKRI_DONE_TEXT.test(root.innerText || "") ? "done" : "next");
      } else if (Date.now() > deadline) finish(null);
    }, 700);
    show();
  });
}

/**
 * Answer every recruiter question: answer bank / AI first; when that doesn't fit, ask in the sidebar.
 * Returns "confirmation" | "closed" | "done" | "manual-timeout".
 */
async function answerNaukriChatbot() {
  const until = Date.now() + 8 * 60000;
  while (Date.now() < until) {
    if (isNaukriApplyConfirmationPage()) return "confirmation";
    const root = await naukriChatbotSettled();
    if (!root) return isNaukriApplyConfirmationPage() ? "confirmation" : "closed";
    keepNaukriOverlaysVisible();
    // Only on Naukri's turn to ask, with the question and its controls fully drawn (not while it is
    // processing the last answer, when Save briefly looks enabled).
    const turn = await naukriWaitForQuestion();
    if (turn === "done" || turn === "confirmation") return turn;
    if (!turn) {
      if (!naukriChatbot()) continue; // re-drawn / closed: the settled check above decides
      if (naukriChatTurn(naukriChatbot()) !== "asking") continue;
    }
    const question = readNaukriQuestion(naukriChatbot() || root);
    if (!question.type || !question.text) {
      await naukriSleep(500);
      continue;
    }

    addNaukriFeed(ICONS.edit, `Recruiter asks: <strong>${naukriEscape(question.text)}</strong>`);
    const reading = naukriRandom(NAUKRI_READ_QUESTION_MS);
    setNaukriWait("Reading the question", reading);
    // Always answer in-chat from profile (0 / No for unmatched skills). Do not abandon mid-application.
    const unmatched = isNaukriUnmatchedSkillQuestion(question.text, naukriUserSettings);
    if (unmatched) {
      addNaukriFeed(ICONS.alert, `Unmatched skill "<strong>${naukriEscape(unmatched)}</strong>" — answering 0 / No from your profile.`);
    }
    const [answer] = await Promise.all([
      askNaukriAnswer(
        question.text,
        question.type,
        question.options.map((o) => o.text).filter((t) => !NAUKRI_SKIP_OPTION.test(naukriClean(t)))
      ),
      naukriSleep(reading)
    ]);
    const entered = answer ? await fillNaukriAnswer(question, answer) : "";
    let moved = null;
    if (entered) {
      addNaukriFeed(ICONS.check, `Answered: ${naukriEscape(entered)}`);
      await naukriSleep(naukriRandom(NAUKRI_BEFORE_SAVE_MS));
      const sent = await sendNaukriAnswer(root, question);
      if (!sent) {
        // Retry Save once — Naukri sometimes keeps Save disabled until a second input event.
        await naukriSleep(400);
        await fillNaukriAnswer(readNaukriQuestion(naukriChatbot() || root), entered);
        await sendNaukriAnswer(root, question);
      }
      moved = await naukriQuestionChanged(question, 15000);
    }
    if (!moved) {
      addNaukriFeed(
        ICONS.alert,
        `Your answer is needed: "<strong>${naukriEscape(question.text)}</strong>"${answer ? ` (suggested: ${naukriEscape(answer)})` : ""}. Answer it in the card above (or in the Naukri chat).`
      );
      setNaukriStatus("Your answer needed");
      setNaukriWait("Waiting for your answer", 180000);
      moved = await askNaukriInSidebar(question, answer);
      if (!moved) return "manual-timeout";
    }
    if (moved !== "next") return moved;
  }
  return "manual-timeout";
}

// ------------------------------------------------------------------ run: one job (on the job page)
function naukriApplyControls() {
  let apply = document.querySelector("#apply-button, button.apply-button, .apply-button, [class*='apply-button'] button, button[class*='apply-button'], button[class*='apply-btn'], button[class*='applyBtn'], [data-testid*='apply-button']");
  if (!apply) {
    const candidates = Array.from(document.querySelectorAll("button, a.apply-button, [role='button']"));
    apply = candidates.find((b) => {
      const txt = naukriClean(b.textContent);
      return /^(apply|apply now|easy apply|quick apply)$/i.test(txt) && !b.disabled && !b.closest(".chatbot_Chip, #naukri-copilot");
    }) || null;
  }

  const applyText = naukriClean(apply?.textContent);
  const alreadyApplied = document.querySelector("#already-applied, .already-applied, [class*='already-applied']") ||
    (apply && /applied/i.test(applyText) ? apply : null) ||
    Array.from(document.querySelectorAll("button, span, div")).find((el) => /already applied|applied/i.test(naukriClean(el.textContent)) && el.offsetParent !== null && !el.closest("#naukri-copilot"));

  const companySite = document.querySelector("#company-site-button, button.company-site-button, [class*='company-site']") ||
    (apply && /company site|career page/i.test(applyText) ? apply : null);

  const isValidApply = apply && !alreadyApplied && !companySite && /apply/i.test(applyText) && !apply.disabled;

  return {
    apply: isValidApply ? apply : null,
    applyText,
    companySite,
    alreadyApplied,
    chatbot: naukriChatbot(),
  };
}

/**
 * Press a button like a mouse does: hover, press, release, click, at the button's centre. Naukri's Apply
 * button ignores a bare element.click(); the full pointer + mouse sequence is what a real click sends.
 */
function naukriPress(el) {
  const rect = el.getBoundingClientRect();
  const at = { bubbles: true, cancelable: true, composed: true, view: window, clientX: rect.left + rect.width / 2, clientY: rect.top + rect.height / 2, button: 0 };
  const pointer = { ...at, pointerId: 1, pointerType: "mouse", isPrimary: true };
  el.dispatchEvent(new PointerEvent("pointerover", pointer));
  el.dispatchEvent(new MouseEvent("mouseover", at));
  el.dispatchEvent(new PointerEvent("pointerdown", { ...pointer, buttons: 1 }));
  el.dispatchEvent(new MouseEvent("mousedown", { ...at, buttons: 1 }));
  el.focus?.({ preventScroll: true });
  el.dispatchEvent(new PointerEvent("pointerup", pointer));
  el.dispatchEvent(new MouseEvent("mouseup", at));
  el.dispatchEvent(new MouseEvent("click", { ...at, detail: 1 }));
}

async function applyOnNaukriJobPage(run) {
  const job = run.queue[run.index];
  run.phase = "applying";
  saveNaukriRun(run);
  addNaukriFeed(ICONS.target, `Opened <strong>${naukriEscape(job.title || "job")}</strong>${job.company ? ` at ${naukriEscape(job.company)}` : ""}.`);

  // The job page (and its Apply / company-site / Applied button) can take a while on a slow connection.
  setNaukriStatus("Loading job…");
  const ready = await naukriWhenReady(() => {
    const c = naukriApplyControls();
    return c.apply || c.companySite || c.alreadyApplied ? c : null;
  }, { baseMs: 20000, maxMs: 120000, expectedMs: 3000 });
  if (!ready.ok && ready.problem !== "timeout" && handleNaukriProblem(run, ready.problem)) return;
  const found = ready.ok ? ready.value : null;
  if (!found) return finishNaukriJob(run, job, "failed", "The job page didn't show an Apply button, even after waiting for it to load.");
  if (found.alreadyApplied) return finishNaukriJob(run, job, "skipped", "Already applied.");
  if (!found.apply && found.companySite) {
    holdNaukriCompanyJob(run, { ...job, type: "company" });
    return finishNaukriJob(run, job, "external", "Held in Company tab for manual apply + AI suggestions.");
  }

  // The live Apply button, once it can really be clicked: visible, enabled, still, not covered.
  const located = await naukriLocate(() => naukriApplyControls().apply, { baseMs: 8000, maxMs: 30000 });
  if (!located.ok) {
    if (located.problem !== "timeout" && handleNaukriProblem(run, located.problem)) return;
    return finishNaukriJob(run, job, "failed", "The Apply button never became clickable.");
  }
  let applyButton = located.value;

  // "Read" the job like a person: ring the Apply button and pause a moment.
  applyButton.style.outline = "3px solid #6047f5";
  applyButton.style.outlineOffset = "3px";
  setNaukriStatus("Reading job…");
  const reading = naukriRandom(NAUKRI_READ_JOB_MS);
  setNaukriWait("Reading the job", reading);
  await naukriSleep(reading);
  applyButton.style.outline = "";
  // Free applications first, then 1 Hire per application (charged by the portal only when Naukri confirms).
  if (!(await naukriHasHires())) {
    stopNaukriRun(NAUKRI_OUT_OF_HIRES_HTML);
    return;
  }

  // Strict Skill Matching on Job Page:
  const pageTech = naukriWantedTech(await loadNaukriUserSettings());
  if (pageTech.length > 0) {
    const jdText = document.querySelector(".styles_job-desc-container__txpYf, .styles_job-desc-container, [class*='job-desc'], .job-desc, .JD, article, main")?.textContent || document.body?.innerText || "";
    const pageText = `${jdText} ${job.title || ""}`.toLowerCase();
    const hasAnySkill = pageTech.some((s) => naukriHasWord(pageText, s));
    if (!hasAnySkill) {
      return finishNaukriJob(run, job, "skipped", `Job description has none of your skills (${pageTech.slice(0, 4).join(", ")})`);
    }
  }

  // The page may have re-rendered while we read: use the current, clickable button.
  if (!naukriActionable(applyButton)) {
    const again = await naukriLocate(() => naukriApplyControls().apply, { baseMs: 5000, maxMs: 20000 });
    if (!again.ok) return finishNaukriJob(run, job, "failed", "The Apply button disappeared before it could be clicked.");
    applyButton = again.value;
  }

  // Click exactly #apply-button (never its container: Save sits next to it), the way a mouse does.
  naukriLastApplyMessage = null;
  const clickedAt = Date.now();
  naukriPress(applyButton);
  addNaukriFeed(ICONS.bolt, "Clicked <strong>Apply</strong>, waiting for Naukri…");

  // Did Naukri react? Its apply request starting, the chatbot, or the confirmation page. On a slow connection
  // that can take a while; only when nothing at all happened is Apply pressed once more.
  const reacted = () =>
    isNaukriApplyConfirmationPage() || naukriChatbot() || naukriNet().applyStartedAt >= clickedAt || (naukriLastApplyMessage && naukriLastApplyMessage.at >= clickedAt);
  if (!(await naukriWaitWhileBusy(reacted, { baseMs: 6000, maxMs: 30000 }))) {
    const again = naukriApplyControls().apply;
    if (again && naukriActionable(again) && !naukriLeaving) {
      addNaukriFeed(ICONS.bolt, "Naukri didn't react to the click, pressing Apply once more…");
      naukriPress(again);
    }
  }

  // Usually Apply loads Naukri's confirmation page (/myapply/saveApply...), which ends this page; the
  // run tick reads the result there. The checks below cover answers shown on the job page itself.
  const outcome = await naukriWaitWhileBusy(() => {
    if (isNaukriApplyConfirmationPage()) return { kind: "confirmation-page" };
    const message = naukriLastApplyMessage && naukriLastApplyMessage.at >= clickedAt ? naukriLastApplyMessage : null;
    if (message) {
      const quota = message.customErrorCode === 403009 || /quota/i.test(message.message);
      if (quota) return { kind: "quota" };
      const mine = message.jobs.find((j) => j.jobId === job.jobId) || message.jobs[0];
      if (mine?.questions) return { kind: "questions" };
      if (message.httpStatus >= 400) return { kind: "failed", detail: `Naukri answered ${message.httpStatus}${naukriClean(mine?.message || message.message) ? `: "${naukriClean(mine?.message || message.message).slice(0, 200)}"` : ""}.` };
    }
    if (naukriChatbot()) return { kind: "questions" };
    const proof = naukriAppliedProof(job, clickedAt);
    return proof ? { kind: "applied", proof } : null;
  }, { baseMs: 25000, maxMs: 120000, expectedMs: 4000 });

  if (outcome?.kind === "confirmation-page") return; // the tick handles the confirmation page
  if (outcome?.kind === "quota") {
    stopNaukriRun("Naukri says today's application quota is used up. Stopped; try again tomorrow.");
    return;
  }
  if (outcome?.kind === "questions") {
    addNaukriFeed(ICONS.sparkle, "The recruiter has questions: answering from your answer bank…");
    const chat = await answerNaukriChatbot();
    if (chat === "confirmation") return; // the tick reads the confirmation page
    if (chat === "skip-unmatched-skill") return finishNaukriJob(run, job, "skipped", "Recruiter question requires unmatched skill outside your profile.");
    if (chat === "manual-timeout") return finishNaukriJob(run, job, "failed", "A recruiter question waited 3 minutes without an answer.");
    // "Thank you for your responses" is not the application yet: Naukri submits a few seconds later and
    // then opens its confirmation page. Stay on the job page until Naukri itself confirms.
    const confirmMs = naukriTimeout(45000, 150000);
    addNaukriFeed(ICONS.clock, "All questions answered, waiting for Naukri to confirm…");
    setNaukriWait("Waiting for Naukri to confirm (at most)", confirmMs);
    const proof = await naukriWaitWhileBusy(() => naukriAppliedProof(job, clickedAt), { baseMs: 45000, maxMs: 150000, everyMs: 500, expectedMs: 4000 });
    if (proof === "confirmation-page") return; // the tick reads the confirmation page
    if (proof) {
      // Let Naukri finish and open its own confirmation page rather than leaving under it.
      const page = await naukriWaitWhileBusy(() => (isNaukriApplyConfirmationPage() ? "confirmation-page" : null), { baseMs: 8000, maxMs: 30000 });
      if (page) return;
      return finishNaukriApplied(run, job, proof);
    }
    const said = naukriSaidAbout(loadNaukriRun(), job);
    return finishNaukriJob(run, job, "failed", `Answered the questions, but Naukri did not confirm within ${Math.round(confirmMs / 1000)} s${said ? `. Naukri says: "${said}"` : ""}. Open the job to check whether it went through.`);
  }
  if (outcome?.kind === "applied") {
    // Naukri usually still opens its confirmation page after its apply call: give it the chance.
    const page = await naukriWaitWhileBusy(() => (isNaukriApplyConfirmationPage() ? "confirmation-page" : null), { baseMs: 8000, maxMs: 30000 });
    if (page) return;
    return finishNaukriApplied(run, job, outcome.proof);
  }
  if (!outcome && naukriPageProblem() && handleNaukriProblem(run, naukriPageProblem())) return;
  const said = naukriSaidAbout(loadNaukriRun(), job);
  return finishNaukriJob(run, job, "failed", outcome?.detail || `No answer from Naukri after clicking Apply, even after waiting${said ? `. Naukri says: "${said}"` : ""}. Open the job to check.`);
}

/**
 * Naukri's own proof that this job was applied, or null. Text on the page ("thank you for your
 * responses", "successfully apply") never counts: only Naukri's confirmation page, its apply call
 * answering 200 for this job, or the job switching to "Applied".
 */
function naukriAppliedProof(job, since) {
  if (isNaukriApplyConfirmationPage()) return "confirmation-page";
  const message = naukriLastApplyMessage && naukriLastApplyMessage.at >= since ? naukriLastApplyMessage : null;
  const mine = message && (message.jobs.find((j) => j.jobId === job.jobId) || message.jobs[0]);
  if (mine && Number(mine.status) === 200 && !mine.questions) return "api";
  const button = document.querySelector("#apply-button");
  if (document.querySelector("#already-applied") || (button && /^applied$/i.test(naukriClean(button.textContent)))) return "marked-applied";
  return null;
}

/**
 * What Naukri said about this job when it didn't apply: the message on its apply call (kept in the run),
 * else the visible message on the current page (error box / headline), never our own sidebar.
 */
function naukriSaidAbout(run, job) {
  if (run?.naukriSaid?.jobId === job.jobId && run.naukriSaid.text) return run.naukriSaid.text;
  const candidates = Array.from(document.querySelectorAll("[class*='error' i], [class*='msg' i], [class*='message' i], [class*='alert' i], [role='alert'], .header-content, h1, h2, h3"))
    .filter((el) => !el.closest(`#${PANEL_ID}`) && !el.closest(".cp-naukri-flag"))
    .map((el) => naukriClean(el.innerText || el.textContent))
    .filter((text) => text.length > 3 && text.length < 300);
  const text = candidates.find((t) => /error|not|unable|already|limit|quota|sorry|fail|could|expired|closed|invalid/i.test(t)) || candidates[0] || "";
  return text.slice(0, 200);
}

function finishNaukriApplied(run, job, proof) {
  countNaukriAppliedToday();
  const how = { api: "Naukri's apply call answered 200", "marked-applied": "the job now shows Applied" }[proof] || "Naukri confirmed it";
  return finishNaukriJob(run, job, "applied", `Applied: ${how}.`);
}

function finishNaukriJob(run, job, outcome, detail) {
  recordNaukriResult(run, job, outcome, detail);
  const icon = { applied: ICONS.check, skipped: ICONS.skip, failed: ICONS.alert, external: ICONS.sparkle, company: ICONS.sparkle }[outcome] || ICONS.sparkle;
  const label = { applied: "Applied", skipped: "Skipped", failed: "Failed", external: "Company site", company: "Company site" }[outcome] || outcome;
  addNaukriFeed(icon, `<strong>${label}:</strong> ${naukriEscape(job.title || "job")}. ${naukriEscape(detail)}`);
  const latest = loadNaukriRun();
  if (latest?.status !== "running" || !latest.returnUrl) return;
  // On Naukri's confirmation page, stay a few seconds (like a person reading it) before going back.
  if (isNaukriApplyConfirmationPage()) {
    naukriLeaving = true; // no more ticks on this page
    setNaukriStatus(outcome === "applied" ? "Applied" : label);
    const stay = naukriRandom(NAUKRI_CONFIRMATION_WAIT_MS);
    setNaukriWait("Staying on Naukri's confirmation page", stay, `Staying ${Math.round(stay / 1000)} s on Naukri's confirmation page.`);
    logNaukriNextPause();
    setTimeout(() => {
      if (loadNaukriRun()?.status === "running") location.href = latest.returnUrl;
      else naukriLeaving = false; // paused / stopped while waiting: stay here
    }, stay);
    return;
  }
  logNaukriNextPause();
  naukriGoTo(latest.returnUrl);
}

/**
 * The wait the run is in right now ("Reading the job", "Staying on Naukri's confirmation page", ...),
 * shown as a live countdown at the top of Activity. `logLine` also adds it to the log once.
 */
function setNaukriWait(label, ms, logLine) {
  const run = loadNaukriRun();
  if (!run) return;
  run.wait = { label, until: Date.now() + ms };
  saveNaukriRun(run);
  if (logLine) addNaukriFeed(ICONS.clock, naukriEscape(logLine));
  else renderNaukriPanel();
}

/** Log the human-pace pause before the next job / page (the countdown itself shows on the results page). */
function logNaukriNextPause() {
  const run = loadNaukriRun();
  if (!run || run.status !== "running") return;
  const seconds = Math.max(0, Math.round((run.nextAt - Date.now()) / 1000));
  const what = run.index >= run.queue.length ? "the next page" : "the next job";
  addNaukriFeed(ICONS.clock, `Waiting ${seconds} s before ${what} (human pace).`);
}

/**
 * Navigate for the run. If the page change doesn't happen (this script is still alive afterwards), try
 * again, then reload: a page that loads replaces this script, so the timers never fire then.
 */
async function naukriGoTo(url) {
  naukriLeaving = true;
  await naukriStore.writes;
  location.href = url;
  setTimeout(() => {
    location.assign(url);
    setTimeout(() => location.reload(), naukriTimeout(30000, 90000));
  }, naukriTimeout(30000, 90000));
}

// ------------------------------------------------------------------ run: tick (every second)
async function naukriRunTick() {
  const run = loadNaukriRun();
  if (!run || run.status !== "running" || naukriBusy || naukriLeaving) return;

  // Offline: hold everything (countdowns resume when the connection is back). Other page problems
  // (logged out, captcha, Naukri error page, expired job) are handled before anything else.
  const problem = naukriPageProblem();
  if (problem === "offline") {
    setNaukriStatus("Offline…");
    setNaukriWait("Waiting for the internet connection", 60000);
    return;
  }
  if (problem && !(isNaukriJobPage() && run.phase === "applying") && handleNaukriProblem(run, problem)) return;

  // Naukri's confirmation page after a click on Apply: the result is in the URL. Let it finish loading.
  if (isNaukriApplyConfirmationPage() && document.readyState !== "complete") {
    naukriBusy = true;
    try {
      await naukriWaitWhileBusy(() => document.readyState === "complete", { baseMs: 5000, maxMs: 30000, busy: () => true });
    } finally {
      naukriBusy = false;
    }
  }
  if (isNaukriApplyConfirmationPage()) {
    const job = run.queue[run.index];
    if (!job || run.phase !== "applying") {
      // Result already recorded on the job page: still stay a moment on the confirmation page.
      if (run.returnUrl) {
        naukriLeaving = true;
        setNaukriStatus("Applied");
        setTimeout(() => {
          if (loadNaukriRun()?.status === "running") location.href = run.returnUrl;
          else naukriLeaving = false;
        }, naukriRandom(NAUKRI_CONFIRMATION_WAIT_MS));
      }
      return;
    }
    const { jobIds, statuses } = readNaukriApplyConfirmation();
    const status = Number(statuses[job.jobId] ?? (jobIds.includes(job.jobId) ? statuses[jobIds[0]] : NaN));
    if (status === 200) {
      countNaukriAppliedToday();
      finishNaukriJob(run, job, "applied", "Applied: Naukri's confirmation page answered 200.");
    } else if (status === 403009 || /quota/i.test(document.body?.innerText || "")) {
      stopNaukriRun("Naukri says today's application quota is used up. Stopped; try again tomorrow.");
    } else if (Number.isFinite(status)) {
      const said = naukriSaidAbout(run, job);
      finishNaukriJob(run, job, "failed", `Naukri answered ${status} instead of 200 (applied)${said ? `: "${said}"` : ""}.`);
    } else {
      finishNaukriJob(run, job, "failed", "Naukri's confirmation page did not include this job. Open the job to check.");
    }
    return;
  }

  if (isNaukriJobPage()) {
    const job = run.queue[run.index];
    // Queue finished while on a job page: go back to the results, the summary is shown there.
    if (!job) {
      naukriGoTo(run.returnUrl);
      return;
    }
    if (naukriJobIdFromUrl(location.href) !== job.jobId) {
      // Another listing was opened (or SPA swapped the URL) — keep the run alive and return to the
      // intended job. Pausing here made it look like the extension "turned off" when switching jobs/tabs.
      addNaukriFeed(ICONS.target, `Back to the queued job: <strong>${naukriEscape(job.title || job.jobId)}</strong>…`);
      void naukriGoTo(job.url || run.returnUrl);
      return;
    }
    // "applying" left over from before a reload: Apply may already have been clicked, so never click
    // again; record it for a manual check and move on.
    if (run.phase === "applying") {
      finishNaukriJob(run, job, "failed", "The page reloaded while applying. Open the job to check whether it went through.");
      return;
    }
    naukriBusy = true;
    try {
      await applyOnNaukriJobPage(run);
    } finally {
      naukriBusy = false;
    }
    return;
  }

  if (!isNaukriJobsListPage()) {
    // Mid-run on an unrelated Naukri page (profile, home, etc.): keep going from the search tab.
    if (run.returnUrl && !naukriLeaving) {
      addNaukriFeed(ICONS.target, "Back to the search results to continue the run…");
      void naukriGoTo(run.returnUrl);
    }
    return;
  }

  // A new results page (next page / next job title): queue the jobs that fit the user's filters.
  if (run.needsQueue) {
    naukriBusy = true;
    try {
      await queueNaukriPage(run);
    } finally {
      naukriBusy = false;
    }
    return;
  }

  // Back from a job: show its card with the result once, before counting down to the next one.
  const last = run.results[run.results.length - 1];
  if (last && run.shownResult !== run.results.length) {
    run.shownResult = run.results.length;
    saveNaukriRun(run);
    const kind = last.outcome === "applied" ? "applied" : "done";
    const label = { applied: "Applied", skipped: "Skipped", failed: "Failed" }[last.outcome] || last.outcome;
    naukriBusy = true;
    try {
      flagNaukriCards();
      const card = spotlightNaukriCard(last.jobId, kind, label);
      await naukriSleep(2500);
      clearNaukriSpotlight(card);
    } finally {
      naukriBusy = false;
    }
    return;
  }

  const wait = run.nextAt - Date.now();
  if (run.index >= run.queue.length) {
    // This page is done: after the usual pause, the next page / next job title.
    setNaukriStatus(wait > 0 ? `Next page in ${Math.ceil(wait / 1000)}s` : "Next page…");
    if (wait <= 0) advanceNaukriSearch(run);
    return;
  }
  setNaukriStatus(wait > 0 ? `Next in ${Math.ceil(wait / 1000)}s` : "Opening…");
  if (wait > 0) return;

  // Go to the next card first, ring it, then open it.
  const next = run.queue[run.index];
  naukriBusy = true;
  try {
    spotlightNaukriCard(next.jobId, "next", `Opening next: ${next.title || "job"}`);
    setNaukriStatus("Opening…");
    setNaukriWait(`Opening ${next.title || "the next job"}`, NAUKRI_FOCUS_CARD_MS);
    await naukriSleep(NAUKRI_FOCUS_CARD_MS);
  } finally {
    naukriBusy = false;
  }
  const latest = loadNaukriRun();
  if (latest?.status !== "running") return; // paused / stopped while the card was shown
  latest.phase = "opening";
  saveNaukriRun(latest);
  naukriGoTo(next.url);
}

// ------------------------------------------------------------------ panel
function setNaukriStatus(text) {
  const badge = naukriPanel?.querySelector("#cp-status-badge");
  if (badge && badge.textContent !== text) badge.textContent = text;
}

const NAUKRI_RESULT_TAGS = { applied: "Applied", skipped: "Skipped", failed: "Failed", external: "Company site", company: "Company site" };

function naukriJobCardHtml(job, result) {
  const title = job.url
    ? `<a href="${naukriEscape(job.url)}" target="_blank" rel="noopener noreferrer">${naukriEscape(job.title || "Naukri job")}</a>`
    : naukriEscape(job.title || "Naukri job");
  const sub = [job.company, job.experience, job.location].filter(Boolean).map(naukriEscape).join(" · ");
  const good = result ? result.outcome === "applied" : job.applied;
  const isCompany =
    job.type === "company" ||
    result?.outcome === "external" ||
    result?.outcome === "company" ||
    /company site|held in company/i.test(String(result?.detail || ""));
  const tagText = result
    ? NAUKRI_RESULT_TAGS[result.outcome]
    : job.applied
      ? ""
      : { easy: "Easy Apply", "easy-questions": "Easy Apply · Questions", company: "Company site", unknown: "Type unknown" }[job.type];
  const tag = tagText ? `<span class="cp-job-tag">${tagText}</span>` : "";
  const note = result?.detail
    ? `<div class="cp-job-reason">${naukriEscape(result.detail)}</div>`
    : isCompany
      ? `<div class="cp-job-reason">${job.redirectHost ? `Applies on ${naukriEscape(job.redirectHost)} · ` : ""}Held for manual apply + AI suggestions</div>`
      : "";
  const openBtn = isCompany && job.url
    ? `<a class="cp-job-open" href="${naukriEscape(job.url)}" target="_blank" rel="noopener noreferrer">Open job</a>`
    : "";
  const icon = good ? ICONS.check : isCompany ? ICONS.sparkle : result ? ICONS.skip : ICONS.target;
  const cardClass = good ? "cp-job-applied" : isCompany ? "cp-job-company" : "cp-job-skipped";
  return `<div class="cp-job-card ${cardClass}"><span class="cp-job-icon">${icon}</span><div class="cp-job-main"><div class="cp-job-title">${title}${tag}</div><div class="cp-job-sub">${sub}</div>${job.posted ? `<div class="cp-job-sub">${naukriEscape(job.posted)}</div>` : ""}${note}${openBtn}</div></div>`;
}

function renderNaukriPanel() {
  if (!naukriPanel) return;
  const run = loadNaukriRun();
  if (isNaukriJobsListPage() && !naukriJobs.length) naukriJobs = readNaukriPageJobs();
  const results = run?.results || [];
  const appliedInRun = new Set(results.filter((r) => r.outcome === "applied").map((r) => r.jobId));
  const open = naukriJobs.filter((job) => !job.applied && !appliedInRun.has(job.jobId));
  const easyJobs = open.filter((job) => job.type !== "company");
  // Page company jobs + held during this run (persist after navigating away).
  const companyById = new Map();
  for (const job of open.filter((j) => j.type === "company")) companyById.set(job.jobId, job);
  for (const job of run?.companyHeld || []) {
    if (!job?.jobId || companyById.has(job.jobId)) continue;
    companyById.set(job.jobId, { ...job, type: "company" });
  }
  const companyJobs = [...companyById.values()];

  const counts = { jobs: easyJobs.length, company: companyJobs.length, results: results.length };
  for (const [tab, count] of Object.entries(counts)) {
    const badge = naukriPanel.querySelector(`#cp-count-${tab}`);
    if (badge) {
      badge.textContent = String(count);
      badge.hidden = !count;
    }
  }
  for (const tab of ["jobs", "company", "results", "feed"]) {
    naukriPanel.querySelector(`#cp-tab-${tab}`)?.classList.toggle("cp-active", naukriTab === tab);
  }

  // Controls: Start / Resume, Pause, Stop.
  const active = run?.status === "running" || run?.status === "paused";
  const startLabel = naukriPanel.querySelector("#cp-start span");
  if (startLabel) startLabel.textContent = run?.status === "paused" ? "Resume" : run?.status === "running" ? "Running…" : "Start";
  naukriPanel.querySelector("#cp-start").disabled = run?.status === "running";
  naukriPanel.querySelector("#cp-pause").disabled = run?.status !== "running";
  naukriPanel.querySelector("#cp-stop").disabled = !active;
  const filters = naukriPanel.querySelector("#cp-naukri-filters");
  if (filters && naukriUserSettings) {
    const text = `Your dashboard filters: ${naukriFiltersSummary(naukriUserSettings)}`;
    if (filters.textContent !== text) filters.textContent = text;
  }
  const today = naukriPanel.querySelector("#cp-today-text");
  const todayText = `Today: ${naukriAppliedToday()} applied · ${naukriHiresLabel()}`;
  if (today && today.textContent !== todayText) today.textContent = todayText;
  if (!active) setNaukriStatus(run?.status === "done" ? "Done" : run?.status === "stopped" ? "Stopped" : "Idle");
  else if (run.status === "paused") setNaukriStatus("Paused");
  else if (isNaukriJobPage()) setNaukriStatus("Applying…");

  const log = naukriPanel.querySelector("#cp-log");
  if (!log) return;
  const empty = (icon, text) => `<div class="cp-empty-state"><span>${icon}</span><span>${text}</span></div>`;
  let html;
  if (naukriTab === "jobs") {
    html = easyJobs.length ? easyJobs.map((job) => naukriJobCardHtml(job)).join("") : empty(ICONS.search, "No Easy Apply jobs on this page yet. Open a Naukri search results page.");
  } else if (naukriTab === "company") {
    html = companyJobs.length
      ? companyJobs.map((job) => naukriJobCardHtml(job)).join("")
      : empty(ICONS.sparkle, "No company-site jobs held yet. When Naukri says Apply on company site, they appear here for manual apply + AI suggestions.");
  } else if (naukriTab === "results") {
    html = results.length ? [...results].reverse().map((r) => naukriJobCardHtml(r, r)).join("") : empty(ICONS.check, "Results of the current run show here.");
  } else {
    const feed = run?.feed || [];
    html = feed.length
      ? [...feed]
          .reverse()
          .map((item) => `<div class="cp-ai-card"><span class="cp-ai-icon">${item.icon}</span><span class="cp-ai-text">${item.html}</span><span class="cp-ai-time">${naukriEscape(item.time)}</span></div>`)
          .join("")
      : empty(ICONS.sparkle, "Naukri Copilot is standing by. Press <strong>Start</strong> to apply to the Easy Apply jobs on this page.");
  }

  // Live countdown of the current wait in its own bar: only its text changes each second, so the list
  // below is not rebuilt (rebuilding it replays every card's fade-in and makes the log blink).
  const waitBar = naukriPanel.querySelector("#cp-naukri-wait");
  if (waitBar) {
    const now = Date.now();
    let wait = null;
    if (run?.status === "running") {
      if (run.wait && run.wait.until > now) wait = run.wait;
      else if (isNaukriJobsListPage() && !run.needsQueue && run.nextAt > now) wait = { label: run.index >= run.queue.length ? "Next page in" : "Next job in", until: run.nextAt };
    }
    const text = wait ? `${wait.label}: ${Math.ceil((wait.until - now) / 1000)}s` : "";
    const label = waitBar.querySelector(".cp-naukri-wait-text");
    if (label && label.textContent !== text) label.textContent = text;
    // style.display, not the hidden attribute: the bar's inline display:flex would override [hidden].
    waitBar.style.display = text ? "flex" : "none";
  }
  if (log.dataset.html !== html) {
    log.innerHTML = html;
    log.dataset.html = html;
  }
}

function syncNaukriPageShift() {
  if (!document.body) return;
  const docked = naukriPanel && !naukriPanel.classList.contains("cp-sidebar-collapsed");
  document.documentElement.style.setProperty("--cp-sidebar-width", `${NAUKRI_PANEL_WIDTH}px`);
  document.body.style.marginRight = docked ? `${NAUKRI_PANEL_WIDTH}px` : "";
  document.body.classList.toggle("cp-has-docked-sidebar", Boolean(docked));
}

function mountNaukriPanel() {
  if (document.getElementById(PANEL_ID)) return;
  const prefs = naukriRead(localStorage, NAUKRI_PREFS_KEY, { collapsed: false });

  const toggle = document.createElement("button");
  toggle.id = TOGGLE_ID;
  toggle.title = "AutoApply CV Copilot";
  toggle.setAttribute("aria-label", "AutoApply CV Copilot");
  toggle.innerHTML = `<img src="${naukriAssetUrl("icons/icon32.png")}" alt="" width="26" height="26" style="display:block;margin:0 auto;border-radius:10px" /><span style="font-weight:700">Copilot</span>`;
  toggle.addEventListener("click", () => {
    naukriPanel?.classList.toggle("cp-sidebar-collapsed");
    naukriWrite(localStorage, NAUKRI_PREFS_KEY, { collapsed: naukriPanel?.classList.contains("cp-sidebar-collapsed") });
    syncNaukriPageShift();
  });
  (document.body || document.documentElement).appendChild(toggle);

  const panel = document.createElement("div");
  panel.id = PANEL_ID;
  panel.innerHTML = `
    <div class="cp-head">
      <div class="cp-brand">
        <div class="cp-orb"><img class="cp-orb-img" alt="" src="${naukriAssetUrl("icons/icon48.png")}" /></div>
        <div>
          <div class="cp-title">AutoApply CV <span class="cp-ai-sparkle">${ICONS.sparkle}</span></div>
          <div class="cp-sub">Naukri Copilot · Beta</div>
        </div>
      </div>
      <div class="cp-head-right">
        <div class="cp-badge" id="cp-status-badge">Idle</div>
        <div class="cp-window-actions">
          <button id="cp-clear-logs" class="cp-icon-btn" title="Clear results">${ICONS.trash}</button>
        </div>
      </div>
    </div>
    <div class="cp-controls">
      <div class="cp-run-mode">
        <div class="cp-metric-pill cp-metric-quota" title="Unlimited Applications"><span class="cp-svg-icon cp-icon-primary">${ICONS.bolt}</span><span id="cp-today-text">Today: 0 applied</span></div>
        <span class="cp-run-mode-chip" title="Start applies for real: on Naukri, Apply sends the application at once">Live</span>
      </div>
      <div id="cp-naukri-filters" title="Synced from your AutoApply CV dashboard: target job titles, skills and keywords, exclude words, experience" style="font-size:11px;color:#6b7280;margin:-2px 0 6px">Your dashboard filters: loading…</div>
      <div class="cp-panel-filters" style="display:grid;grid-template-columns:1fr 1fr;gap:6px 8px;margin:4px 0 8px;padding:8px 10px;background:#f8fafc;border:1px solid #e2e8f0;border-radius:10px">
        <div style="display:flex;flex-direction:column;gap:2px">
          <label style="font:700 9.5px system-ui;text-transform:uppercase;color:#64748b" for="cp-naukri-date">Date Posted</label>
          <select id="cp-naukri-date" style="padding:3px 6px;font:500 11px system-ui;background:#fff;border:1px solid #cbd5e1;border-radius:6px;outline:none;cursor:pointer">
            <option value="Past 24 hours">Past 24 hours</option>
            <option value="Past week">Past week</option>
            <option value="Past month">Past month</option>
            <option value="Any time">Any time</option>
          </select>
        </div>
        <div style="display:flex;flex-direction:column;gap:2px">
          <label style="font:700 9.5px system-ui;text-transform:uppercase;color:#64748b" for="cp-naukri-exp">Experience</label>
          <select id="cp-naukri-exp" style="padding:3px 6px;font:500 11px system-ui;background:#fff;border:1px solid #cbd5e1;border-radius:6px;outline:none;cursor:pointer">
            <option value="0">0 yrs (Fresher)</option>
            <option value="1">1 year</option>
            <option value="2">2 years</option>
            <option value="3">3 years</option>
            <option value="4">4 years</option>
            <option value="5">5 years</option>
            <option value="6">6 years</option>
            <option value="7">7 years</option>
            <option value="8">8+ years</option>
            <option value="10">10+ years</option>
          </select>
        </div>
        <div style="display:flex;flex-direction:column;gap:2px">
          <label style="font:700 9.5px system-ui;text-transform:uppercase;color:#64748b" for="cp-naukri-jobtype">Job Type</label>
          <select id="cp-naukri-jobtype" style="padding:3px 6px;font:500 11px system-ui;background:#fff;border:1px solid #cbd5e1;border-radius:6px;outline:none;cursor:pointer">
            <option value="all">All Types</option>
            <option value="Full-time">Full-time</option>
            <option value="Part-time">Part-time</option>
            <option value="Contract">Contract</option>
            <option value="Temporary">Temporary</option>
            <option value="Internship">Internship</option>
          </select>
        </div>
        <div style="display:flex;flex-direction:column;gap:2px">
          <label style="font:700 9.5px system-ui;text-transform:uppercase;color:#64748b" for="cp-naukri-workmode">Workplace</label>
          <select id="cp-naukri-workmode" style="padding:3px 6px;font:500 11px system-ui;background:#fff;border:1px solid #cbd5e1;border-radius:6px;outline:none;cursor:pointer">
            <option value="all">All Modes</option>
            <option value="Remote">Remote</option>
            <option value="Hybrid">Hybrid</option>
            <option value="On-site">On-site</option>
          </select>
        </div>
      </div>
      <div class="cp-quick">
        <button id="cp-start" class="cp-btn-start">${ICONS.play} <span>Start</span></button>
        <button id="cp-pause" class="cp-btn-pause">${ICONS.pause} <span>Pause</span></button>
        <button id="cp-stop" class="cp-btn-stop">${ICONS.stop} <span>Stop</span></button>
      </div>
    </div>
    <div class="cp-tab-bar">
      <button id="cp-tab-jobs" class="cp-tab"><span>Easy Apply</span><b class="cp-tab-count" id="cp-count-jobs" hidden>0</b></button>
      <button id="cp-tab-company" class="cp-tab" title="Company website jobs held for manual apply"><span>Company</span><b class="cp-tab-count" id="cp-count-company" hidden>0</b></button>
      <button id="cp-tab-results" class="cp-tab"><span>Results</span><b class="cp-tab-count" id="cp-count-results" hidden>0</b></button>
      <button id="cp-tab-feed" class="cp-tab cp-active"><span>Activity</span></button>
    </div>
    <div id="cp-naukri-wait" style="display:none;margin:0 12px 8px;padding:7px 12px;border:1px solid #d4ccff;border-radius:10px;background:#f4f2ff;color:#4f38e0;font:600 12px/1.4 system-ui,-apple-system,Segoe UI,sans-serif;align-items:center;gap:8px"><span style="display:inline-flex">${ICONS.clock}</span><span class="cp-naukri-wait-text"></span></div>
    <div class="cp-log" id="cp-log" aria-live="polite"></div>
  `;
  panel.style.top = "0";
  panel.style.right = "0";
  panel.style.bottom = "0";
  panel.style.left = "auto";
  panel.style.width = `${NAUKRI_PANEL_WIDTH}px`;
  panel.style.zIndex = "2147483646";
  if (prefs.collapsed) panel.classList.add("cp-sidebar-collapsed");
  (document.body || document.documentElement).appendChild(panel);
  naukriPanel = panel;

  panel.querySelector("#cp-start").addEventListener("click", () => void startNaukriRun());
  panel.querySelector("#cp-pause").addEventListener("click", () => pauseNaukriRun());
  panel.querySelector("#cp-stop").addEventListener("click", () => stopNaukriRun());
  panel.querySelector("#cp-clear-logs").addEventListener("click", () => {
    const run = loadNaukriRun();
    if (run?.status === "running" || run?.status === "paused") return;
    saveNaukriRun(null);
    renderNaukriPanel();
  });
  for (const tab of ["jobs", "company", "results", "feed"]) {
    panel.querySelector(`#cp-tab-${tab}`).addEventListener("click", () => {
      naukriTab = tab;
      renderNaukriPanel();
    });
  }

  naukriTab = "feed";
  renderNaukriPanel();
  syncNaukriPageShift();

  const dateSel = panel.querySelector("#cp-naukri-date");
  const expSel = panel.querySelector("#cp-naukri-exp");
  const typeSel = panel.querySelector("#cp-naukri-jobtype");
  const modeSel = panel.querySelector("#cp-naukri-workmode");

  const syncNaukriCriteria = (settings) => {
    if (!settings) return;
    if (dateSel && settings.datePosted) dateSel.value = settings.datePosted;
    if (expSel) {
      const y = String(settings.yearsOfExperienceAnswer || (Number(settings.currentExperience) >= 0 ? settings.currentExperience : "3"));
      if (expSel.querySelector(`option[value="${y}"]`)) expSel.value = y;
      else if (Number(y) >= 8) expSel.value = Number(y) >= 10 ? "10" : "8";
    }
    if (typeSel) {
      const types = Array.isArray(settings.jobType) ? settings.jobType : [];
      typeSel.value = types.length ? types[0] : "all";
    }
    if (modeSel) {
      const modes = Array.isArray(settings.onSite) ? settings.onSite : [];
      modeSel.value = modes.length ? modes[0] : "all";
    }
  };

  const onNaukriCriteriaChanged = async () => {
    const patch = {
      datePosted: dateSel?.value || "Past week",
      yearsOfExperienceAnswer: String(expSel?.value || "3"),
      currentExperience: Number(expSel?.value || 3),
      jobType: typeSel?.value === "all" ? [] : [typeSel.value],
      onSite: modeSel?.value === "all" ? [] : [modeSel.value],
    };
    naukriUserSettings = { ...(naukriUserSettings || {}), ...patch };
    chrome.runtime.sendMessage({ type: "CP_SAVE_SETTINGS", settings: patch }, () => void chrome.runtime.lastError);
    renderNaukriPanel();
    addNaukriFeed(ICONS.target, `Filter updated: <strong>${patch.datePosted}</strong> · <strong>${patch.yearsOfExperienceAnswer} yrs exp</strong> · <strong>${typeSel?.value || "All"}</strong> · <strong>${modeSel?.value || "All"}</strong>`);

    // Auto-update URL on search page
    if (isNaukriJobsListPage()) {
      try {
        const u = new URL(location.href);
        let changed = false;
        if (u.searchParams.get("experience") !== patch.yearsOfExperienceAnswer) {
          u.searchParams.set("experience", patch.yearsOfExperienceAnswer);
          changed = true;
        }
        const wfhMap = { "Remote": "2", "Hybrid": "3", "On-site": "0" };
        const wfh = wfhMap[modeSel?.value];
        if (wfh && u.searchParams.get("wfhType") !== wfh) {
          u.searchParams.set("wfhType", wfh);
          changed = true;
        }
        const ageMap = { "Past 24 hours": "1", "Past week": "7", "Past month": "30" };
        const age = ageMap[patch.datePosted];
        if (age && u.searchParams.get("jobAge") !== age) {
          u.searchParams.set("jobAge", age);
          changed = true;
        }
        if (changed) {
          location.replace(u.toString());
        }
      } catch {}
    }
  };

  dateSel?.addEventListener("change", onNaukriCriteriaChanged);
  expSel?.addEventListener("change", onNaukriCriteriaChanged);
  typeSel?.addEventListener("change", onNaukriCriteriaChanged);
  modeSel?.addEventListener("change", onNaukriCriteriaChanged);

  void loadNaukriUserSettings().then((s) => {
    syncNaukriCriteria(s);
    renderNaukriPanel();
  });
  void naukriHasHires().then(() => renderNaukriPanel());
}

function unmountNaukriPanel() {
  for (const flag of document.querySelectorAll(".cp-naukri-flag")) flag.remove();
  document.getElementById(PANEL_ID)?.remove();
  document.getElementById(TOGGLE_ID)?.remove();
  naukriPanel = null;
  naukriJobs = [];
  if (document.body) {
    document.body.style.marginRight = "";
    document.body.classList.remove("cp-has-docked-sidebar");
  }
}

// ------------------------------------------------------------------ init
// Naukri is a single-page app: keep the sidebar in step with the URL, and drive the run every second.
(async () => {
  await loadNaukriStore();
  // Another Naukri tab (or this tab after a navigation) may own the latest run — stay in sync.
  try {
    chrome.storage.onChanged.addListener((changes, area) => {
      if (area !== "local" || !changes[NAUKRI_RUN_KEY]) return;
      const next = changes[NAUKRI_RUN_KEY].newValue;
      if (next?.writer === NAUKRI_PAGE_ID) return;
      naukriStore.run = next || null;
      naukriWrite(sessionStorage, NAUKRI_RUN_KEY, next || null);
      if (naukriPanel) renderNaukriPanel();
    });
  } catch {}

  let lastUrl = "";
  // Re-reading every card each second is wasted work while nothing changes: track page changes instead.
  let pageChanged = true;
  let lastPageRead = 0;
  new MutationObserver((records) => {
    if (records.some((r) => !(r.target?.nodeType === 1 && r.target.closest?.(`#${PANEL_ID}, .cp-naukri-flag, .cp-naukri-spot`)))) pageChanged = true;
  }).observe(document.documentElement, { childList: true, subtree: true });
  const sync = () => {
    const run = loadNaukriRun();
    const runActive = run?.status === "running" || run?.status === "paused";
    const justEnded = Date.now() - Number(run?.endedAt || 0) < 15 * 60000;
    // Keep the sidebar during an active (or just-ended) run on any Naukri page so tab switches
    // never make the extension look "off".
    const wantPanel =
      isNaukriJobsListPage() ||
      ((isNaukriJobPage() || isNaukriApplyConfirmationPage()) && (runActive || justEnded)) ||
      runActive ||
      justEnded;
    if (location.href !== lastUrl) {
      lastUrl = location.href;
      naukriJobs = [];
      if (!wantPanel) unmountNaukriPanel();
    }
    if (wantPanel) {
      mountNaukriPanel();
      if (isNaukriJobsListPage() && (pageChanged || Date.now() - lastPageRead > 5000)) {
        pageChanged = false;
        lastPageRead = Date.now();
        flagNaukriCards();
        naukriJobs = readNaukriPageJobs();
      }
      pollNaukriQuota();
      renderNaukriPanel();
    } else if (naukriPanel) {
      unmountNaukriPanel();
    }
    keepNaukriOverlaysVisible();
    void naukriRunTick();
  };
  sync();
  setInterval(sync, 1000);

  // Background tabs are heavily throttled by Chrome — that idle time is not a hang.
  document.addEventListener("visibilitychange", () => {
    if (document.hidden) return;
    const run = loadNaukriRun();
    if (!run || run.status !== "running") return;
    run.progressAt = Date.now();
    run.hiddenAt = null;
    saveNaukriRun(run);
    renderNaukriPanel();
  });
  document.addEventListener("visibilitychange", () => {
    if (!document.hidden) return;
    const run = loadNaukriRun();
    if (!run || run.status !== "running") return;
    run.hiddenAt = Date.now();
    saveNaukriRun(run);
  });

  // Stuck watchdog (like the LinkedIn module's no-progress recovery): nothing logged for minutes while
  // online means a step hung. Job page: record it for a manual check and go back; results: reload.
  // Skipped while the tab is in the background (Chrome pauses timers → false "no progress").
  let recovering = false;
  setInterval(() => {
    const run = loadNaukriRun();
    if (recovering || !run || run.status !== "running" || navigator.onLine === false) return;
    if (document.hidden || run.hiddenAt) return;
    const idleMs = Date.now() - Number(run.progressAt || Date.now());
    if (idleMs < naukriTimeout(4 * 60000, 12 * 60000)) return;
    recovering = true;
    const minutes = Math.round(idleMs / 60000);
    const job = run.queue?.[run.index];
    if (isNaukriJobPage() && job) {
      finishNaukriJob(run, job, "failed", `No progress for ${minutes} min on this job. Open it to check whether it went through.`);
    } else if (isNaukriJobsListPage()) {
      addNaukriFeed(ICONS.alert, `No progress for ${minutes} min, reloading the results page…`);
      naukriLeaving = true;
      location.reload();
    } else if (run.returnUrl) {
      addNaukriFeed(ICONS.alert, `No progress for ${minutes} min, going back to the results…`);
      void naukriGoTo(run.returnUrl);
    }
    recovering = false;
  }, 15000);
})();
