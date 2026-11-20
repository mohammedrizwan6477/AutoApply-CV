/*
 * LinkedIn Jobs auto-apply - part 13: skip-rules
 *
 * Skip rules: title/company/experience rules, job description and About-the-company checks,
 * details-pane refresh checks, and LinkedIn's daily Easy Apply limit detection + pause.
 *
 * Plain content script: every part shares one scope and loads in numeric order (see manifest.json).
 * Functions here may call functions from any part; only 29-init.js runs code at load time.
 * Map of all parts and functions: docs/CODE_MAP.md
 */

// Whole-word match for exclude words: "Intern" skips "Marketing Intern" but not "Internal Auditor" or
// "International". Joined words from the AI ("VicePresident") are split first, to "vice president".
function splitWordsForMatch(value) {
  return String(value || "")
    .replace(/([a-z])([A-Z])/g, "$1 $2")
    .toLowerCase()
    .replace(/[^a-z0-9+#]+/g, " ")
    .trim();
}

function textHasExcludedWord(text, word) {
  const w = splitWordsForMatch(word);
  if (!w) return false;
  return ` ${splitWordsForMatch(text)} `.includes(` ${w} `);
}

function shouldSkipByRules(card, settings) {
  const { title, titleRaw, company } = extractCardMeta(card);
  const blacklistCompanies = parseListSetting(settings.blacklistedCompanies).map((s) => normalizeLabel(s));

  if (company && blacklistCompanies.some((name) => name && company.includes(name))) {
    return { skip: true, reasonCode: "BLACKLISTED_COMPANY", reason: `Company blacklisted: ${company}` };
  }
  const titleWord = title ? parseListSetting(settings.badWords).find((w) => textHasExcludedWord(titleRaw || title, w)) : "";
  if (titleWord) {
    return { skip: true, reasonCode: "BAD_WORD_TITLE", reason: `"${titleWord}" found in the job title`, matchedWord: titleWord };
  }

  const activeKeyword = getCurrentSearchKeyword() || parseListSetting(settings?.searchTerms)[0] || "";
  if (activeKeyword && !isJobMatchingSearchKeywords(titleRaw || title, activeKeyword, settings)) {
    return {
      skip: true,
      reasonCode: "KEYWORD_MISMATCH",
      reason: `Title "${titleRaw || title}" does not match active keyword "${activeKeyword}" or related dictionary skills`
    };
  }

  const candidateYears = Number(settings.yearsOfExperienceAnswer) || (Number(settings.currentExperience) >= 0 ? Number(settings.currentExperience) : 3);
  if (candidateYears < 3 && /\b(senior|sr\.?|lead|principal|architect|manager|director|head|staff)\b/i.test(titleRaw || title)) {
    return {
      skip: true,
      reasonCode: "SENIOR_ROLE_MISMATCH",
      reason: `Senior role ("${titleRaw || title}"), you have ${candidateYears} years experience`
    };
  }
  if (candidateYears >= 4 && /\b(intern|internship|fresher|trainee)\b/i.test(titleRaw || title)) {
    return {
      skip: true,
      reasonCode: "FRESHER_ROLE_MISMATCH",
      reason: `Fresher / intern role ("${titleRaw || title}"), you have ${candidateYears} years experience`
    };
  }

  return { skip: false, reasonCode: "", reason: "" };
}

function extractYearsOfExperience(text) {
  const raw = String(text || "");
  // Prioritize explicit experience requirement phrases: "3+ years of experience", "min 2 years exp", "2 to 5 years experience"
  const expMatches = [...raw.matchAll(/(?:min(?:imum)?|at least|requires?|requiring|with)?\s*(\d{1,2})\s*(?:\+|plus|\s*-\s*\d{1,2}|\s*to\s*\d{1,2})?\s*years?\s*(?:of\s+)?(?:work\s+)?(?:experience|exp)/gi)];
  if (expMatches.length) {
    const values = expMatches
      .map((m) => Number(m?.[1] || 0))
      .filter((n) => Number.isFinite(n) && n > 0 && n <= 30);
    if (values.length) return Math.min(...values); // Use minimum required experience from matches
  }
  return 0;
}

function getJobDescriptionText() {
  const el = getBySelectorList([
    ".jobs-box__html-content",
    ".jobs-description__content",
    ".jobs-description-content__text",
    ".jobs-unified-top-card__job-insight",
    ".jobs-details__main-content"
  ]);
  const text = String(el?.textContent || "").trim();
  // Class-free fallback (src/linkedin/core/job.js): the "About the job" section of the details pane.
  return text || globalThis.CPLinkedInJob?.descriptionText() || "";
}

// Class-free details read (title/company) for layouts without the classes below. Cached briefly:
// waitForDetailPaneRefresh polls this every ~180 ms.
let genericDetailsCache = { at: 0, url: "", value: null };
function getGenericDetails() {
  const Job = globalThis.CPLinkedInJob;
  if (!Job) return null;
  if (genericDetailsCache.value && genericDetailsCache.url === location.href && Date.now() - genericDetailsCache.at < 300) {
    return genericDetailsCache.value;
  }
  const value = Job.readDetails();
  genericDetailsCache = { at: Date.now(), url: location.href, value };
  return value;
}

function getDetailPaneTitleText() {
  const el = getBySelectorList([
    ".job-details-jobs-unified-top-card__job-title",
    ".jobs-unified-top-card h1",
    ".jobs-unified-top-card__job-title",
    ".jobs-details-top-card__job-title",
    ".jobs-details__main-content h1",
  ]);
  return cleanQuestionLabel(el?.textContent || getGenericDetails()?.title || "");
}

function getDetailPaneCompanyText() {
  const el = getBySelectorList([
    ".job-details-jobs-unified-top-card__company-name",
    ".jobs-unified-top-card__company-name",
    ".jobs-details-top-card__company-url",
    ".jobs-unified-top-card__subtitle-primary-grouping a",
  ]);
  return cleanQuestionLabel(el?.textContent || getGenericDetails()?.company || "");
}

function getDetailPaneSnapshot() {
  return {
    jobId: extractLinkedInJobIdFromUrl(window.location.href),
    url: window.location.href,
    title: getDetailPaneTitleText(),
    company: getDetailPaneCompanyText(),
    description: getJobDescriptionText(),
    aboutCompany: getAboutCompanyText(),
  };
}

function textLooselyMatches(value, target) {
  const left = normalizeLabel(value);
  const right = normalizeLabel(target);
  if (!left || !right) return false;
  if (left === right) return true;
  return left.includes(right) || right.includes(left);
}

function didDetailPaneRefreshForCard(snapshot, cardMeta, previousContext = {}) {
  const targetTitle = String(cardMeta?.titleRaw || cardMeta?.title || "").trim();
  const targetCompany = String(cardMeta?.companyRaw || cardMeta?.company || "").trim();
  const previousTitle = String(previousContext?.title || "").trim();
  const previousDescription = normalizeLabel(String(previousContext?.description || "").slice(0, 500));
  const currentDescription = normalizeLabel(String(snapshot?.description || "").slice(0, 500));
  const descriptionChanged = Boolean(currentDescription) && currentDescription !== previousDescription;

  const titleMatches = textLooselyMatches(snapshot?.title || "", targetTitle);
  const companyMatches = textLooselyMatches(snapshot?.company || "", targetCompany);
  const movedAwayFromPreviousTitle =
    Boolean(snapshot?.title) &&
    (!previousTitle || !textLooselyMatches(snapshot.title, previousTitle));

  if (titleMatches && (companyMatches || !targetCompany || descriptionChanged)) return true;
  if (companyMatches && descriptionChanged) return true;
  if (movedAwayFromPreviousTitle && descriptionChanged) return true;
  if (Boolean(snapshot?.jobId) && snapshot.jobId !== String(previousContext?.jobId || "").trim()) return true;
  return false;
}

/**
 * After clicking a card: smart-wait (src/linkedin/core/job.js) until the details pane shows THIS
 * job (same title), with its apply state and description. LinkedIn sometimes changes the URL but
 * keeps the previous job on screen for 10-20 s, so the card is clicked once more before giving up.
 * Returns { ok, sameJob, missing, waitedMs, retried, available }. available=false when the shared
 * module is missing (callers fall back to waitForDetailPaneRefresh).
 */
async function waitForCardDetails(card, cardMeta, settings) {
  const Job = globalThis.CPLinkedInJob;
  const Dom = globalThis.CPLinkedInDom;
  if (!Job || !Dom) return { ok: false, sameJob: true, missing: [], waitedMs: 0, retried: false, available: false };
  const target = { jobId: getJobKeyFromCard(card), title: cardMeta?.titleRaw || cardMeta?.title || "" };
  let res = await Job.waitForDetails(target, { timeoutMs: 9000 });
  let waitedMs = res.waitedMs;
  let retried = false;
  if (!res.ready && res.missing.includes("same job")) {
    retried = true;
    await debugLog(settings, "Details still show another job; clicking the card again", { title: target.title, missing: res.missing });
    // LinkedIn re-renders the list when a job opens: click the card as it is on the page now.
    const current = (card.isConnected && card) || Dom.findJobTiles().tiles.find((t) => Dom.jobIdOf(t).id === target.jobId) || card;
    await selectJobCardInSearchList(current);
    res = await Job.waitForDetails(target, { timeoutMs: 9000 });
    waitedMs += res.waitedMs;
  }
  return { ok: res.ready, sameJob: !res.missing.includes("same job"), missing: res.missing, waitedMs, retried, available: true };
}

async function waitForDetailPaneRefresh(cardMeta, previousContext = {}, timeoutMs = 5000) {
  const timeout = Math.max(800, Number(timeoutMs || 5000));
  const start = Date.now();
  let snapshot = getDetailPaneSnapshot();
  if (didDetailPaneRefreshForCard(snapshot, cardMeta, previousContext)) return snapshot;

  while (Date.now() - start < timeout) {
    await sleep(180);
    snapshot = getDetailPaneSnapshot();
    if (didDetailPaneRefreshForCard(snapshot, cardMeta, previousContext)) return snapshot;
  }

  return snapshot;
}

function shouldSkipByDescription(description, settings) {
  const text = normalizeLabel(description);
  if (!text) return { skip: false, reasonCode: "", reason: "" };

  // Exclude words are checked on the job title only (shouldSkipByRules), not here: descriptions mention
  // them in normal jobs ("Intern to 7 years", "report to the Finance Director", "sales tax").

  const hasClearanceRequirement =
    text.includes("polygraph") ||
    text.includes("security clearance") ||
    text.includes("clearance required") ||
    text.includes("secret clearance");
  if (!settings.securityClearance && hasClearanceRequirement) {
    return {
      skip: true,
      reasonCode: "SECURITY_CLEARANCE_REQUIRED",
      reason: "Security clearance requirement detected"
    };
  }

  const candidateYears = Number(settings.yearsOfExperienceAnswer) || (Number(settings.currentExperience) >= 0 ? Number(settings.currentExperience) : 3);
  if (Number.isFinite(candidateYears) && candidateYears >= 0) {
    const required = extractYearsOfExperience(text);
    if (required > 0) {
      const allowed = candidateYears + (settings.didMasters ? 2 : 0);
      if (required > allowed) {
        return {
          skip: true,
          reasonCode: "EXPERIENCE_TOO_HIGH",
          reason: `Required experience ${required} > allowed ${allowed}`
        };
      }
    }
  }

  // Conflicting Domain Rejection: If the job description is predominantly focused on an unrelated
  // or specialized tech stack (e.g. PHP, Java/Spring, .NET, Salesforce, SAP, QA, Non-tech) and does not
  // ask for candidate's core stack (React, Next.js, Node.js, TypeScript), skip it immediately!
  const CONFLICTING_TECH_DOMAINS = [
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

  const hasCandidateCoreStack = /\b(react|react\.js|reactjs|next\.js|nextjs|node|node\.js|nodejs|typescript|javascript|full\s*stack|fullstack|mern|frontend|front-end|express|graphql|postgresql|postgres|mongodb|fastapi)\b/i.test(text);

  for (const domain of CONFLICTING_TECH_DOMAINS) {
    if (domain.regex.test(text) && !hasCandidateCoreStack) {
      return {
        skip: true,
        reasonCode: "CONFLICTING_TECH_DOMAIN",
        reason: `Job requires ${domain.name}, which is outside your resume tech stack`
      };
    }
  }

  // Strict Skill Matching: Job description must match candidate's core stack or developer roles
  const userSkills = parseListSetting(settings?.skills);
  const GENERIC_UTILITIES = new Set([
    "git", "github", "gitlab", "html", "html5", "css", "css3", "sql", "agile", "scrum",
    "jira", "postman", "rest", "rest apis", "rest api", "api testing", "testing",
    "performance optimization", "web accessibility"
  ]);

  const coreSkills = userSkills.filter((s) => !GENERIC_UTILITIES.has(normalizeLabel(s)));
  const skillsToCheck = coreSkills.length > 0 ? coreSkills : userSkills;

  if (skillsToCheck.length > 0) {
    const hasMatchingSkill = skillsToCheck.some((skill) => {
      const s = normalizeLabel(skill);
      if (!s || s.length < 2) return false;
      const escaped = s.replace(/[+*?^$.()|[\]{}\\]/g, "\\$&");
      const regex = new RegExp(`(?:^|[\\s,;:.()/\\[\\]{}"'-])${escaped}(?:$|[\\s,;:.()/\\[\\]{}"'-])`, "i");
      return regex.test(text);
    });

    const hasMatchingRole = /\b(full\s*stack|fullstack|frontend|front-end|software\s*engineer|web\s*developer|react|next\.js|node|typescript|javascript|mern)\b/i.test(text);

    if (!hasMatchingSkill && !hasMatchingRole) {
      return {
        skip: true,
        reasonCode: "SKILL_MISMATCH",
        reason: `Job description does not match any of your core skills (${skillsToCheck.slice(0, 5).join(", ")})`
      };
    }
  }

  return { skip: false, reasonCode: "", reason: "" };
}

const CONFLICTING_UNMATCHED_SKILL_PATTERNS = [
  { name: "PHP / WordPress", regex: /\b(php|laravel|codeigniter|symfony|wordpress|drupal|joomla|magento|prestashop)\b/i },
  { name: "Java / Spring Boot", regex: /\b(java\b|spring\s*boot|hibernate|j2ee|struts|jsp|servlets?)\b/i, exclude: /\b(javascript)\b/i },
  { name: "C# / .NET", regex: /\b(c#|\.net\b|dotnet|asp\.net|aspnet|entity\s+framework|vb\.net|wpf|wcf|blazor)\b/i },
  { name: "C / C++", regex: /\b(c\+\+|embedded\s+c|microcontroller|firmware|rtos|device\s+driver)\b/i },
  { name: "Ruby on Rails", regex: /\b(ruby|rails|ruby\s+on\s+rails)\b/i },
  { name: "Salesforce / SAP", regex: /\b(salesforce|apex|visualforce|sap\s+abap|abap|sap\s+hana|servicenow|workday)\b/i },
  { name: "Native Mobile (Swift / Kotlin / Flutter)", regex: /\b(swift|swiftui|kotlin|flutter|dart|objective-c|xcode|android\s+sdk|cocoa)\b/i, exclude: /\b(react\s*native)\b/i },
  { name: "Angular / Vue", regex: /\b(angular|angularjs|vue|vue\.js|vuejs|svelte)\b/i },
  { name: "Golang / Rust", regex: /\b(golang|go\s+lang|rust|scala|perl|elixir|haskell)\b/i },
  { name: "QA / Manual Testing Only", regex: /\b(manual\s+testing|selenium|appium|cypress\s+automation|cucumber|jmeter|loadrunner|sdet|test\s+lead)\b/i },
  { name: "DevOps / Infrastructure Architect", regex: /\b(kubernetes|k8s|terraform|ansible|jenkins\s+pipeline|chef|puppet)\b/i },
  { name: "Data Science / ML", regex: /\b(machine\s+learning|deep\s+learning|nlp|computer\s+vision|pytorch|tensorflow|scikit-learn)\b/i }
];

function findUnmatchedSkillInQuestion(questionText, settings) {
  if (!questionText) return null;
  const q = String(questionText).toLowerCase().trim();

  // If question is not about skills/experience/proficiency, ignore
  const isSkillQuestion =
    /\b(experience|worked with|hands[- ]on|knowledge of|proficien|familiar with|certified|years of work|years with|background in)\b/i.test(q) ||
    /^(how many years|do you have experience|have you worked)/i.test(q);

  if (!isSkillQuestion) return null;

  // 1. Check against known conflicting tech domains
  for (const item of CONFLICTING_UNMATCHED_SKILL_PATTERNS) {
    if (item.exclude && item.exclude.test(q)) continue;
    if (item.regex.test(q)) {
      const mentionsCore = /\b(react|next\.js|node|typescript|javascript|python|mongodb|postgresql|graphql)\b/i.test(q);
      if (!mentionsCore) {
        return item.name;
      }
    }
  }

  // 2. Dynamic skill extraction
  const userSkills = parseListSetting(settings?.skills).map((s) => normalizeLabel(s));
  const m = q.match(/(?:experience (?:in|with)|worked with|knowledge of|hands[- ]on with)\s+([a-zA-Z0-9#+. -]{2,25})/i);
  if (m) {
    const extracted = normalizeLabel(m[1]);
    const commonGeneralWords = [
      "software", "development", "it", "web", "frontend", "backend", "full stack",
      "coding", "programming", "work", "industry", "overall", "technology", "tools"
    ];
    if (!commonGeneralWords.includes(extracted) && extracted.length >= 3) {
      const isKnownUserSkill = userSkills.some((s) => s && (s === extracted || s.includes(extracted) || extracted.includes(s)));
      const isCandidateCore = /\b(react|next|node|typescript|javascript|python|postgres|mongo|graphql|docker|aws|redux|tailwind|express|sql|html|css|jest|git)\b/i.test(extracted);
      if (!isKnownUserSkill && !isCandidateCore) {
        return m[1].trim();
      }
    }
  }

  return null;
}

function findUnmatchedSkillInBlocks(questionBlocks, settings) {
  for (const block of questionBlocks || []) {
    const labelRaw = getQuestionLabel(block);
    if (!labelRaw) continue;
    const unmatched = findUnmatchedSkillInQuestion(labelRaw, settings);
    if (unmatched) return unmatched;
  }
  return null;
}

function getAboutCompanyText() {
  const el = getBySelectorList([
    ".jobs-company__box",
    ".jobs-company__company-description",
    ".jobs-company__overview",
    ".jobs-company__inline-information"
  ]);
  return String(el?.textContent || "").trim() || globalThis.CPLinkedInJob?.aboutCompanyText() || "";
}

function shouldSkipByAboutCompany(aboutCompanyText, settings) {
  const text = normalizeLabel(aboutCompanyText);
  if (!text) return { skip: false, reasonCode: "", reason: "" };

  const goodWords = parseListSetting(settings.aboutCompanyGoodWords).map((s) => normalizeLabel(s));
  if (goodWords.some((w) => w && text.includes(w))) {
    return { skip: false, reasonCode: "", reason: "" };
  }

  const badWords = parseListSetting(settings.aboutCompanyBadWords).map((s) => normalizeLabel(s));
  const match = badWords.find((w) => w && text.includes(w));
  if (match) {
    return {
      skip: true,
      reasonCode: "ABOUT_COMPANY_BAD_WORD",
      reason: `About company contains blocked word: ${match}`
    };
  }

  return { skip: false, reasonCode: "", reason: "" };
}

let lastDailyEasyApplyLimitEvidence = "";

function hasDailyEasyApplyLimitSignal(root = document) {
  const targetRoot = root || document;
  // 2026 layout: the limit dialog is a server-driven screen with a stable name, whatever its wording
  // or class names are. Looked up on the page and inside LinkedIn's shadow root for dialogs.
  const LIMIT_SCREEN = "[data-sdui-screen*='EasyApplyFuseLimit' i]";
  const screenRoots = [targetRoot, document, document.getElementById("interop-outlet")?.shadowRoot].filter(Boolean);
  for (const r of screenRoots) {
    if (r.querySelector?.(LIMIT_SCREEN)) {
      lastDailyEasyApplyLimitEvidence = "matched:sdui-screen EasyApplyFuseLimit";
      return true;
    }
  }
  const candidates = getAllBySelectorList(
    [
      ".artdeco-inline-feedback__message",
      ".artdeco-inline-feedback",
      "[role='alert']",
      "[aria-live='polite']",
      "[aria-live='assertive']",
      ".artdeco-toast-item__message",
      ".artdeco-toast-item",
      ".jobs-easy-apply-modal",
      ".artdeco-modal",
      "[role='dialog']",
      ".jobs-apply-button--top-card + .artdeco-inline-feedback__message",
      ".jobs-unified-top-card .artdeco-inline-feedback__message",
      ".jobs-s-apply",
      ".jobs-unified-top-card",
      ".job-details-jobs-unified-top-card__container--two-pane"
    ],
    targetRoot
  );

  const scopedText = normalizeLabel(candidates.map((el) => String(el?.textContent || "")).join(" "));
  lastDailyEasyApplyLimitEvidence = "";
  if (!scopedText) return false;

  const isExactDailyLimitMsg =
    scopedText.includes("we limit daily submissions") ||
    scopedText.includes("limit daily submissions") ||
    (scopedText.includes("maintain quality and prevent bots") && scopedText.includes("tomorrow")) ||
    (scopedText.includes("save this job") && scopedText.includes("apply tomorrow")) ||
    scopedText.includes("helping each application get the right attention") ||
    // 2026 wording: "You reached today's Easy Apply limit. ... Save this job and continue applying tomorrow."
    (scopedText.includes("reached today") && scopedText.includes("easy apply limit")) ||
    (scopedText.includes("easy apply limit") && scopedText.includes("tomorrow")) ||
    (scopedText.includes("save this job") && scopedText.includes("applying tomorrow")) ||
    (scopedText.includes("limit easy apply submissions") && scopedText.includes("tomorrow"));

  const coreLimitPhrases = [
    "we limit the number of applications you can submit in a day",
    "limit the number of applications you can submit in a day",
    "we limit the number of applications you can submit per day",
    "limit the number of applications you can submit per day",
    "daily application limit",
    "exceeded the daily application limit",
    "we limit daily submissions",
    "limit daily submissions"
  ];

  const coreMatch = coreLimitPhrases.find((phrase) => scopedText.includes(phrase));
  const hasTomorrowSignal =
    scopedText.includes("apply tomorrow") ||
    scopedText.includes("try again tomorrow") ||
    scopedText.includes("please try again tomorrow") ||
    scopedText.includes("tomorrow");

  if (isExactDailyLimitMsg || (coreMatch && (hasTomorrowSignal || scopedText.includes("submit in a day") || scopedText.includes("per day")))) {
    lastDailyEasyApplyLimitEvidence = `matched:${coreMatch || "exact_daily_limit_message"}${hasTomorrowSignal ? "+tomorrow" : ""}`;
    return true;
  }
  return false;
}

async function pauseRunForDailyEasyApplyLimit(settings, reason = "LinkedIn daily submission limit reached: We limit daily submissions to maintain quality and prevent bots. Save this job and apply tomorrow.") {
  const runId = String(lastRunStartedAt || "");
  if (runId && dailyLimitHandledRunId === runId) return false;
  if (runId) dailyLimitHandledRunId = runId;

  runStats.skipped += 1;
  await logOutcome("warn", "🛑 LinkedIn daily Easy Apply limit reached. Safe stop activated.", "DAILY_EASY_APPLY_LIMIT");
  await recordOutcome("SKIPPED", {
    reasonCode: "DAILY_EASY_APPLY_LIMIT",
    reason,
    ...currentJobContext
  });
  await reportProgress();
  await sendMessage({ type: "CP_PAUSE" });
  await botChat(
    "🛑 LinkedIn says you reached today's Easy Apply limit. The run has been stopped to protect your account. Click \"Got it\" on LinkedIn's message and continue tomorrow.",
    "warn"
  );
  await debugLog(settings, "Paused due daily limit", { reason, evidence: lastDailyEasyApplyLimitEvidence });
  return true;
}

/** Out of Hires with no free applications left: disabled in Unlimited REA Mode. */
async function pauseRunOutOfHires(settings) {
  return false;
}
