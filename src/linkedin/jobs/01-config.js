/*
 * LinkedIn Jobs auto-apply - part 01: config
 *
 * Constants (timeouts, storage keys, TTLs) and the module-level run state shared by every file
 * below (panel element, run stats, caches).
 *
 * Plain content script: every part shares one scope and loads in numeric order (see manifest.json).
 * Functions here may call functions from any part; only 29-init.js runs code at load time.
 * Map of all parts and functions: docs/CODE_MAP.md
 */

const PANEL_ID = "cp-linkedin-copilot-panel";
const TOGGLE_ID = "cp-linkedin-copilot-toggle";

/**
 * Chrome side panel mode (src/sidepanel/bridge.js): the sidebar is built in the page as before but kept
 * off-screen, and Chrome's side panel shows it. The page is then not pushed left for it.
 */
function cpSidePanelMode() {
  // Side panel is the default until bridge.js says otherwise (html.cp-inpage-panel).
  return !document.documentElement.classList.contains("cp-inpage-panel");
}
const STATE_POLL_MS = 1200;
const STEP_DELAY_MS = 900;
const NO_PROGRESS_TIMEOUT_MS = 120000;
const NO_PROGRESS_MAX_CYCLES = 25;
const EXHAUSTED_RESULTS_PAGE_STREAK_LIMIT = 6;
const MANUAL_ANSWER_WAIT_MS = 180000;
const MANUAL_ANSWER_POLL_MS = 1500;
const JOBS_SEARCH_URL = "https://www.linkedin.com/jobs/search/?f_AL=true";
const PANEL_PREFS_KEY = "cpPanelPrefs";
const RUN_SEEN_STORAGE_KEY = "cpRunSeenSnapshot";
const JOB_OUTCOME_CACHE_KEY = "cpSeenJobOutcomeCache";
const JOB_OUTCOME_CACHE_SCHEMA_KEY = "cpSeenJobOutcomeCacheSchema";
const LAST_SEARCH_RESULTS_URL_KEY = "cpLastSearchResultsUrl";
const ADVANCED_FILTERS_APPLIED_KEY = "cpAdvancedFiltersApplied";
const JOB_OUTCOME_CACHE_SCHEMA_VERSION = 2;
const APPLIED_JOB_TTL_MS = 30 * 24 * 60 * 60 * 1000;
const ALREADY_APPLIED_TTL_MS = 24 * 60 * 60 * 1000;
const NO_APPLY_TTL_MS = 35 * 60 * 1000;
const GENERIC_SKIP_TTL_MS = 20 * 60 * 1000;
const MAX_JOB_OUTCOME_CACHE_ITEMS = 8000;
const KNOWN_APPLIED_REFRESH_MS = 30 * 1000;
const REMOTE_LOCATION_KEYWORDS = [
  "Remote",
  "Work from home",
  "WFH",
  "Telecommute",
  "Distributed",
  "Virtual",
  "Anywhere",
  "100% Remote",
  "Telework",
];

let panelEl = null;
let runningLoop = false;
let runStats = { applied: 0, skipped: 0, failed: 0 };
let preparedRun = false;
let exhaustedSearchPageStreak = 0;
let extensionContextAlive = true;
let debugBadgeEl = null;
let debugUiEnabled = false;
let runSeenJobKeys = new Set();
let runSearchTermCursor = 0;
let runSearchTermSuccessCount = 0;
let runRemoteLocationKeywordCursor = 0;
let lastRunStartedAt = null;
let dailyLimitHandledRunId = "";
let resumeChoiceCache = new Map();
let aiAnswerCache = new Map();
let lastBootstrapSettings = {};
let lastPortalQuota = null;
let knownAppliedJobIds = new Set();
let knownAppliedLoadedAt = 0;
let lastLogRenderSignature = "";
let panelRenderedTab = "";
let lastAutoSubmitAtMs = 0;
let activeSubmitPaceDelayMs = 0;
let activeSubmitPaceStartMs = 0;
let warnedDefaultYearsFallback = false;
let warnedMissingPhone = false;
let outOfHiresHandledRunId = "";
const UPGRADE_URL = "https://www.linkedin.com/jobs/";
const OUT_OF_HIRES_TEXT = "";
const OUT_OF_HIRES_META = { card: "info" };
let remoteSelectors = null;
let remoteSelectorsVersion = 0;
let panelActiveTab = "feed";
// Applied / skipped / company-held jobs listed in the panel (20-panel-render.js).
let panelHistory = { applied: [], skipped: [], company: [] };
let panelHistoryKey = "";
let panelHistoryVersion = 0;
let panelLastState = null;

const ICONS = {
  sparkle: `<svg width="13" height="13" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="m12 3-1.912 5.813a2 2 0 0 1-1.275 1.275L3 12l5.813 1.912a2 2 0 0 1 1.275 1.275L12 21l1.912-5.813a2 2 0 0 1 1.275-1.275L21 12l-5.813-1.912a2 2 0 0 1-1.275-1.275L12 3Z"/></svg>`,
  rocket: `<svg width="13" height="13" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="M4.5 16.5c-1.5 1.26-2 5-2 5s3.74-.5 5-2c.71-.84.7-2.13-.09-2.91a2.18 2.18 0 0 0-2.91-.09z"/><path d="m12 15-3-3a22 22 0 0 1 2-3.95A12.88 12.88 0 0 1 22 2c0 2.72-.78 7.5-6 11a22.35 22.35 0 0 1-4 2z"/><path d="M9 12H4s.55-3.03 2-4c1.62-1.08 5 0 5 0"/><path d="M12 15v5s3.03-.55 4-2c1.08-1.62 0-5 0-5"/></svg>`,
  skip: `<svg width="13" height="13" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><polygon points="5 4 15 12 5 20 5 4"/><line x1="19" y1="5" x2="19" y2="19"/></svg>`,
  coin: `<svg width="13" height="13" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><circle cx="12" cy="12" r="8"/><line x1="12" y1="8" x2="12" y2="12"/><line x1="12" y1="16" x2="12.01" y2="16"/></svg>`,
  target: `<svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><circle cx="12" cy="12" r="10"/><circle cx="12" cy="12" r="6"/><circle cx="12" cy="12" r="2"/></svg>`,
  search: `<svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><circle cx="11" cy="11" r="8"/><line x1="21" y1="21" x2="16.65" y2="16.65"/></svg>`,
  edit: `<svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="M11 4H4a2 2 0 0 0-2 2v14a2 2 0 0 0 2 2h14a2 2 0 0 0 2-2v-7"/><path d="M18.5 2.5a2.121 2.121 0 0 1 3 3L12 15l-4 1 1-4 9.5-9.5z"/></svg>`,
  file: `<svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="M14 2H6a2 2 0 0 0-2 2v16a2 2 0 0 0 2 2h12a2 2 0 0 0 2-2V8z"/><polyline points="14 2 14 8 20 8"/><line x1="16" y1="13" x2="8" y2="13"/><line x1="16" y1="17" x2="8" y2="17"/><polyline points="10 9 9 9 8 9"/></svg>`,
  check: `<svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.5" stroke-linecap="round" stroke-linejoin="round"><polyline points="20 6 9 17 4 12"/></svg>`,
  clock: `<svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><circle cx="12" cy="12" r="10"/><polyline points="12 6 12 12 16 14"/></svg>`,
  alert: `<svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><circle cx="12" cy="12" r="10"/><line x1="12" y1="8" x2="12" y2="12"/><line x1="12" y1="16" x2="12.01" y2="16"/></svg>`,
  bolt: `<svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><polygon points="13 2 3 14 12 14 11 22 21 10 12 10 13 2"/></svg>`,
  play: `<svg width="11" height="11" viewBox="0 0 24 24" fill="currentColor"><polygon points="5 3 19 12 5 21 5 3"/></svg>`,
  pause: `<svg width="11" height="11" viewBox="0 0 24 24" fill="currentColor"><rect x="6" y="4" width="4" height="16"/><rect x="14" y="4" width="4" height="16"/></svg>`,
  stop: `<svg width="11" height="11" viewBox="0 0 24 24" fill="currentColor"><rect x="4" y="4" width="16" height="16" rx="2"/></svg>`,
  activity: `<svg width="13" height="13" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><polyline points="22 12 18 12 15 21 9 3 6 12 2 12"/></svg>`,
  trash: `<svg width="12" height="12" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><polyline points="3 6 5 6 21 6"/><path d="M19 6v14a2 2 0 0 1-2 2H7a2 2 0 0 1-2-2V6m3 0V4a2 2 0 0 1 2-2h4a2 2 0 0 1 2 2v2"/></svg>`,
  list: `<svg width="13" height="13" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><line x1="8" y1="6" x2="21" y2="6"/><line x1="8" y1="12" x2="21" y2="12"/><line x1="8" y1="18" x2="21" y2="18"/><line x1="3" y1="6" x2="3.01" y2="6"/><line x1="3" y1="12" x2="3.01" y2="12"/><line x1="3" y1="18" x2="3.01" y2="18"/></svg>`
};

// ── Detailed debug log buffer ──────────────────────────────────────────
const MAX_DEBUG_LOG_ENTRIES = 2000;
let debugLogBuffer = [];
let debugTimers = {};

// ─────────────────────────────────────────────────────────────────────────────
// Unified Experience & Skill Matching Engine (Shared across all platforms)
// ─────────────────────────────────────────────────────────────────────────────

const CP_GENERIC_SKILLS_TO_IGNORE = new Set([
  "git", "github", "gitlab", "html", "html5", "css", "css3", "sql", "agile", "scrum",
  "jira", "postman", "rest", "rest apis", "rest api", "api testing", "testing",
  "performance optimization", "web accessibility", "communication", "team player",
  "problem solving", "analytical skills", "soft skills", "unit testing"
]);

const CP_CONFLICTING_TECH_DOMAINS = [
  { name: "PHP / WordPress", regex: /\b(php\s+developer|laravel|wordpress|woocommerce|drupal|joomla|magento|codeigniter|symfony)\b/i },
  { name: "Java / Spring Boot", regex: /\b(java\s+(?:developer|engineer|fullstack|backend)|spring\s*boot|hibernate|j2ee|core\s+java|java\s*8|java\s*11|java\s*17)\b/i },
  { name: "C# / .NET", regex: /\b(c#|\.net\s+developer|dotnet|asp\.net|aspnet|entity\s+framework)\b/i },
  { name: "C / C++ / Embedded", regex: /\b(c\+\+|embedded\s+c|microcontroller|firmware\s+developer)\b/i },
  { name: "Ruby on Rails", regex: /\b(ruby|rails|ruby\s+on\s+rails)\b/i },
  { name: "Salesforce / SAP", regex: /\b(salesforce|apex|visualforce|sap\s+abap|abap|servicenow\s+developer)\b/i },
  { name: "Native Mobile (Swift / Kotlin / Flutter)", regex: /\b(swift|swiftui|kotlin|flutter|dart|objective-c|xcode|android\s+studio)\b/i },
  { name: "QA / Testing Only", regex: /\b(manual\s+tester|qa\s+tester|automation\s+tester|selenium|appium|cypress\s+tester|sdet)\b/i },
  { name: "Non-Engineering Role", regex: /\b(graphic\s+designer|digital\s+marketing|seo\s+specialist|content\s+writer|telecaller|bpo|inside\s+sales|recruiter|hr\s+executive|accountant)\b/i }
];

function parseCandidateExperience(settings) {
  let exp = parseFloat(String(settings?.yearsOfExperienceAnswer || "").replace(/[^0-9.]/g, ""));
  if (!Number.isFinite(exp) || exp < 0) {
    exp = Number(settings?.currentExperience);
  }
  if (!Number.isFinite(exp) || exp < 0) {
    exp = 2; // Default platform candidate experience
  }
  return exp;
}

/**
 * Extracts platform-specific job experience from DOM elements and text.
 */
function extractPlatformJobExperience(containerOrText, title = "") {
  if (typeof containerOrText === "string") {
    return extractJobExperienceRange(containerOrText, title);
  }
  const el = containerOrText || document;
  // Look for dedicated experience tags/chips on platform
  const expEls = Array.from(el.querySelectorAll([
    ".jobs-unified-top-card__job-insight",
    ".job-details-jobs-unified-top-card__job-insight",
    ".description__job-criteria-item",
    ".experience",
    ".styles_jhc__exp__",
    "[class*='experience']",
    "#jobDetailsSection [data-testid*='jobsearch-JobDescriptionSection-sectionItem']"
  ].join(",")));
  const expText = expEls.map(e => e.textContent.trim()).filter(Boolean).join(" ");
  return extractJobExperienceRange(expText || el.textContent || "", title);
}

/**
 * Extracts platform-specific job skills from DOM elements and text.
 */
function extractPlatformJobSkills(containerOrText) {
  if (typeof containerOrText === "string") return [containerOrText];
  const el = containerOrText || document;
  const skillEls = Array.from(el.querySelectorAll([
    ".job-details-preferences-and-skills button",
    ".job-details-preferences-and-skills [class*='skill']",
    "button[aria-label*='skills']",
    "button[aria-label*='Skills']",
    "a[href*='/skills/']",
    ".job-details-skill-match-status",
    "[data-skill-name]",
    ".key-skills a",
    ".key-skills .chip",
    ".styles_chip__",
    "[class*='key-skill']",
    "#jobDetailsSection [class*='skill']",
    "#jobDetailsSection [class*='tag']"
  ].join(",")));
  const skills = skillEls.map(e => e.textContent.replace(/^(Skills:|\+?\d+\s*more|Match|Add)/i, "").trim()).filter(s => s.length >= 2 && s.length <= 40);
  return Array.from(new Set(skills));
}

function extractJobExperienceRange(text, title = "") {
  const fullText = `${title}\n${text || ""}`;

  // 1. Explicit range: "1-2 years", "1 to 3 years", "2 - 5 Yrs", "0-1 years"
  const rangeMatches = [...fullText.matchAll(/(?:experience|exp|work\s+exp)?\s*[:\-]?\s*(\d{1,2}(?:\.\d+)?)\s*(?:-|–|to|\s+to\s+)\s*(\d{1,2}(?:\.\d+)?)\s*(?:\+)?\s*(?:years?|yrs?)/gi)];
  if (rangeMatches.length > 0) {
    const mins = rangeMatches.map(m => parseFloat(m[1])).filter(n => Number.isFinite(n) && n >= 0 && n <= 30);
    const maxs = rangeMatches.map(m => parseFloat(m[2])).filter(n => Number.isFinite(n) && n >= 0 && n <= 30);
    if (mins.length && maxs.length) {
      return { min: Math.min(...mins), max: Math.max(...maxs), source: "range" };
    }
  }

  // 2. Minimum or plus: "3+ years", "min 2 years", "at least 3 years"
  const plusMatches = [...fullText.matchAll(/(?:min(?:imum)?|at\s*least|requir(?:es?|ing)|with)?\s*(\d{1,2}(?:\.\d+)?)\s*(?:\+|plus)\s*(?:years?|yrs?)(?:\s+(?:of\s+)?(?:work\s+)?experience)?/gi)];
  if (plusMatches.length > 0) {
    const vals = plusMatches.map(m => parseFloat(m[1])).filter(n => Number.isFinite(n) && n >= 0 && n <= 30);
    if (vals.length) {
      const minVal = Math.min(...vals);
      return { min: minVal, max: minVal + 3, source: "plus" };
    }
  }

  // 3. Single year mention: "requires 2 years of experience"
  const singleMatches = [...fullText.matchAll(/(?:min(?:imum)?|at\s*least|requir(?:es?|ing))\s*(?:of\s*)?(\d{1,2}(?:\.\d+)?)\s*(?:years?|yrs?)(?:\s+(?:of\s+)?experience)?/gi)];
  if (singleMatches.length > 0) {
    const vals = singleMatches.map(m => parseFloat(m[1])).filter(n => Number.isFinite(n) && n >= 0 && n <= 30);
    if (vals.length) {
      const minVal = Math.min(...vals);
      return { min: minVal, max: minVal + 2, source: "single" };
    }
  }

  // 4. Role seniority keywords
  if (/\b(intern|internship|fresher|trainee|graduate\s*trainee)\b/i.test(title)) {
    return { min: 0, max: 1, source: "keyword_intern" };
  }
  if (/\b(junior|jr\.?|entry\s*level|associate)\b/i.test(title)) {
    return { min: 0, max: 2, source: "keyword_junior" };
  }
  if (/\b(lead|principal|architect|director|head\s*of|staff\s*engineer)\b/i.test(title)) {
    return { min: 6, max: 20, source: "keyword_lead" };
  }
  if (/\b(senior|sr\.?)\b/i.test(title)) {
    return { min: 4, max: 12, source: "keyword_senior" };
  }

  return null;
}

function evaluateExperienceMatch(candidateYears, jobExp, title = "", settings = {}) {
  if (!Number.isFinite(candidateYears) || candidateYears < 0) return { match: true };

  // Senior role checks
  if (candidateYears < 2) {
    if (/\b(senior|sr\.?|lead|principal|architect|manager|director|head|staff)\b/i.test(title)) {
      return {
        match: false,
        reason: `Senior role ("${title}"), you have ${candidateYears} year(s) experience`
      };
    }
  }
  if (candidateYears < 3) {
    if (/\b(lead|principal|architect|director|head|staff)\b/i.test(title)) {
      return {
        match: false,
        reason: `Lead/Architect role ("${title}"), you have ${candidateYears} years experience`
      };
    }
  }
  // Experienced candidate skipping fresher/internships
  if (candidateYears >= 2.5) {
    if (/\b(intern|internship|fresher|trainee|college)\b/i.test(title)) {
      return {
        match: false,
        reason: `Intern/Fresher role ("${title}"), you have ${candidateYears} years experience`
      };
    }
  }

  if (!jobExp) return { match: true };

  const minRequired = jobExp.min;
  const maxRequired = jobExp.max;

  // Bracket matching based on candidate years:
  // e.g. 1-2 yrs -> reach is up to 2.3; 2-3 yrs -> up to 3.5; 3-4 yrs -> up to 4.5
  const mastersBonus = settings?.didMasters ? 1.5 : 0;
  const maxCandidateReach = candidateYears + mastersBonus + 0.6;

  if (minRequired != null && minRequired > maxCandidateReach) {
    return {
      match: false,
      reason: `Platform job requires ${minRequired}+ years experience (you have ${candidateYears} yrs)`
    };
  }

  // Overqualification check
  if (maxRequired != null && maxRequired <= 1 && candidateYears >= 3) {
    return {
      match: false,
      reason: `Platform job is for 0-${maxRequired} years entry level (you have ${candidateYears} yrs)`
    };
  }
  if (maxRequired != null && maxRequired <= 2 && candidateYears >= 4.5) {
    return {
      match: false,
      reason: `Platform job is for up to ${maxRequired} years junior (you have ${candidateYears} yrs)`
    };
  }

  // Explicit settings limits if configured
  const userMinAllowed = Number(settings?.minExperienceAllowed);
  if (Number.isFinite(userMinAllowed) && userMinAllowed >= 0 && minRequired != null && minRequired < userMinAllowed) {
    return {
      match: false,
      reason: `Platform job requires ${minRequired} years, below your minimum allowed (${userMinAllowed} yrs)`
    };
  }
  const userMaxAllowed = Number(settings?.maxExperienceAllowed);
  if (Number.isFinite(userMaxAllowed) && userMaxAllowed > 0 && minRequired != null && minRequired > userMaxAllowed) {
    return {
      match: false,
      reason: `Platform job requires ${minRequired} years, above your maximum allowed (${userMaxAllowed} yrs)`
    };
  }

  return { match: true };
}

function evaluateSkillMatch(haystackText, settings = {}) {
  const text = String(haystackText || "").toLowerCase();
  if (!text) return { match: true, matchedSkills: [] };

  let userSkills = [];
  if (Array.isArray(settings?.skills)) {
    userSkills = settings.skills;
  } else if (typeof settings?.skills === "string") {
    userSkills = settings.skills.split(/[,\n]/).map(s => s.trim()).filter(Boolean);
  }

  const coreSkills = userSkills.filter(s => !CP_GENERIC_SKILLS_TO_IGNORE.has(s.toLowerCase().trim()));
  const candidateCore = coreSkills.length > 0 ? coreSkills : userSkills;

  if (!candidateCore.length) return { match: true, matchedSkills: [] };

  const matchedSkills = [];
  for (const skill of candidateCore) {
    const s = skill.toLowerCase().trim();
    if (!s || s.length < 2) continue;
    const escaped = s.replace(/[+*?^$.()|[\]{}\\]/g, "\\$&");
    const regex = new RegExp(`(?:^|[\\s,;:.()/\\[\\]{}"'-])${escaped}(?:$|[\\s,;:.()/\\[\\]{}"'-])`, "i");
    if (regex.test(text)) {
      matchedSkills.push(skill);
    }
  }

  // Check conflicting domains
  for (const domain of CP_CONFLICTING_TECH_DOMAINS) {
    if (domain.regex.test(text)) {
      const candidateHasDomain = candidateCore.some(s => domain.regex.test(s));
      if (!candidateHasDomain && matchedSkills.length < 2) {
        return {
          match: false,
          reason: `Job requires ${domain.name}, which is outside your platform profile skills`
        };
      }
    }
  }

  // Strict profile-only matching: need real stack overlap, not just Git/HTML noise
  if (matchedSkills.length === 0) {
    return {
      match: false,
      reason: `Job skills do not match any of your platform profile skills (${candidateCore.slice(0, 5).join(", ")})`
    };
  }

  const PRIMARY_STACK = /\b(react|next\.?js|node\.?js|typescript|javascript|python|graphql|postgresql|postgres|mongodb|express|redux|fastapi|aws|docker)\b/i;
  const primaryHits = matchedSkills.filter((s) => PRIMARY_STACK.test(String(s)));
  // One weak match (e.g. only "Bootstrap") is not enough — require 2 core skills or 1 primary stack skill
  if (matchedSkills.length < 2 && primaryHits.length === 0) {
    return {
      match: false,
      reason: `Job only weakly matches your profile (${matchedSkills.join(", ")}). Need a primary stack skill (React/Node/TypeScript/…) or 2+ core skills.`
    };
  }

  return {
    match: true,
    matchedSkills: matchedSkills.slice(0, 8),
    score: Math.min(100, Math.round((matchedSkills.length / Math.min(candidateCore.length, 6)) * 100))
  };
}

const CPMatcher = {
  parseCandidateExperience,
  extractJobExperienceRange,
  extractPlatformJobExperience,
  extractPlatformJobSkills,
  evaluateExperienceMatch,
  evaluateSkillMatch
};

if (typeof globalThis !== "undefined") {
  globalThis.CPMatcher = CPMatcher;
}
if (typeof window !== "undefined") {
  window.CPMatcher = CPMatcher;
}

