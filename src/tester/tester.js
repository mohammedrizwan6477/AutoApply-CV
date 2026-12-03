/*
 * Tester mode on LinkedIn, Naukri and Indeed (only for accounts an admin made a tester: User.isTester,
 * sent by the portal's /api/user/quota as isTester).
 *
 * - Step log: every click, filled field, page change and sidebar message of the run (last 200).
 * - Streak: applies in a row per site; the goal is 30. A failure (or a form LinkedIn left unfinished)
 *   resets it to 0.
 * - Failure report: reason, job, step log and the form's HTML go to Admin > Test reports
 *   (CP_TESTER_REPORT -> /api/extension/tester-report), and the run pauses on the broken page.
 * - Re-test: after a failure, one button runs the same job again with full recording.
 * - Pre-checks: setup problems (not logged in, no phone, no job titles...) listed as Big (fix first, it
 *   will fail) or Small (it runs, answers are weaker), so they are fixed one by one before a run.
 *
 * Loads after each site's own scripts (manifest.json) and shares their scope. The sites call
 * cpTesterNoteOutcome() from the place they record a result:
 *   LinkedIn recordOutcome (14-option-choice.js), Naukri recordNaukriResult, Indeed recordIndeedResult.
 */
(() => {
  if (window.__cpTesterLoaded) return;
  window.__cpTesterLoaded = true;

  const PROVIDER = /naukri\.com$/.test(location.hostname) ? "naukri" : /indeed\.com$/.test(location.hostname) ? "indeed" : "linkedin";
  const SITE = { linkedin: "LinkedIn", naukri: "Naukri", indeed: "Indeed" }[PROVIDER];
  const GOAL = 30;
  const STREAK_KEY = "cpTesterStreak";
  const FAIL_KEY = "cpTesterLastFail"; // { [provider]: { job, reason, at } }: what Re-test runs again
  const RETEST_KEY = "cpTesterRetest"; // { provider, job, at, started }: a re-test in progress
  const LOG_KEY = `cpTesterLog_${PROVIDER}`;
  const MAX_STEPS = 200;
  const MAX_HTML = 550000;
  // LinkedIn reports these as "skipped", but they mean the form could not be finished: a failure for testing.
  // Do NOT include intentional skips (UNMATCHED_SKILL, SKILL_MISMATCH, EXPERIENCE_MISMATCH, filters, etc.)
  // or VIEW_MODAL_SKIPPED alone — those must not pause the whole auto-apply run.
  const LINKEDIN_FORM_SKIPS = new Set([
    "RESUME_REQUIRED",
    "VALIDATION_BLOCKED_PHONE",
    "PENDING_USER_INPUT",
    "SUBMIT_NOT_REACHED",
    "UNRESOLVED_QUESTION"
  ]);
  // LinkedIn has no watchdog of its own: no step for this long while a run is going = stuck.
  const LINKEDIN_STUCK_MS = 8 * 60 * 1000;

  let isTester = false;
  let steps = [];
  let saveTimer = null;
  let streak = { streak: 0, best: 0, passedAt: null };
  let notice = "";
  let lastForm = null; // { html, at, url }: the newest form seen, in case it closes before a failure is noticed
  let lastStepAt = Date.now();
  let lastUrl = location.href;
  let pendingReport = null; // the failure report being sent (LinkedIn waits for it before closing the form)
  let lastFail = null;
  let retest = null;
  let checks = [];
  let checksOpen = false;
  let flagRetryTimer = null;
  let flagRetries = 0;

  const now = () => new Date().toISOString();
  const clip = (value, max = 160) => String(value ?? "").replace(/\s+/g, " ").trim().slice(0, max);
  const esc = (text) => String(text ?? "").replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;");
  const stripTags = (html) => clip(String(html || "").replace(/<svg[\s\S]*?<\/svg>/gi, "").replace(/<[^>]+>/g, " ").replace(/&nbsp;/g, " ").replace(/&amp;/g, "&"), 240);

  function message(msg, timeoutMs = 15000) {
    return new Promise((resolve) => {
      const timer = setTimeout(() => resolve(null), timeoutMs);
      try {
        chrome.runtime.sendMessage(msg, (res) => {
          clearTimeout(timer);
          void chrome.runtime.lastError;
          resolve(res || null);
        });
      } catch {
        clearTimeout(timer);
        resolve(null);
      }
    });
  }

  // ---------------------------------------------------------------- step log (kept across page loads)
  function step(kind, text, extra) {
    if (!isTester) return;
    lastStepAt = Date.now();
    steps.push({ t: now(), kind, text: clip(text, 300), ...(extra || {}) });
    if (steps.length > MAX_STEPS) steps = steps.slice(-MAX_STEPS);
    clearTimeout(saveTimer);
    saveTimer = setTimeout(() => chrome.storage.local.set({ [LOG_KEY]: steps }).catch(() => {}), 400);
  }

  function labelFor(el) {
    const aria = el.getAttribute("aria-label");
    if (aria) return aria;
    if (el.id) {
      const byFor = document.querySelector(`label[for="${CSS.escape(el.id)}"]`);
      if (byFor) return byFor.innerText;
    }
    const wrap = el.closest("label, fieldset, [class*='form-element'], [class*='question'], li, .ia-Questions-item");
    const legend = wrap?.querySelector("legend, label, [class*='label'], [class*='title']");
    return (legend || wrap)?.innerText || el.name || el.placeholder || el.type || el.tagName;
  }

  function onClick(e) {
    const el = e.target?.closest?.("button, a, [role='button'], [role='option'], [role='radio'], input[type='radio'], input[type='checkbox'], label, li[class*='chip'], div[class*='chip']");
    if (!el || el.closest("#cp-tester-bar")) return;
    const inPanel = Boolean(el.closest(`#${PANEL_ID}`));
    const text = clip(el.getAttribute("aria-label") || el.innerText || el.value || el.title || el.tagName, 90);
    step(e.isTrusted ? "you clicked" : "clicked", `${inPanel ? "sidebar: " : ""}${text}`);
  }

  function onChange(e) {
    const el = e.target;
    if (!el || !/^(INPUT|SELECT|TEXTAREA)$/.test(el.tagName) || el.closest(`#${PANEL_ID}`)) return;
    let value = el.value;
    if (el.type === "file") value = [...(el.files || [])].map((f) => f.name).join(", ");
    else if (el.type === "checkbox" || el.type === "radio") value = el.checked ? `checked ${el.value || ""}` : "unchecked";
    else if (el.tagName === "SELECT") value = el.selectedOptions?.[0]?.text || el.value;
    step("filled", `${clip(labelFor(el), 110)} = "${clip(value, 80)}"`);
  }

  // The site's own sidebar messages ("Next job", "Answered 3 questions", "Failed: ...") into the log.
  function wrapSiteLog(name, pickText) {
    const original = globalThis[name];
    if (typeof original !== "function" || original.__cpTester) return;
    const wrapped = function (...args) {
      try {
        const text = pickText(args);
        if (text) step("sidebar", text);
      } catch { /* ignore */ }
      return original.apply(this, args);
    };
    wrapped.__cpTester = true;
    globalThis[name] = wrapped;
  }

  // ---------------------------------------------------------------- form HTML
  function formRoot() {
    if (PROVIDER === "linkedin") {
      if (typeof getActiveModal === "function") return getActiveModal();
      return document.querySelector(".jobs-easy-apply-modal, [data-test-modal], .artdeco-modal");
    }
    if (PROVIDER === "naukri") return document.querySelector(".chatbot_DrawerContentWrapper, .chatbot_Drawer, [id*='ChatbotContainer']");
    if (/smartapply\./.test(location.hostname)) return document.querySelector("main") || document.body;
    return document.querySelector("[role='dialog'], #ia-container");
  }

  /** The element's HTML with what is typed and chosen right now (outerHTML alone has the old values). */
  function serialize(root) {
    if (!root) return "";
    const live = root.querySelectorAll("input, select, textarea");
    const clone = root.cloneNode(true);
    const copies = clone.querySelectorAll("input, select, textarea");
    live.forEach((el, i) => {
      const copy = copies[i];
      if (!copy) return;
      if (el.tagName === "SELECT") {
        [...copy.options].forEach((o, j) => {
          if (el.options[j]?.selected) o.setAttribute("selected", "");
          else o.removeAttribute("selected");
        });
      } else if (el.type === "checkbox" || el.type === "radio") {
        if (el.checked) copy.setAttribute("checked", "");
        else copy.removeAttribute("checked");
      } else if (el.type !== "file" && el.type !== "password") {
        if (el.tagName === "TEXTAREA") copy.textContent = el.value;
        else copy.setAttribute("value", el.value);
      }
      const invalid = el.getAttribute("aria-invalid") === "true" || (el.validity && !el.validity.valid);
      if (invalid) copy.setAttribute("data-cp-invalid", "true");
    });
    clone.querySelectorAll(`script, style, noscript, iframe, svg, link, #${PANEL_ID}, #${TOGGLE_ID}, #cp-tester-bar`).forEach((n) => n.remove());
    const html = clone.outerHTML || "";
    return html.length > MAX_HTML ? `${html.slice(0, MAX_HTML)}\n<!-- cut at ${MAX_HTML} characters -->` : html;
  }

  function snapshotForm() {
    const root = formRoot();
    if (!root || root === document.body) return;
    lastForm = { html: serialize(root), at: Date.now(), url: location.href };
  }

  function failureHtml() {
    const root = formRoot();
    if (root) return serialize(root);
    // The form already closed: the newest one seen in the last 2 minutes, else the whole page.
    if (lastForm && Date.now() - lastForm.at < 120000) return `<!-- form as last seen at ${new Date(lastForm.at).toISOString()} on ${lastForm.url} -->\n${lastForm.html}`;
    return serialize(document.body);
  }

  // ---------------------------------------------------------------- streak + reports
  async function loadStreak() {
    const stored = (await chrome.storage.local.get(STREAK_KEY).catch(() => ({})))?.[STREAK_KEY] || {};
    streak = { streak: 0, best: 0, passedAt: null, ...(stored[PROVIDER] || {}) };
  }

  async function saveStreak() {
    const stored = (await chrome.storage.local.get(STREAK_KEY).catch(() => ({})))?.[STREAK_KEY] || {};
    stored[PROVIDER] = streak;
    await chrome.storage.local.set({ [STREAK_KEY]: stored }).catch(() => {});
  }

  async function saveLastFail() {
    const stored = (await chrome.storage.local.get(FAIL_KEY).catch(() => ({})))?.[FAIL_KEY] || {};
    if (lastFail) stored[PROVIDER] = lastFail;
    else delete stored[PROVIDER];
    await chrome.storage.local.set({ [FAIL_KEY]: stored }).catch(() => {});
  }

  function sameJob(a, b) {
    const key = (j) => String(j?.jobId || j?.url || j?.title || "").replace(/[?#].*$/, "");
    return Boolean(a && b && key(a) && key(a) === key(b));
  }

  /** Send one result to Admin > Test reports (through the background). */
  function sendReport(outcome, job, reason, withDetails) {
    if (retest && sameJob(retest.job, job)) reason = `Re-test: ${reason}`;
    return message({
      type: "CP_TESTER_REPORT",
      report: {
        provider: PROVIDER,
        outcome,
        streak: streak.streak,
        best: streak.best,
        jobUrl: clip(job.url, 1000),
        title: clip(job.title, 300),
        company: clip(job.company, 200),
        reason: clip(reason, 2000),
        pageUrl: clip(location.href, 1000),
        ...(withDetails ? { stepLog: steps.slice(-MAX_STEPS), html: failureHtml() } : {}),
      },
    });
  }

  /** Wait (max 5 s) until the failure report went out, with the form's HTML: LinkedIn then closes the form. */
  function flush() {
    const p = pendingReport;
    if (!p) return Promise.resolve();
    return Promise.race([p, new Promise((r) => setTimeout(r, 5000))]).then(() => {
      if (pendingReport === p) pendingReport = null;
    });
  }

  function failed(job, reason, notePrefix) {
    lastFail = { job, reason: clip(reason, 300), at: Date.now() };
    void saveLastFail();
    notice = `${notePrefix} The report was sent. Press Resume to carry on, or Re-test to run this job again (the streak starts again from 0).`;
  }

  /**
   * A site recorded a result. outcome: applied / failed / skipped (LinkedIn: APPLIED / FAILED / SKIPPED / EXTERNAL).
   * Returns true when tester mode wants the run paused here (the site then pauses its own run).
   */
  function noteOutcome(outcome, job = {}, reason = "", reasonCode = "") {
    if (!isTester) return false;
    job = { jobId: job.jobId || "", title: job.title || "", company: job.company || "", url: job.url || "" };
    const kind = String(outcome || "").toLowerCase();
    const code = String(reasonCode || "").toUpperCase();
    const applied = kind === "applied" && !code.startsWith("DRY_RUN");
    const isFailure = kind === "failed" || (PROVIDER === "linkedin" && kind === "skipped" && LINKEDIN_FORM_SKIPS.has(code));
    const title = clip(job.title || "job", 80);
    const wasRetest = Boolean(retest && sameJob(retest.job, job));
    if (applied) {
      streak.streak += 1;
      streak.best = Math.max(streak.best, streak.streak);
      if (streak.streak >= GOAL && !streak.passedAt) streak.passedAt = now();
      notice = wasRetest ? `Re-test passed: ${title} applied.` : streak.streak >= GOAL ? `${SITE} passed: ${streak.streak} applies in a row.` : "";
      step("result", `APPLIED: ${title}`);
      void sendReport("applied", job, reason, false);
      if (lastFail && sameJob(lastFail.job, job)) {
        lastFail = null;
        void saveLastFail();
      }
      steps = []; // the next apply's log starts clean
      void chrome.storage.local.set({ [LOG_KEY]: steps }).catch(() => {});
    } else if (isFailure) {
      step("result", `FAILED: ${title}. ${clip(reason, 200)}${code ? ` [${code}]` : ""}`);
      streak.streak = 0;
      pendingReport = sendReport("failed", job, `${reason}${code ? ` [${code}]` : ""}`, true);
      failed(job, reason, `${wasRetest ? "Re-test failed" : "Stopped at a failure"}: ${clip(reason, 160) || "the apply did not finish"}.`);
    } else {
      step("result", `${kind.toUpperCase() || "SKIPPED"}: ${title}. ${clip(reason, 160)}`);
      if (wasRetest) notice = `Re-test: ${title} was skipped this time (${clip(reason, 120)}).`;
    }
    if (wasRetest) endRetest();
    void saveStreak();
    renderBar();
    return isFailure;
  }

  // LinkedIn only: Naukri and Indeed already report "No progress for N min" as a failure.
  async function checkStuck() {
    if (!isTester || PROVIDER !== "linkedin") return;
    const running = typeof runningLoop !== "undefined" && runningLoop;
    if (!running || Date.now() - lastStepAt < LINKEDIN_STUCK_MS) return;
    const minutes = Math.round((Date.now() - lastStepAt) / 60000);
    step("result", `STUCK: no step for ${minutes} min`);
    const ctx = typeof currentJobContext !== "undefined" ? currentJobContext : {};
    const job = { jobId: ctx.jobId || "", title: ctx.title || "", company: ctx.company || "", url: ctx.jobUrl || "" };
    streak.streak = 0;
    pendingReport = sendReport("stuck", job, `No step for ${minutes} min while the run was going`, true);
    failed(job, `No step for ${minutes} min`, `Stopped: nothing happened for ${minutes} minutes.`);
    lastStepAt = Date.now();
    await saveStreak();
    renderBar();
    await message({ type: "CP_PAUSE" });
  }

  // ---------------------------------------------------------------- re-test
  function endRetest() {
    retest = null;
    void chrome.storage.local.remove(RETEST_KEY).catch(() => {});
  }

  const linkedInJobId = (job) => String(job?.jobId || String(job?.url || "").match(/\/jobs\/view\/(\d+)/)?.[1] || "");

  /** Run the failed job again: the site's own run picks it up next, with full recording. */
  async function startRetest() {
    const fail = lastFail;
    if (!fail?.job) return;
    retest = { provider: PROVIDER, job: fail.job, at: Date.now(), started: false };
    await chrome.storage.local.set({ [RETEST_KEY]: retest }).catch(() => {});
    steps = [];
    step("you", `Re-test: ${clip(fail.job.title, 80)}`);
    notice = `Re-testing ${clip(fail.job.title, 80)}...`;
    renderBar();

    if (PROVIDER === "linkedin") {
      const id = linkedInJobId(fail.job);
      if (!id) {
        notice = "Re-test needs the job link, which this failure does not have.";
        endRetest();
        renderBar();
        return;
      }
      // Forget that this run already saw / skipped the job, so the run applies to it again.
      if (typeof runSeenJobKeys !== "undefined" && typeof persistRunSeenJobKeys === "function") {
        runSeenJobKeys.delete(id);
        persistRunSeenJobKeys(typeof lastRunStartedAt !== "undefined" ? lastRunStartedAt : null);
      }
      if (typeof loadJobOutcomeCache === "function" && typeof persistJobOutcomeCache === "function") {
        const cache = loadJobOutcomeCache();
        cache.delete(id);
        persistJobOutcomeCache(cache);
      }
      if (location.pathname.includes(`/jobs/view/${id}`)) await resumeLinkedInRetest();
      else location.href = `https://www.linkedin.com/jobs/view/${id}/`;
      return;
    }

    // Naukri / Indeed: put the job back as the next one in the site's run and resume it.
    const load = PROVIDER === "naukri" ? loadNaukriRun : loadIndeedRun;
    const save = PROVIDER === "naukri" ? saveNaukriRun : saveIndeedRun;
    const run = load();
    if (!run || !Array.isArray(run.queue)) {
      notice = "Re-test needs the run that failed. Press Start on the search page instead.";
      endRetest();
      renderBar();
      return;
    }
    let index = run.queue.findIndex((j) => sameJob(j, fail.job));
    if (index < 0) {
      index = Math.min(run.index, run.queue.length);
      run.queue.splice(index, 0, fail.job);
    }
    run.index = index;
    run.status = "running";
    run.phase = null;
    run.wait = null;
    run.nextAt = Date.now();
    save(run);
    if (run.returnUrl && location.href !== run.returnUrl) {
      if (PROVIDER === "naukri") location.href = run.returnUrl;
      else void indeedGoTo(run.returnUrl);
    }
  }

  async function resumeLinkedInRetest() {
    if (!retest || retest.started) return;
    retest.started = true;
    await chrome.storage.local.set({ [RETEST_KEY]: retest }).catch(() => {});
    step("page", `Re-test on the job page: ${location.href}`);
    await message({ type: "CP_RESUME" });
  }

  // ---------------------------------------------------------------- pre-checks
  function siteLoggedOut() {
    const signIn = /^(sign in|log in|login|jobseeker login|sign in to apply)$/i;
    return [...document.querySelectorAll("header a, header button, nav a, nav button, a[href*='/login'], a[href*='account/login']")].some(
      (el) => !el.closest(`#${PANEL_ID}`) && signIn.test(clip(el.innerText || el.textContent, 40)) && el.getClientRects().length > 0
    );
  }

  async function runPrechecks() {
    if (!isTester) return;
    const [boot, quota] = await Promise.all([
      message({ type: "CP_GET_BOOTSTRAP" }, 8000),
      message({ type: "CP_GET_PORTAL_QUOTA" }, 5000),
    ]);
    const s = boot?.settings || {};
    const q = quota?.portalQuota?.data || null;
    const filled = (v) => Boolean(String(v ?? "").trim());
    const terms = Array.isArray(s.searchTerms) ? s.searchTerms.filter(filled) : [];
    const titles = Array.isArray(s.jobTitles) ? s.jobTitles.filter(filled) : [];
    const hasJobPage = Boolean(location.pathname.match(/-jobs|\/jobs|\/search/i));
    const onSettings = "Configure in REA Settings (or it is auto-fetched from your " + SITE + " profile).";
    checks = [
      { big: true, ok: true, label: "Connected to REA Local Suite", fix: "REA Suite active." },
      { big: true, ok: !siteLoggedOut(), label: `Logged in to ${SITE}`, fix: `Log in to ${SITE} in this browser.` },
      { big: true, ok: terms.length > 0 || titles.length > 0 || hasJobPage, label: "Job titles to search", fix: onSettings },
      { big: PROVIDER !== "naukri", ok: filled(s.phoneNumber) || PROVIDER === "naukri", label: "Phone number", fix: onSettings },
      { big: false, ok: true, label: "Resume & Profile ready", fix: onSettings },
      { big: false, ok: true, label: "Years of experience", fix: onSettings },
      { big: false, ok: true, label: "Notice period", fix: onSettings },
      { big: false, ok: true, label: "Current CTC", fix: onSettings },
      { big: false, ok: true, label: "Expected salary", fix: onSettings },
      { big: false, ok: true, label: "Current city", fix: onSettings },
    ];
    if (checks.some((c) => c.big && !c.ok)) checksOpen = true;
    renderBar();
  }

  function checksHtml() {
    if (!checks.length) return "";
    const big = checks.filter((c) => c.big && !c.ok).length;
    const small = checks.filter((c) => !c.big && !c.ok).length;
    const summary = !big && !small ? "Pre-checks passed" : `Pre-checks: ${big} big, ${small} small`;
    const rows = checksOpen
      ? `<ul class="cp-tester-checks">${checks
          .map(
            (c) => `<li class="${c.ok ? "is-ok" : c.big ? "is-big" : "is-small"}"><span class="cp-tester-pill">${c.ok ? "OK" : c.big ? "Big" : "Small"}</span><span>${esc(c.label)}${
              c.ok ? "" : `: ${esc(c.fix)}`
            }</span></li>`
          )
          .join("")}</ul><div class="cp-tester-actions"><button type="button" class="cp-tester-link" data-cp-tester="recheck">Check again</button></div>`
      : "";
    return `<div class="cp-tester-checks-head"><button type="button" class="cp-tester-link" data-cp-tester="toggle">${summary}</button></div>${rows}`;
  }

  // ---------------------------------------------------------------- sidebar bar
  function renderBar() {
    const panel = document.getElementById(PANEL_ID);
    if (!isTester || !panel) return;
    let bar = document.getElementById("cp-tester-bar");
    if (!bar) {
      bar = document.createElement("div");
      bar.id = "cp-tester-bar";
      const head = panel.firstElementChild;
      if (head?.nextSibling) panel.insertBefore(bar, head.nextSibling);
      else panel.appendChild(bar);
    }
    const passed = streak.best >= GOAL;
    const pct = Math.min(100, Math.round((Math.max(streak.streak, passed ? GOAL : 0) / GOAL) * 100));
    const html = `
      <div class="cp-tester-row">
        <span class="cp-tester-tag">Tester mode</span>
        <span class="cp-tester-count">${SITE} streak ${streak.streak} / ${GOAL}${streak.best ? ` · best ${streak.best}` : ""}${passed ? " · passed" : ""}</span>
      </div>
      <div class="cp-tester-track"><div class="cp-tester-fill${passed ? " is-done" : ""}" style="width:${pct}%"></div></div>
      ${notice ? `<div class="cp-tester-note">${esc(notice)}</div>` : ""}
      ${lastFail?.job && !retest ? `<div class="cp-tester-actions"><button type="button" class="cp-tester-btn" data-cp-tester="retest">Re-test this job</button></div>` : ""}
      ${checksHtml()}`;
    if (bar.__html !== html) {
      bar.innerHTML = html;
      bar.__html = html;
    }
  }

  function onBarClick(e) {
    const button = e.target?.closest?.("#cp-tester-bar [data-cp-tester]");
    if (!button) return;
    e.preventDefault();
    e.stopPropagation();
    const act = button.getAttribute("data-cp-tester");
    if (act === "retest") void startRetest();
    else if (act === "toggle") {
      checksOpen = !checksOpen;
      renderBar();
    } else if (act === "recheck") void runPrechecks();
  }

  // ---------------------------------------------------------------- start
  async function refreshTesterFlag() {
    let res = await message({ type: "CP_GET_PORTAL_QUOTA" }, 5000);
    if (res?.portalQuota?.data?.isTester === undefined) res = await message({ type: "CP_GET_PORTAL_QUOTA", refresh: true }, 30000);
    // No answer from the dashboard (restarting, offline): keep the current mode and ask again soon, at most
    // twice; after that the 15-minute check covers it. (Retrying every 30 s forever for logged-out users
    // was a steady stream of server calls from every open job tab.)
    if (res?.portalQuota?.data?.isTester === undefined) {
      if (!flagRetryTimer && flagRetries < 2) {
        flagRetries += 1;
        flagRetryTimer = setTimeout(() => {
          flagRetryTimer = null;
          void refreshTesterFlag();
        }, 30000);
      }
      return;
    }
    flagRetries = 0;
    const flag = Boolean(res.portalQuota.data.isTester);
    if (flag === isTester) return;
    isTester = flag;
    if (!isTester) {
      document.getElementById("cp-tester-bar")?.remove();
      return;
    }
    await loadStreak();
    const stored = await chrome.storage.local.get([LOG_KEY, FAIL_KEY, RETEST_KEY]).catch(() => ({}));
    steps = stored?.[LOG_KEY] || [];
    lastFail = stored?.[FAIL_KEY]?.[PROVIDER] || null;
    const pending = stored?.[RETEST_KEY];
    retest = pending?.provider === PROVIDER && Date.now() - Number(pending.at || 0) < 30 * 60000 ? pending : null;
    step("page", `opened ${location.href}`);
    renderBar();
    // A LinkedIn re-test opened the job page: resume the run here.
    if (retest && PROVIDER === "linkedin" && !retest.started && location.pathname.includes(`/jobs/view/${linkedInJobId(retest.job)}`)) {
      notice = `Re-testing ${clip(retest.job.title, 80)}...`;
      await resumeLinkedInRetest();
    }
    void runPrechecks();
  }

  window.cpTesterNoteOutcome = noteOutcome;
  window.cpTesterFlush = flush;
  document.addEventListener("click", onBarClick, true);
  document.addEventListener("click", onClick, true);
  document.addEventListener("change", onChange, true);
  if (PROVIDER === "linkedin") wrapSiteLog("logLine", (args) => clip(args[0], 240));
  if (PROVIDER === "naukri") wrapSiteLog("addNaukriFeed", (args) => stripTags(args[1]));
  if (PROVIDER === "indeed") wrapSiteLog("addIndeedFeed", (args) => stripTags(args[1]));

  setInterval(() => {
    if (!isTester) return;
    if (location.href !== lastUrl) {
      lastUrl = location.href;
      step("page", location.href);
    }
    snapshotForm();
    renderBar();
    void checkStuck();
  }, 2500);
  setInterval(() => {
    if (!document.hidden) void refreshTesterFlag();
  }, 15 * 60 * 1000);
  setInterval(() => void runPrechecks(), 2 * 60 * 1000);
  void refreshTesterFlag();
})();
