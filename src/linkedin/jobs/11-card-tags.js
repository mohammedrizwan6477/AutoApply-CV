/*
 * LinkedIn Jobs auto-apply - part 11: card-tags
 *
 * Highlights the active card and draws APPLIED / ALREADY APPLIED / SKIPPED tags on cards; a light
 * MutationObserver repaints tags when LinkedIn re-renders the list.
 *
 * Plain content script: every part shares one scope and loads in numeric order (see manifest.json).
 * Functions here may call functions from any part; only 29-init.js runs code at load time.
 * Map of all parts and functions: docs/CODE_MAP.md
 */

function clearActiveJobCardHighlights() {
  try {
    const highlighted = document.querySelectorAll(".cp-active-eval-card");
    for (const el of highlighted) {
      el.classList.remove("cp-active-eval-card");
      const existingBadge = el.querySelector(".cp-card-live-badge");
      if (existingBadge) existingBadge.remove();
    }
  } catch {
    // ignore
  }
}

function highlightActiveJobCard(card, badgeText = "AI Evaluating...") {
  try {
    const container = getCardElementContainer(card);
    if (!container) return;

    clearActiveJobCardHighlights();
    container.classList.add("cp-active-eval-card");

    try {
      container.scrollIntoView({ behavior: "smooth", block: "nearest", inline: "nearest" });
    } catch {
      // ignore
    }

    let badge = container.querySelector(".cp-card-live-badge");
    if (!badge) {
      badge = document.createElement("div");
      badge.className = "cp-card-live-badge";
      container.appendChild(badge);
    }
    badge.innerHTML = `<span class="cp-badge-pulse"></span><span>${escapeHtml(badgeText)}</span>`;
  } catch {
    // ignore
  }
}

function formatFriendlySkipReason(label) {
  return describeCardOutcome("skipped", label).title;
}

/**
 * What a card's tag says: a short title and one plain sentence on why, from the reason code and the
 * run's own reason text ("Required experience 6 > allowed 4", the matched exclude word...).
 * tone: applied (green), skip (grey, a filter you set), warn (amber, the form needs something from you),
 * fail (red, it broke).
 */
function describeCardOutcome(status, label = "", options = {}) {
  const code = String(label || "").trim().toUpperCase().replace(/\s+/g, "_");
  const reason = String(options.reason || "").trim();
  const word = String(options.matchedWord || "").trim();
  const quote = (text) => `"${String(text).slice(0, 40)}"`;
  if (status === "applied") return { tone: "applied", title: "Applied", detail: "Submitted by AutoApply CV." };

  const exp = reason.match(/required experience (\d+)\D+allowed (\d+)/i);
  const keyword = reason.match(/active keyword "([^"]+)"/i)?.[1] || "";
  const company = reason.match(/company blacklisted:\s*(.+)$/i)?.[1] || "";
  const aboutWord = reason.match(/blocked word:\s*(.+)$/i)?.[1] || "";
  const titleWord = word || reason.match(/^"([^"]+)" found in the job title/i)?.[1] || "";
  const known = {
    ALREADY_APPLIED: { tone: "applied", title: "Already applied", detail: "You applied to this job before." },
    APPLIED_CACHE_HIT: { tone: "applied", title: "Already applied", detail: "You applied to this job before." },
    EXPERIENCE_TOO_HIGH: {
      tone: "skip",
      title: "Skipped: experience",
      detail: exp
        ? `This job needs ${exp[1]}+ years. Your experience is set to ${exp[2]} years on the dashboard.`
        : "This job needs more years of experience than you set on the dashboard.",
    },
    KEYWORD_MISMATCH: {
      tone: "skip",
      title: "Skipped: title does not match",
      detail: keyword
        ? `The title does not match your search ${quote(keyword)} or your dashboard keywords.`
        : "The title does not match your job titles or keywords on the dashboard.",
    },
    BAD_WORD_TITLE: {
      tone: "skip",
      title: "Skipped: exclude word",
      detail: titleWord
        ? `The title has ${quote(titleWord)}, which is in your exclude words on the dashboard.`
        : "The title has one of your exclude words from the dashboard.",
    },
    BLACKLISTED_COMPANY: {
      tone: "skip",
      title: "Skipped: blocked company",
      detail: company ? `${company} is on your blocked companies list.` : "This company is on your blocked companies list.",
    },
    ABOUT_COMPANY_BAD_WORD: {
      tone: "skip",
      title: "Skipped: company profile",
      detail: aboutWord
        ? `The company's About section has ${quote(aboutWord)}, one of your blocked words.`
        : "The company's About section has one of your blocked words.",
    },
    SECURITY_CLEARANCE_REQUIRED: {
      tone: "skip",
      title: "Skipped: security clearance",
      detail: "This job needs a security clearance, and your settings say you don't have one.",
    },
    NO_EASY_APPLY: { tone: "skip", title: "No Easy Apply", detail: "This job applies on the company website, so AutoApply CV leaves it." },
    MODAL_NOT_FOUND: { tone: "skip", title: "No Easy Apply", detail: "The Easy Apply form did not open for this job." },
    EXTERNAL_APPLY: { tone: "skip", title: "Company website", detail: "This job applies on the company website, not with Easy Apply." },
    EXTERNAL_APPLY_ONLY: { tone: "skip", title: "Company website", detail: "This job applies on the company website, not with Easy Apply." },
    COOLDOWN: { tone: "skip", title: "Tried recently", detail: "AutoApply CV tried this job a little while ago and will try it again later." },
    DETAILS_DID_NOT_LOAD: { tone: "warn", title: "Details did not load", detail: "LinkedIn kept showing another job. It will be tried again later." },
    PENDING_USER_INPUT: {
      tone: "warn",
      title: "Needs your answer",
      detail: "A required question could not be answered. Add the answer in the sidebar or under Screening answers on the dashboard.",
    },
    RESUME_REQUIRED: { tone: "warn", title: "Needs a resume", detail: "This form asks for a resume. Upload one on LinkedIn (Settings > Job application settings)." },
    VALIDATION_BLOCKED_PHONE: { tone: "warn", title: "Phone number rejected", detail: "LinkedIn did not accept the phone number. Check it on the dashboard." },
    SUBMIT_NOT_REACHED: { tone: "warn", title: "Did not reach Submit", detail: "The form stopped before the Submit step." },
    UNRESOLVED_QUESTION: {
      tone: "warn",
      title: "Question not resolved",
      detail: reason ? `${reason.replace(/, so skipping this job$/, "")}. Add the answer under Screening answers on the dashboard.` : "LinkedIn refused every answer to one question.",
    },
    VIEW_MODAL_SKIPPED: { tone: "warn", title: "Did not reach Submit", detail: reason || "The form stopped before the Submit step." },
    MODAL_FLOW_ERROR: { tone: "fail", title: "Failed", detail: reason || "Something went wrong while filling the form." },
  };
  if (known[code]) return known[code];
  if (/already applied/i.test(label)) return known.ALREADY_APPLIED;
  return { tone: "skip", title: "Skipped", detail: reason || String(label || "Filtered out by your settings.") };
}

/** A flex row / grid lays its children side by side: a tag inside one squeezes the job title. */
function isSideBySideLayout(el) {
  if (!(el instanceof HTMLElement)) return false;
  const style = getComputedStyle(el);
  if (/grid/.test(style.display)) return true;
  return /flex/.test(style.display) && !/column/.test(style.flexDirection);
}

/**
 * The tag goes on its own line under the card's text. LinkedIn's 2026 cards lay logo, text and the
 * dismiss button out in a row; appending the tag into that row turned the title into a one-letter
 * column. Inside a row, the tag goes after the row instead (climbing out of nested rows); when the
 * card itself is the row, it wraps onto a full-width line.
 */
function placeCardTag(container, targetArea, tag) {
  if (!isSideBySideLayout(targetArea)) {
    targetArea.appendChild(tag);
    return;
  }
  let host = targetArea;
  while (host !== container && host.parentElement && isSideBySideLayout(host.parentElement) && container.contains(host.parentElement)) {
    host = host.parentElement;
  }
  if (host === container) {
    container.classList.add("cp-card-tag-wrap");
    container.appendChild(tag);
    return;
  }
  host.after(tag);
  if (isSideBySideLayout(host.parentElement)) host.parentElement.classList.add("cp-card-tag-wrap");
}

function markJobCardStatus(card, status = "applied", label = "", options = {}) {
  try {
    const container = getCardElementContainer(card);
    if (!container) return;

    container.classList.remove(
      "cp-active-eval-card",
      "cp-card-completed-applied",
      "cp-card-completed-skipped",
      "cp-card-completed-warn",
      "cp-card-completed-fail"
    );
    const liveBadge = container.querySelector(".cp-card-live-badge");
    if (liveBadge) liveBadge.remove();

    // Remove any previous outcome tag on this card
    const existingTag = container.querySelector(".cp-card-outcome-tag");
    if (existingTag) existingTag.remove();

    const outcome = describeCardOutcome(status, label, options);
    container.classList.add(
      { applied: "cp-card-completed-applied", warn: "cp-card-completed-warn", fail: "cp-card-completed-fail" }[outcome.tone] ||
        "cp-card-completed-skipped"
    );
    const tag = document.createElement("div");
    tag.className = `cp-card-outcome-tag cp-tag-${outcome.tone}`;
    tag.title = outcome.detail;
    tag.innerHTML = `<span class="cp-tag-head"><span class="cp-tag-dot"></span><span class="cp-tag-brand">AutoApply</span><span class="cp-tag-title">${escapeHtml(outcome.title)}</span></span><span class="cp-tag-detail">${escapeHtml(outcome.detail)}</span>`;

    // Inject into the title/entity area of the card
    const targetArea =
      container.querySelector(".artdeco-entity-lockup__content") ||
      container.querySelector(".job-card-list__entity-lockup") ||
      container.querySelector(".job-card-container__primary-description")?.parentElement ||
      getCardAnchor(container)?.parentElement ||
      container;
    placeCardTag(container, targetArea, tag);

    // Remember the outcome so the tag can be redrawn when LinkedIn re-renders the list.
    const key = getJobKeyFromCard(container) || getJobKeyFromCard(card);
    if (key && !options.fromRepaint) {
      cardStatusByJobKey.set(key, { status, label, reason: options.reason || "", matchedWord: options.matchedWord || "" });
      paintCheckedCards = new WeakSet();
    }
  } catch {
    // ignore
  }
}

// Job key → last outcome tag shown on its card during this page session.
const cardStatusByJobKey = new Map();

// Cards already checked with nothing to paint; reset whenever what we know changes.
let paintCheckedCards = new WeakSet();
let paintKnownAppliedSize = -1;

/** Tags every visible card that we already know about; safe to call repeatedly. */
function paintJobCardStatuses() {
  if (!isJobsSearchPage()) return;
  if (knownAppliedJobIds.size !== paintKnownAppliedSize) {
    paintKnownAppliedSize = knownAppliedJobIds.size;
    paintCheckedCards = new WeakSet();
  }
  for (const card of collectJobCards({ passive: true })) {
    const container = getCardElementContainer(card);
    if (!container || paintCheckedCards.has(container)) continue;
    if (container.querySelector(".cp-card-outcome-tag, .cp-card-live-badge")) continue;
    const key = getJobKeyFromCard(card);
    const known = key ? cardStatusByJobKey.get(key) : null;
    if (known) {
      markJobCardStatus(card, known.status, known.label, { reason: known.reason, matchedWord: known.matchedWord, fromRepaint: true });
    } else if ((key && knownAppliedJobIds.has(key)) || isAlreadyAppliedCard(card)) {
      markJobCardStatus(card, "skipped", "Already Applied", { fromRepaint: true });
    } else {
      paintCheckedCards.add(container);
    }
  }
}

let cardPaintObserver = null;
let cardPaintTimer = 0;
const OWN_UI_SELECTOR =
  "[id^='cp-'], .cp-card-outcome-tag, .cp-card-live-badge, #li-wa-widget, #li-email-widget, #li-autocommenter-widget, #jso-panel, .cp-probe-label";

/** True when a mutation record is LinkedIn adding content (not our own panel, tags or widgets). */
function isForeignAddition(record) {
  const target = record.target;
  if (target?.nodeType === 1 && target.closest(OWN_UI_SELECTOR)) return false;
  for (const node of record.addedNodes) {
    if (node.nodeType === 1 && !node.matches(OWN_UI_SELECTOR)) return true;
  }
  return false;
}

function schedulePaint(delay = 1200) {
  if (cardPaintTimer) return;
  cardPaintTimer = window.setTimeout(() => {
    const run = () => {
      cardPaintTimer = 0;
      if (document.hidden || !isExtensionContextValid()) return;
      try {
        paintJobCardStatuses();
      } catch {
        // ignore paint failures
      }
    };
    if (typeof window.requestIdleCallback === "function") window.requestIdleCallback(run, { timeout: 2000 });
    else run();
  }, delay);
}

/**
 * LinkedIn virtualizes the results list and drops our tags; repaint them after DOM changes.
 * Kept light: ignores our own UI changes, waits for idle time, pauses while the tab is hidden,
 * and uses the cached tile list instead of re-running full detection.
 */
function startCardPaintObserver() {
  if (cardPaintObserver || !document.body) return;
  cardPaintObserver = new MutationObserver((records) => {
    if (cardPaintTimer || document.hidden || !isJobsSearchPage()) return;
    if (!records.some(isForeignAddition)) return;
    schedulePaint();
  });
  cardPaintObserver.observe(document.body, { childList: true, subtree: true });
  document.addEventListener("visibilitychange", () => {
    if (!document.hidden) schedulePaint(300);
  });
  schedulePaint(300);
}

function highlightDetailPane(jobTitle = "") {
  try {
    const pane =
      document.querySelector(".jobs-search__job-details") ||
      document.querySelector(".jobs-details") ||
      document.querySelector(".job-details-jobs-unified-top-card") ||
      document.querySelector(".scaffold-layout__detail");
    if (!pane) return;

    let indicator = pane.querySelector(".cp-detail-live-indicator");
    if (!indicator) {
      indicator = document.createElement("div");
      indicator.className = "cp-detail-live-indicator";
      pane.prepend(indicator);
    }
    indicator.innerHTML = `<span style="color:#6366f1;">✨</span><span><strong>AutoApply CV Copilot</strong> is analyzing: <em>${escapeHtml(jobTitle || "Current Opportunity")}</em></span>`;
  } catch {
    // ignore
  }
}
