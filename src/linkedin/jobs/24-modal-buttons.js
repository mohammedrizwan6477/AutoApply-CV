/*
 * LinkedIn Jobs auto-apply - part 24: modal-buttons
 *
 * Date picker, modal controls (Next / Review / Submit / Done, native buttons first then
 * role=button), Save-application prompt, closing the dialog, submit completion, follow-company
 * checkbox.
 *
 * Plain content script: every part shares one scope and loads in numeric order (see manifest.json).
 * Functions here may call functions from any part; only 29-init.js runs code at load time.
 * Map of all parts and functions: docs/CODE_MAP.md
 */

function isPlaceholderOptionText(text) {
  const t = normalizeLabel(text).replace(/^[-–—\s*]+|[-–—\s*]+$/g, "").trim();
  if (!t) return true;
  return (
    t === "select" ||
    t === "select..." ||
    t === "choose" ||
    t === "choose..." ||
    t === "none" ||
    t === "select one" ||
    t === "choose one" ||
    t === "select an option" ||
    t === "choose an option" ||
    t === "please select" ||
    t === "select a value" ||
    t === "choose a value" ||
    t === "pick an option" ||
    t === "select an answer" ||
    t === "choose an answer" ||
    t.startsWith("select an ") ||
    t.startsWith("choose an ") ||
    t.startsWith("select a ") ||
    t.startsWith("choose a ") ||
    t.startsWith("select ") ||
    t.startsWith("choose ") ||
    /^select\s*(one|an|a|option|value|\.\.\.)?$/i.test(t) ||
    /^please\s*select/i.test(t)
  );
}

async function selectTodayDateIfPresent(modal) {
  if (!modal) return false;

  const dateInput = getBySelectorList(["input[type='date']", "input[data-test-date-input]"], modal);
  if (dateInput && isVisibleElement(dateInput)) {
    const prev = String(dateInput.value || "").trim();
    if (!prev) {
      const today = new Date().toISOString().slice(0, 10);
      dateInput.focus();
      dateInput.value = today;
      dateInput.dispatchEvent(new Event("input", { bubbles: true, composed: true }));
      dateInput.dispatchEvent(new Event("change", { bubbles: true }));
      await logLine("Selected today's date for date-picker field");
      return true;
    }
  }

  const buttons = Array.from(
    modal.querySelectorAll(
      "button[aria-label*='This is today'], button[aria-label*='today'], .artdeco-calendar__today button"
    )
  ).filter((b) => !b.disabled && isVisibleElement(b));
  for (const button of buttons) {
    const label = normalizeLabel(button.getAttribute("aria-label") || button.textContent || "");
    if (!label.includes("today")) continue;
    if (button.dataset.cpAutoSelectedToday === "1") continue;
    await resilientClick(button, "Date picker today");
    button.dataset.cpAutoSelectedToday = "1";
    await logLine("Selected today's date for date-picker field");
    return true;
  }
  return false;
}

function isControlDisabled(el) {
  return el.disabled === true || el.getAttribute("aria-disabled") === "true";
}

// Visible action controls in a dialog: native buttons first, then role=button elements
// (some layouts render actions as styled divs/links), so a real button always wins a match.
function getModalControls(root, includeDisabled = false) {
  if (!root?.querySelectorAll) return [];
  const usable = (el) => isVisibleElement(el) && (includeDisabled || !isControlDisabled(el));
  const buttons = Array.from(root.querySelectorAll("button")).filter(usable);
  const roleButtons = Array.from(root.querySelectorAll("[role='button']:not(button)")).filter(usable);
  return [...buttons, ...roleButtons];
}

function findSubmitButton(modal) {
  const buttons = getModalControls(modal);
  return (
    buttons.find((b) => normalizeLabel(b.getAttribute("aria-label")).includes("submit application")) ||
    buttons.find((b) => normalizeLabel(b.getAttribute("aria-label")).includes("submit")) ||
    buttons.find((b) => normalizeLabel(b.textContent).includes("submit application")) ||
    buttons.find((b) => normalizeLabel(b.textContent) === "submit")
  );
}

function findDoneOrCloseButton(modalOrRoot = document) {
  const buttons = getModalControls(modalOrRoot);
  return (
    buttons.find((b) => normalizeLabel(b.getAttribute("aria-label")).includes("done")) ||
    buttons.find((b) => normalizeLabel(b.textContent).includes("done")) ||
    buttons.find((b) => normalizeLabel(b.getAttribute("aria-label")).includes("dismiss")) ||
    buttons.find((b) => normalizeLabel(b.textContent).includes("close")) ||
    null
  );
}

function getVisibleModalButtons(modalOrRoot = document) {
  return getModalControls(modalOrRoot);
}

function findModalButtonByIncludes(modalOrRoot, includesList) {
  const buttons = getVisibleModalButtons(modalOrRoot);
  for (const button of buttons) {
    const text = normalizeLabel(`${button.getAttribute("aria-label") || ""} ${button.textContent || ""}`);
    if (includesList.some((needle) => text.includes(needle))) return button;
  }
  return null;
}

function findSaveApplicationPromptModal() {
  const dialogs = Array.from(document.querySelectorAll("[role='alertdialog'], .artdeco-modal, div[data-test-modal], div[role='dialog']"));
  for (const d of dialogs.reverse()) {
    if (isSaveApplicationPrompt(d)) {
      return d;
    }
  }
  const headings = Array.from(document.querySelectorAll("h1, h2, h3, h4, [role='heading']"));
  for (const h of headings) {
    if (/save this application/i.test(h.textContent || "")) {
      return h.closest("[role='dialog'], [role='alertdialog'], .artdeco-modal, div[data-test-modal]") || h.parentElement;
    }
  }
  return null;
}

function isSaveApplicationPrompt(modal) {
  if (!modal) return false;
  const text = normalizeLabel(`${modal.getAttribute?.("aria-label") || ""} ${modal.textContent || ""}`);
  if (!text) return false;
  return (
    text.includes("save this application") ||
    text.includes("save application") ||
    text.includes("if you choose to not save") ||
    text.includes("your application will be discarded") ||
    text.includes("discard draft") ||
    text.includes("discard application")
  );
}

let isDismissingSavePrompt = false;
let savePromptWatcherId = null;
let savePromptObserver = null;

function findDiscardDraftButton() {
  const allButtons = Array.from(document.querySelectorAll("button, [role='button']"));
  return allButtons.find((b) => {
    if (!isVisibleElement(b)) return false;
    const txt = (b.textContent || "").trim();
    const aria = (b.getAttribute("aria-label") || "").trim();
    if (/^discard$/i.test(txt) || /^discard draft/i.test(txt)) return true;
    if (/discard/i.test(aria)) return true;
    if (b.getAttribute("data-control-name") === "discard_application_confirm_btn") return true;
    if (b.hasAttribute("data-test-dialog-secondary-action")) {
      const textNear = b.closest("[role='dialog'], [role='alertdialog'], .artdeco-modal")?.textContent || "";
      if (/save this application|discard/i.test(textNear)) return true;
    }
    return false;
  });
}

async function autoDismissSavePromptTick() {
  if (isDismissingSavePrompt) return;
  const discardBtn = findDiscardDraftButton();
  if (discardBtn) {
    isDismissingSavePrompt = true;
    try {
      try {
        discardBtn.focus();
        discardBtn.dispatchEvent(new MouseEvent("mousedown", { bubbles: true, cancelable: true, view: window }));
        discardBtn.dispatchEvent(new MouseEvent("mouseup", { bubbles: true, cancelable: true, view: window }));
        discardBtn.click();
      } catch {}
      await resilientClick(discardBtn, "Discard draft application");
      await logLine("Auto-dismissed 'Save this application?' prompt by discarding draft.");
    } catch {} finally {
      setTimeout(() => { isDismissingSavePrompt = false; }, 300);
    }
    return;
  }
  const prompt = findSaveApplicationPromptModal();
  if (prompt && isVisibleElement(prompt)) {
    isDismissingSavePrompt = true;
    try {
      await dismissSaveApplicationPrompt(prompt);
    } catch {
    } finally {
      setTimeout(() => { isDismissingSavePrompt = false; }, 300);
    }
  }
}

function startSavePromptAutoDismissWatcher() {
  if (!savePromptWatcherId) {
    savePromptWatcherId = setInterval(autoDismissSavePromptTick, 250);
  }
  if (!savePromptObserver && typeof MutationObserver !== "undefined" && document.body) {
    try {
      savePromptObserver = new MutationObserver(() => {
        autoDismissSavePromptTick().catch(() => {});
      });
      savePromptObserver.observe(document.body, { childList: true, subtree: true });
    } catch {}
  }
}

// "Save this application?" -> click Discard once, like a person. If LinkedIn's Discard
// handler fails (it throws when the form never finished loading) the prompt stays; then
// close the prompt with its X and move on instead of retrying in a loop.
async function dismissSaveApplicationPrompt(modal) {
  const prompt = (modal && isSaveApplicationPrompt(modal)) ? modal : findSaveApplicationPromptModal();
  if (!prompt) return true;
  const discardBtn =
    findModalButtonByIncludes(prompt, ["discard"]) ||
    findModalButtonByIncludes(prompt, ["don't save", "dont save"]) ||
    prompt.querySelector("button[data-control-name='discard_application_confirm_btn']") ||
    prompt.querySelector("button[data-test-dialog-secondary-action]") ||
    Array.from(prompt.querySelectorAll("button")).find((b) => /discard/i.test(b.textContent || ""));
  if (discardBtn) {
    try {
      discardBtn.focus();
      discardBtn.dispatchEvent(new MouseEvent("mousedown", { bubbles: true, cancelable: true, view: window }));
      discardBtn.dispatchEvent(new MouseEvent("mouseup", { bubbles: true, cancelable: true, view: window }));
      discardBtn.click();
    } catch {}
    await resilientClick(discardBtn, "Discard draft application");
  }
  if (await waitUntil(() => !findSaveApplicationPromptModal(), 2000, 200)) {
    await logLine("Auto-dismissed 'Save this application?' prompt by discarding draft.");
    return true;
  }

  captureDebugEvent("modal", "DISCARD_DID_NOT_CLOSE_PROMPT", { ...capturePageSnapshot() });
  await logLine("LinkedIn did not close the Save/Discard prompt after Discard; closing it and moving on.", "warn");
  const stillOpen = findSaveApplicationPromptModal();
  const closeBtn = stillOpen?.querySelector("button[aria-label*='Dismiss'], button[data-test-modal-close-btn], button.artdeco-modal__dismiss");
  if (closeBtn) {
    try {
      closeBtn.click();
    } catch {}
    await resilientClick(closeBtn, "Close Save/Discard prompt");
    await waitUntil(() => !findSaveApplicationPromptModal(), 1200, 200);
  }
  return !findSaveApplicationPromptModal();
}

// Close whatever is left of an application, the way a person would, in one pass:
// "Application sent" -> Done; open form -> its X; "Save this application?" -> Discard.
async function closePostSubmitUi(settings, options = {}) {
  const preferDiscardDraft = options.discardDraft !== undefined ? Boolean(options.discardDraft) : true;
  try {
    await finishPostApplyDialog(settings, 0);

    const modal = getActiveModal();
    if (modal && isVisibleElement(modal)) {
      const closeBtn = findDoneOrCloseButton(modal);
      if (closeBtn) {
        await resilientClick(closeBtn, "Close application form");
      } else {
        captureDebugEvent("modal", "NO_CLOSE_BUTTON", describeModalState(modal));
      }
    }

    const prompt = await waitUntil(findSaveApplicationPromptModal, 1500, 200);
    if (prompt) {
      await dismissSaveApplicationPrompt(prompt);
    }
    await waitUntil(() => !findSaveApplicationPromptModal() && !(getActiveModal() && isVisibleElement(getActiveModal())), 2000, 200);
  } catch {
    // best effort
  }

  if (isPostApplySearchPage()) {
    const resumeUrl = getResumableSearchUrl(settings);
    await debugLog(settings, "Redirecting out of post-apply page", { path: window.location.pathname, resumeUrl });
    window.location.href = resumeUrl;
  }
}

function findNextOrReviewButton(modal, options = {}) {
  const includeDisabled = Boolean(options?.includeDisabled);
  const buttons = getModalControls(modal, includeDisabled);
  const needles = [
    "continue to next step",
    "continue",
    "next",
    "review your application",
    "review application",
    "review",
    "save and continue",
  ];
  return buttons.find((button) => {
    const text = normalizeLabel(`${button.getAttribute("aria-label") || ""} ${button.textContent || ""}`);
    return needles.some((needle) => text.includes(needle));
  });
}

function didSubmitComplete(modal) {
  if (isPostApplySearchPage()) return true;
  const activeModal = getActiveModal();
  if (!activeModal || !isVisibleElement(activeModal)) return true;
  const validation = getModalValidationMessage(activeModal);
  if (validation) return false;
  const successText = normalizeLabel(activeModal.textContent || "");
  if (
    successText.includes("application submitted") ||
    successText.includes("application sent") ||
    successText.includes("your application was sent")
  ) {
    return true;
  }
  const stillSubmit = findSubmitButton(activeModal);
  return !stillSubmit;
}

async function applyFollowCompanyPreference(modal, settings) {
  const checkbox = getBySelectorList(
    [
      "input#follow-company-checkbox",
      "input[id*='follow-company'][type='checkbox']",
      "input[name*='follow'][type='checkbox']"
    ],
    modal
  );
  if (!checkbox) return false;
  const shouldFollow = Boolean(settings.followCompanies);
  const checked = checkbox.checked || checkbox.getAttribute("aria-checked") === "true";
  if (checked === shouldFollow) return true;

  const label =
    modal.querySelector("label[for='follow-company-checkbox']") ||
    checkbox.closest("label") ||
    checkbox;
  await resilientClick(label, "Follow company");
  await logLine(shouldFollow ? "Enabled follow-company option" : "Disabled follow-company option");
  return true;
}

function detectSecurityChallenge() {
  const url = window.location.href;
  if (url.includes("/checkpoint/") || url.includes("/challenge/") || url.includes("/uas/consumer-captcha")) {
    return true;
  }
  const captchaEl = document.querySelector(
    "iframe[src*='recaptcha'], iframe[src*='arkoselabs'], iframe[src*='funcaptcha'], iframe[title*='challenge' i], iframe[title*='reCAPTCHA' i], .checkpoint-challenge, #captcha-internal, [data-test-challenge-page]"
  );
  if (captchaEl && isVisibleElement(captchaEl)) return true;

  // Only inspect challenge-like containers — scanning whole bodyText matched LinkedIn chrome
  // ("security verification" in footers / help copy) and made every Easy Apply look paused.
  const challengeRoots = Array.from(
    document.querySelectorAll(
      ".checkpoint-challenge, #captcha-internal, [data-test-challenge-page], .challenge-dialog, [role='dialog'][aria-label*='security' i], [role='dialog'][aria-label*='captcha' i], [role='dialog'][aria-label*='verification' i], .artdeco-modal.challenge"
    )
  ).filter((el) => isVisibleElement(el));
  if (!challengeRoots.length) return false;

  const challengeText = challengeRoots.map((el) => String(el.innerText || "")).join(" ").slice(0, 2500);
  return (
    /verify you('re| are) human/i.test(challengeText) ||
    /security verification/i.test(challengeText) ||
    /quick security check/i.test(challengeText) ||
    /please solve this puzzle/i.test(challengeText) ||
    /i'?m not a robot/i.test(challengeText)
  );
}

async function handleSecurityChallengeWait() {
  if (!detectSecurityChallenge()) return false;
  await logLine("⚠️ Security Check / CAPTCHA detected. Waiting for you to complete it — automation will resume automatically.", "warn");
  await botChat("⚠️ Security check detected. Solve it in this tab; the run will continue after.", "warn");
  const startedAt = Date.now();
  const maxWaitMs = 5 * 60 * 1000;
  while (detectSecurityChallenge()) {
    const boot = await getBootstrap().catch(() => null);
    if (boot && (!boot.state?.running || boot.state?.paused)) break;
    if (Date.now() - startedAt > maxWaitMs) {
      await logLine("Security check still open after 5 minutes. Skipping this step so the run is not stuck paused.", "warn");
      return false;
    }
    await sleep(2000);
  }
  await sleep(1500);
  await logLine("✅ Security verification cleared! Resuming automation...", "info");
  await botChat("Security check cleared! Continuing job applications now.", "info");
  return true;
}
