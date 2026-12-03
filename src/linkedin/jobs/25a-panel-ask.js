/*
 * LinkedIn Jobs auto-apply - part 25a: panel-ask
 *
 * Asks the user an unanswered question right in the AutoApply panel, instead of sending them to the
 * dashboard. The answer is put into the real LinkedIn field and checked live: our own type check first
 * (a number field needs a number, a dropdown needs one of its options), then LinkedIn's validation message.
 * If either says no, the card stays open with the reason so the user can fix it and try again.
 *
 * Plain content script: every part shares one scope and loads in numeric order (see manifest.json).
 * Used by processEasyApplyModal in 26-easy-apply-flow.js.
 */

const ASK_FIELD_KIND_LABEL = {
  number: "Number",
  text: "Text",
  textarea: "Long text",
  select: "Pick one",
  radio: "Pick one",
  checkbox: "Yes / No",
  email: "Email",
  tel: "Phone number",
  url: "Link",
  date: "Date",
  combobox: "Text",
};

let panelAskCancel = null;

/** Closes an open question card (for example when the answer arrived from the dashboard instead). */
function cancelPanelAsk() {
  if (typeof panelAskCancel === "function") panelAskCancel("cancelled");
}

function askAnswerTypeFor(fieldType) {
  if (fieldType === "number") return "number";
  if (fieldType === "select" || fieldType === "radio") return "choice";
  if (fieldType === "checkbox") return "boolean";
  return "text";
}

function askTypeMismatchMessage(q) {
  if (q.type === "number") return "This field needs a number, for example 5.";
  if (q.type === "select" || q.type === "radio") {
    const names = (q.options || []).map((o) => o.text).filter(Boolean).slice(0, 8).join(", ");
    return names ? `Pick one of these options: ${names}.` : "Pick one of the options.";
  }
  if (q.type === "email") return "Enter a valid email address.";
  if (q.type === "tel") return "Enter a valid phone number.";
  if (q.type === "url") return "Enter a valid link, starting with https://";
  return "That answer does not fit this field.";
}

function askFireInput(el) {
  el.dispatchEvent(new Event("input", { bubbles: true, composed: true }));
}

/** The suggestions LinkedIn lists under a search-as-you-type box. */
function collectTypeaheadOptions(block, input) {
  const controlsId = input?.getAttribute?.("aria-controls");
  const listbox = (controlsId && document.getElementById(controlsId)) || block.querySelector("[role='listbox']");
  return Array.from((listbox || document).querySelectorAll("[role='option'], li[role='option'], .artdeco-typeahead__result"))
    .filter((el) => isVisibleElement(el))
    .map((el) => ({ text: String(el.textContent || "").replace(/\s+/g, " ").trim(), value: "", el }))
    .filter((o) => o.text);
}

/**
 * Fields like "Location (city)" only accept one of LinkedIn's suggestions, not free text.
 * Types the answer, reads the suggestions and clicks the matching one. When none matches clearly,
 * returns the suggestions so the card can offer them as buttons.
 */
async function applyTypeaheadAnswer(block, q, typed, settings) {
  const input = block.querySelector("input[role='combobox'], input:not([type='hidden']):not([type='checkbox']):not([type='radio'])");
  if (!input) {
    // A button dropdown: the normal combobox routine handles it.
    const changed = await applyComboboxOption(block, q.label, typed, { ...settings, overwritePreviousAnswers: true });
    return changed
      ? { ok: true, value: typed, suggestions: [] }
      : { ok: false, error: "Could not pick that option. Open the dropdown on the form and choose it there.", suggestions: [] };
  }

  input.focus();
  setNativeValue(input, "");
  askFireInput(input);
  setNativeValue(input, typed);
  askFireInput(input);
  input.dispatchEvent(new KeyboardEvent("keyup", { key: typed.slice(-1), bubbles: true }));
  await sleep(1000);

  const options = collectTypeaheadOptions(block, input);
  if (!options.length) {
    return { ok: false, error: "LinkedIn shows no suggestions for that. Try just the city or a shorter name.", suggestions: [] };
  }
  const wanted = normalizeLabel(typed);
  const target =
    options.find((o) => normalizeLabel(o.text) === wanted) ||
    (options.length === 1 ? options[0] : null) ||
    selectBestOption(options, typed);
  if (!target) {
    return { ok: false, error: "LinkedIn only accepts one of its suggestions. Pick one:", suggestions: options.slice(0, 8).map((o) => o.text) };
  }

  for (const type of ["mousedown", "mouseup", "click"]) {
    target.el.dispatchEvent(new MouseEvent(type, { bubbles: true, cancelable: true, composed: true, view: window }));
    await sleep(60);
  }
  await sleep(450);
  return { ok: true, value: target.text, suggestions: [] };
}

/** The form block of an asked question (same key, else same label), or null. */
function findQuestionBlockFor(modal, pendingQuestion) {
  const wantLabel = normalizeLabel(pendingQuestion.questionLabel || "");
  return (
    collectQuestionBlocks(modal).find((candidate) => {
      const state = getQuestionBlockState(candidate);
      return (pendingQuestion.questionKey && state.questionKey === pendingQuestion.questionKey) || normalizeLabel(state.label) === wantLabel;
    }) || null
  );
}

/** One key per asked question within a form (how many times it was asked, whether a last value was tried). */
function askKey(pendingQuestion) {
  return normalizeLabel(pendingQuestion.questionLabel || pendingQuestion.questionKey || "");
}

/**
 * Plain text box that only takes a number: the label says so (notice period, CTC, how many...), LinkedIn's
 * message says so, or LinkedIn called a non-number answer "Invalid input".
 */
function isNumberOnlyQuestion(pendingQuestion) {
  if (pendingQuestion.fieldType === "number") return true;
  if (!["", "text", "combobox"].includes(String(pendingQuestion.fieldType || ""))) return false;
  const label = normalizeLabel(expandQuestionAbbreviations(pendingQuestion.questionLabel || ""));
  const message = normalizeLabel(pendingQuestion.validationMessage || "");
  const rejected = String(pendingQuestion.rejectedAnswer || "");
  if (NUMBER_LABEL_RE.test(label) || NUMBER_VALIDATION_RE.test(message)) return true;
  return /\binvalid\b/.test(message) && Boolean(rejected) && !/\d/.test(rejected);
}

/** For the second ask: say exactly what LinkedIn wants (a number field asks for a number). */
function retryAskHints(pendingQuestion) {
  const said = pendingQuestion.validationMessage && pendingQuestion.validationMessage !== "Required field answer missing" ? pendingQuestion.validationMessage : "";
  if (isNumberOnlyQuestion(pendingQuestion)) {
    return {
      fieldType: "number",
      validationMessage: `${said ? `LinkedIn says: ${said}. ` : ""}This field takes a number only, for example ${lastResortNumber(pendingQuestion, {})}.`,
    };
  }
  return { validationMessage: said ? `LinkedIn says: ${said}. Try a different answer.` : "LinkedIn did not accept that answer. Try a different one." };
}

/** A number in LinkedIn's range ("between 0 and 99") when it gives one. */
function numberInRange(pendingQuestion, wanted) {
  const range = String(pendingQuestion.validationMessage || "").replace(/,/g, "").match(/between\s+(-?\d+(?:\.\d+)?)\s+and\s+(-?\d+(?:\.\d+)?)/i);
  if (!range) return wanted;
  const [min, max] = [Number(range[1]), Number(range[2])];
  return String(Math.min(max, Math.max(min, Number(wanted) || min)));
}

/** A sensible number for the question from the profile, else a small plain number. */
function lastResortNumber(pendingQuestion, settings) {
  const label = normalizeLabel(expandQuestionAbbreviations(pendingQuestion.questionLabel || ""));
  const digits = (value) => String(value ?? "").replace(/[^\d.]/g, "");
  let value = "";
  if (/notice period|notice|join/.test(label)) {
    const days = settings.noticePeriodDays === 0 || settings.noticePeriodDays === "0"
      ? "0"
      : digits(settings.noticePeriodDays) || "0";
    value = /month/.test(label) ? String(Math.max(0, Math.round(Number(days) / 30))) : /week/.test(label) ? String(Math.round(Number(days) / 7)) : days;
  } else if (/ctc|compensation|salary|lpa|in hand|package|pay/.test(label)) {
    value =
      (typeof getSalaryAnswer === "function" ? getSalaryAnswer(label, settings) : "") ||
      digits(/expect|desired/.test(label) ? settings.desiredSalary : settings.currentCtc) ||
      digits(settings.currentCtc) ||
      digits(settings.desiredSalary) ||
      "500000";
  } else if (/year|experience/.test(label)) {
    value = typeof getYearsFallback === "function" ? digits(getYearsFallback(settings || {})) || "2" : "2";
  } else {
    value = String(1 + Math.floor(Math.random() * 5));
  }
  return numberInRange(pendingQuestion, value);
}

/**
 * The last value tried for a question LinkedIn refused twice, of the kind the field takes:
 * a number, the first real option, "yes", today's date, the profile's email / phone / link, or an AI
 * answer for free text. "" when nothing fits (the job is then skipped).
 */
async function lastResortAnswer(pendingQuestion, block, settings) {
  // Numbered choices: the next choice that was not refused (as its number; as its text when numbers fail).
  const choices = labelEnumeratedOptions(pendingQuestion.questionLabel || "");
  if (choices.length) {
    const rejected = String(pendingQuestion.rejectedAnswer || "").trim();
    const pick = await pickEnumeratedOption(pendingQuestion.questionLabel, choices, settings);
    if (/^\d+$/.test(rejected) && rejected === pick?.n) return pick.text;
    return pick?.n || choices[0].n;
  }
  const q = block ? detectQuestionType(block) : { type: pendingQuestion.fieldType || "text", options: [] };
  const type = isNumberOnlyQuestion(pendingQuestion) && ["text", "unknown", "number", ""].includes(q.type) ? "number" : q.type;
  const rejected = normalizeLabel(pendingQuestion.rejectedAnswer || "");
  if (type === "number") return lastResortNumber(pendingQuestion, settings);
  if (type === "select" || type === "radio") {
    const options = (q.options || []).map((o) => o.text).filter((t) => t && !isPlaceholderOptionText(t) && normalizeLabel(t) !== rejected);
    return options.find((t) => /^yes\b/i.test(t)) || options[0] || "";
  }
  if (type === "checkbox") return "yes";
  if (type === "date" || type === "date-picker") {
    const d = new Date();
    return `${String(d.getMonth() + 1).padStart(2, "0")}/${String(d.getDate()).padStart(2, "0")}/${d.getFullYear()}`;
  }
  if (type === "email") return settings.contactEmail || "";
  if (type === "tel") return settings.phoneNumber || "";
  if (type === "url") return settings.linkedinUrl || settings.websiteUrl || (typeof ownLinkedInProfileUrl !== "undefined" ? ownLinkedInProfileUrl : "") || "";
  if (type === "combobox") return settings.currentCity || "";
  // Free text (and unknown fields): ask the AI with LinkedIn's message, avoiding what was refused.
  const answers = await requestAiAnswerCandidates(pendingQuestion.questionLabel, type === "textarea" ? "textarea" : "text", [], pendingQuestion.validationMessage || "", rejected ? [rejected] : []).catch(() => []);
  return (answers || []).map((a) => String(a || "").trim()).find((a) => a && normalizeLabel(a) !== rejected) || "";
}

/**
 * Puts the answer into the question's field on the form and lets LinkedIn validate it.
 * Returns { ok, value, error, suggestions }. When the field cannot be found the answer is accepted as is.
 */
async function tryAnswerInForm(modal, pendingQuestion, rawValue, settings) {
  const typed = String(rawValue ?? "").trim();
  if (!typed) return { ok: false, error: "Type an answer first." };

  const block = findQuestionBlockFor(modal, pendingQuestion);
  if (!block) return { ok: true, value: typed };

  const q = detectQuestionType(block);
  // A numbered choice ("1.Remote 2.Hybrid ..."): the chosen option goes in as its number.
  const choices = labelEnumeratedOptions(pendingQuestion.questionLabel || "");
  if (choices.length && ["text", "unknown", "number", "textarea"].includes(q.type)) {
    const plain = typed.replace(/^\s*(\d{1,2})\s*[.)]?\s*.*$/, "$1");
    const chosen =
      choices.find((c) => c.n === plain) ||
      choices.find((c) => normalizeLabel(c.text) === normalizeLabel(typed.replace(/^\s*\d{1,2}\s*[.)]?\s*/, "")));
    if (!chosen) return { ok: false, error: `Pick one of: ${choices.map((c) => `${c.n}. ${c.text}`).join(", ")}.` };
    q.type = "text";
    rawValue = chosen.n;
  }
  // A plain text box LinkedIn checks as a number (notice period, CTC...): take only a number.
  if (["text", "unknown"].includes(q.type) && isNumberOnlyQuestion(pendingQuestion)) q.type = "number";
  let value;
  if (q.type === "combobox") {
    const picked = await applyTypeaheadAnswer(block, q, typed, settings);
    if (!picked.ok) return { ok: false, error: picked.error, suggestions: picked.suggestions };
    value = picked.value;
  } else {
    value = coerceAnswer({ ...q, validation: "" }, String(rawValue ?? "").trim());
    if (value == null) return { ok: false, error: askTypeMismatchMessage(q) };
    await applyEngineAnswer(block, q, value, settings);
  }

  // LinkedIn validates a field when it loses focus; trigger that and read what it says.
  const control = q.control || block.querySelector("input:not([type='hidden']), textarea, select");
  if (control) {
    control.dispatchEvent(new Event("blur", { bubbles: true }));
    control.dispatchEvent(new FocusEvent("focusout", { bubbles: true }));
  }
  await sleep(800);
  const message = getQuestionBlockValidationMessage(block);
  if (message) return { ok: false, error: `LinkedIn says: ${message}`, suggestions: [], linkedinRefused: true, message, value, numberField: q.type === "number" };
  return { ok: true, value };
}

function ensurePanelAskElement() {
  ensurePanelConnected();
  if (!panelEl) return null;
  let el = panelEl.querySelector("#cp-ask");
  if (!el) {
    el = document.createElement("div");
    el.id = "cp-ask";
    el.className = "cp-ask";
    el.hidden = true;
    // Keystrokes in the card must not reach LinkedIn's own shortcut handlers.
    for (const type of ["keydown", "keyup", "keypress"]) el.addEventListener(type, (event) => event.stopPropagation());
    const anchor = panelEl.querySelector(".cp-tab-bar");
    if (anchor) anchor.parentNode.insertBefore(el, anchor);
    else panelEl.appendChild(el);
  }
  return el;
}

function askInputHtml(pq, value) {
  const type = String(pq.fieldType || "text");
  const options = Array.isArray(pq.options) ? pq.options : [];
  const val = escapeHtml(value || "");
  if (type === "checkbox") {
    return `<select id="cp-ask-input"><option value="">Choose...</option><option value="yes"${value === "yes" ? " selected" : ""}>Yes</option><option value="no"${value === "no" ? " selected" : ""}>No</option></select>`;
  }
  if ((type === "select" || type === "radio") && options.length) {
    const rows = options.map((o) => `<option value="${escapeHtml(o)}"${o === value ? " selected" : ""}>${escapeHtml(o)}</option>`).join("");
    return `<select id="cp-ask-input"><option value="">Choose...</option>${rows}</select>`;
  }
  if (type === "textarea") return `<textarea id="cp-ask-input" rows="3">${val}</textarea>`;
  const inputType = type === "number" ? "number" : type === "email" ? "email" : type === "tel" ? "tel" : type === "url" ? "url" : "text";
  const mode = type === "number" ? ' inputmode="decimal" step="any"' : "";
  return `<input id="cp-ask-input" type="${inputType}"${mode} value="${val}" autocomplete="off" />`;
}

/**
 * Shows the unresolved questions one by one in the panel.
 * Resolves { result, answers } where result is "answered" (all done), "dashboard" (user chose the
 * dashboard), "cancelled" (closed from outside), "timeout", or "refused" (LinkedIn refused two answers to
 * one question: { refused: pendingQuestion }); answers maps questionKey to the accepted value.
 */
function askQuestionsInPanel(modal, pendingQuestions, settings, timeoutMs = 180000) {
  const questions = (Array.isArray(pendingQuestions) ? pendingQuestions : []).filter((pq) => pq && pq.questionLabel);
  const el = ensurePanelAskElement();
  if (!el || !questions.length) return Promise.resolve({ result: "dashboard", answers: {} });

  if (panelPrefs?.minimized) setPanelMinimized(false);

  return new Promise((resolve) => {
    const answers = {};
    const refusals = new Map(); // question -> answers LinkedIn refused in this card
    let index = 0;
    let lastTyped = "";
    let done = false;
    let busy = false;

    // LinkedIn moves focus to its own invalid field (and its dialog pulls focus back inside) on its own
    // timer, which swallowed the first keystrokes. While the card is open and in use, keep typing in it,
    // unless the user clicks another field on purpose.
    let lastOutsideClick = 0;
    let lastCardUse = Date.now();
    const onPointer = (event) => {
      if (panelEl?.contains(event.target)) lastCardUse = Date.now();
      else lastOutsideClick = Date.now();
    };
    const onFocusIn = (event) => {
      if (done || busy || !panelEl || panelEl.contains(event.target)) return;
      if (Date.now() - lastOutsideClick < 1500) return;
      if (Date.now() - lastCardUse > 20000) return;
      const input = el.querySelector("#cp-ask-input");
      if (input) window.setTimeout(() => input.focus({ preventScroll: true }), 0);
    };
    document.addEventListener("mousedown", onPointer, true);
    document.addEventListener("focusin", onFocusIn, true);

    const finish = (result) => {
      if (done) return;
      done = true;
      document.removeEventListener("mousedown", onPointer, true);
      document.removeEventListener("focusin", onFocusIn, true);
      window.clearTimeout(timer);
      panelAskCancel = null;
      el.hidden = true;
      el.innerHTML = "";
      resolve({ result, answers, refused: finish.refused || null });
    };
    panelAskCancel = finish;
    const timer = window.setTimeout(() => finish("timeout"), Math.max(5000, Number(timeoutMs) || 180000));

    const show = (error = "", suggestions = []) => {
      const pq = questions[index];
      const kind = ASK_FIELD_KIND_LABEL[String(pq.fieldType || "text")] || "Text";
      const lines = [];
      if (pq.rejectedAnswer && !error) lines.push(`LinkedIn rejected "${escapeHtml(pq.rejectedAnswer)}"${pq.validationMessage ? `: ${escapeHtml(pq.validationMessage)}` : ""}`);
      else if (pq.validationMessage && !error && pq.validationMessage !== "Required field answer missing") lines.push(escapeHtml(pq.validationMessage));
      el.innerHTML = `
        <div class="cp-ask-head">
          <span class="cp-ask-count">Question ${index + 1} of ${questions.length}</span>
          <span class="cp-ask-kind">${escapeHtml(kind)}</span>
        </div>
        <div class="cp-ask-label">${escapeHtml(pq.questionLabel)}</div>
        ${pq.hint ? `<div class="cp-ask-hint">${escapeHtml(pq.hint)}</div>` : ""}
        ${lines.length ? `<div class="cp-ask-error">${lines.join("<br>")}</div>` : ""}
        ${error ? `<div class="cp-ask-error">${escapeHtml(error)}</div>` : ""}
        ${suggestions.length ? `<div class="cp-ask-chips">${suggestions.map((s) => `<button type="button" class="cp-ask-chip" data-value="${escapeHtml(s)}">${escapeHtml(s)}</button>`).join("")}</div>` : ""}
        <div class="cp-ask-row">
          ${askInputHtml(pq, lastTyped)}
          <button type="button" id="cp-ask-submit" class="cp-ask-submit">Answer</button>
        </div>
        <button type="button" id="cp-ask-dashboard" class="cp-ask-link">Answer in the dashboard instead</button>`;
      el.hidden = false;
      lastCardUse = Date.now();
      const input = el.querySelector("#cp-ask-input");
      input?.focus();
      input?.addEventListener("keydown", (event) => {
        if (event.key === "Enter" && input.tagName !== "TEXTAREA") {
          event.preventDefault();
          void submit();
        }
      });
      el.querySelector("#cp-ask-submit")?.addEventListener("click", () => void submit());
      for (const chip of el.querySelectorAll(".cp-ask-chip")) {
        chip.addEventListener("click", () => void submit(chip.getAttribute("data-value") || ""));
      }
      el.querySelector("#cp-ask-dashboard")?.addEventListener("click", () => finish("dashboard"));
    };

    const submit = async (chosen) => {
      if (busy || done) return;
      const pq = questions[index];
      const input = el.querySelector("#cp-ask-input");
      lastTyped = typeof chosen === "string" && chosen ? chosen : String(input?.value ?? "").trim();
      busy = true;
      const button = el.querySelector("#cp-ask-submit");
      if (button) {
        button.disabled = true;
        button.textContent = "Checking...";
      }
      let check;
      try {
        check = await tryAnswerInForm(modal, pq, lastTyped, settings);
      } catch (error) {
        check = { ok: false, error: `Could not check this answer: ${String(error?.message || error).slice(0, 120)}` };
      }
      busy = false;
      if (done) return;
      if (!check.ok) {
        if (check.linkedinRefused) {
          const count = (refusals.get(index) || 0) + 1;
          refusals.set(index, count);
          const refusedPq = { ...pq, validationMessage: check.message, rejectedAnswer: lastTyped, ...(check.numberField ? { fieldType: "number" } : {}) };
          if (check.numberField) questions[index] = { ...questions[index], fieldType: "number" };
          if (count >= 2) {
            // Two answers refused: the flow tries one value of the right kind, then skips the job.
            finish.refused = refusedPq;
            finish("refused");
            return;
          }
          const hints = retryAskHints(refusedPq);
          if (hints.fieldType) questions[index] = { ...pq, fieldType: hints.fieldType };
          lastTyped = "";
          show(hints.validationMessage, check.suggestions || []);
          return;
        }
        show(check.error, check.suggestions || []);
        return;
      }
      answers[pq.questionKey] = check.value;
      // Saved in the extension and sent to the dashboard in the background, so it is not asked again.
      await sendMessage({
        type: "CP_SAVE_QUESTION_ANSWER",
        questionKey: pq.questionKey,
        questionLabel: pq.questionLabel,
        answer: check.value,
        answerType: askAnswerTypeFor(String(pq.fieldType || "")),
        fromPanel: true,
      });
      index += 1;
      lastTyped = "";
      if (index >= questions.length) finish("answered");
      else show();
    };

    show();
  });
}
