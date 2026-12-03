/*
 * Upwork Proposal Copilot (plan: docs/upwork-applier-plan.md in the dashboard repo)
 *
 * ASSIST MODE: Upwork's rules ban bots that send proposals, so this module never clicks Submit. It finds and
 * scores jobs, writes the cover letter, fills the form, and the user reviews and clicks Submit.
 *
 * Search page (/nx/search/jobs, /nx/find-work) = the watcher, ONE tab at a time:
 *   newest-first search with the dashboard's Upwork keywords (Keywords page) joined with OR
 *   --> read the job tiles --> new job ids only (seen list, 7 days), skip jobs older than 60 min
 *   --> hard filters + score (profile match, payment, spend, proposals, age) --> 50+: read the job's own page
 *   (activity box: last viewed by client, interviewing, invites, hires) --> 80+: FAST lane, draft + alert now;
 *   50-79: WATCH lane, re-check at 5 / 10 / 15 min while the draft is written; at 15 min "Ready to apply"
 *   if the score held, else dropped.
 *   Reload every 60-120 s (random), 3-5 min after 3 quiet reloads, quiet hours, daily cap, stop on captcha /
 *   logout. The background watchdog (cpUpworkWatchdog) reloads the tab if checks stop.
 * Job page (/jobs/~id): that job's score, activity, hidden client instructions and the draft.
 * Apply page (/proposals/job/~id/apply): fills the cover letter + extra questions (empty fields only), checks
 *   the client's hidden instructions and the first two lines, shows Connects. When the user clicks Submit,
 *   the proposal is logged to Applications (provider "upwork", not charged: Pro Connect feature).
 *
 * Upwork changes its markup often: selectors fall back to text patterns, and the job page is read from
 * both its page data (window.__NUXT__ JSON) and its text.
 */
(() => {
  if (window.__cpUpworkLoaded) return;
  window.__cpUpworkLoaded = true;

  const PREFS_KEY = "cpUpworkPrefs";
  const STATE_KEY = "cpUpworkState";
  // One id per TAB (kept across reloads in sessionStorage): the watcher tab stays the owner after each refresh.
  const PAGE_ID = (() => {
    const made = `${Date.now()}-${Math.random().toString(36).slice(2)}`;
    try {
      const saved = sessionStorage.getItem("cpuwTabId");
      if (saved) return saved;
      sessionStorage.setItem("cpuwTabId", made);
    } catch {
      // storage blocked: this page only
    }
    return made;
  })();
  const MARKER = "autoapply-module=upwork";

  const REFRESH_MS = [60000, 120000];
  const QUIET_REFRESH_MS = [180000, 300000];
  const QUIET_STREAK = 3;
  const CHECK_AT_MIN = [5, 10, 15];
  const MAX_WATCHED = 8; // every job goes through the full watch now (no fast lane)
  const MAX_JOB_AGE_MIN = 60;
  const DROP_FALL = 15;
  const DETAIL_GAP_MS = [3000, 8000];
  const OWNER_STALE_MS = 3 * 60 * 1000;
  const SEEN_KEEP_MS = 7 * 24 * 60 * 60 * 1000;
  const JOB_KEEP_MS = 24 * 60 * 60 * 1000;
  const LOGIN_ALERT_EVERY_MS = 6 * 60 * 60 * 1000;
  const CHALLENGE_TEXT = /verify you are (a )?human|are you a robot|unusual activity|security check|just a moment\.\.\./i;
  const SCAM_TEXT = /\b(whats\s?app|telegram|signal app|wechat|skype me|contact me (at|on)|crypto|usdt|bitcoin|pay(ment)? outside|outside (of )?upwork|off[- ]platform|send (me )?your (bank|card)|registration fee|deposit)\b/i;
  const GENERIC_OPENING = /^(hi|hello|hey|dear|greetings)\b[^.\n]{0,40}\b(i am|i'm|my name|this is)\b|^dear (sir|madam|hiring manager|client)|^(i am|i'm) (a|an)\b|^my name is/i;

  const DEFAULT_PREFS = {
    paymentVerifiedOnly: true,
    maxProposals: 10, // more proposals than this is a red flag: skipped, never Ready (0 = any)
    hourlyMin: 0,
    fixedMin: 0,
    minClientSpend: 0,
    minHireRate: 0,
    minScore: 50,
    readyFromMin: 25, // a job that passed every check shows in Ready from this many minutes after posting...
    readyUntilMin: 30, // ...until this many (then it's skipped: best window passed)
    quietStart: 1,
    quietEnd: 7,
    dailyRefreshCap: 600,
    dailyConnects: 40,
    whatsappAlerts: false,
    alertPhone: "",
    tone: "friendly",
    length: "short",
    customPrompt: "",
  };

  // ------------------------------------------------------------------ helpers
  const clean = (text) => String(text ?? "").replace(/\s+/g, " ").trim();
  const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));
  const random = ([min, max]) => Math.round(min + Math.random() * (max - min));
  const today = () => new Date().toISOString().slice(0, 10);
  const esc = (text) =>
    String(text ?? "")
      .replace(/&/g, "&amp;")
      .replace(/</g, "&lt;")
      .replace(/>/g, "&gt;")
      .replace(/"/g, "&quot;")
      .replace(/'/g, "&#039;");
  const norm = (text) => String(text || "").toLowerCase().replace(/[^a-z0-9+#.]+/g, " ").trim();

  function message(msg, timeoutMs = 8000) {
    return new Promise((resolve) => {
      const timer = setTimeout(() => resolve(null), timeoutMs);
      try {
        chrome.runtime.sendMessage(msg, (response) => {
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

  function storageGet(keys) {
    return new Promise((resolve) => {
      try {
        chrome.storage.local.get(keys, (data) => {
          void chrome.runtime.lastError;
          resolve(data || {});
        });
      } catch {
        resolve({});
      }
    });
  }

  function storageSet(obj) {
    return new Promise((resolve) => {
      try {
        chrome.storage.local.set(obj, () => {
          void chrome.runtime.lastError;
          resolve();
        });
      } catch {
        resolve();
      }
    });
  }

  /** Upwork job id: the "~0..." cipher in a job / apply URL. */
  function jobIdFrom(value) {
    const match = String(value || "").match(/~(0[0-9a-z]{9,})/i);
    return match ? `~${match[1].toLowerCase()}` : "";
  }
  const jobUrl = (id) => `https://www.upwork.com/jobs/${id}`;
  const applyUrl = (id) => `https://www.upwork.com/ab/proposals/job/${id}/apply/`;

  /** "3 minutes ago" / "yesterday" / "just now" -> minutes, else null. */
  function minutesAgo(text) {
    const t = String(text || "").toLowerCase();
    if (/just now|moments? ago|seconds? ago/.test(t)) return 0;
    if (/yesterday/.test(t)) return 1440;
    if (/last week/.test(t)) return 10080;
    if (/last month/.test(t)) return 43200;
    const m = t.match(/(\d+|an?|one)\s*(second|sec|minute|min|hour|hr|day|week|month)s?\s*ago/);
    if (!m) return null;
    const n = /^\d+$/.test(m[1]) ? Number(m[1]) : 1;
    const unit = { second: 0, sec: 0, minute: 1, min: 1, hour: 60, hr: 60, day: 1440, week: 10080, month: 43200 }[m[2]];
    return n * unit;
  }

  /** "$1.2K" / "$12,500" / "$900" -> number. */
  function money(text) {
    const m = String(text || "").match(/\$?\s*([\d.,]+)\s*([km])?/i);
    if (!m) return null;
    const n = Number(m[1].replace(/,/g, ""));
    if (!Number.isFinite(n)) return null;
    return n * ({ k: 1000, m: 1000000 }[String(m[2] || "").toLowerCase()] || 1);
  }

  function ageLabel(min) {
    if (min === null || min === undefined) return "";
    if (min < 1) return "just now";
    if (min < 60) return `${Math.round(min)} min ago`;
    if (min < 1440) return `${Math.round(min / 60)} h ago`;
    return `${Math.round(min / 1440)} d ago`;
  }

  // ------------------------------------------------------------------ prefs, state, dashboard settings
  let prefs = { ...DEFAULT_PREFS };
  let settings = {};
  let state = null;

  function emptyState() {
    return {
      watching: false,
      paused: false,
      pauseReason: "",
      lastCheckAt: 0,
      quietStreak: 0,
      refreshes: { date: today(), n: 0 },
      connects: { date: today(), n: 0 },
      captured: { date: today(), n: 0 },
      seen: {},
      seenWhy: {}, // why a seen job was never listed (too old / not your keywords), for the label on Upwork's card
      jobs: {},
      ownerId: "",
      ownerBeat: 0,
      loginAlertAt: 0,
      pendingSubmit: null,
      sleepUntil: 0,
    };
  }

  async function loadAll() {
    const data = await storageGet([PREFS_KEY, STATE_KEY]);
    prefs = { ...DEFAULT_PREFS, ...(data[PREFS_KEY] || {}) };
    state = { ...emptyState(), ...(data[STATE_KEY] || {}) };
    for (const key of ["refreshes", "connects", "captured"]) {
      if (state[key]?.date !== today()) state[key] = { date: today(), n: 0 };
    }
  }

  /**
   * Read-modify-write on the freshest stored state (several Upwork tabs can be open). Writes from this page
   * run one at a time: the heartbeat, the watcher and a draft finishing must never save over each other.
   */
  let stateLock = Promise.resolve();
  function updateState(fn) {
    const run = stateLock.then(async () => {
      const data = await storageGet([STATE_KEY]);
      const fresh = { ...emptyState(), ...(data[STATE_KEY] || {}) };
      for (const key of ["refreshes", "connects", "captured"]) {
        if (fresh[key]?.date !== today()) fresh[key] = { date: today(), n: 0 };
      }
      fn(fresh);
      prune(fresh);
      state = fresh;
      await storageSet({ [STATE_KEY]: fresh });
      return fresh;
    });
    stateLock = run.catch(() => null);
    return run;
  }

  function prune(s) {
    const now = Date.now();
    for (const [id, at] of Object.entries(s.seen)) if (now - at > SEEN_KEEP_MS) delete s.seen[id];
    s.seenWhy = s.seenWhy || {};
    for (const id of Object.keys(s.seenWhy)) if (!s.seen[id]) delete s.seenWhy[id];
    const jobs = Object.values(s.jobs).sort((a, b) => b.capturedAt - a.capturedAt);
    for (const job of jobs) {
      const keep = ["watch", "queued", "fast", "ready"].includes(job.lane) || now - job.capturedAt < JOB_KEEP_MS;
      if (!keep) delete s.jobs[job.id];
    }
    for (const job of Object.values(s.jobs).sort((a, b) => b.capturedAt - a.capturedAt).slice(150)) delete s.jobs[job.id];
  }

  async function savePrefs(next) {
    prefs = { ...DEFAULT_PREFS, ...next };
    await storageSet({ [PREFS_KEY]: prefs });
  }

  async function loadSettings() {
    const response = await message({ type: "CP_GET_BOOTSTRAP" }, 5000);
    if (response?.settings) settings = response.settings;
    if (!prefs.alertPhone && settings.phoneNumber) {
      prefs.alertPhone = `${String(settings.phoneCountryCode || "").replace(/\D/g, "")}${String(settings.phoneNumber || "").replace(/\D/g, "")}`;
    }
  }

  const list = (value) => (Array.isArray(value) ? value : String(value || "").split(/[,;\n]+/)).map(clean).filter(Boolean);

  /**
   * ONLY the dashboard's Upwork Micro-Niche Keywords (Keywords page) are used for Upwork: no job titles, skills
   * or AI keywords. The list is unlimited and never goes into the URL: the search is ALL newest Upwork jobs
   * (50 per page) and every new job is matched here against every keyword, so any size of list is checked
   * on each 1-2 minute refresh.
   */
  const JOBS_PER_PAGE = 50; // the most Upwork's search page offers (10 / 20 / 50)
  function upworkKeywords() {
    const seen = new Set();
    return list(settings.upworkKeywords).filter((k) => !seen.has(k.toLowerCase()) && seen.add(k.toLowerCase()));
  }

  /**
   * Words that mean "this job fits me": the Upwork keywords only, as match patterns. A joined-up keyword also
   * matches its words ("ShopifyApps" = "shopify apps", "ASPNet" = "asp net", "NextJS" = "next js" / "next.js").
   */
  const escapeRe = (text) => text.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
  let termCache = { key: "", terms: [] };
  function profileTerms() {
    const all = upworkKeywords();
    const key = all.join("|");
    if (termCache.key === key) return termCache.terms;
    const terms = [];
    const seen = new Set();
    for (const keyword of all) {
      const split = keyword.replace(/([a-z0-9])([A-Z])/g, "$1 $2").replace(/([A-Z]+)([A-Z][a-z])/g, "$1 $2");
      const variants = [...new Set([norm(keyword), norm(split)])].filter((v) => v.length >= 2);
      if (!variants.length || seen.has(variants[0])) continue;
      seen.add(variants[0]);
      terms.push({ label: keyword, re: new RegExp(`(^|\\s)(${variants.map(escapeRe).join("|")})(\\s|$)`) });
    }
    termCache = { key, terms };
    return terms;
  }
  const NO_MATCH_SKIP = "No match with your Upwork keywords";

  /** All newest jobs, no keywords: https://www.upwork.com/nx/search/jobs/?sort=recency&per_page=50&payment_verified=1 */
  function searchUrl() {
    const params = new URLSearchParams({ sort: "recency", per_page: String(JOBS_PER_PAGE) });
    if (prefs.paymentVerifiedOnly) params.set("payment_verified", "1");
    return `https://www.upwork.com/nx/search/jobs/?${params.toString()}#${MARKER}`;
  }

  function quietNow() {
    const start = Number(prefs.quietStart);
    const end = Number(prefs.quietEnd);
    if (!Number.isInteger(start) || !Number.isInteger(end) || start === end) return false;
    if (start < 0 || start > 23 || end < 0 || end > 23) return false;
    const hour = new Date().getHours();
    return start < end ? hour >= start && hour < end : hour >= start || hour < end;
  }

  // ------------------------------------------------------------------ pages
  const isSearchPage = () => /^\/nx\/(search\/jobs|find-work)/i.test(location.pathname);
  const isApplyPage = () => /\/proposals\/job\/~0[0-9a-z]+\/apply/i.test(location.pathname);
  const isJobPage = () => !isApplyPage() && !isSearchPage() && Boolean(jobIdFrom(location.pathname));
  const isLoginPage = () => /\/ab\/account-security\/login|\/login\b/i.test(location.pathname);
  const pageChallenged = () => CHALLENGE_TEXT.test(document.title) || CHALLENGE_TEXT.test(clean(document.body?.innerText || "").slice(0, 3000));

  // ------------------------------------------------------------------ reading job tiles (search page)
  function findTiles() {
    const tiles = new Map();
    for (const link of document.querySelectorAll('a[href*="/jobs/"]')) {
      const id = jobIdFrom(link.getAttribute("href"));
      if (!id || tiles.has(id)) continue;
      // The WHOLE job card (posted time, budget, client): the outer tile first, a header section only as a last resort.
      const tile =
        link.closest("article") ||
        link.closest('[data-test*="JobTile"]') ||
        link.closest("[data-ev-job-uid]") ||
        link.closest("li") ||
        link.closest("section.air3-card-section") ||
        link.parentElement?.parentElement?.parentElement;
      if (!tile || tile === document.body) continue;
      tiles.set(id, { id, tile, link });
    }
    return [...tiles.values()];
  }

  function readTile({ id, tile, link }) {
    // Our own label on the card ("Skipped · Posted 10 h ago ...") is not Upwork's text: leave it out.
    const flagText = tile.querySelector(".cpuw-tile-flag")?.textContent || "";
    const text = clean((tile.innerText || tile.textContent || "").replace(flagText, ""));
    const title = clean(link.textContent) || clean(tile.querySelector("h2, h3, h4")?.textContent);
    const postedText = (text.match(/posted\s+((?:\d+|an?|one)\s*\w+\s+ago|yesterday|just now|last week)/i) || text.match(/((?:\d+|an?)\s*(?:second|minute|hour|day|week)s?\s+ago|yesterday|just now)/i) || [])[1] || "";
    const postedMin = minutesAgo(postedText);
    const hourly = text.match(/hourly(?::?\s*\$([\d.]+)\s*(?:-|to)\s*\$([\d.]+))?/i);
    const fixedBudget = text.match(/(?:est\.?\s*budget|budget)\s*:?\s*\$([\d.,]+\s*[km]?)/i);
    const proposals = (text.match(/proposals\s*:?\s*(less than 5|\d+\s*to\s*\d+|\d+\+|\d+)/i) || [])[1] || "";
    const skills = [...tile.querySelectorAll('[data-test="token"], .air3-token, [data-test="attr-item"]')].map((el) => clean(el.textContent)).filter((s) => s && s.length < 40);
    const snippetEl = tile.querySelector('[data-test*="Description"], [data-test*="description"], .air3-line-clamp, p');
    return {
      id,
      title,
      url: jobUrl(id),
      // null = not on the tile: the job page fills it in (never guessed as "just now").
      postedAt: postedMin === null ? null : Date.now() - postedMin * 60000,
      jobType: hourly ? "hourly" : /fixed[- ]price/i.test(text) ? "fixed" : "",
      hourly: hourly && hourly[1] ? [Number(hourly[1]), Number(hourly[2])] : null,
      fixed: fixedBudget ? money(fixedBudget[1]) : null,
      budgetText: hourly && hourly[1] ? `$${hourly[1]}-$${hourly[2]}/hr` : fixedBudget ? `$${clean(fixedBudget[1])} fixed` : hourly ? "Hourly" : "",
      payment: /payment (method )?verified/i.test(text) ? true : /payment (method )?(un|not )verified/i.test(text) ? false : null,
      spent: (() => {
        const m = text.match(/\$([\d.,]+\s*[km]?)\+?\s*(?:total\s+)?spent/i);
        return m ? money(m[1]) : null;
      })(),
      proposals,
      proposalsMax: proposalsMax(proposals),
      rating: Number((text.match(/rating is ([\d.]+) out of 5/i) || [])[1]) || null,
      country: clean(tile.querySelector('[data-test*="location"]')?.textContent).replace(/^location\s*/i, ""),
      level: (text.match(/\b(entry level|intermediate|expert)\b/i) || [])[1] || "",
      skills: [...new Set(skills)].slice(0, 20),
      snippet: clean(snippetEl?.textContent || "").slice(0, 1500) || text.slice(0, 800),
    };
  }

  /** Minutes since the job was posted, or null when Upwork didn't say. */
  const jobAgeMin = (job) => (job?.postedAt ? (Date.now() - job.postedAt) / 60000 : null);

  function proposalsMax(text) {
    const t = String(text || "").toLowerCase();
    if (!t) return null;
    if (t.includes("less than 5")) return 4;
    const range = t.match(/(\d+)\s*to\s*(\d+)/);
    if (range) return Number(range[2]);
    const n = t.match(/(\d+)/);
    return n ? Number(n[1]) : null;
  }

  // ------------------------------------------------------------------ the job's own page (activity box)
  let detailChain = Promise.resolve();
  let lastDetailAt = 0;

  /** Read a job page at human pace (one at a time, 3-8 s apart). */
  function fetchDetails(id) {
    const run = detailChain.then(async () => {
      const wait = lastDetailAt + random(DETAIL_GAP_MS) - Date.now();
      if (wait > 0) await sleep(wait);
      lastDetailAt = Date.now();
      try {
        const res = await fetch(jobUrl(id), { credentials: "include" });
        if (res.status === 404 || res.status === 410) return { removed: true };
        if (!res.ok) return null;
        return parseDetails(await res.text());
      } catch {
        return null;
      }
    });
    detailChain = run.catch(() => null);
    return run;
  }

  function parseDetails(html) {
    const doc = new DOMParser().parseFromString(html, "text/html");
    const text = clean(doc.body?.textContent || "");
    if (/this job (is no longer available|has been (removed|closed))|job (post )?(was )?(removed|closed)/i.test(text)) return { removed: true };
    if (CHALLENGE_TEXT.test(text.slice(0, 2000))) return { challenged: true };
    const num = (re) => {
      const m = html.match(re);
      return m ? Number(m[1]) : null;
    };
    // This JOB's activity only: Upwork's clientActivity data or the "Activity on this job" box. The page also has
    // the client's history ("12 hires", totalHired across all their jobs), which must not count as hires here.
    const activityData = (html.match(/"clientActivity"\s*:\s*\{([^{}]*)\}/) || [])[1] || "";
    const activityBox = (text.match(/activity on this job([\s\S]{0,500}?)(?:upgrade your membership|about the client|$)/i) || [])[1] || "";
    const fromData = (re) => {
      const m = activityData.match(re);
      return m ? Number(m[1]) : null;
    };
    const fromBox = (re) => {
      const m = activityBox.match(re);
      return m ? Number(m[1]) : null;
    };
    const lastActivityIso = (activityData.match(/"lastBuyerActivity"\s*:\s*"([^"]+)"/) || html.match(/"lastBuyerActivity"\s*:\s*"([^"]+)"/) || [])[1] || "";
    const lastIsoMin = lastActivityIso && Number.isFinite(Date.parse(lastActivityIso)) ? Math.max(0, (Date.now() - Date.parse(lastActivityIso)) / 60000) : null;
    const lastTextMin = minutesAgo((text.match(/last viewed by client\s*:?\s*([^:]{2,30}?ago|yesterday|just now)/i) || [])[1] || "");
    const textNum = (re) => {
      const m = text.match(re);
      return m ? Number(m[1]) : null;
    };
    // When the job was posted ("Posted 6 hours ago", or Upwork's publish time).
    const postedIso = (html.match(/"(?:publishTime|publishedOn|postedOn|createdOn)"\s*:\s*"([^"]+)"/) || [])[1] || "";
    const postedIsoMin = postedIso && Number.isFinite(Date.parse(postedIso)) ? Math.max(0, (Date.now() - Date.parse(postedIso)) / 60000) : null;
    const postedTextMin = minutesAgo((text.match(/posted\s+((?:\d+|an?|one)\s*\w+\s+ago|yesterday|just now|last week)/i) || [])[1] || "");
    const description = clean(
      doc.querySelector('[data-test="Description"], [data-test="description"], [data-test*="Description"]')?.textContent ||
      doc.querySelector('meta[property="og:description"], meta[name="description"]')?.getAttribute("content") ||
      "",
    );
    const spent = (text.match(/\$([\d.,]+\s*[km]?)\+?\s*total spent/i) || [])[1];
    return {
      activity: {
        // What the page SHOWS wins ("Activity on this job", "Posted 10 hours ago", "Needs to hire 5 Freelancers");
        // Upwork's page data only fills gaps (it also holds client-wide numbers like 104 interviews or 450 hires).
        lastViewedMin: lastTextMin ?? lastIsoMin,
        interviewing: fromBox(/interviewing\s*:?\s*(\d+)/i) ?? fromData(/"totalInvitedToInterview"\s*:\s*(\d+)/),
        invites: fromBox(/invites sent\s*:?\s*(\d+)/i) ?? fromData(/"invitationsSent"\s*:\s*(\d+)/),
        unanswered: fromBox(/unanswered invites\s*:?\s*(\d+)/i) ?? fromData(/"unansweredInvites"\s*:\s*(\d+)/),
        // No "Hires:" line in the box = nobody hired yet (null when neither source was found).
        hires: fromBox(/\bhires?\s*:\s*(\d+)/i) ?? (activityBox ? 0 : fromData(/"totalHired"\s*:\s*(\d+)/)),
        positions: textNum(/needs to hire\s+(\d+)\s+freelancers?/i) || fromData(/"numberOfPositionsToHire"\s*:\s*(\d+)/) || 1,
      },
      postedMin: postedTextMin ?? postedIsoMin,
      proposals: (text.match(/proposals\s*:?\s*(less than 5|\d+\s*to\s*\d+|\d+\+|\d+)/i) || [])[1] || "",
      hireRate: textNum(/(\d+)\s*%\s*hire rate/i),
      avgRate: textNum(/\$([\d.]+)\s*\/\s*hr\s*avg hourly rate paid/i),
      spent: spent ? money(spent) : null,
      payment: /payment method verified|payment verified/i.test(text) ? true : /payment method not verified|payment unverified/i.test(text) ? false : null,
      connects: num(/"connectPrice"\s*:\s*(\d+)/) ?? textNum(/(?:send a proposal for|required connects to submit a proposal)\s*:?\s*(\d+)/i),
      description: description.slice(0, 8000),
    };
  }

  function mergeDetails(job, details) {
    if (!details) return job;
    const next = { ...job, detailsAt: Date.now() };
    if (details.removed) next.removed = true;
    if (details.activity) next.activity = details.activity;
    if (details.postedMin !== null && details.postedMin !== undefined) next.postedAt = Date.now() - details.postedMin * 60000;
    if (details.proposals) {
      next.proposals = details.proposals;
      next.proposalsMax = proposalsMax(details.proposals);
    }
    for (const key of ["hireRate", "avgRate", "connects"]) if (details[key] !== null && details[key] !== undefined) next[key] = details[key];
    if (details.spent !== null && details.spent !== undefined) next.spent = details.spent;
    if (details.payment !== null && details.payment !== undefined) next.payment = details.payment;
    if (details.description) next.description = details.description;
    next.instructions = hiddenInstructions(next.description || next.snippet || "");
    return next;
  }

  // ------------------------------------------------------------------ hidden client instructions + checks
  const INSTRUCTION_PATTERNS = [
    /\b(start|begin|open)\s+(your\s+)?(proposal|application|cover letter|bid|reply|response|message)\s+with\b/i,
    /\b(include|mention|write|use|put|add|type)\s+(the\s+)?(word|phrase|code|keyword|emoji|colou?r|fruit|animal)\b/i,
    /\bto\s+(show|prove|confirm|let me know)\s+(that\s+)?you('ve|\s+have)?\s+(read|actually read)\b/i,
    /\bso\s+i\s+know\s+you\s+(read|are not a bot|aren't a bot|are human)/i,
    /\b(not\s+a\s+bot|filter out (bots|spam)|automated (proposals|bids|applications))\b/i,
    /\bin\s+the\s+(first|subject)\s+line\b/i,
  ];

  function hiddenInstructions(description) {
    const sentences = String(description || "").split(/(?<=[.!?\n])\s+/);
    return sentences.filter((s) => INSTRUCTION_PATTERNS.some((re) => re.test(s))).map(clean).filter(Boolean).slice(0, 3);
  }

  /** The word / phrase / emoji an instruction asks for, if it names one. */
  function instructionToken(sentence) {
    const quoted = sentence.match(/["“'‘]([^"”'’]{1,40})["”'’]/);
    if (quoted) return quoted[1].trim();
    const named = sentence.match(/\b(?:word|phrase|code|keyword)\s*(?:is|:|-)?\s*["“']?([A-Za-z0-9#@!-]{2,30})/i);
    if (named && !/^(in|at|to|the|a|an|of|that|which)$/i.test(named[1])) return named[1];
    const emoji = sentence.match(/\p{Extended_Pictographic}/u);
    return emoji ? emoji[0] : "";
  }

  /** Follow "start with X": put X first when the draft doesn't. */
  function applyInstructions(letter, instructions) {
    let out = String(letter || "");
    for (const sentence of instructions || []) {
      const token = instructionToken(sentence);
      if (!token) continue;
      const startsRule = /\b(start|begin|open)\s+(your\s+)?\w*\s*with\b|first line/i.test(sentence);
      if (startsRule && !out.trimStart().toLowerCase().startsWith(token.toLowerCase())) out = `${token}\n\n${out.trimStart()}`;
    }
    return out;
  }

  /** ✅ / ⚠️ checks shown before Submit: client instructions and the first two lines. */
  function draftChecks(letter, job) {
    const checks = [];
    const text = String(letter || "");
    for (const sentence of job.instructions || []) {
      const token = instructionToken(sentence);
      const ok = token ? text.toLowerCase().includes(token.toLowerCase()) : false;
      checks.push({ ok, text: token ? `Client instruction ${ok ? "followed" : "NOT followed"}: "${token}"` : `Check by hand: "${sentence.slice(0, 90)}"` });
    }
    const opening = text.split(/\n+/).map(clean).filter(Boolean).slice(0, 2).join(" ");
    if (!opening) return checks;
    if (GENERIC_OPENING.test(opening)) checks.push({ ok: false, text: "First lines are generic (\"Hi, I am…\"). Open with the client's problem." });
    const titleWords = norm(job.title).split(" ").filter((w) => w.length >= 4 && !/^(with|from|that|this|need|needed|looking|expert|developer|freelancer|help|project|work|website)$/.test(w));
    const mentions = titleWords.some((w) => norm(opening).includes(w));
    checks.push({ ok: mentions || !titleWords.length, text: mentions || !titleWords.length ? "First lines mention the job" : "First lines don't mention the job (the client only sees them in the list)" });
    return checks;
  }

  // ------------------------------------------------------------------ score
  /** { score 0-100, reasons: [{text, tone}], skip: "" } */
  function scoreJob(job) {
    const reasons = [];
    const add = (text, tone = "") => reasons.push({ text, tone });
    const words = norm(`${job.title} ${job.skills?.join(" ")} ${job.description || job.snippet}`);
    const titleWords = norm(job.title);

    // Hard skips
    const bad = list(settings.badWords).find((w) => w && new RegExp(`\\b${norm(w).replace(/[.*+?^${}()|[\]\\]/g, "\\$&")}\\b`).test(titleWords));
    if (bad) return { score: 0, reasons, skip: `"${bad}" in the title (your exclude keywords)` };
    if (SCAM_TEXT.test(job.description || job.snippet || "")) return { score: 0, reasons, skip: "Scam sign: asks for WhatsApp / Telegram / payment outside Upwork" };
    if (job.removed) return { score: 0, reasons, skip: "Job removed" };
    if (job.activity && job.activity.hires >= (job.activity.positions || 1)) return { score: 0, reasons, skip: "Already hired" };
    if (prefs.paymentVerifiedOnly && job.payment === false) return { score: 0, reasons, skip: "Payment not verified" };
    if (prefs.hourlyMin > 0 && job.hourly && job.hourly[1] < prefs.hourlyMin) return { score: 0, reasons, skip: `Rate up to $${job.hourly[1]}/hr (your minimum $${prefs.hourlyMin})` };
    if (prefs.fixedMin > 0 && job.fixed !== null && job.fixed !== undefined && job.jobType === "fixed" && job.fixed < prefs.fixedMin) return { score: 0, reasons, skip: `Budget $${job.fixed} (your minimum $${prefs.fixedMin})` };
    if (prefs.minClientSpend > 0 && job.spent !== null && job.spent !== undefined && job.spent < prefs.minClientSpend) return { score: 0, reasons, skip: `Client spent $${job.spent} (your minimum $${prefs.minClientSpend})` };
    if (prefs.minHireRate > 0 && job.hireRate !== null && job.hireRate !== undefined && job.hireRate < prefs.minHireRate) return { score: 0, reasons, skip: `Hire rate ${job.hireRate}% (your minimum ${prefs.minHireRate}%)` };
    if (prefs.maxProposals > 0 && job.proposalsMax !== null && job.proposalsMax !== undefined && job.proposalsMax > prefs.maxProposals) return { score: 0, reasons, skip: `${job.proposals} proposals (your maximum ${prefs.maxProposals})` };

    let score = 0;
    // Profile match (30)
    const terms = profileTerms();
    const hay = `${words} ${words.replace(/\./g, " ")}`; // "next.js" also as "next js"
    const titleHay = `${titleWords} ${titleWords.replace(/\./g, " ")}`;
    const hitTerms = terms.filter((t) => t.re.test(hay));
    const hits = hitTerms.map((t) => t.label);
    const titleHit = hitTerms.some((t) => t.re.test(titleHay));
    // The search has no keywords, so a job must match at least one of yours.
    if (terms.length && !hits.length) return { score: 0, reasons, skip: NO_MATCH_SKIP };
    const match = Math.min(30, hits.length * 6 + (titleHit ? 6 : 0));
    score += terms.length ? match : 15;
    if (hits.length) add(`✅ Matches: ${hits.slice(0, 4).join(", ")}`, "good");
    else if (terms.length) add("⚠️ No keyword match", "bad");

    // Payment (15)
    score += job.payment === true ? 15 : job.payment === null || job.payment === undefined ? 7 : 0;
    if (job.payment === true) add("✅ Payment verified", "good");

    // Client spend (15)
    const spent = job.spent;
    score += spent === null || spent === undefined ? 6 : spent <= 0 ? 0 : spent < 100 ? 4 : spent < 1000 ? 9 : spent < 10000 ? 12 : 15;
    if (spent > 0) add(`${spent >= 1000 ? "✅" : "💲"} $${spent >= 1000 ? `${Math.round(spent / 100) / 10}k` : spent} spent`, spent >= 1000 ? "good" : "");
    else if (spent === 0) add("⚠️ $0 spent (new client)", "bad");

    // Hire rate (10)
    const hr = job.hireRate;
    score += hr === null || hr === undefined ? 5 : hr < 20 ? 0 : hr < 40 ? 4 : hr < 60 ? 7 : 10;
    if (hr !== null && hr !== undefined) add(`${hr >= 40 ? "✅" : "⚠️"} ${hr}% hire rate`, hr >= 40 ? "good" : "bad");

    // Avg rate paid vs your rate (10)
    if (job.avgRate && prefs.hourlyMin > 0) {
      score += job.avgRate >= prefs.hourlyMin ? 10 : job.avgRate >= prefs.hourlyMin * 0.7 ? 6 : 2;
      if (job.avgRate < prefs.hourlyMin * 0.7) add(`⚠️ Pays ~$${job.avgRate}/hr`, "bad");
    } else score += 5;

    // Competition: few proposals add points, a crowded job takes them away (10-15 proposals is already a red flag)
    const pm = job.proposalsMax;
    score += pm === null || pm === undefined ? 0 : pm <= 4 ? 10 : pm <= 10 ? 5 : pm <= 15 ? -10 : pm <= 20 ? -15 : pm <= 50 ? -25 : -35;
    if (job.proposals) add(`${pm <= 4 ? "✅" : pm <= 10 ? "👥" : "🚩"} ${job.proposals} proposals`, pm <= 4 ? "good" : pm > 10 ? "bad" : "");

    // Freshness (10); unknown posted time counts as neutral
    const age = jobAgeMin(job);
    score += age === null ? 5 : age <= 15 ? 10 : age <= 30 ? 8 : age <= 60 ? 6 : age <= 240 ? 3 : 0;
    if (age !== null && age <= 30) add("⚡ Best window (under 30 min)", "good");

    // Client activity (job page)
    const a = job.activity;
    if (a) {
      const lv = a.lastViewedMin;
      if (lv !== null && lv !== undefined) {
        if (lv <= 15) {
          score += 10;
          add(`🔥 Viewed ${ageLabel(lv)}`, "good");
        } else if (lv <= 60) {
          score += 5;
          add(`👀 Viewed ${ageLabel(lv)}`, "good");
        } else if (lv > 4320) {
          score -= 10;
          add(`💤 Not viewed in ${Math.round(lv / 1440)} days`, "bad");
        } else if (lv > 1440) {
          score -= 5;
          add(`💤 Viewed ${ageLabel(lv)}`, "bad");
        } else add(`👀 Viewed ${ageLabel(lv)}`);
      }
      if (a.interviewing >= 5) {
        score -= 5;
        add(`🗣 Interviewing ${a.interviewing}`, "bad");
      } else if (a.interviewing >= 1) {
        score += 3;
        add(`🗣 Interviewing ${a.interviewing}`);
      }
      if (a.invites >= 5) score -= 2 * Math.floor(a.invites / 5);
      if (a.unanswered >= 5) score -= 3;
    }

    // AI fit from the draft (-10 .. +10)
    if (job.draft?.fit && Number.isFinite(job.draft.fit.score)) {
      score += (job.draft.fit.score - 5) * 2;
      if (job.draft.fit.missing?.length) add(`⚠️ Missing: ${job.draft.fit.missing.slice(0, 3).join(", ")}`, "bad");
    }
    if (job.instructions?.length) add("🧪 Client test in the post", "");
    if (job.connects) add(`🔗 ${job.connects} Connects`);

    return { score: Math.max(0, Math.min(100, Math.round(score))), reasons, skip: "", matched: hits };
  }

  function rescore(job, label) {
    const result = scoreJob(job);
    const checks = [...(job.checks || []), { t: Date.now(), score: result.score, label }].slice(-6);
    return { ...job, score: result.score, reasons: result.reasons, skip: result.skip, matched: result.matched || job.matched || [], checks };
  }

  /**
   * Everything that must be true for Ready (checked at the end of the 15-minute watch, shown on the card):
   * payment verified, not too many proposals, nobody hired yet, your keywords, score still high.
   */
  function readyChecks(job) {
    const maxProposals = Number(prefs.maxProposals) || 0;
    const a = job.activity || {};
    const positions = a.positions || 1;
    return [
      { ok: job.payment === true, text: job.payment === true ? "Payment verified" : "Payment not verified" },
      job.proposals
        ? { ok: !maxProposals || (job.proposalsMax ?? 0) <= maxProposals, text: `${job.proposals} proposals${maxProposals ? ` (max ${maxProposals})` : ""}` }
        : { ok: true, text: "Proposals: not shown" },
      { ok: !(a.hires >= positions), text: a.hires > 0 ? `${a.hires} of ${positions} hired` : "Nobody hired yet" },
      (() => {
        // Older jobs only have the "✅ Matches: ..." chip, not the matched list.
        const words = job.matched?.length ? job.matched : ((job.reasons || []).find((r) => /^✅ Matches:/.test(r.text))?.text || "").replace(/^✅ Matches:\s*/, "").split(/,\s*/).filter(Boolean);
        return { ok: words.length > 0, text: words.length ? `Keywords: ${words.slice(0, 3).join(", ")}` : "No keyword match" };
      })(),
      { ok: job.score >= Number(prefs.minScore), text: `Score ${job.score} (min ${prefs.minScore})` },
    ];
  }

  // ------------------------------------------------------------------ drafts (dashboard API)
  let draftChain = Promise.resolve();

  function draftJob(id, rewriteAsk = "") {
    const run = draftChain.then(async () => {
      const job = state.jobs[id];
      if (!job) return null;
      const payload = {
        job: {
          title: job.title,
          description: job.description || job.snippet || "",
          skills: job.skills || [],
          budget: job.budgetText || "",
          clientCountry: job.country || "",
        },
        instructions: job.instructions || [],
        tone: prefs.tone,
        length: prefs.length,
        customPrompt: prefs.customPrompt || "",
        ...(rewriteAsk && job.draft?.coverLetter ? { rewrite: { draft: job.draft.coverLetter, ask: rewriteAsk } } : {}),
      };
      const response = await message({ type: "CP_UPWORK_PROPOSAL", payload }, 60000);
      const draft = response?.ok
        ? { coverLetter: applyInstructions(response.data.coverLetter, job.instructions), fit: response.data.fit, at: Date.now(), error: "" }
        : { ...(job.draft || {}), error: response?.error || "No answer from the extension.", at: Date.now() };
      await updateState((s) => {
        if (s.jobs[id]) s.jobs[id] = rescore({ ...s.jobs[id], draft }, "AI fit");
      });
      render();
      return draft;
    });
    draftChain = run.catch(() => null);
    return run;
  }

  // ------------------------------------------------------------------ alerts
  function beep() {
    try {
      const ctx = new AudioContext();
      const osc = ctx.createOscillator();
      const gain = ctx.createGain();
      osc.frequency.value = 880;
      gain.gain.value = 0.08;
      osc.connect(gain).connect(ctx.destination);
      osc.start();
      osc.stop(ctx.currentTime + 0.25);
    } catch {
      // audio blocked until the user clicks the page
    }
  }

  let titleTimer = null;
  const baseTitle = document.title;
  function flashTitle(text) {
    clearInterval(titleTimer);
    let on = false;
    titleTimer = setInterval(() => {
      on = !on;
      document.title = on ? text : baseTitle;
    }, 1200);
    setTimeout(() => {
      clearInterval(titleTimer);
      document.title = baseTitle;
    }, 60000);
  }

  async function alertJob(id) {
    const job = state.jobs[id];
    if (!job || job.alerted) return;
    await updateState((s) => {
      if (s.jobs[id]) s.jobs[id].alerted = Date.now();
    });
    beep();
    flashTitle(`🔥 ${job.score} · ${job.title.slice(0, 40)}`);
    if (!prefs.whatsappAlerts) return;
    const lv = job.activity?.lastViewedMin;
    const lines = [
      `🔥 Score ${job.score} · ${job.title}${job.budgetText ? ` · ${job.budgetText}` : ""}`,
      [lv !== null && lv !== undefined ? `👀 Client viewed ${ageLabel(lv)}` : "", job.proposals ? `${job.proposals} proposals` : "", job.connects ? `${job.connects} Connects` : ""].filter(Boolean).join(" · "),
      job.instructions?.length ? `🧪 Client test: ${job.instructions[0].slice(0, 140)}` : "",
      job.draft?.coverLetter ? `📝 Cover letter:\n${job.draft.coverLetter}` : "📝 Draft is being written, open the job on your PC.",
      `🔗 Apply: ${applyUrl(id)}`,
    ].filter(Boolean);
    void message({ type: "CP_UPWORK_WHATSAPP_ALERT", text: lines.join("\n\n") });
  }

  /** One WhatsApp alert when the watcher stops (login / captcha), at most every 6 hours. */
  async function alertStopped(text) {
    if (Date.now() - Number(state.loginAlertAt || 0) < LOGIN_ALERT_EVERY_MS) return;
    await updateState((s) => {
      s.loginAlertAt = Date.now();
    });
    if (prefs.whatsappAlerts) void message({ type: "CP_UPWORK_WHATSAPP_ALERT", text: `⚠️ AutoApply CV Upwork watcher stopped: ${text}` });
  }

  // ------------------------------------------------------------------ the watcher (search page)
  const amOwner = () => state.ownerId === PAGE_ID;
  const ownerFresh = () => state.ownerId && Date.now() - Number(state.ownerBeat || 0) < OWNER_STALE_MS;

  async function claimOwner(force = false) {
    if (!isSearchPage()) return false;
    if (!force && ownerFresh() && !amOwner()) return false;
    await updateState((s) => {
      s.ownerId = PAGE_ID;
      s.ownerBeat = Date.now();
    });
    return true;
  }

  // ------------------------------------------------------------------ Pro Connect
  // The Upwork copilot is a Pro Connect feature. The plan comes from the dashboard (portal quota, like the
  // Hires balance). When it can't be read, nothing is locked here: the proposal API checks the plan itself.
  const PRO_CONNECT_TEXT = "Upwork Proposal Copilot is part of Pro Connect.";
  let userPlan = "";
  async function refreshPlan() {
    userPlan = "connect";
    return userPlan;
  }
  const planLocked = () => false;

  async function startWatching() {
    await loadSettings();
    await refreshPlan();
    if (planLocked()) {
      setNotice(`${PRO_CONNECT_TEXT} Upgrade on the Billing page to start.`);
      return;
    }
    if (!upworkKeywords().length) {
      setNotice("Add Upwork keywords on the dashboard first (Auto Apply → Keywords → Upwork Micro-Niche Keywords).");
      return;
    }
    await updateState((s) => {
      s.watching = true;
      s.paused = false;
      s.pauseReason = "";
      s.ownerId = PAGE_ID;
      s.ownerBeat = Date.now();
      s.quietStreak = 0;
    });
    void message({ type: "CP_UPWORK_WATCHER", enabled: true });
    const target = searchUrl();
    if (!isSearchPage() || location.href.split("#")[0] !== target.split("#")[0]) {
      location.href = target;
      return;
    }
    void runCycle();
  }

  async function stopWatching(reason = "") {
    clearTimeout(reloadTimer);
    await updateState((s) => {
      s.watching = false;
      s.paused = Boolean(reason);
      s.pauseReason = reason;
      if (s.ownerId === PAGE_ID) s.ownerId = "";
    });
    if (!reason) void message({ type: "CP_UPWORK_WATCHER", enabled: false });
    render();
  }

  async function pauseWatching(reason, alertText = "") {
    clearTimeout(reloadTimer);
    await updateState((s) => {
      s.paused = true;
      s.pauseReason = reason;
    });
    if (alertText) await alertStopped(alertText);
    render();
  }

  async function resumeWatching() {
    await refreshPlan();
    if (planLocked()) {
      setNotice(`${PRO_CONNECT_TEXT} Upgrade on the Billing page to start.`);
      return;
    }
    await updateState((s) => {
      s.paused = false;
      s.pauseReason = "";
    });
    void runCycle();
  }

  async function waitForTiles(timeoutMs = 15000) {
    const end = Date.now() + timeoutMs;
    while (Date.now() < end) {
      const tiles = findTiles();
      if (tiles.length) return tiles;
      if (/no jobs found|no results|try adjusting/i.test(clean(document.body?.innerText || "").slice(0, 4000))) return [];
      await sleep(700);
    }
    return findTiles();
  }

  let reloadTimer = null;
  let cycleRunning = false;

  async function runCycle() {
    if (cycleRunning) return;
    cycleRunning = true;
    try {
      await loadAll();
      if (!state.watching || state.paused || !isSearchPage()) return;
      if (!amOwner() && !(await claimOwner())) return render();
      if (planLocked()) {
        await pauseWatching(`${PRO_CONNECT_TEXT} Upgrade on the Billing page, then press Resume.`);
        return;
      }

      if (isLoginPage() || pageChallenged()) {
        await pauseWatching("Upwork is asking you to log in or prove you're human. Do it in this tab, then press Resume.", "Upwork needs you to log in (or a security check). Open your PC and press Resume in the Upwork panel.");
        return;
      }
      if (Date.now() < Number(state.sleepUntil || 0)) {
        render();
        scheduleReload(state.sleepUntil - Date.now() + random([60000, 300000]));
        return;
      }
      if (state.refreshes.n >= Number(prefs.dailyRefreshCap || 600)) {
        // Sleep until tomorrow (the watchdog leaves it alone until then), then carry on by itself.
        const midnight = new Date();
        midnight.setHours(24, 0, 0, 0);
        await updateState((s) => {
          s.sleepUntil = midnight.getTime();
        });
        setNotice(`Daily limit of ${prefs.dailyRefreshCap} refreshes reached. Watching starts again after midnight.`);
        scheduleReload(midnight.getTime() - Date.now() + random([60000, 300000]));
        return;
      }
      if (quietNow()) {
        // No reloads at night: wake a few minutes after quiet hours end.
        const wake = new Date();
        wake.setMinutes(0, 0, 0);
        for (let i = 0; i < 48 && (wake.getHours() !== Number(prefs.quietEnd) || wake <= new Date()); i += 1) wake.setHours(wake.getHours() + 1);
        render();
        scheduleReload(wake.getTime() - Date.now() + random([60000, 300000]));
        return;
      }

      const tiles = await waitForTiles();
      let fresh = 0;
      const toDetail = [];
      await updateState((s) => {
        s.lastCheckAt = Date.now();
        s.ownerBeat = Date.now();
        s.refreshes.n += 1;
        for (const tile of tiles) {
          if (s.seen[tile.id]) continue;
          s.seen[tile.id] = Date.now();
          const job = readTile(tile);
          if (jobAgeMin(job) !== null && jobAgeMin(job) > MAX_JOB_AGE_MIN) {
            s.seenWhy = s.seenWhy || {};
            s.seenWhy[job.id] = `posted ${ageLabel(jobAgeMin(job))}, older than ${MAX_JOB_AGE_MIN} min`;
            continue; // older than the watch window
          }
          fresh += 1;
          s.captured.n += 1;
          const scored = rescore({ ...job, capturedAt: Date.now(), instructions: hiddenInstructions(job.snippet) }, "Captured");
          if (scored.skip === NO_MATCH_SKIP) {
            s.seenWhy = s.seenWhy || {};
            s.seenWhy[job.id] = "not your keywords";
            continue; // not your niche: not even listed under Skipped
          }
          scored.lane = scored.skip ? "dropped" : scored.score >= Number(prefs.minScore) ? "pending" : "low";
          scored.decision = scored.skip || (scored.lane === "low" ? `Score ${scored.score} (under ${prefs.minScore})` : "");
          s.jobs[job.id] = scored;
          if (scored.lane === "pending") toDetail.push(job.id);
        }
        s.quietStreak = fresh ? 0 : s.quietStreak + 1;
      });
      highlightTiles();
      render();

      // 50+: read the job page (activity), then FAST lane or WATCH lane.
      for (const id of toDetail) {
        const details = await fetchDetails(id);
        if (details?.challenged) {
          await pauseWatching("Upwork showed a security check. Complete it, then press Resume.", "Upwork showed a security check. Open your PC and press Resume in the Upwork panel.");
          return;
        }
        let lane = "";
        await updateState((s) => {
          const job = s.jobs[id];
          if (!job) return;
          const next = rescore(mergeDetails(job, details), "Check 1 (0 min)");
          const age = jobAgeMin(next); // the job page knows the posted time when the tile didn't
          if (next.skip) {
            next.lane = "dropped";
            next.decision = next.skip;
          } else if (age !== null && age > MAX_JOB_AGE_MIN) {
            next.lane = "dropped";
            next.decision = `Posted ${ageLabel(age)}: older than the ${MAX_JOB_AGE_MIN}-minute window`;
          } else if (next.score >= Number(prefs.minScore)) {
            // Every job is watched for the full 15 minutes before it can be Ready (no fast lane).
            const watching = Object.values(s.jobs).filter((j) => j.lane === "watch").length;
            next.lane = watching < MAX_WATCHED ? "watch" : "queued";
            next.watchStart = next.lane === "watch" ? Date.now() : 0;
          } else {
            next.lane = "low";
            next.decision = `Score ${next.score} (under ${prefs.minScore})`;
          }
          lane = next.lane;
          s.jobs[id] = next;
        });
        render();
        if (lane === "watch") void draftJob(id); // written during the wait, ready when the watch ends
      }

      await runDueChecks();
    } finally {
      cycleRunning = false;
    }
    if (state.watching && !state.paused && amOwner()) {
      scheduleReload(random(state.quietStreak >= QUIET_STREAK ? QUIET_REFRESH_MS : REFRESH_MS));
    }
  }

  function scheduleReload(ms) {
    clearTimeout(reloadTimer);
    nextReloadAt = Date.now() + ms;
    renderTimers(); // the next refresh shows at once
    reloadTimer = setTimeout(async () => {
      await loadAll();
      if (!state.watching || state.paused || !amOwner()) return;
      location.reload(); // like pressing F5: never Upwork's internal search API
    }, ms);
  }
  let nextReloadAt = 0;

  /** Re-check WATCH jobs at 5 / 10 / 15 min; decide at 15. Promote queued jobs when a slot frees. */
  let checksRunning = false;
  async function runDueChecks() {
    if (checksRunning || !state.watching || state.paused || !amOwner()) return;
    checksRunning = true;
    try {
      const due = Object.values(state.jobs).filter((job) => job.lane === "watch" && nextCheckAt(job) && Date.now() >= nextCheckAt(job));
      for (const job of due) {
        const done = (job.checks || []).filter((c) => /^Check [2-4]/.test(c.label)).length;
        const details = await fetchDetails(job.id);
        let decided = "";
        await updateState((s) => {
          const cur = s.jobs[job.id];
          if (!cur || cur.lane !== "watch") return;
          const minute = CHECK_AT_MIN[done];
          const next = rescore(mergeDetails(cur, details), `Check ${done + 2} (${minute} min)`);
          if (next.skip) {
            next.lane = "dropped";
            next.decision = next.skip;
          } else if (done + 1 >= CHECK_AT_MIN.length) {
            // Ready only when every check passes after the full watch.
            const first = next.checks.find((c) => /^Check 1/.test(c.label))?.score ?? next.score;
            const failed = readyChecks(next).filter((c) => !c.ok).map((c) => c.text);
            if (first - next.score > DROP_FALL) failed.push(`Score fell ${first - next.score} points`);
            if (!failed.length) {
              next.lane = "ready";
              next.decision = `All checks passed after 15 min (score ${first} → ${next.score})`;
              decided = "ready";
            } else {
              next.lane = "dropped";
              next.decision = `Not ready: ${failed.join(" · ")}`;
            }
          }
          s.jobs[job.id] = next;
        });
        void decided; // the alert fires when the job enters the Ready window (below), not here
        render();
      }
      // Alert once for each job now inside the Ready window (25-30 min after posting by default).
      for (const ready of laneJobs().ready) if (!ready.alerted) await alertJob(ready.id);
      // Promote queued jobs into free watch slots.
      await updateState((s) => {
        let free = MAX_WATCHED - Object.values(s.jobs).filter((j) => j.lane === "watch").length;
        for (const job of Object.values(s.jobs).filter((j) => j.lane === "queued").sort((a, b) => b.score - a.score)) {
          if (free <= 0) break;
          if (jobAgeMin(job) !== null && jobAgeMin(job) > MAX_JOB_AGE_MIN) {
            job.lane = "dropped";
            job.decision = "Too old while waiting for a watch slot";
            continue;
          }
          job.lane = "watch";
          job.watchStart = Date.now();
          free -= 1;
        }
      });
    } finally {
      checksRunning = false;
    }
  }

  function nextCheckAt(job) {
    if (job.lane !== "watch" || !job.watchStart) return 0;
    const done = (job.checks || []).filter((c) => /^Check [2-4]/.test(c.label)).length;
    if (done >= CHECK_AT_MIN.length) return 0;
    return job.watchStart + CHECK_AT_MIN[done] * 60000;
  }

  /** The label on Upwork's own job card: what the copilot decided about this job (null = not looked at yet). */
  function tileFlag(id) {
    const job = state.jobs[id];
    if (!job) {
      if (!state.seen[id]) return null;
      const why = state.seenWhy?.[id] || "not your keywords";
      return { cls: "skip", text: `Skipped · ${why}`, title: why === "not your keywords" ? "Doesn't match any of your Upwork keywords" : `Skipped: ${why}` };
    }
    const score = Number.isFinite(job.score) ? ` · ${job.score}` : "";
    if (["fast", "ready"].includes(job.lane)) {
      const status = readyStatus(job);
      if (status.state === "ready") return { cls: "ready", text: `Ready${score}`, title: "Passed every check: apply now" };
      if (status.state === "waiting") return { cls: "watch", text: `Watching${score}`, title: `Passed every check: moves to Ready ${readyWindow().from} min after posting` };
      return { cls: "skip", text: `Skipped · ${status.reason.replace(/^Not ready:\s*/, "")}`, title: status.reason };
    }
    if (["watch", "queued"].includes(job.lane)) return { cls: "watch", text: `Watching${score}`, title: "Re-checked at 5, 10 and 15 minutes" };
    if (job.lane === "applied") return { cls: "sent", text: "Proposal sent", title: "You submitted a proposal for this job" };
    const reason = String(job.decision || job.skip || "").replace(/^Not ready:\s*/, "");
    return { cls: "skip", text: `Skipped${reason ? ` · ${reason}` : ""}`, title: job.decision || job.skip || "" };
  }

  /** Mark each job on the search page: Ready / Watching / Skipped / Proposal sent, at the top of its card. */
  function highlightTiles() {
    if (!isSearchPage()) return;
    for (const { id, tile } of findTiles()) {
      const flag = tileFlag(id);
      let el = tile.querySelector(":scope > .cpuw-tile-flag");
      tile.classList.toggle("cpuw-highlight-tile", flag?.cls === "ready");
      if (!flag) {
        el?.remove();
        continue;
      }
      if (!el) {
        el = document.createElement("div");
        tile.prepend(el);
      }
      const text = `AutoApply · ${flag.text}`.slice(0, 110);
      if (el.textContent !== text) el.textContent = text;
      el.className = `cpuw-tile-flag cpuw-flag-${flag.cls}`;
      el.title = flag.title;
    }
  }

  // ------------------------------------------------------------------ apply page: fill + submit detection
  function setNativeValue(el, value) {
    const proto = el instanceof HTMLTextAreaElement ? HTMLTextAreaElement.prototype : HTMLInputElement.prototype;
    const setter = Object.getOwnPropertyDescriptor(proto, "value")?.set;
    if (setter) setter.call(el, value);
    else el.value = value;
    el.dispatchEvent(new Event("input", { bubbles: true }));
    el.dispatchEvent(new Event("change", { bubbles: true }));
    el.dispatchEvent(new Event("blur", { bubbles: true }));
  }

  function fieldLabel(el) {
    const ids = String(el.getAttribute("aria-labelledby") || "").split(/\s+/).filter(Boolean);
    const byIds = ids.map((id) => clean(document.getElementById(id)?.textContent)).join(" ");
    if (byIds) return byIds;
    if (el.id) {
      const label = document.querySelector(`label[for="${CSS.escape(el.id)}"]`);
      if (label) return clean(label.textContent);
    }
    if (el.getAttribute("aria-label")) return clean(el.getAttribute("aria-label"));
    let box = el.parentElement;
    for (let i = 0; box && i < 4; i += 1, box = box.parentElement) {
      const label = box.querySelector("label, legend, h3, h4, h5, strong");
      if (label && !label.contains(el) && clean(label.textContent)) return clean(label.textContent);
    }
    return clean(el.getAttribute("placeholder"));
  }

  function applyFields() {
    const areas = [...document.querySelectorAll("textarea")].filter((el) => el.offsetParent !== null && !el.closest(`#${PANEL_ID}`));
    let cover = areas.find((el) => /cover letter/i.test(fieldLabel(el)) || /cover/i.test(el.name || el.id || ""));
    if (!cover && areas.length) cover = areas[0];
    return { cover, questions: areas.filter((el) => el !== cover).map((el) => ({ el, label: fieldLabel(el) })) };
  }

  async function fillApplyForm(id, { force = false } = {}) {
    let job = state.jobs[id];
    if (!job) {
      await ensureJob(id);
      job = state.jobs[id];
    }
    if (!job) return setNotice("Couldn't read this job. Open the job page first.");
    if (!job.draft?.coverLetter) {
      setNotice("Writing your cover letter…");
      await draftJob(id);
      job = state.jobs[id];
    }
    const { cover, questions } = applyFields();
    let filled = 0;
    if (cover && job.draft?.coverLetter && (force || !cover.value.trim())) {
      setNativeValue(cover, job.draft.coverLetter);
      filled += 1;
    }
    for (const q of questions) {
      if (q.el.value.trim() && !force) continue;
      if (!q.label) continue;
      setNotice(`Answering: ${q.label.slice(0, 60)}…`);
      const response = await message(
        { type: "CP_AI_ANSWER", question: q.label, questionType: "textarea", options: [], jobContext: { source: "upwork", title: job.title, description: (job.description || job.snippet || "").slice(0, 1500) } },
        25000,
      );
      if (response?.ok && response.answer) {
        setNativeValue(q.el, String(response.answer));
        filled += 1;
      }
    }
    setNotice(filled ? `Filled ${filled} field${filled === 1 ? "" : "s"}. Review everything, set your rate, then click Submit yourself.` : "Nothing to fill: the fields already have text.");
    render();
  }

  function pageConnects() {
    const text = clean(document.body?.innerText || "");
    const need = Number((text.match(/(?:requires|this proposal requires)\s+(\d+)\s+connects/i) || text.match(/send for\s+(\d+)\s+connects/i) || [])[1]) || null;
    const have = Number((text.match(/you have\s+(\d+)\s+(?:available\s+)?connects/i) || text.match(/(\d+)\s+available connects/i) || [])[1]) || null;
    return { need, have };
  }

  function watchSubmitClicks() {
    document.addEventListener(
      "click",
      (event) => {
        if (!isApplyPage()) return;
        const button = event.target?.closest?.("button, [role='button']");
        if (!button || button.closest(`#${PANEL_ID}`)) return;
        if (!/send for \d+ connects|submit (a )?proposal|send proposal|^submit$/i.test(clean(button.textContent))) return;
        const id = jobIdFrom(location.pathname);
        const { need } = pageConnects();
        void updateState((s) => {
          s.pendingSubmit = { id, at: Date.now(), connects: need, url: location.href };
        });
        // Upwork may take a while to leave the form: look again a few times.
        for (const ms of [4000, 10000, 20000, 40000]) setTimeout(() => void confirmSubmit(), ms);
      },
      true,
    );
  }

  /** The user clicked Submit: log it once Upwork leaves the form (or shows its confirmation). */
  async function confirmSubmit() {
    await loadAll();
    const pending = state.pendingSubmit;
    if (!pending || Date.now() - pending.at > 3 * 60000) return;
    const text = clean(document.body?.innerText || "").slice(0, 5000);
    const leftForm = location.href !== pending.url || !isApplyPage();
    if (!leftForm && !/proposal (was )?(submitted|sent)|your proposal has been submitted/i.test(text)) return;
    const job = state.jobs[pending.id] || { id: pending.id, title: "", capturedAt: Date.now() };
    await updateState((s) => {
      s.pendingSubmit = null;
      if (pending.connects) s.connects.n += pending.connects;
      if (s.jobs[pending.id]) {
        s.jobs[pending.id].lane = "applied";
        s.jobs[pending.id].decision = "Proposal sent";
        s.jobs[pending.id].appliedAt = Date.now();
      }
    });
    void message({
      type: "CP_RECORD_OUTCOME",
      outcomeType: "APPLIED",
      data: {
        provider: "upwork",
        jobId: pending.id,
        externalJobId: pending.id,
        jobUrl: jobUrl(pending.id),
        pageUrl: jobUrl(pending.id),
        title: job.title || "",
        company: job.country ? `Upwork client (${job.country})` : "Upwork client",
        // Not "SUBMITTED": Upwork is a plan feature, so no Hire is counted for it.
        reasonCode: "PROPOSAL_SENT",
        reason: job.score !== undefined ? `Score ${job.score}` : "",
        upwork: {
          score: job.score ?? null,
          connects: pending.connects ?? job.connects ?? null,
          clientLastViewedMin: job.activity?.lastViewedMin ?? null,
          proposals: job.proposals || "",
          minutesAfterPosted: job.postedAt ? Math.round((Date.now() - job.postedAt) / 60000) : null,
          lane: job.lane || "",
        },
      },
    });
    setNotice("✅ Proposal logged to your dashboard Applications.");
    render();
  }

  /** A job opened directly (job or apply page) that the watcher never saw: read it now. */
  async function ensureJob(id) {
    if (state.jobs[id]?.detailsAt && Date.now() - state.jobs[id].detailsAt < 5 * 60000) return;
    // On the job's own page read the open page; elsewhere (apply page) fetch it.
    const details = isJobPage() && jobIdFrom(location.pathname) === id ? parseDetails(document.documentElement.outerHTML) : await fetchDetails(id);
    const title = clean(document.querySelector("h1, h2")?.textContent) || state.jobs[id]?.title || "Upwork job";
    await updateState((s) => {
      const base = s.jobs[id] || { id, title, url: jobUrl(id), postedAt: null, capturedAt: Date.now(), skills: [], snippet: "", lane: "manual" };
      s.jobs[id] = rescore(mergeDetails(base, details), "Opened");
      s.seen[id] = s.seen[id] || Date.now();
    });
  }

  // ------------------------------------------------------------------ panel
  let panel = null;
  let tab = "ready";
  let notice = "";
  let noticeTimer = null;

  function setNotice(text) {
    notice = text;
    clearTimeout(noticeTimer);
    noticeTimer = setTimeout(() => {
      notice = "";
      render();
    }, 12000);
    render();
  }

  function assetUrl(path) {
    try {
      return chrome.runtime.getURL(path);
    } catch {
      return "";
    }
  }

  // Same docked sidebar as the LinkedIn / Naukri / Indeed copilots: their ids, panel.css and ICONS
  // (src/linkedin/jobs/01-config.js, loaded first). Full screen height on search pages; elsewhere only the button.
  const PANEL_WIDTH = 410;

  function mountPanel() {
    if (panel) return;
    const toggle = document.createElement("button");
    toggle.id = TOGGLE_ID;
    toggle.title = "AutoApply CV Upwork Copilot";
    toggle.setAttribute("aria-label", "AutoApply CV Upwork Copilot");
    toggle.innerHTML = `<img src="${assetUrl("icons/icon32.png")}" alt="" width="26" height="26" style="display:block;margin:0 auto;border-radius:10px" /><span style="font-weight:700">Copilot</span>`;
    toggle.addEventListener("click", () => setPanelOpen(true));
    document.body.appendChild(toggle);

    panel = document.createElement("div");
    panel.id = PANEL_ID;
    panel.innerHTML = `
      <div class="cp-head">
        <div class="cp-brand">
          <div class="cp-orb"><img class="cp-orb-img" alt="" src="${assetUrl("icons/icon48.png")}" /></div>
          <div>
            <div class="cp-title">AutoApply CV <span class="cp-ai-sparkle">${ICONS.sparkle}</span></div>
            <div class="cp-sub">Upwork Copilot · Beta · you click Submit</div>
          </div>
        </div>
        <div class="cp-head-right">
          <div class="cp-badge" id="cp-status-badge">Idle</div>
          <div class="cp-window-actions"><button class="cp-icon-btn" data-act="close" title="Hide the sidebar">»</button></div>
        </div>
      </div>
      <div class="cp-controls">
        <div class="cp-run-mode">
          <div class="cp-metric-pill cp-metric-quota" title="Unlimited Applications"><span class="cp-svg-icon cp-icon-primary">${ICONS.bolt}</span><span id="cpuw-today">Today: 0 captured</span></div>
          <span class="cp-run-mode-chip" title="The copilot writes and fills; you always click Submit">Assist</span>
        </div>
        <div id="cpuw-keywords" style="font-size:11px;color:#6b7280;margin:-2px 0 6px"></div>
        <div class="cp-quick">
          <button id="cp-start" class="cp-btn-start" data-act="start">${ICONS.play} <span>Start</span></button>
          <button id="cp-pause" class="cp-btn-pause" data-act="pause">${ICONS.pause} <span>Pause</span></button>
          <button id="cp-stop" class="cp-btn-stop" data-act="stop">${ICONS.stop} <span>Stop</span></button>
        </div>
        <div class="cpuw-status-line" id="cpuw-status"></div>
      </div>
      <div class="cp-tab-bar" id="cpuw-tabs"></div>
      <div class="cp-log" id="cp-log" aria-live="polite"></div>`;
    Object.assign(panel.style, { top: "0", right: "0", bottom: "0", left: "auto", width: `${PANEL_WIDTH}px`, zIndex: "2147483646" });
    document.body.appendChild(panel);
    panel.addEventListener("click", onPanelClick);
    setPanelOpen(isSearchPage());
  }

  function setPanelOpen(open) {
    if (!panel) return;
    panel.classList.toggle("cp-sidebar-collapsed", !open);
    // Upwork's page moves left so the job list isn't under the sidebar (same as the other copilots).
    document.documentElement.style.setProperty("--cp-sidebar-width", `${PANEL_WIDTH}px`);
    document.body.style.marginRight = open ? `${PANEL_WIDTH}px` : "";
    document.body.classList.toggle("cp-has-docked-sidebar", open);
    if (open) render();
  }

  function scoreClass(score) {
    return score >= 75 ? "cpuw-hi" : score >= 50 ? "cpuw-mid" : "cpuw-lo";
  }

  function freshClass(job) {
    const age = jobAgeMin(job);
    if (age === null) return "cpuw-fresh-grey";
    return age < 60 ? "cpuw-fresh-green" : age < 240 ? "cpuw-fresh-yellow" : "cpuw-fresh-grey";
  }

  /**
   * Plain, professional panel text like the other copilot sidebars: no emoji, no bold. Never used on the
   * cover letter itself (a client may ask for an emoji in it).
   */
  const plainText = (html) =>
    String(html)
      .replace(/(?:\p{Extended_Pictographic}|[☀-➿])️?\s?/gu, (m) => (/^[✓✗]/.test(m) ? m : ""))
      .replace(/<\/?b>/g, "");

  function chipsHtml(job) {
    return (job.reasons || []).map((r) => `<span class="cpuw-chip ${r.tone === "good" ? "cpuw-good" : r.tone === "bad" ? "cpuw-bad" : ""}">${esc(r.text)}</span>`).join("");
  }

  /** "Score 72 → 98 ↑ · 4 checks" (first and latest only, not every repeat). */
  function historyText(job) {
    const checks = (job.checks || []).filter((c) => /^Check/.test(c.label));
    if (checks.length < 2) return "";
    const a = checks[0].score;
    const b = checks[checks.length - 1].score;
    return `Score ${a === b ? a : `${a} → ${b} ${b > a ? "↑" : "↓"}`} · ${checks.length} checks`;
  }

  const watchEndOf = (job) => (job.watchStart ? job.watchStart + CHECK_AT_MIN[CHECK_AT_MIN.length - 1] * 60000 : 0);
  const BEST_WINDOW_MIN = 30;

  function jobCard(job, { compact = false } = {}) {
    const watchEnd = watchEndOf(job);
    const age = jobAgeMin(job);
    // This job's own timer, on its card: the next re-check and decision (Watching), or the best window (Ready).
    const nextCheck = nextCheckAt(job);
    const checksDone = (job.checks || []).filter((c) => /^Check [2-4]/.test(c.label)).length;
    const { from: readyFrom } = readyWindow();
    const timer = job.waitingUntil
      ? `<div class="cpuw-card-timer">✓ Passed every check · moves to Ready in ${due(job.waitingUntil)} (${readyFrom} min after posting)</div>`
      : job.lane === "watch" && watchEnd
        ? `<div class="cpuw-card-timer">⏱ Check ${checksDone + 2}/4 in ${nextCheck > Date.now() ? due(nextCheck) : "<b>now</b>"} · decides in ${due(watchEnd)}</div>`
        : job.lane === "queued"
          ? `<div class="cpuw-card-timer">⏳ Waiting for a watch slot (max ${MAX_WATCHED} at once)</div>`
          : job.readyUntil
            ? `<div class="cpuw-card-timer">🔥 Apply now: ${due(job.readyUntil)} left</div>`
            : "";
    // Key facts in one line, then the Ready checklist, then the other client signals.
    const facts = [
      job.budgetText ? `<b>${esc(job.budgetText)}</b>` : "",
      age === null ? "posted time unknown" : `posted ${esc(ageLabel(age))}`,
      job.connects ? `${job.connects} Connects` : "",
      esc(historyText(job)),
    ].filter(Boolean).join(" · ");
    const draftState = job.draft?.coverLetter
      ? `<span class="cpuw-draft-ok">📝 Draft ready</span>`
      : job.draft?.error
        ? `<span class="cpuw-draft-bad" title="${esc(job.draft.error)}">⚠️ Draft failed: ${esc(job.draft.error.slice(0, 60))}</span>`
        : job.lane === "watch"
          ? `<span class="cpuw-draft-wait">📝 Writing your draft…</span>`
          : "";
    const showChecklist = ["watch", "queued", "ready", "fast"].includes(job.lane);
    const checklist = showChecklist
      ? `<div class="cpuw-checklist">${readyChecks(job).map((c) => `<span class="cpuw-check-pill ${c.ok ? "cpuw-pass" : "cpuw-fail"}">${c.ok ? "✓" : "✗"} ${esc(c.text)}</span>`).join("")}</div>`
      : "";
    // Chips already covered by the checklist (payment, proposals, keywords) are left out.
    const otherChips = (showChecklist ? (job.reasons || []).filter((r) => !/Payment verified|proposals|Matches:|No keyword match|Connects/.test(r.text)) : job.reasons || [])
      // "Best window" was true when scored; hide it once the 30 minutes have passed.
      .filter((r) => !(/Best window/.test(r.text) && (age === null || age > BEST_WINDOW_MIN)))
      // Old fast-lane note: every job is now watched first.
      .filter((r) => !/Fast lane/.test(r.text));
    const meta = facts;
    const decision = job.decision ? `<div class="cpuw-decision ${job.lane === "ready" ? "cpuw-decision-ok" : ["dropped", "low"].includes(job.lane) ? "cpuw-decision-bad" : ""}">${esc(job.decision)}</div>` : "";
    const actions = compact
      ? ""
      : `<div class="cpuw-actions">
          <a class="cpuw-btn" href="${esc(job.url)}" target="_blank" rel="noopener">Open job</a>
          ${["fast", "ready", "watch", "manual"].includes(job.lane) ? `<a class="cpuw-btn cpuw-btn-primary" href="${esc(applyUrl(job.id))}" target="_blank" rel="noopener">Write proposal</a>` : ""}
          ${job.draft?.coverLetter ? `<button class="cpuw-btn" data-act="copy" data-id="${esc(job.id)}">Copy draft</button>` : ""}
          ${["fast", "ready", "watch", "queued"].includes(job.lane) ? `<button class="cpuw-btn cpuw-btn-danger" data-act="dismiss" data-id="${esc(job.id)}" title="Remove this job from the list">Dismiss</button>` : ""}
        </div>`;
    return plainText(`<div class="cpuw-job cpuw-${esc(job.lane)} ${freshClass(job)}">
      <div class="cpuw-job-top"><a href="${esc(job.url)}" target="_blank" rel="noopener">${esc(job.title || "Upwork job")}</a><span class="cpuw-score ${scoreClass(job.score)}">${job.score ?? "–"}</span></div>
      ${timer}
      <div class="cpuw-meta">${meta}</div>
      ${checklist}
      ${otherChips.length ? `<div class="cpuw-chips">${chipsHtml({ reasons: otherChips })}</div>` : ""}
      ${decision}
      ${draftState ? `<div class="cpuw-meta">${draftState}</div>` : ""}
      ${actions}
    </div>`);
  }

  function countdown(at) {
    const left = Math.max(0, at - Date.now());
    const h = Math.floor(left / 3600000);
    const m = Math.floor((left % 3600000) / 60000);
    const s = Math.floor((left % 60000) / 1000);
    return h ? `${h}:${String(m).padStart(2, "0")}:${String(s).padStart(2, "0")}` : `${m}:${String(s).padStart(2, "0")}`;
  }

  const due = (at) => `<span data-cpuw-due="${at}">${countdown(at)}</span>`;

  /** One line under the buttons: what the watcher does next (job timers are on their cards). */
  function statusLineHtml() {
    if (!state.watching) return "⏹ Not watching. Press <b>Start</b> to catch new jobs as they're posted.";
    if (state.paused) return `⏸ Paused${state.pauseReason ? `: ${esc(state.pauseReason)}` : ""}`;
    if (!amOwner() && ownerFresh()) return "👀 Watching in another Upwork tab.";
    if (Date.now() < Number(state.sleepUntil || 0)) return `😴 Daily refresh limit reached · starts again in ${due(state.sleepUntil)}`;
    if (quietNow()) return `🌙 Quiet hours (${prefs.quietStart}:00–${prefs.quietEnd}:00)${nextReloadAt ? ` · wakes in ${due(nextReloadAt)}` : ""}`;
    return (
      `⟳ Next refresh in ${nextReloadAt > Date.now() ? due(nextReloadAt) : "<b>a moment</b>"} · checked ${state.lastCheckAt ? esc(ageLabel((Date.now() - state.lastCheckAt) / 60000)) : "–"}` +
      (state.quietStreak >= QUIET_STREAK ? " · slower: no new jobs" : "")
    );
  }

  function noticesHtml() {
    const notes = [];
    if (notice) notes.push(notice);
    if (prefs.dailyConnects > 0 && state.connects.n >= Number(prefs.dailyConnects)) notes.push(`Daily Connects budget (${prefs.dailyConnects}) used. Apply only to the best jobs.`);
    return plainText(notes.map((n) => `<div class="cpuw-warn">${esc(n)}</div>`).join(""));
  }

  /** The Ready window, in minutes after posting (Settings; 25-30 by default). */
  function readyWindow() {
    const from = Math.max(0, Number(prefs.readyFromMin) || 0);
    const until = Math.max(from + 1, Number(prefs.readyUntilMin) || 30);
    return { from, until };
  }

  /**
   * Where a job that finished its watch belongs right now, checked again every time with today's settings:
   * "ready" (every check ✓ and inside the Ready window), "waiting" (✓ but too early: stays under Watching),
   * or the reason it's skipped.
   */
  function readyStatus(job) {
    if (job.lane === "fast") return { state: "skip", reason: "Old fast-lane result, never watched for 15 minutes" };
    const failed = readyChecks(job).filter((c) => !c.ok).map((c) => c.text);
    if (failed.length) return { state: "skip", reason: `Not ready: ${failed.join(" · ")}` };
    const age = jobAgeMin(job);
    const { from, until } = readyWindow();
    if (age !== null && age > until) return { state: "skip", reason: `Best window passed (posted ${ageLabel(age)})` };
    if (age !== null && age < from) return { state: "waiting", at: job.postedAt + from * 60000 };
    return { state: "ready", until: job.postedAt ? job.postedAt + until * 60000 : 0 };
  }

  /** The job lists, one per tab. */
  function laneJobs() {
    const jobs = Object.values(state.jobs);
    const by = (lanes) => jobs.filter((j) => lanes.includes(j.lane));
    const readyLane = by(["fast", "ready"]).map((j) => ({ job: j, status: readyStatus(j) }));
    // Display only: too early = still under Watching; no longer fitting = Skipped with the reason.
    const waiting = readyLane.filter((r) => r.status.state === "waiting").map((r) => ({ ...r.job, waitingUntil: r.status.at }));
    const noLongerReady = readyLane.filter((r) => r.status.state === "skip").map((r) => ({ ...r.job, lane: "dropped", decision: r.status.reason }));
    return {
      ready: readyLane.filter((r) => r.status.state === "ready").map((r) => ({ ...r.job, readyUntil: r.status.until })).sort((a, b) => b.score - a.score),
      watch: [...by(["watch", "queued"]), ...waiting].sort((a, b) => (nextCheckAt(a) || a.waitingUntil || Infinity) - (nextCheckAt(b) || b.waitingUntil || Infinity)),
      sent: by(["applied"]).sort((a, b) => b.appliedAt - a.appliedAt).slice(0, 20),
      skipped: [...noLongerReady, ...by(["dropped", "low"])].sort((a, b) => b.capturedAt - a.capturedAt).slice(0, 20),
    };
  }

  const TAB_HELP = {
    ready: "Watched for 15 minutes, passed every check, and now in the best time to apply. Open one and click Write proposal.",
    watch: "Promising jobs, re-checked at 5, 10 and 15 minutes. Jobs that pass every check move to Ready during the Ready window (Settings).",
    sent: "Proposals you submitted (logged to your dashboard Applications).",
    skipped: "Jobs that didn't fit, with the reason.",
  };
  const TAB_EMPTY = {
    ready: "Nothing ready yet. New matching jobs land here as soon as they're posted.",
    watch: "No jobs being watched right now.",
    sent: "No proposals sent yet.",
    skipped: "Nothing skipped yet.",
  };

  function laneTabHtml(view) {
    const items = laneJobs()[view] || [];
    const compact = view === "skipped" || view === "sent";
    return `<div class="cpuw-tab-help">${TAB_HELP[view]}</div>${items.length ? items.map((j) => jobCard(j, { compact })).join("") : `<div class="cpuw-empty">${TAB_EMPTY[view]}</div>`}`;
  }

  function draftHtml(job) {
    if (!job) return `<div class="cpuw-empty">Reading this job…</div>`;
    const checks = job.draft?.coverLetter ? draftChecks(job.draft.coverLetter, job) : [];
    const fit = job.draft?.fit;
    const { need, have } = isApplyPage() ? pageConnects() : { need: job.connects, have: null };
    return `${jobCard(job, { compact: true })}
      ${job.instructions?.length ? `<div class="cpuw-section-title">Client instructions in the post</div>${job.instructions.map((i) => `<div class="cpuw-check">• ${esc(i)}</div>`).join("")}` : ""}
      ${fit ? `<div class="cpuw-section-title">AI fit: ${fit.score}/10</div><div class="cpuw-check">${esc(fit.why)}</div>` : ""}
      <div class="cpuw-section-title">Cover letter</div>
      ${job.draft?.error && !job.draft?.coverLetter ? `<div class="cpuw-warn">${esc(job.draft.error)}</div>` : ""}
      <textarea class="cpuw-draft" data-draft="${esc(job.id)}" placeholder="Press Write to draft from your resume.">${esc(job.draft?.coverLetter || "")}</textarea>
      <div class="cpuw-actions">
        <button class="cpuw-btn cpuw-btn-primary" data-act="write" data-id="${esc(job.id)}">${job.draft?.coverLetter ? "Regenerate" : "Write"}</button>
        <button class="cpuw-btn" data-act="rewrite" data-ask="Make it shorter" data-id="${esc(job.id)}" ${job.draft?.coverLetter ? "" : "disabled"}>Shorter</button>
        <button class="cpuw-btn" data-act="rewrite" data-ask="Make it more formal" data-id="${esc(job.id)}" ${job.draft?.coverLetter ? "" : "disabled"}>More formal</button>
        <button class="cpuw-btn" data-act="copy" data-id="${esc(job.id)}" ${job.draft?.coverLetter ? "" : "disabled"}>Copy</button>
      </div>
      ${checks.length ? `<div class="cpuw-section-title">Before you submit</div>${checks.map((c) => `<div class="cpuw-check ${c.ok ? "cpuw-ok" : "cpuw-no"}">${c.ok ? "✓" : "✗"} ${esc(c.text)}</div>`).join("")}` : ""}
      ${need ? `<div class="cpuw-check">This proposal costs ${need} Connects${have !== null ? ` (you have ${have})` : ""} · today ${state.connects.n}/${prefs.dailyConnects}</div>` : ""}
      ${isApplyPage()
        ? `<div class="cpuw-actions"><button class="cpuw-btn cpuw-btn-primary" data-act="fill" data-id="${esc(job.id)}">Fill the form</button><button class="cpuw-btn" data-act="refill" data-id="${esc(job.id)}">Replace my text</button></div>
           <div class="cpuw-hint">Set your rate / bid on Upwork, review, then click Submit yourself. The copilot never submits.</div>`
        : `<div class="cpuw-actions"><a class="cpuw-btn cpuw-btn-primary" href="${esc(applyUrl(job.id))}">Apply with this draft</a></div>`}`;
  }

  function settingsHtml() {
    const kw = upworkKeywords();
    const num = (key, label, hint = "") => `<div><label>${label}</label><input type="number" min="0" data-pref="${key}" value="${esc(prefs[key])}">${hint ? `<div class="cpuw-hint">${hint}</div>` : ""}</div>`;
    return `<div class="cpuw-form">
      <label>Upwork keywords (${kw.length}, from your dashboard)</label>
      <div class="cpuw-kw">${kw.length ? esc(kw.slice(0, 60).join(", ")) + (kw.length > 60 ? ` … and ${kw.length - 60} more` : "") : "<i>None yet</i>"}</div>
      <div class="cpuw-hint">Only these are used for Upwork. The copilot reads the newest ${JOBS_PER_PAGE} Upwork jobs on each refresh and keeps the ones matching any of them (they're never put in the search URL). Edit them on the dashboard: Auto Apply → Keywords → Upwork Micro-Niche Keywords. Exclude keywords there skip jobs too.</div>
      <div class="cpuw-inline"><input type="checkbox" data-pref="paymentVerifiedOnly" ${prefs.paymentVerifiedOnly ? "checked" : ""}> Payment verified clients only</div>
      <div class="cpuw-row">${num("hourlyMin", "Min hourly ($)")}${num("fixedMin", "Min fixed budget ($)")}</div>
      <div class="cpuw-row">${num("minClientSpend", "Min client spend ($)")}${num("minHireRate", "Min hire rate (%)")}</div>
      <div class="cpuw-row">${num("maxProposals", "Max proposals", "0 = any")}${num("minScore", "Min score", "50 recommended")}</div>
      <div class="cpuw-row">${num("readyFromMin", "Ready from (min after posting)")}${num("readyUntilMin", "Ready until (min)")}</div>
      <div class="cpuw-row">${num("quietStart", "Quiet from (hour)")}${num("quietEnd", "Quiet until (hour)")}</div>
      <div class="cpuw-row">${num("dailyRefreshCap", "Refreshes / day")}${num("dailyConnects", "Connects / day")}</div>
      <div class="cpuw-inline"><input type="checkbox" data-pref="whatsappAlerts" ${prefs.whatsappAlerts ? "checked" : ""}> WhatsApp alerts (from WhatsApp Web on this PC)</div>
      <label>Your WhatsApp number (with country code)</label>
      <input type="text" data-pref="alertPhone" value="${esc(prefs.alertPhone)}" placeholder="919960556477">
      <div class="cpuw-row">
        <div><label>Tone</label><select data-pref="tone">${["friendly", "professional", "confident"].map((t) => `<option ${prefs.tone === t ? "selected" : ""}>${t}</option>`).join("")}</select></div>
        <div><label>Length</label><select data-pref="length">${["short", "medium", "long"].map((t) => `<option ${prefs.length === t ? "selected" : ""}>${t}</option>`).join("")}</select></div>
      </div>
      <label>Your proposal instructions</label>
      <textarea data-pref="customPrompt" rows="3" placeholder="e.g. Mention my Shopify portfolio: https://… Always offer a quick call.">${esc(prefs.customPrompt)}</textarea>
      <div class="cpuw-actions"><button class="cpuw-btn cpuw-btn-primary" data-act="save">Save settings</button></div>
      <label style="margin-top:14px">Start fresh</label>
      <div class="cpuw-hint">Clears every captured job (Ready, Watching, Sent, Skipped) and the "already seen" list, so the next refresh starts from zero. Your settings, today's refresh count and Connects used stay.</div>
      <div class="cpuw-actions"><button class="cpuw-btn cpuw-btn-danger" data-act="reset">Reset and start fresh</button></div>
      <div class="cpuw-hint" style="margin-top:10px">Keep the Upwork tab open with the PC on. In Chrome Settings → Performance, add upwork.com to "Always keep these sites active".</div>
    </div>`;
  }

  function render() {
    if (!panel || !state) return;
    highlightTiles(); // the labels on Upwork's own job cards follow every change
    const pageJobId = isApplyPage() || isJobPage() ? jobIdFrom(location.pathname) : "";
    const lanes = laneJobs();
    const tabs = [
      ...(pageJobId ? [["job", "This job", 0]] : []),
      ["ready", "Ready", lanes.ready.length],
      ["watch", "Watching", lanes.watch.length],
      ...(lanes.sent.length ? [["sent", "Sent", lanes.sent.length]] : []),
      ["skipped", "Skipped", lanes.skipped.length],
      ["settings", "Settings", 0],
    ];
    if (!tabs.some(([key]) => key === tab)) tab = tabs[0][0];

    // Header, controls and timers update every time; the list below is left alone while the user types in it.
    const watching = state.watching && !state.paused;
    const badge = panel.querySelector("#cp-status-badge");
    if (badge) badge.textContent = !state.watching ? "Idle" : state.paused ? "Paused" : quietNow() || Date.now() < Number(state.sleepUntil || 0) ? "Sleeping" : "Watching";
    const today = panel.querySelector("#cpuw-today");
    if (today) today.textContent = `Today: ${state.captured.n} captured · ${state.refreshes.n}/${prefs.dailyRefreshCap} refreshes · ${state.connects.n}/${prefs.dailyConnects} Connects`;
    const kw = upworkKeywords();
    const kwLine = panel.querySelector("#cpuw-keywords");
    if (kwLine) kwLine.textContent = kw.length ? `Watching the newest ${JOBS_PER_PAGE} Upwork jobs for your ${kw.length} keywords` : "No Upwork keywords yet: add them on the dashboard (Auto Apply → Keywords).";
    const start = panel.querySelector("#cp-start");
    if (start) {
      start.querySelector("span").textContent = state.paused ? "Resume" : watching ? "Watching…" : "Start";
      start.disabled = watching;
      start.dataset.act = state.paused ? "resume" : "start";
    }
    const pause = panel.querySelector("#cp-pause");
    if (pause) pause.disabled = !watching;
    const stop = panel.querySelector("#cp-stop");
    if (stop) stop.disabled = !state.watching;
    const tabBar = panel.querySelector("#cpuw-tabs");
    const tabHtml = tabs.map(([key, label, count]) => `<button class="cp-tab ${tab === key ? "cp-active" : ""}" data-tab="${key}"><span>${label}</span><b class="cp-tab-count" ${count ? "" : "hidden"}>${count}</b></button>`).join("");
    if (tabBar && tabBar.dataset.html !== tabHtml) {
      tabBar.innerHTML = tabHtml;
      tabBar.dataset.html = tabHtml;
    }
    renderTimers();

    const log = panel.querySelector("#cp-log");
    if (!log) return;
    if (log.contains(document.activeElement) && (tab === "settings" || document.activeElement.matches?.("textarea[data-draft]"))) return; // don't wipe what is being typed
    const html = noticesHtml() + (tab === "job" ? draftHtml(state.jobs[pageJobId]) : tab === "settings" ? settingsHtml() : laneTabHtml(tab));
    if (log.dataset.html !== html) {
      log.innerHTML = html;
      log.dataset.html = html;
    }
  }

  /** The status line on its own: redrawn every few seconds so it stays live between full renders. */
  function renderTimers() {
    const timers = panel?.querySelector("#cpuw-status");
    if (!timers || !state) return;
    const html = plainText(statusLineHtml()).replace(/⟳s?/g, "");
    if (timers.dataset.html !== html) {
      timers.innerHTML = html;
      timers.dataset.html = html;
    }
  }

  async function onPanelClick(event) {
    const tabBtn = event.target.closest("[data-tab]");
    if (tabBtn) {
      tab = tabBtn.dataset.tab;
      return render();
    }
    const btn = event.target.closest("[data-act]");
    if (!btn) return;
    const id = btn.dataset.id;
    const act = btn.dataset.act;
    if (act === "close") setPanelOpen(false);
    else if (act === "start") await startWatching();
    else if (act === "pause") await pauseWatching("Paused by you. Press Resume to carry on.");
    else if (act === "stop") await stopWatching();
    else if (act === "resume") await resumeWatching();
    else if (act === "write") {
      setNotice("Writing your cover letter…");
      await draftJob(id);
      setNotice("Draft ready. Edit it here before filling the form.");
    } else if (act === "rewrite") {
      setNotice(`${btn.dataset.ask}…`);
      await draftJob(id, btn.dataset.ask);
      setNotice("Draft updated.");
    } else if (act === "copy") {
      const text = state.jobs[id]?.draft?.coverLetter || "";
      try {
        await navigator.clipboard.writeText(text);
        setNotice("Copied.");
      } catch {
        setNotice("Couldn't copy. Select the text and press Ctrl+C.");
      }
    } else if (act === "dismiss") {
      await updateState((s) => {
        if (s.jobs[id]) {
          s.jobs[id].lane = "dropped";
          s.jobs[id].decision = "Dismissed by you";
        }
      });
      render();
    } else if (act === "fill") await fillApplyForm(id);
    else if (act === "refill") await fillApplyForm(id, { force: true });
    else if (act === "reset") {
      if (!window.confirm("Clear all captured Upwork jobs and start fresh? Your settings stay.")) return;
      await updateState((s) => {
        s.jobs = {};
        s.seen = {};
        s.seenWhy = {};
        s.captured = { date: today(), n: 0 };
        s.quietStreak = 0;
        s.pendingSubmit = null;
      });
      tab = "ready";
      setNotice("Started fresh. New jobs show up from the next refresh.");
    } else if (act === "save") {
      const next = { ...prefs };
      for (const el of panel.querySelectorAll("[data-pref]")) {
        const key = el.dataset.pref;
        next[key] = el.type === "checkbox" ? el.checked : el.type === "number" ? Number(el.value) || 0 : el.value.trim();
      }
      next.alertPhone = String(next.alertPhone || "").replace(/\D/g, "");
      await savePrefs(next);
      document.activeElement?.blur?.();
      setNotice("Settings saved.");
    }
  }

  // Draft edits in the panel are saved as the user types.
  document.addEventListener("input", (event) => {
    const area = event.target?.closest?.("textarea[data-draft]");
    if (!area) return;
    const id = area.dataset.draft;
    clearTimeout(area._cpuwSave);
    area._cpuwSave = setTimeout(() => {
      void updateState((s) => {
        if (s.jobs[id]) s.jobs[id].draft = { ...(s.jobs[id].draft || {}), coverLetter: area.value, edited: true };
      });
    }, 600);
  });

  // ------------------------------------------------------------------ start
  async function init() {
    await loadAll();
    await loadSettings();
    await refreshPlan();
    setInterval(() => void refreshPlan().then(() => render()), 10 * 60 * 1000);
    mountPanel();
    watchSubmitClicks();
    void confirmSubmit(); // a submit clicked just before this page loaded

    // Other tabs (job / apply pages, the dashboard) change the state: keep this panel current.
    chrome.storage.onChanged.addListener((changes, area) => {
      if (area !== "local") return;
      if (changes[STATE_KEY]?.newValue) state = { ...emptyState(), ...changes[STATE_KEY].newValue };
      if (changes[PREFS_KEY]?.newValue) prefs = { ...DEFAULT_PREFS, ...changes[PREFS_KEY].newValue };
      if (changes[STATE_KEY] || changes[PREFS_KEY]) render();
    });

    // Live timers: countdowns tick every second; the timers bar redraws every 3 s (checks done, jobs moving lanes).
    let tick = 0;
    setInterval(() => {
      tick += 1;
      if (tick % 3 === 0) renderTimers();
      for (const el of document.querySelectorAll("[data-cpuw-due]")) {
        const at = Number(el.dataset.cpuwDue);
        if (at) el.textContent = countdown(at);
      }
    }, 1000);

    if (isSearchPage()) {
      if (location.hash.includes(MARKER) && state.watching && !ownerFresh()) await claimOwner(true);
      void runCycle();
      // Watch re-checks and the owner heartbeat run between reloads too.
      setInterval(async () => {
        if (!state.watching || state.paused || !amOwner()) return;
        await updateState((s) => {
          s.ownerBeat = Date.now();
        });
        await runDueChecks();
        highlightTiles();
      }, 20000);
    } else if (isJobPage() || isApplyPage()) {
      await openJobPage();
    }

    // Upwork moves between pages without reloading: follow it.
    let lastPath = location.pathname;
    setInterval(() => {
      if (location.pathname === lastPath) return;
      const wasSearch = /^\/nx\/(search\/jobs|find-work)/i.test(lastPath);
      lastPath = location.pathname;
      // Sidebar open on search pages, only the button elsewhere (a page the user opened by hand stays as they left it).
      if (isSearchPage() !== wasSearch) setPanelOpen(isSearchPage());
      if (isJobPage() || isApplyPage()) void openJobPage();
      else render();
      void confirmSubmit();
    }, 1000);
  }

  async function openJobPage() {
    const id = jobIdFrom(location.pathname);
    if (!id) return;
    tab = "job";
    if (isJobPage()) await sleep(1500); // let Upwork render the activity box
    await ensureJob(id);
    render();
    if (isApplyPage() && state.jobs[id]?.draft?.coverLetter) {
      // Wait for Upwork's form, then fill the empty fields once.
      for (let i = 0; i < 20 && !applyFields().cover; i += 1) await sleep(700);
      await fillApplyForm(id);
    }
  }

  void init();
})();
