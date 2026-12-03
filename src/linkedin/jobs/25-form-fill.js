/*
 * LinkedIn Jobs auto-apply - part 25: form-fill
 *
 * Filling the form: consent checkboxes, years/number/text fallbacks, select and combobox answers,
 * unlabeled blocks, fillQuestionBlock, validation auto-fix.
 *
 * Plain content script: every part shares one scope and loads in numeric order (see manifest.json).
 * Functions here may call functions from any part; only 29-init.js runs code at load time.
 * Map of all parts and functions: docs/CODE_MAP.md
 */

function isFollowCompanyCheckbox(input) {
  if (!input) return false;
  const id = normalizeLabel(input.id || "");
  const name = normalizeLabel(input.getAttribute("name") || "");
  const aria = normalizeLabel(input.getAttribute("aria-label") || "");
  if (id.includes("follow-company") || name.includes("follow-company") || aria.includes("follow company")) return true;
  const label = input.closest("label") || (input.id ? document.querySelector(`label[for='${CSS.escape(input.id)}']`) : null);
  const txt = normalizeLabel(label?.textContent || "");
  return txt.includes("follow") && txt.includes("company");
}

function getCheckboxLabel(input, root) {
  if (!input) return "";
  const inline = input.closest("label");
  if (inline) return cleanQuestionLabel(inline.textContent || "");
  if (input.id) {
    const byFor = root?.querySelector(`label[for='${CSS.escape(input.id)}']`) || document.querySelector(`label[for='${CSS.escape(input.id)}']`);
    if (byFor) return cleanQuestionLabel(byFor.textContent || "");
  }
  const container = input.closest("div, li, fieldset, section");
  return cleanQuestionLabel(container?.textContent || "");
}

async function applySubmitConsentCheckboxes(modal, settings) {
  const checkboxes = Array.from(modal.querySelectorAll("input[type='checkbox']"));
  if (!checkboxes.length) return false;
  let changed = false;
  for (const checkbox of checkboxes) {
    if (isFollowCompanyCheckbox(checkbox)) continue;
    const checked = checkbox.checked || checkbox.getAttribute("aria-checked") === "true";
    if (checked) continue;
    const label = normalizeLabel(getCheckboxLabel(checkbox, modal));
    const isRequired =
      checkbox.required ||
      checkbox.getAttribute("aria-required") === "true" ||
      label.includes("required") ||
      label.includes("i agree") ||
      label.includes("i acknowledge") ||
      label.includes("terms") ||
      label.includes("privacy") ||
      label.includes("employment rights") ||
      label.includes("notice") ||
      label.includes("consent") ||
      label.includes("confirm") ||
      label.includes("certify");
    if (!isRequired) continue;
    const clickable =
      (checkbox.id ? (modal.querySelector(`label[for='${CSS.escape(checkbox.id)}']`) || document.querySelector(`label[for='${CSS.escape(checkbox.id)}']`)) : null) ||
      checkbox.closest("label") ||
      checkbox;
    const clicked = await resilientClick(clickable, "Consent checkbox");
    await sleep(150);
    if (!checkbox.checked && checkbox.getAttribute("aria-checked") !== "true") {
      const setter = Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, "checked")?.set;
      if (setter) setter.call(checkbox, true);
      else checkbox.checked = true;
      checkbox.dispatchEvent(new Event("input", { bubbles: true, composed: true }));
      checkbox.dispatchEvent(new Event("change", { bubbles: true }));
    }
    changed = true;
    await logLine(`Checked submit consent field: ${label.slice(0, 80) || "required consent"}`);
  }
  return changed;
}

function isCustomEntitySelectionBlock(block) {
  return Boolean(
    getBySelectorList(
      [
        "[data-test-text-entity-list-form-component]",
        "[data-test-form-builder-dropdown-form-component]",
        "[data-test-dropdown-select]",
        "[data-test-form-component='dropdown']",
        ".artdeco-dropdown",
        ".artdeco-dropdown__trigger",
        "[role='combobox']",
        "input[role='combobox']",
        "button[aria-haspopup='listbox']",
        "button[aria-haspopup='true']",
        ".fb-dropdown",
        "[aria-autocomplete='list']"
      ],
      block
    )
  );
}

function matchesCandidateSkill(text, settings) {
  if (!text) return false;
  const tNorm = normalizeLabel(text);
  const tCompact = String(text || "").toLowerCase().replace(/[^a-z0-9]/g, "");
  const candidateSkills = Array.isArray(settings?.skills) && settings.skills.length
    ? settings.skills
    : [
        "react", "react.js", "next.js", "node.js", "javascript", "typescript",
        "python", "postgresql", "mongodb", "redux", "express", "tailwind", "graphql", "rest"
      ];
  return candidateSkills.some((s) => {
    const sNorm = normalizeLabel(String(s));
    const sCompact = String(s || "").toLowerCase().replace(/[^a-z0-9]/g, "");
    if (!sCompact) return false;
    return (
      tNorm.includes(sNorm) ||
      sNorm.includes(tNorm) ||
      tCompact.includes(sCompact) ||
      sCompact.includes(tCompact)
    );
  });
}

function getYearsFallback(settings) {
  const configured = String(settings.yearsOfExperienceAnswer || "").trim();
  if (configured) return configured;
  const fromExperience = Number(settings.currentExperience);
  if (Number.isFinite(fromExperience) && fromExperience >= 0) return String(fromExperience);
  return "1";
}

/**
 * Which of the numbered choices to give: the user's own saved answer or preferences (work mode), else the
 * AI's pick from the choices, else the first one.
 */
async function pickEnumeratedOption(label, choices, settings) {
  const options = choices.map((c) => ({ text: c.text, value: c.n }));
  const saved = settings?.screeningAnswers ? resolveManualAnswer(settings.screeningAnswers, questionKeyFromLabel(label), label) : "";
  const prefs = [saved, ...(Array.isArray(settings?.onSite) ? settings.onSite : [])].filter(Boolean);
  for (const pref of prefs) {
    const byNumber = choices.find((c) => c.n === String(pref).trim());
    if (byNumber) return byNumber;
    const best = selectBestOption(options, String(pref));
    if (best) return choices.find((c) => c.n === best.value) || null;
  }
  const ai = await requestAiAnswer(label, "select", options.map((o) => o.text)).catch(() => "");
  const fromAi = ai ? selectBestOption(options, ai) : null;
  if (fromAi) return choices.find((c) => c.n === fromAi.value) || choices[0];
  return choices[0];
}

function isYearsExperienceQuestion(label) {
  const l = normalizeLabel(label);
  return l.includes("year") && l.includes("experience");
}

function getStructuredTextFallback(label, settings) {
  const l = normalizeLabel(label);
  if (!l) return "";

  // Online Profiles & URLs
  if (l.includes("github") || l.includes("git repo") || l.includes("repository link")) {
    return String(settings.githubUrl || "").trim();
  }
  if (l.includes("portfolio") || l.includes("personal website") || l.includes("website url") || l.includes("showcase") || l.includes("portfolio link")) {
    return String(settings.websiteUrl || "").trim();
  }
  if (l.includes("linkedin") && (l.includes("url") || l.includes("link") || l.includes("profile"))) {
    return String(settings.linkedinUrl || "").trim();
  }

  // Job Title / Designation
  if (l.includes("job title") || l.includes("current role") || l.includes("designation") || l.includes("present title")) {
    return String(settings.currentJobTitle || "Full Stack Developer").trim();
  }

  // Postal Code / State / Location
  if (l.includes("zip") || l.includes("postal") || l.includes("pincode") || l.includes("pin code")) {
    return String(settings.postalCode || "").trim();
  }
  if (l.includes("state") || l.includes("province") || l.includes("region")) {
    return String(settings.stateRegion || "Maharashtra").trim();
  }
  if (l.includes("preferred") && (l.includes("city") || l.includes("location") || l.includes("cities"))) {
    return typeof getPreferredLocationsAnswer === "function" ? getPreferredLocationsAnswer(settings) : "Pune, Mumbai, Hyderabad, Bengaluru, Remote";
  }
  if (l.includes("city") || l.includes("current location")) {
    return normalizeCityAnswer(settings.currentCity, currentJobContext?.workLocation) || settings.currentCity || "Pune";
  }

  // Gender / DOB / age
  if (l.includes("gender") || l.includes("sex")) {
    return String(settings.gender || "Male").trim();
  }
  if (/\b(date of birth|dob|birth date)\b/.test(l)) {
    const dob = String(settings.dateOfBirth || "").trim();
    if (/^\d{4}-\d{2}-\d{2}$/.test(dob)) {
      const [y, m, d] = dob.split("-");
      return `${d}/${m}/${y}`;
    }
    return dob;
  }

  if (
    l.includes("current company") ||
    l.includes("current employer") ||
    l.includes("employer name") ||
    l.includes("company name")
  ) {
    return String(settings.recentEmployer || "").trim();
  }

  if (
    l.includes("employee referral") ||
    l.includes("provide their name") ||
    l.includes("if so, who")
  ) {
    return "N/A";
  }

  if (
    l.includes("how did you hear") ||
    l.includes("how did you find") ||
    (l.includes("hear") && (l.includes("position") || l.includes("role") || l.includes("job")))
  ) {
    return "LinkedIn";
  }

  if (l.includes("desired compensation") || l.includes("desired salary") || l.includes("desired pay") || l.includes("expected ctc") || l.includes("current ctc")) {
    return getSalaryAnswer(l, settings) || "Negotiable";
  }

  if (
    (l.includes("earliest") && l.includes("start")) ||
    l.includes("available to start") ||
    l.includes("start working")
  ) {
    const noticeDays = settings.noticePeriodDays === 0 || settings.noticePeriodDays === "0"
      ? "0"
      : normalizeNumberString(settings.noticePeriodDays) || "0";
    const n = Number(noticeDays);
    if (Number.isFinite(n) && n <= 7) return "Immediately";
    return `${noticeDays} days`;
  }

  if (
    l.includes("description") ||
    l.includes("describe") ||
    l.includes("summary") ||
    l.includes("about yourself") ||
    l.includes("bio")
  ) {
    return String(
      settings.linkedinSummary ||
        settings.professionalSummary ||
        settings.coverLetter ||
        settings.screeningAnswers?.["description"] ||
        ""
    ).trim();
  }

  return "";
}

function shouldUseNumericFallbackForTextInput(label, textInput) {
  const inputType = normalizeLabel(textInput?.getAttribute?.("type") || "");
  const l = normalizeLabel(label);
  // Identity-style numbers are never "years" or counts: leave them empty rather than type a guess
  // (a blank phone field once received the default "1").
  if (/\b(phone|mobile|tel|telephone|contact number|zip|postal|pin ?code)\b/.test(l)) return false;
  if (inputType === "tel") return false;
  if (inputType === "number") return true;
  return (
    l.includes("year") ||
    l.includes("how many") ||
    l.includes("number of") ||
    l.includes("gpa") ||
    l.includes("score")
  );
}

function getSelectRuleAnswer(label, settings, optionsForMatch, currentOptionText = "") {
  const l = normalizeLabel(label);
  const yearsNum =
    parseFloat(String(settings.yearsOfExperienceAnswer || "").replace(/[^0-9.]/g, "")) ||
    (Number(settings.currentExperience) >= 0 ? Number(settings.currentExperience) : 3.8);
  const years = String(yearsNum);

  if (l.includes("email") && !isMarketingConsentQuestion(l)) {
    return optionsForMatch.find((o) => String(o.text || "").includes("@"))?.text || settings.contactEmail || "";
  }
  if (l.includes("phone country code") || l.includes("country code") || l.includes("dial code")) {
    const code = String(settings.phoneCountryCode || "91").replace(/\D/g, "");
    const matchingCode = optionsForMatch.find((o) => {
      const t = String(o.text || "");
      return t.includes(`+${code}`) || t.includes(`(${code})`) || t.includes("India");
    });
    if (matchingCode) return matchingCode.text;
    return code;
  }
  if (l.includes("phone") || l.includes("mobile")) {
    if (!isPlaceholderOptionText(currentOptionText || "")) return currentOptionText;
    return settings.phoneNumber || "";
  }
  if ((l.includes("visa") && l.includes("sponsor")) || l.includes("require sponsorship") || l.includes("need sponsorship")) {
    return String(settings.requireVisa || settings.requiresSponsorship || "No").trim() || "No";
  }
  if (l.includes("citizenship") || (l.includes("citizen") && !l.includes("application"))) {
    if (/\b(united states|u\.?s\.?a?|american)\b/.test(l)) return String(settings.usCitizenship || "No").trim() || "No";
    if (/\b(india|indian)\b/.test(l)) return "Yes";
    return String(settings.nationality || "Indian").trim() || "Indian";
  }
  if (
    l.includes("employment eligibility") ||
    l.includes("work authorization") ||
    (l.includes("authorized") && l.includes("work")) ||
    l.includes("legally authorized") ||
    l.includes("eligible to work") ||
    l.includes("right to work")
  ) {
    const auth = typeof getWorkAuthorizationAnswer === "function" ? getWorkAuthorizationAnswer(l, settings) : "Yes";
    const best = selectBestOption(optionsForMatch, auth);
    return best?.text || auth;
  }

  // Foreign / Unmatched skill check: candidate strictly does not work with these stacks
  const unmatched = typeof findUnmatchedSkillInQuestion === "function" ? findUnmatchedSkillInQuestion(label, settings) : null;
  if (
    unmatched ||
    (/\b(php|laravel|wordpress|java\b|spring|c#|\.net|dotnet|c\+\+|ruby|rails|salesforce|sap|swift|kotlin|flutter|golang|rust)\b/i.test(l) &&
      !/\b(javascript|react\s*native)\b/i.test(l))
  ) {
    if (l.includes("experience") || l.includes("year") || l.includes("how many") || l.includes("count")) {
      const zeroOpt = optionsForMatch.find((o) => {
        const t = normalizeLabel(o.text || "");
        return t === "0" || t.startsWith("0 ") || t.includes("none") || t.includes("no experience");
      });
      if (zeroOpt) return zeroOpt.text;
      return "0";
    }
    const noOpt = optionsForMatch.find((o) => {
      const t = normalizeLabel(o.text || "");
      return t === "no" || t.startsWith("no ") || t.includes("none");
    });
    if (noOpt) return noOpt.text;
    return "No";
  }

  // Experience with skill or overall experience
  if (l.includes("experience") || l.includes("how many years") || l.includes("years of work")) {
    const matched = optionsForMatch.find((o) => {
      const t = normalizeLabel(o.text || "");
      if (t === years || t.startsWith(years + " ") || t.includes(" " + years + " ") || t.includes(years + "+")) return true;
      const n = Number(years);
      if (t.includes("3+") && n >= 3 && n < 5) return true;
      if (t.includes("4+") && n >= 4) return true;
      const range = t.match(/(\d+(?:\.\d+)?)\s*[-to–]\s*(\d+(?:\.\d+)?)/);
      if (range && n >= Number(range[1]) && n <= Number(range[2])) return true;
      return false;
    });
    if (matched) return matched.text;
    return years;
  }

  // Education level — match the candidate's actual degree, not the first "bachelor/graduate" option
  if (l.includes("education") || l.includes("degree") || l.includes("qualification") || l.includes("highest level of education")) {
    const edu = String(settings.educationLevel || "Bachelor's Degree").trim();
    const best = selectBestOption(optionsForMatch, edu);
    if (best) return best.text;
    const eduNorm = normalizeLabel(edu);
    const matched = optionsForMatch.find((o) => {
      const t = normalizeLabel(o.text || "");
      if (eduNorm.includes("bachelor") || eduNorm.includes("b.com") || eduNorm.includes("undergrad")) {
        return t.includes("bachelor") || t.includes("undergraduate") || t.includes("bachelors") || t.includes("b.com") || t.includes("graduate");
      }
      if (eduNorm.includes("master")) return t.includes("master") || t.includes("postgraduate") || t.includes("pg");
      if (eduNorm.includes("diploma")) return t.includes("diploma") || t.includes("post graduate") || t.includes("pg");
      return false;
    });
    if (matched) return matched.text;
    return edu;
  }

  // Language & English
  if (l.includes("english") || l.includes("language") || l.includes("proficiency") || l.includes("fluent")) {
    const prof = String(settings.englishProficiency || "Professional").trim();
    const best = selectBestOption(optionsForMatch, prof);
    if (best) return best.text;
    const matched = optionsForMatch.find((o) => {
      const t = normalizeLabel(o.text || "");
      return t.includes("professional") || t.includes("fluent") || t.includes("native") || t.includes("advanced");
    });
    if (matched) return matched.text;
    return prof;
  }

  // Commute, Relocation & Work Mode
  if (l.includes("relocate") || l.includes("relocation") || l.includes("move")) {
    return String(settings.openToRelocation || settings.screeningAnswers?.comfortable_relocation || "Yes").trim() || "Yes";
  }
  if (l.includes("commute") || l.includes("travel") || l.includes("on-site") || l.includes("onsite") || l.includes("hybrid") || l.includes("in-person")) {
    return "Yes";
  }
  if (l.includes("notice") || l.includes("start date") || l.includes("available immediately") || l.includes("immediate")) {
    const noticeDays = String(settings.noticePeriodDays ?? "0");
    if (noticeDays === "0" || Number(noticeDays) <= 7) {
      const imm = optionsForMatch.find((o) => /immediate|0\s*[-–]?\s*15|serving|available/i.test(o.text || ""));
      return imm?.text || "Immediately";
    }
    return `${noticeDays} days`;
  }
  if (/\bserving notice\b/.test(l)) {
    return String(settings.servingNoticePeriod || (String(settings.noticePeriodDays) === "0" ? "No" : "Yes")).trim();
  }

  // Background check & licenses
  if (l.includes("background check") || l.includes("drug test") || l.includes("driver") || l.includes("license")) return "Yes";

  if (l.includes("protected") && l.includes("veteran")) return String(settings.veteranStatus || "I am not a protected veteran").trim();
  if (l.includes("veteran")) return String(settings.veteranStatus || "No").trim();
  if (l.includes("disability") || l.includes("handicapped")) return String(settings.disabilityStatus || "No, I don't have a disability").trim();
  if (l.includes("gender") || l.includes("sex")) {
    const target = String(settings.gender || "Male").trim();
    if (optionsForMatch && optionsForMatch.length) {
      const best = selectBestOption(optionsForMatch, target) ||
        optionsForMatch.find((o) => /\b(male|man|he\s*\/\s*him)\b/i.test(o.text));
      if (best) return best.text || best.value;
    }
    return target;
  }
  if (l.includes("ethnicity") || l.includes("race")) return String(settings.ethnicity || "").trim();
  if (isMarketingConsentQuestion(l)) return String(settings.marketingConsent || "Yes").trim();
  if (l.includes("salary") || l.includes("compensation") || l.includes("ctc") || l.includes("pay")) {
    return getSalaryAnswer(l, settings);
  }
  if (l.includes("country")) return String(settings.country || "India").trim();
  if (l.includes("state") || l.includes("province")) return String(settings.stateRegion || "Maharashtra").trim();
  if (l.includes("city")) {
    return normalizeCityAnswer(settings.currentCity, currentJobContext?.workLocation) || settings.currentCity || "Pune";
  }
  if (l.includes("location")) {
    return (
      normalizeCityAnswer(settings.currentCity, currentJobContext?.workLocation) ||
      settings.currentCity ||
      "Pune"
    );
  }

  // Yes / No screening questions — never default Yes for sponsorship / criminal / clearance negatives
  if (/^(are you|do you|have you|can you|will you|would you)\b/i.test(l)) {
    if (/\b(convict|felon|crime|criminal|terminated|fired|sponsor|visa)\b/i.test(l)) return "No";
    if (/\b(us citizen|united states citizen|american citizen)\b/i.test(l)) return String(settings.usCitizenship || "No").trim() || "No";
    return "Yes";
  }

  return "";
}

async function applyComboboxOption(block, label, answer, settings) {
  const trigger = getBySelectorList(
    [
      "button[aria-haspopup='listbox']",
      "button[aria-haspopup='true']",
      "[role='combobox']",
      "input[role='combobox']",
      ".artdeco-dropdown__trigger",
      "[data-test-dropdown-select] button",
      "button[data-test-select-button]",
      ".fb-dropdown__select"
    ],
    block
  );
  if (!trigger) return false;

  const triggerText = String(trigger.textContent || trigger.value || "").trim();
  // A value LinkedIn already rejected ("Please enter a valid answer") is not a finished answer: redo it.
  const holdsRejectedValue = isQuestionBlockInvalid(block, getQuestionBlockValidationMessage(block));
  if (triggerText && !isPlaceholderOptionText(triggerText) && !String(answer || "").trim() && !holdsRejectedValue) {
    return false;
  }
  if (!settings.overwritePreviousAnswers && triggerText && !isPlaceholderOptionText(triggerText) && !holdsRejectedValue) {
    return false;
  }

  await resilientClick(trigger, "Combobox trigger");
  await sleep(350);

  function collectBlockOptions() {
    const listbox = block.querySelector("[role='listbox'], .artdeco-dropdown__content, .artdeco-typeahead__results-list") ||
      trigger.closest("[role='listbox'], .artdeco-dropdown") ||
      trigger.parentElement?.querySelector("[role='listbox'], .artdeco-dropdown__content");
    const scope = listbox || block;
    return Array.from(
      scope.querySelectorAll(
        "[role='option'], li[role='option'], .artdeco-dropdown__item, button.artdeco-dropdown__item, li.artdeco-dropdown__item, .artdeco-typeahead__result, .artdeco-typeahead__result-item, [data-test-dropdown-item], .fb-dropdown__select-option, li[data-test-text-selectable-option]"
      )
    ).filter((el) => {
      if (!(el instanceof HTMLElement)) return false;
      const s = window.getComputedStyle(el);
      return s.display !== "none" && s.visibility !== "hidden";
    });
  }

  function collectAllOptions() {
    const inBlock = collectBlockOptions();
    if (inBlock.length) return inBlock;
    return Array.from(
      document.querySelectorAll(
        "[role='listbox'] [role='option'], [role='option'], .artdeco-dropdown__content--is-open .artdeco-dropdown__item, .artdeco-dropdown__content--is-open [role='option'], .artdeco-dropdown__item, button.artdeco-dropdown__item, .artdeco-typeahead__result, .artdeco-typeahead__result-item, [data-test-dropdown-item], .fb-dropdown__select-option, li[data-test-text-selectable-option]"
      )
    ).filter((el) => {
      if (!(el instanceof HTMLElement)) return false;
      const s = window.getComputedStyle(el);
      return s.display !== "none" && s.visibility !== "hidden";
    });
  }

  let optionEls = collectAllOptions();
  // A search-as-you-type box (like "Location (city)") only lists suggestions after you type into it.
  if (!optionEls.length && trigger.tagName === "INPUT") {
    const typed = String(answer || "").trim() || String(getSelectRuleAnswer(label, settings, [], triggerText) || "").trim();
    if (typed) {
      trigger.focus();
      setNativeValue(trigger, "");
      trigger.dispatchEvent(new Event("input", { bubbles: true, composed: true }));
      setNativeValue(trigger, typed);
      trigger.dispatchEvent(new Event("input", { bubbles: true, composed: true }));
      trigger.dispatchEvent(new KeyboardEvent("keyup", { key: typed.slice(-1), bubbles: true }));
      await sleep(1000);
      optionEls = collectAllOptions();
    }
  }

  const optionsForMatch = optionEls
    .map((el) => ({
      text: String(el.textContent || "").trim(),
      value: String(el.getAttribute("data-value") || el.getAttribute("value") || ""),
      el
    }))
    .filter((o) => Boolean(o.text));
  if (!optionsForMatch.length) return false;

  let resolvedAnswer = String(answer || "").trim();
  if (!resolvedAnswer) {
    resolvedAnswer = getSelectRuleAnswer(label, settings, optionsForMatch, triggerText);
  }
  if (!resolvedAnswer) {
    resolvedAnswer = await requestAiAnswer(label, "select", optionsForMatch.map((o) => o.text), getModalValidationMessage(getActiveModal()));
  }
  const matchedTarget = selectBestOption(optionsForMatch, resolvedAnswer);
  const target = matchedTarget || selectFallbackOption(optionsForMatch, label);
  if (!target?.el) return false;
  if (normalizeLabel(target.text || "") === normalizeLabel(triggerText || "")) return false;

  try {
    target.el.scrollIntoView({ behavior: "smooth", block: "center" });
    await sleep(120);
  } catch {}
  const clickableChild = target.el.querySelector("button, a, span") || target.el;
  clickableChild.focus?.();
  try { clickableChild.click(); } catch {}
  clickableChild.dispatchEvent(new MouseEvent("mousedown", { bubbles: true, cancelable: true, composed: true, view: window }));
  await sleep(60);
  clickableChild.dispatchEvent(new MouseEvent("mouseup", { bubbles: true, cancelable: true, composed: true, view: window }));
  await sleep(60);
  clickableChild.dispatchEvent(new MouseEvent("click", { bubbles: true, cancelable: true, composed: true, view: window }));
  await sleep(350);

  const triggerAfter = getBySelectorList(
    ["button[aria-haspopup='listbox']", "button[aria-haspopup='true']", "[role='combobox']", "input[role='combobox']", ".artdeco-dropdown__trigger"],
    block
  );
  const triggerAfterText = String(triggerAfter?.textContent || triggerAfter?.value || "").trim();
  const selectionConfirmed = normalizeLabel(triggerAfterText || "") === normalizeLabel(target.text || "");

  if (!selectionConfirmed) {
    try {
      const fallbackTarget = triggerAfter || trigger;
      fallbackTarget.focus();
      await sleep(80);
      fallbackTarget.dispatchEvent(new KeyboardEvent("keydown", { key: "ArrowDown", bubbles: true }));
      await sleep(150);
      fallbackTarget.dispatchEvent(new KeyboardEvent("keydown", { key: "Enter", bubbles: true }));
      await sleep(300);
    } catch {}
  }

  const finalTrigger = getBySelectorList(
    ["button[aria-haspopup='listbox']", "button[aria-haspopup='true']", "[role='combobox']", "input[role='combobox']", ".artdeco-dropdown__trigger"],
    block
  );
  const finalText = normalizeLabel(String(finalTrigger?.textContent || finalTrigger?.value || "").trim());
  const listboxStillOpen = block.querySelector("[role='listbox'] [role='option'], .artdeco-dropdown__content--is-open") ||
    document.querySelector("[role='listbox'] [role='option'], .artdeco-dropdown__content--is-open");

  if (!selectionConfirmed && finalText !== normalizeLabel(target.text || "") && listboxStillOpen) {
    await logLine(`Combobox option did not register for: ${label.slice(0, 60)} (dropdown still open)`, "warn");
    return false;
  }

  await logLine(
    matchedTarget
      ? `Selected combobox option for: ${label.slice(0, 60)}`
      : `Selected combobox fallback for: ${label.slice(0, 60)}`
  );
  return true;
}

async function fillUnlabeledQuestionBlock(block, settings) {
  let changed = false;

  const select = block.querySelector("select");
  if (select) {
    const selected = select.options?.[select.selectedIndex];
    if (selected && !isPlaceholderOptionText(selected.textContent || "")) {
      return changed;
    }
    const options = Array.from(select.options || [])
      .map((o) => ({ text: String(o.textContent || "").trim(), value: String(o.value || "") }))
      .filter((o) => Boolean(o.text));
    const target = selectFallbackOption(options);
    if (target && select.value !== target.value) {
      select.value = target.value;
      select.dispatchEvent(new Event("input", { bubbles: true, composed: true }));
      select.dispatchEvent(new Event("change", { bubbles: true }));
      await logLine("Selected fallback option for unlabeled required field");
      changed = true;
    }
  }

  const radios = Array.from(block.querySelectorAll("input[type='radio']"));
  if (!changed && radios.length) {
    const options = radios.map((r) => ({
      text: getRadioOptionText(r, block),
      value: String(r.value || ""),
      input: r,
      clickTarget: getRadioClickTarget(r, block)
    }));
    const resumeTarget = getPreferredResumeOption(options, "resume");
    if (resumeTarget) {
      const validationNorm = normalizeLabel(getModalValidationMessage(getActiveModal()) || "");
      const resumeRequired = validationNorm.includes("resume") && validationNorm.includes("required");
      if (!resumeTarget.input?.checked || resumeRequired) {
        const clicked = await resilientClick(resumeTarget.clickTarget || resumeTarget.input, "Resume radio option");
        if (clicked) {
          await sleep(220);
          await logLine("Selected latest resume option for unlabeled required field");
          changed = true;
        }
      } else {
        return changed;
      }
    } else if (!radios.some((r) => r.checked)) {
      const target = selectFallbackOption(options);
      if (target?.input) {
        const clicked = await resilientClick(target.clickTarget || target.input, "Radio fallback option");
        if (clicked) {
          await logLine("Radio fallback answered for unlabeled required field");
          changed = true;
        }
      }
    }
  }

  const textInput = getBySelectorList(
    ["input[type='text']", "input[type='email']", "input[type='tel']", "input[type='number']"],
    block
  );
  if (!changed && textInput) {
    const prev = String(textInput.value || "").trim();
    if (!prev) {
      const inputType = normalizeLabel(textInput.getAttribute("type") || "");
      const answer = inputType === "number" ? getYearsFallback(settings) : "";
      if (answer && prev !== answer) {
        textInput.focus();
        textInput.value = answer;
        textInput.dispatchEvent(new Event("input", { bubbles: true, composed: true }));
        textInput.dispatchEvent(new Event("change", { bubbles: true }));
        await logLine("Answered unlabeled required field with fallback value");
        changed = true;
      }
    }
  }

  if (!changed) {
    const dateChanged = await selectTodayDateIfPresent(block);
    if (dateChanged) {
      changed = true;
      return changed;
    }
  }

  if (!changed) {
    const comboLabel = getQuestionLabel(block) || "LinkedIn required selection";
    changed = await applyComboboxOption(block, comboLabel, "", { ...settings, overwritePreviousAnswers: true });
  }

  const checkbox = block.querySelector("input[type='checkbox']");
  if (!changed && checkbox && !checkbox.checked) {
    checkbox.click();
    await logLine("Checkbox selected for unlabeled required field");
    changed = true;
  }

  return changed;
}

async function fillQuestionBlock(block, settings) {
  let changed = false;
  const labelRaw = getQuestionLabel(block);
  const label = normalizeLabel(labelRaw);
  if (!label) {
    return fillUnlabeledQuestionBlock(block, settings);
  }

  const unmatched = typeof findUnmatchedSkillInQuestion === "function" ? findUnmatchedSkillInQuestion(labelRaw || label, settings) : null;
  if (unmatched) {
    // Fill 0 / No instead of leaving blank — LinkedIn treats empty required skill fields as errors.
    const q = detectQuestionType(block);
    const zeroOrNo = q.type === "number" || /\b(year|how many|how long|level|count)\b/i.test(label) ? "0" : "No";
    await logLine(`Unmatched skill "${unmatched}" → answering ${zeroOrNo} for: ${String(labelRaw).slice(0, 60)}`, "warn");
    if (["select", "radio", "checkbox", "text", "number", "textarea"].includes(q.type)) {
      const changed = await applyEngineAnswer(block, q, zeroOrNo, settings);
      if (changed) {
        markEngineAnswer(block, q, { value: zeroOrNo, source: "rule" }, readTriedAnswers(block));
        return true;
      }
    }
    return false;
  }
  {
    const telBefore = block.querySelector("input[type='tel']");
    // LinkedIn pre-fills contact info from the previous application, so a wrong number (e.g. a stray
    // "1" saved by an older run) comes back every time, and "leave filled fields alone" would keep it.
    // The phone saved in the settings is the user's own choice: correct a different value.
    const wantedPhone = normalizePhoneForInput(settings.phoneNumber || "");
    const currentPhone = telBefore ? normalizePhoneForInput(telBefore.value) : "";
    if (telBefore && wantedPhone.length >= 7 && currentPhone !== wantedPhone) {
      telBefore.focus();
      setNativeValue(telBefore, wantedPhone);
      telBefore.dispatchEvent(new Event("input", { bubbles: true, composed: true }));
      telBefore.dispatchEvent(new Event("change", { bubbles: true }));
      telBefore.dispatchEvent(new FocusEvent("focusout", { bubbles: true, composed: true }));
      await logLine(`Corrected phone number "${currentPhone || "(empty)"}" -> ${wantedPhone}`);
      return true;
    }
  }
  if (label.includes("date") || label.includes("start date") || label.includes("available start")) {
    const dateChanged = await selectTodayDateIfPresent(block);
    if (dateChanged) return true;
    const dateState = getQuestionBlockState(block);
    if ((dateState.type === "date" || dateState.type === "date-picker") && dateState.answered) {
      return false;
    }
  }
  // A pick-one question written into a text box ("1.Remote 2.Hybrid 3.Onsite"): put the chosen number.
  const choices = labelEnumeratedOptions(labelRaw);
  const choiceBox = choices.length ? block.querySelector("input[type='text'], input[type='number'], input:not([type]), textarea") : null;
  if (choiceBox && !String(choiceBox.value || "").trim()) {
    const pick = await pickEnumeratedOption(labelRaw, choices, settings);
    if (pick) {
      choiceBox.focus();
      setNativeValue(choiceBox, pick.n);
      choiceBox.dispatchEvent(new Event("input", { bubbles: true, composed: true }));
      choiceBox.dispatchEvent(new Event("change", { bubbles: true }));
      choiceBox.dispatchEvent(new FocusEvent("focusout", { bubbles: true, composed: true }));
      await logLine(`Answered "${String(labelRaw).slice(0, 50)}" -> ${pick.n} (${pick.text})`);
      return true;
    }
  }
  // Already answered with one of the choices: the other rules must not overwrite it ("Yes", "30"...).
  if (choiceBox && choices.some((c) => c.n === String(choiceBox.value || "").trim() || normalizeLabel(c.text) === normalizeLabel(choiceBox.value || ""))) {
    return false;
  }
  // Answer engine first (24a-answer-engine.js): typed answers from the local answer bank, dashboard
  // answers, similar questions and profile rules. Only when nothing local fits does the flow below
  // run (AI, then structured fallbacks); the dashboard is asked later by processEasyApplyModal.
  const engine = await fillFromAnswerEngine(block, settings);
  if (engine.handled) return engine.changed;
  let answer = answerCommonQuestion(label, settings);

  const modal = getActiveModal();
  const validationMessage = getModalValidationMessage(modal);
  const aiQuestionLabel = labelRaw || label;

  if (answer && (label.includes("location") || label.includes("city") || label.includes("address"))) {
    await debugLog(settings, "Resolved location answer", {
      questionLabel: aiQuestionLabel,
      settingsCurrentCity: String(settings?.currentCity || ""),
      jobWorkLocation: String(currentJobContext?.workLocation || ""),
      normalizedFromSettingsOrJob: normalizeCityAnswer(settings?.currentCity, currentJobContext?.workLocation),
      finalAnswer: String(answer || "")
    });
  }

  const textInput = getBySelectorList(
    ["input[type='text']", "input[type='email']", "input[type='tel']", "input[type='number']", "textarea"],
    block
  );
  const isEntityListBlock = isCustomEntitySelectionBlock(block);
  if (textInput && isEntityListBlock) {
    const handledByCombobox = await applyComboboxOption(block, aiQuestionLabel, answer, settings);
    if (handledByCombobox) return true;
  }
  // Phone number handling: candidate's saved phone from settings
  const isPhoneField =
    Boolean(textInput) &&
    (normalizeLabel(textInput.getAttribute("type") || "") === "tel" || /\b(phone|mobile|telephone|contact number|cell)\b/.test(label));
  if (isPhoneField && !answer) {
    answer = normalizePhoneForInput(settings.phoneNumber || "");
  }
  if (textInput && !answer) {
    answer = await requestAiAnswer(aiQuestionLabel, textInput.tagName.toLowerCase() === "textarea" ? "textarea" : "text", [], validationMessage);
  }
  if (textInput && !answer && textInput.tagName.toLowerCase() === "textarea") {
    answer = String(settings.coverLetter || "").trim();
  }
  if (textInput && !answer && textInput.tagName.toLowerCase() !== "textarea") {
    answer = getStructuredTextFallback(label, settings);
  }
  if (
    textInput &&
    !answer &&
    textInput.tagName.toLowerCase() !== "textarea" &&
    shouldUseNumericFallbackForTextInput(label, textInput)
  ) {
    const yearsFallback = getYearsFallback(settings);
    if (isYearsExperienceQuestion(label) && yearsFallback === "1") {
      const configured = String(settings?.yearsOfExperienceAnswer || "").trim();
      const fromExperience = Number(settings?.currentExperience);
      const isConfigured = Boolean(configured) || (Number.isFinite(fromExperience) && fromExperience >= 0);
      if (!isConfigured && !warnedDefaultYearsFallback) {
        warnedDefaultYearsFallback = true;
        await logLine("Years of experience not configured in extension settings. Defaulting to 1 year.", "warn");
      }
    }
    answer = yearsFallback;
  }
  if (textInput && answer) {
    const prev = String(textInput.value || "").trim();
    if (prev && !settings.overwritePreviousAnswers) return false;
    if (prev === String(answer).trim()) return false;
    textInput.focus();
    textInput.value = answer;
    textInput.dispatchEvent(new Event("input", { bubbles: true, composed: true }));
    textInput.dispatchEvent(new Event("change", { bubbles: true }));
    const normalizedAnswer = normalizeLabel(answer);
    const shouldTryAutocomplete =
      isEntityListBlock ||
      label.includes("city") ||
      label.includes("location") ||
      label.includes("address") ||
      (isMarketingConsentQuestion(label) && (normalizedAnswer === "yes" || normalizedAnswer === "no"));
    if (shouldTryAutocomplete) {
      textInput.dispatchEvent(new KeyboardEvent("keydown", { key: "ArrowDown", bubbles: true }));
      textInput.dispatchEvent(new KeyboardEvent("keydown", { key: "Enter", bubbles: true }));
    }
    if (textInput.dataset.cpLastAutoValue !== String(answer).trim()) {
      await logLine(`Answered: ${label.slice(0, 60)} -> ${answer}`);
      textInput.dataset.cpLastAutoValue = String(answer).trim();
    }
    changed = true;
    return changed;
  }

  const select = block.querySelector("select");
  if (select) {
    const options = Array.from(select.options || []);
    const optionsForMatch = options
      .map((o, idx) => ({ text: String(o.textContent || "").trim(), value: String(o.value || ""), index: idx }))
      .filter((o) => Boolean(o.text));
    const current = options.find((o) => o.value === select.value);
    if (current && !isPlaceholderOptionText(current.textContent || "") && !settings.overwritePreviousAnswers) return false;

    if (!answer) {
      answer = getSelectRuleAnswer(label, settings, optionsForMatch, String(current?.textContent || ""));
    }

    if (!answer) {
      answer = await requestAiAnswer(aiQuestionLabel, "select", optionsForMatch.map((o) => o.text), validationMessage);
    }

    const matchedTarget = selectBestOption(optionsForMatch, answer);
    const target = matchedTarget || selectFallbackOption(optionsForMatch, label);
    if (target) {
      if (select.value === target.value && !isPlaceholderOptionText(String(current?.textContent || ""))) return false;
      setNativeValue(select, target.value);
      select.selectedIndex = target.index !== undefined ? target.index : options.findIndex((o) => o.value === target.value);
      select.dispatchEvent(new Event("input", { bubbles: true, composed: true }));
      select.dispatchEvent(new Event("change", { bubbles: true }));
      select.dispatchEvent(new Event("blur", { bubbles: true }));
      const marker = `${label}::${target.value}`;
      if (select.dataset.cpLastAutoValue !== marker) {
        await logLine(
          matchedTarget
            ? `Selected option for: ${label.slice(0, 60)} -> ${target.text}`
            : `Selected fallback option for: ${label.slice(0, 60)} -> ${target.text}`
        );
        select.dataset.cpLastAutoValue = marker;
      }
      changed = true;
      return changed;
    }
  }

  const radios = Array.from(block.querySelectorAll("input[type='radio']"));
  if (radios.length) {
    const options = radios.map((r) => ({
      text: getRadioOptionText(r, block),
      value: String(r.value || ""),
      input: r,
      clickTarget: getRadioClickTarget(r, block)
    }));
    const validationNorm = normalizeLabel(validationMessage || "");
    const resumeTarget = getPreferredResumeOption(options, aiQuestionLabel);
    if (resumeTarget) {
      const resumeRequired = validationNorm.includes("resume") && validationNorm.includes("required");
      const alreadySelectedResume = Boolean(resumeTarget.input?.checked);
      if (!alreadySelectedResume || settings.overwritePreviousAnswers || resumeRequired) {
        const clicked = await resilientClick(resumeTarget.clickTarget || resumeTarget.input, "Resume option");
        if (clicked) {
          await sleep(220);
          const marker = getResumeOptionIdentity(resumeTarget.text || resumeTarget.value || "resume");
          if (block.dataset.cpLastResumeChoice !== marker) {
            await logLine(`Selected resume option: ${cleanQuestionLabel(resumeTarget.text || "").slice(0, 80)}`);
            block.dataset.cpLastResumeChoice = marker;
          }
          changed = true;
          return changed;
        }
      }
      if (alreadySelectedResume && !settings.overwritePreviousAnswers && !resumeRequired) {
        return false;
      }
    }

    const alreadySelected = radios.some((r) => r.checked);
    if (alreadySelected && !settings.overwritePreviousAnswers) return false;
    if (!answer) {
      answer = await requestAiAnswer(aiQuestionLabel, "radio", options.map((o) => o.text), validationMessage);
    }
    const matchedTarget = selectBestOption(options, answer);
    const target = matchedTarget || selectFallbackOption(options, aiQuestionLabel);
    if (target) {
      if (target.input?.checked) {
        return false;
      }
      const clicked = await resilientClick(target.clickTarget || target.input, "Radio option");
      if (!clicked) return false;
      const marker = normalizeLabel(target.value || target.text || "selected");
      if (block.dataset.cpLastRadioValue !== marker) {
        await logLine(
          matchedTarget
            ? `Radio answered for: ${label.slice(0, 60)}`
            : `Radio fallback answered for: ${label.slice(0, 60)}`
        );
        block.dataset.cpLastRadioValue = marker;
      }
      changed = true;
      return changed;
    }
  }

  if (isEntityListBlock || block.querySelector("[role='combobox'], button[aria-haspopup='listbox'], .artdeco-dropdown__trigger")) {
    const handledByCombobox = await applyComboboxOption(block, aiQuestionLabel, answer, settings);
    if (handledByCombobox) return true;
  }

  const checkboxes = Array.from(block.querySelectorAll("input[type='checkbox']"));
  if (checkboxes.length) {
    let anyChecked = false;
    for (const cb of checkboxes) {
      const cbLabelEl =
        (cb.id ? block.querySelector(`label[for="${CSS.escape ? CSS.escape(cb.id) : cb.id}"]`) : null) ||
        cb.closest("label") ||
        cb.parentElement?.querySelector("label");
      const cbText = normalizeLabel((cbLabelEl?.textContent || cb.value || cb.getAttribute("aria-label") || "").trim());

      const isConsentOrAffirmative =
        isMarketingConsentQuestion(label) ||
        isAffirmativeChoiceText(cbText) ||
        /\b(agree|consent|certif|confirm|authoriz|eligible|understand|acknowledge|terms|privacy|policy|yes)\b/.test(label) ||
        /\b(agree|consent|certif|confirm|authoriz|eligible|understand|acknowledge|terms|privacy|policy|yes)\b/.test(cbText);

      // Check against candidate skills (React, Node, etc.)
      const isSkillMatch = matchesCandidateSkill(cbText, settings);

      const isNegative = /\b(criminal|felony|convict|violation)\b/.test(label) || /\b(criminal|felony|convict|violation)\b/.test(cbText);
      const isSponsorship = /\b(sponsorship|require.*visa|need.*visa)\b/.test(label) || /\b(sponsorship|require.*visa|need.*visa)\b/.test(cbText);
      const candidateNeedsSponsorship = Boolean(settings?.requiresSponsorship || settings?.visaNeeded);

      if (isNegative) continue;
      if (isSponsorship && !candidateNeedsSponsorship) continue;

      const shouldCheck =
        cb.required ||
        cb.getAttribute("aria-required") === "true" ||
        isRequiredQuestionBlock(block, label) ||
        isConsentOrAffirmative ||
        isSkillMatch ||
        checkboxes.length === 1;

      if (shouldCheck && !cb.checked) {
        const clickTarget = cbLabelEl || cb.closest(".artdeco-checkbox") || cb;
        await resilientClick(clickTarget, "Checkbox option");
        await sleep(100);

        if (!cb.checked) {
          const setter = Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, "checked")?.set;
          if (setter) setter.call(cb, true);
          else cb.checked = true;
          cb.dispatchEvent(new Event("input", { bubbles: true, composed: true }));
          cb.dispatchEvent(new Event("change", { bubbles: true }));
        }
        anyChecked = true;
        await logLine(`Checkbox selected for: ${label.slice(0, 50)} [${cbText.slice(0, 30)}]`);
      }
    }
    if (anyChecked) {
      changed = true;
      return changed;
    }
  }
  return changed;
}

function collectValidationSignals(modal) {
  const text = normalizeLabel(modal?.textContent || "");
  const inline = getModalValidationMessage(modal);
  return {
    full: text,
    inline
  };
}

async function attemptValidationAutoFix(modal, settings) {
  const { full, inline } = collectValidationSignals(modal);
  let changed = false;

  const hasPhoneValidation =
    inline.includes("valid phone") ||
    full.includes("valid phone") ||
    full.includes("enter a valid phone number");
  if (hasPhoneValidation) {
    const phoneValue = normalizePhoneForInput(settings.phoneNumber || "");
    const telInput = getBySelectorList(["input[type='tel']", "input[aria-label*='phone']", "input[name*='phone']"], modal);
    if (telInput && phoneValue) {
      telInput.focus();
      telInput.value = phoneValue;
      telInput.dispatchEvent(new Event("input", { bubbles: true, composed: true }));
      telInput.dispatchEvent(new Event("change", { bubbles: true }));
      changed = true;
      await debugLog(settings, "Auto-fixed phone validation", { phoneLength: phoneValue.length });
    }
  }

  const hasEmailValidation = inline.includes("valid email") || full.includes("enter a valid email");
  if (hasEmailValidation) {
    const email = String(settings.contactEmail || "").trim();
    const emailInput = getBySelectorList(["input[type='email']", "input[aria-label*='email']", "input[name*='email']"], modal);
    if (emailInput && email) {
      emailInput.focus();
      emailInput.value = email;
      emailInput.dispatchEvent(new Event("input", { bubbles: true, composed: true }));
      emailInput.dispatchEvent(new Event("change", { bubbles: true }));
      changed = true;
      await debugLog(settings, "Auto-fixed email validation");
    }
  }

  const hasResumeValidation =
    inline.includes("resume is required") ||
    full.includes("resume is required") ||
    (inline.includes("resume") && inline.includes("required"));
  if (hasResumeValidation) {
    const blocks = collectQuestionBlocks(modal);
    for (const block of blocks) {
      const radios = Array.from(block.querySelectorAll("input[type='radio']"));
      if (!radios.length) continue;
      const options = radios.map((r) => ({
        text: getRadioOptionText(r, block),
        value: String(r.value || ""),
        input: r,
        clickTarget: getRadioClickTarget(r, block)
      }));
      const resumeTarget = getPreferredResumeOption(options, getQuestionLabel(block) || "resume");
      if (!resumeTarget) continue;
      const clicked = await resilientClick(resumeTarget.clickTarget || resumeTarget.input, "Resume option auto-fix");
      if (!clicked) continue;
      await sleep(220);
      changed = true;
      await debugLog(settings, "Auto-fixed resume validation", {
        option: truncateDebugText(resumeTarget.text || resumeTarget.value || "")
      });
      break;
    }
  }

  return changed;
}

async function forceAnswerModalQuestions(modal, settings) {
  if (!modal) return false;
  let changed = false;
  const aggressiveSettings = { ...settings, overwritePreviousAnswers: true };
  const blocks = collectQuestionBlocks(modal);
  for (const block of blocks) {
    const didChange = await fillQuestionBlock(block, aggressiveSettings);
    if (didChange) changed = true;
  }
  const selectedToday = await selectTodayDateIfPresent(modal);
  if (selectedToday) changed = true;
  return changed;
}
