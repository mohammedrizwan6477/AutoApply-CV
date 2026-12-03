// ─────────────────────────────────────────────────────────────────────────────
// AutoApply CV — External Company Portal & ATS Auto-Fill Content Script
// Injected into external career portals, ATS systems (Greenhouse, Lever, Workday,
// Ashby, SmartRecruiters, BambooHR, etc.) and company website job openings.
// ─────────────────────────────────────────────────────────────────────────────

(function () {
  'use strict';

  if (window.__cpPortalAutofillInjected) return;
  window.__cpPortalAutofillInjected = true;

  const host = location.hostname.toLowerCase();

  // Primary job portals must NEVER be treated as external ATS application forms
  const KNOWN_PLATFORMS = [
    "foundit.", "linkedin.", "naukri.", "indeed.", "wellfound.", "hirist.",
    "iimjobs.", "instahyre.", "glassdoor.", "cutshort.", "internshala.",
    "dice.com", "ziprecruiter.", "upwork.com", "google.", "whatsapp."
  ];
  if (KNOWN_PLATFORMS.some((domain) => host.includes(domain))) {
    return;
  }

  const url = location.href.toLowerCase();
  const path = location.pathname.toLowerCase();

  // Known ATS domains and job opening URL signatures
  const ATS_SIGNATURES = [
    "greenhouse.io", "lever.co", "myworkdayjobs.com", "ashbyhq.com",
    "smartrecruiters.com", "bamboohr.com", "jobvite.com", "icims.com",
    "recruitee.com", "workable.com", "taleo.net", "brassring.com",
    "successfactors.com", "rippling-ats.com", "applytojob.com", "jazz.co",
    "breezy.hr", "freshteam.com", "pinpointhq.com"
  ];

  function isJobApplicationPage() {
    if (ATS_SIGNATURES.some((sig) => host.includes(sig))) return true;
    if (/(apply|career|careers|job|jobs|position|openings|applicant|vacancy)/i.test(path)) return true;

    // Check DOM for job application forms or file upload fields
    const hasForm = Boolean(
      document.querySelector(
        'form[action*="apply" i], form[id*="apply" i], form[class*="apply" i], input[type="file"][accept*="pdf"], [data-testid*="application"], .application-form, #application_form, #application-form'
      )
    );
    return hasForm;
  }

  if (!isJobApplicationPage()) {
    return;
  }

  let filledFieldsCount = 0;
  let cachedSettings = null;
  /** AI suggestions for open-ended fields — user applies manually (company-site hold flow). */
  const pendingAiSuggestions = [];

  function sleep(ms) {
    return new Promise((res) => setTimeout(res, ms));
  }

  function setValue(el, val) {
    if (!el || val === undefined || val === null) return false;
    const strVal = String(val).trim();
    if (!strVal) return false;

    el.focus();
    try {
      const proto = el instanceof HTMLTextAreaElement ? HTMLTextAreaElement.prototype : HTMLInputElement.prototype;
      const setter = Object.getOwnPropertyDescriptor(proto, "value")?.set;
      if (setter) {
        setter.call(el, strVal);
      } else {
        el.value = strVal;
      }
    } catch {
      el.value = strVal;
    }

    el.dispatchEvent(new Event("input", { bubbles: true }));
    el.dispatchEvent(new Event("change", { bubbles: true }));
    el.dispatchEvent(new Event("blur", { bubbles: true }));
    return true;
  }

  function selectOption(selectEl, targetValue) {
    if (!selectEl || !selectEl.options) return false;
    const target = String(targetValue).toLowerCase().trim();
    for (const opt of selectEl.options) {
      const optVal = opt.value.toLowerCase().trim();
      const optText = opt.textContent.toLowerCase().trim();
      if (optVal === target || optText === target || optText.includes(target) || (target && optVal.includes(target))) {
        selectEl.value = opt.value;
        selectEl.dispatchEvent(new Event("change", { bubbles: true }));
        return true;
      }
    }
    return false;
  }

  function getFieldLabel(input) {
    if (!input) return "";
    let label = input.getAttribute("aria-label") || input.getAttribute("placeholder") || input.getAttribute("name") || input.id || "";
    // Check associated <label>
    if (input.id) {
      const lblEl = document.querySelector(`label[for="${input.id}"]`);
      if (lblEl) label += " " + (lblEl.innerText || "");
    }
    const parentLbl = input.closest("label");
    if (parentLbl) label += " " + (parentLbl.innerText || "");
    // Check preceding text or field container
    const container = input.closest(".field, .form-group, .form-field, [class*='field'], [class*='form-group'], tr, div");
    if (container) {
      const titleEl = container.querySelector("label, .label, [class*='label'], [class*='title'], h4, h5, span");
      if (titleEl && titleEl !== input) label += " " + (titleEl.innerText || "");
    }
    return label.toLowerCase().trim();
  }

  // ── 1. Auto-Login / Email-first step detection ──────────────────────────────
  async function handleAutoLoginOrEmailGate(settings) {
    const email = settings.contactEmail || "mohammedrizwan6477@gmail.com";
    const emailFields = document.querySelectorAll('input[type="email"], input[name*="email" i], input[id*="email" i], input[placeholder*="email" i]');
    for (const field of emailFields) {
      if (!field.value && field.offsetParent !== null) {
        setValue(field, email);
        filledFieldsCount++;
        break;
      }
    }

    // Look for continue / start buttons on an email-first landing page
    const buttons = document.querySelectorAll('button, input[type="submit"], [role="button"], a');
    for (const btn of buttons) {
      const text = (btn.innerText || btn.value || "").toLowerCase().trim();
      if (/^(continue with email|sign in with email|apply with email|start application|continue as guest|apply now|continue|next)$/i.test(text)) {
        if (btn.offsetParent !== null && !btn.disabled) {
          await sleep(600);
          btn.click();
          break;
        }
      }
    }
  }

  // ── 2. Full Application Form Auto-Fill ─────────────────────────────────────
  function formatPhone(settings, preferE164 = false) {
    const digits = String(settings.phoneNumber || "").replace(/\D/g, "");
    const code = String(settings.phoneCountryCode || "91").replace(/\D/g, "") || "91";
    if (!digits) return "";
    if (preferE164) return `+${code}${digits}`;
    return digits;
  }

  function formatDob(settings, input) {
    const iso = settings.dateOfBirth || "1997-06-15";
    const day = settings.dobDay || iso.split("-")[2] || "15";
    const month = settings.dobMonth || iso.split("-")[1] || "06";
    const year = settings.dobYear || iso.split("-")[0] || "1997";
    const type = (input?.type || "").toLowerCase();
    if (type === "date") return iso;
    const ph = String(input?.placeholder || input?.getAttribute?.("aria-label") || "").toLowerCase();
    if (/yyyy|iso|yyyy-mm-dd/.test(ph)) return iso;
    if (/mm\/dd|us\s*format/.test(ph)) return `${month}/${day}/${year}`;
    return `${day}/${month}/${year}`;
  }

  async function fillPortalApplication(settings) {
    filledFieldsCount = 0;
    const email = settings.contactEmail || "";
    const fullName = settings.fullName || "";
    const firstName = settings.firstName || (settings.fullName ? settings.fullName.split(" ")[0] : "");
    const lastName = settings.lastName || (settings.fullName ? settings.fullName.split(" ").slice(1).join(" ") : "");
    const phoneDigits = formatPhone(settings, false);
    const phoneE164 = formatPhone(settings, true);
    const city = settings.currentCity || "";
    const state = settings.stateRegion || "";
    const postalCode = settings.postalCode || "";
    const country = settings.country || "India";
    const address = settings.streetAddress || "";
    const linkedin = settings.linkedinUrl || "";
    const github = settings.githubUrl || "";
    const website = settings.websiteUrl || "";
    const employer = settings.recentEmployer || "";
    const title = settings.currentJobTitle || "";
    const expYears = String(settings.yearsOfExperienceAnswer || settings.currentExperience || "2");
    const toAnnual = (raw, fallback) => {
      const n = Number(String(raw || "").replace(/[^0-9.]/g, ""));
      if (!Number.isFinite(n) || n <= 0) return fallback;
      return n > 0 && n < 1000 ? n * 100000 : n;
    };
    const currentCtcAnnual = toAnnual(settings.currentCtc, 800000);
    const expectedCtcAnnual = toAnnual(settings.desiredSalary, 900000);
    const salaryForLabel = (annual, label, placeholder = "") => {
      const text = `${label} ${placeholder}`;
      const monthly = /\b(month|monthly|per month|in[- ]?hand|take[- ]?home)\b/i.test(text) && !/\b(lakh|lac|lpa|annual|annum|year)\b/i.test(text);
      if (monthly) return String(Math.round(annual / 12));
      if (/\b(lpa|lac|lakh)\b/i.test(text)) return String(Math.round((annual / 100000) * 10) / 10).replace(/\.0$/, "");
      return String(Math.round(annual));
    };
    const noticePeriod = settings.noticePeriodDays ?? "0";
    const servingNotice = String(settings.servingNoticePeriod || "No").trim() || "No";
    const lwd = settings.lastWorkingDate || (noticePeriod === "0" ? "Immediate" : "");
    const gender = settings.gender || "Male";
    const education = settings.educationLevel || "Bachelor's Degree";
    const english = settings.englishProficiency || "Professional";
    const workAuth = settings.workAuthorization || "Yes";
    const workAuthUS = settings.workAuthorizationUS || settings.usCitizenship || "No";
    const requireVisa = settings.requireVisa || settings.requiresSponsorship || "No";
    const summary = settings.professionalSummary || settings.resumeText || "";

    // A. Text Inputs & Tel & Number fields
    const inputs = document.querySelectorAll('input:not([type="hidden"]):not([type="submit"]):not([type="button"]):not([type="file"]):not([type="checkbox"]):not([type="radio"])');
    for (const input of inputs) {
      if (input.value && input.value.trim().length > 1) continue; // already filled
      const l = getFieldLabel(input);

      // Name
      if (/\b(first\s*name|given\s*name)\b/.test(l)) {
        if (setValue(input, firstName)) filledFieldsCount++;
      } else if (/\b(last\s*name|family\s*name|surname)\b/.test(l)) {
        if (setValue(input, lastName)) filledFieldsCount++;
      } else if (/\b(full\s*name|your\s*name|applicant\s*name|candidate\s*name|name)\b/.test(l) && !/\b(company|school|file|user)\b/.test(l)) {
        if (setValue(input, fullName)) filledFieldsCount++;
      }
      // Contact
      else if (/\b(email|e-mail)\b/.test(l)) {
        if (setValue(input, email)) filledFieldsCount++;
      } else if (/\b(phone|mobile|cell|contact\s*num)\b/.test(l)) {
        const wantsCode = /\b(country\s*code|dial|e\.?164|\+91|with\s*code)\b/.test(l)
          || String(input.placeholder || "").includes("+")
          || input.maxLength >= 12;
        if (setValue(input, wantsCode ? phoneE164 : phoneDigits)) filledFieldsCount++;
      }
      // Location
      else if (/\b(city|town)\b/.test(l)) {
        if (setValue(input, city)) filledFieldsCount++;
      } else if (/\b(state|province|region)\b/.test(l)) {
        if (setValue(input, state)) filledFieldsCount++;
      } else if (/\b(zip|postal|pincode|pin\s*code)\b/.test(l)) {
        if (setValue(input, postalCode)) filledFieldsCount++;
      } else if (/\b(country)\b/.test(l)) {
        if (setValue(input, country)) filledFieldsCount++;
      } else if (/\b(address|street|location)\b/.test(l) && !/\b(email|url)\b/.test(l)) {
        if (setValue(input, address)) filledFieldsCount++;
      }
      // Social Profiles
      else if (/\b(linkedin|linked\s*in)\b/.test(l)) {
        if (setValue(input, linkedin)) filledFieldsCount++;
      } else if (/\b(github|git\s*repo)\b/.test(l)) {
        if (setValue(input, github)) filledFieldsCount++;
      } else if (/\b(portfolio|website|personal\s*link|web\s*site|url)\b/.test(l)) {
        if (setValue(input, website)) filledFieldsCount++;
      }
      // Work & Experience
      else if (/\b(current\s*company|present\s*company|current\s*employer|recent\s*employer|company\s*name)\b/.test(l)) {
        if (setValue(input, employer)) filledFieldsCount++;
      } else if (/\b(current\s*title|current\s*role|designation|job\s*title)\b/.test(l)) {
        if (setValue(input, title)) filledFieldsCount++;
      } else if (/\b(foreign|unmatched)\b/.test(l) || /\b(php|laravel|wordpress|java\b|spring|c#|\.net|dotnet|c\+\+|ruby|rails|salesforce|sap|swift|kotlin)\b/.test(l)) {
        if (setValue(input, "0")) filledFieldsCount++;
      } else if (/\b(years?\s*of\s*experience|total\s*experience|experience\s*in\s*years)\b/.test(l)) {
        if (setValue(input, expYears)) filledFieldsCount++;
      } else if (/\b(current\s*ctc|current\s*salary|present\s*salary|current\s*(?:pay|compensation))\b/.test(l)) {
        if (setValue(input, salaryForLabel(currentCtcAnnual, l, input.placeholder || ""))) filledFieldsCount++;
      } else if (
        /\b(expected\s*ctc|desired\s*salary|expected\s*salary|desired\s*ctc|monthly\s*compensation|desired\s*compensation|salary\s*expectation)\b/.test(l) ||
        (/\b(month|monthly|per\s*month)\b/.test(l) && /\b(ctc|salary|compensation|pay)\b/.test(l))
      ) {
        if (setValue(input, salaryForLabel(expectedCtcAnnual, l, input.placeholder || ""))) filledFieldsCount++;
      } else if (/\b(serving\s*notice)\b/.test(l)) {
        if (setValue(input, servingNotice)) filledFieldsCount++;
      } else if (/\b(notice\s*period|joining\s*time)\b/.test(l)) {
        if (setValue(input, noticePeriod === "0" || noticePeriod === 0 ? "Immediate" : String(noticePeriod))) filledFieldsCount++;
      } else if (/\b(last\s*working\s*day|last\s*working\s*date|lwd)\b/.test(l)) {
        if (setValue(input, lwd)) filledFieldsCount++;
      } else if (/\b(dob|birth\s*date|date\s*of\s*birth)\b/.test(l)) {
        if (setValue(input, formatDob(settings, input))) filledFieldsCount++;
      } else if (/\b(cover\s*letter|why\s*(do|are|should)|about\s*you|tell\s*us)\b/.test(l)) {
        // Open-ended short answers: fill later via AI helper below (after askAiAnswer is defined)
        input.dataset.cpNeedsAi = "1";
      } else if (input.required || input.getAttribute("aria-required") === "true") {
        input.dataset.cpNeedsAi = "1";
      }
    }

    // Prefer the hiring company/role from the page — do not pass the candidate's current employer as the target company.
    const pageHeading = (document.querySelector("h1, h2")?.textContent || document.title || "").replace(/\s+/g, " ").trim();
    const hiringTitle = pageHeading.split(/[-|@]/)[0]?.trim() || title || "Software Engineer";
    const hiringCompanyMatch = pageHeading.match(/\b(?:at|@|-)\s*([A-Za-z0-9][\w .,&-]{1,60})/i);
    const hiringCompany = (hiringCompanyMatch?.[1] || "").replace(/\s*(apply|jobs?|careers?)\s*$/i, "").trim();

    // B. Textareas (Cover letter / Summary / Note) — ask AI first; never dump raw resume header into "why/cover letter"
    const askAiAnswer = (question, questionType = "textarea") => new Promise((resolve) => {
      if (settings.enableAiModel === false) {
        resolve("");
        return;
      }
      try {
        chrome.runtime.sendMessage({
          type: "CP_AI_ANSWER",
          question,
          questionType,
          options: [],
          jobContext: { title: hiringTitle, company: hiringCompany || "the hiring company" }
        }, (res) => {
          void chrome.runtime.lastError;
          resolve(res?.ok && res.answer ? String(res.answer).trim() : "");
        });
      } catch {
        resolve("");
      }
    });

    // Open-ended / required unknowns → AI suggestions (do not silent-write; user reviews on company sites)
    const queueSuggestion = async (el, label, questionType) => {
      if (!el || (el.value && String(el.value).trim().length > 10)) return;
      const aiText = await askAiAnswer(label || "Please answer this application question", questionType);
      if (!aiText) return;
      pendingAiSuggestions.push({ el, label: label || "Question", answer: aiText });
      el.dataset.cpAiSuggestion = aiText;
      injectFieldSuggestionChip(el, aiText, label);
    };

    for (const input of document.querySelectorAll('input[data-cp-needs-ai="1"]')) {
      const l = getFieldLabel(input);
      await queueSuggestion(input, l, "text");
      delete input.dataset.cpNeedsAi;
    }

    const textareas = document.querySelectorAll('textarea');
    for (const ta of textareas) {
      if (ta.value && ta.value.trim().length > 10) continue;
      const l = getFieldLabel(ta);
      if (/\b(cover\s*letter|summary|about\s*you|bio|describe|pitch|note|message|why)\b/.test(l)) {
        const fallback = settings.coverLetter || settings.professionalSummary || "";
        const aiText = await askAiAnswer(l || "Cover letter / Why are you interested in this role?", "textarea");
        if (aiText) {
          pendingAiSuggestions.push({ el: ta, label: l || "Cover letter", answer: aiText });
          ta.dataset.cpAiSuggestion = aiText;
          injectFieldSuggestionChip(ta, aiText, l || "Cover letter");
        } else if (fallback && setValue(ta, fallback)) {
          filledFieldsCount++;
        }
      } else if (/\b(resume|cv\s*text)\b/.test(l)) {
        if (setValue(ta, settings.resumeText || summary)) filledFieldsCount++;
      } else if (ta.required || ta.getAttribute("aria-required") === "true") {
        await queueSuggestion(ta, l, "textarea");
      }
    }

    // C. Select Dropdowns — always prefer profile values over hardcoded Yes/No
    const selects = document.querySelectorAll('select');
    for (const sel of selects) {
      const l = getFieldLabel(sel);
      if (/\b(country)\b/.test(l)) {
        if (selectOption(sel, country) || selectOption(sel, "India")) filledFieldsCount++;
      } else if (/\b(state|province)\b/.test(l)) {
        if (selectOption(sel, state)) filledFieldsCount++;
      } else if (/\b(gender)\b/.test(l)) {
        if (selectOption(sel, gender)) filledFieldsCount++;
      } else if (/\b(education|degree)\b/.test(l)) {
        if (selectOption(sel, education) || selectOption(sel, "Bachelor") || selectOption(sel, "Bachelor's")) filledFieldsCount++;
      } else if (/\b(english)\b/.test(l)) {
        if (selectOption(sel, english) || selectOption(sel, "Professional") || selectOption(sel, "Fluent")) filledFieldsCount++;
      } else if (/\b(united\s*states|u\.?s\.?a?|american).*(citizen|citizenship|authoriz|eligible)|citizenship.*\b(us|u\.?s\.?)\b/.test(l)) {
        if (selectOption(sel, workAuthUS)) filledFieldsCount++;
      } else if (/\b(authorized|citizenship|eligible\s*to\s*work)\b/.test(l)) {
        if (selectOption(sel, workAuth)) filledFieldsCount++;
      } else if (/\b(sponsorship|require\s*visa)\b/.test(l)) {
        if (selectOption(sel, requireVisa)) filledFieldsCount++;
      } else if (/\b(serving\s*notice)\b/.test(l)) {
        if (selectOption(sel, servingNotice)) filledFieldsCount++;
      } else if (/\b(notice|availability|joining)\b/.test(l)) {
        if (selectOption(sel, noticePeriod === "0" || noticePeriod === 0 ? "Immediate" : String(noticePeriod))
          || selectOption(sel, "Immediate")
          || selectOption(sel, "0")
          || selectOption(sel, "0-15")) filledFieldsCount++;
      } else if (/\b(experience)\b/.test(l)) {
        if (selectOption(sel, String(expYears)) || selectOption(sel, `${expYears}+`) || selectOption(sel, `${Math.floor(Number(expYears))}`) || selectOption(sel, "3-5")) filledFieldsCount++;
      }
    }

    // D. Radio & Checkbox Groups (Work auth, sponsorship, terms consent)
    const radios = document.querySelectorAll('input[type="radio"]');
    for (const radio of radios) {
      const l = getFieldLabel(radio);
      const val = (radio.value || "").toLowerCase();
      const parentTxt = (radio.parentElement?.innerText || "").toLowerCase();
      const pickYes = (wantYes) => {
        const isYes = val === "yes" || val === "true" || /^yes\b/.test(parentTxt);
        const isNo = val === "no" || val === "false" || /^no\b/.test(parentTxt);
        if ((wantYes && isYes) || (!wantYes && isNo)) {
          radio.checked = true;
          radio.dispatchEvent(new Event("change", { bubbles: true }));
          filledFieldsCount++;
        }
      };
      if (/\b(sponsorship|visa\s*sponsorship|require\s*visa)\b/.test(l)) {
        pickYes(/^yes$/i.test(requireVisa));
      } else if (/\b(serving\s*notice)\b/.test(l)) {
        pickYes(/^yes$/i.test(servingNotice));
      } else if (/\b(united\s*states|u\.?s\.?a?|american).*(citizen|authoriz|eligible)|citizenship.*\b(us|u\.?s\.?)\b/.test(l)) {
        pickYes(/^yes$/i.test(workAuthUS));
      } else if (/\b(authorized|legally\s*authorized|eligible\s*to\s*work)\b/.test(l)) {
        pickYes(/^yes$/i.test(workAuth));
      }
    }

    // Consent checkboxes (Agree to terms / privacy policy)
    const checkboxes = document.querySelectorAll('input[type="checkbox"]');
    for (const cb of checkboxes) {
      if (cb.checked) continue;
      const l = getFieldLabel(cb);
      if (/\b(agree|consent|terms|privacy|certify|acknowledge|confirm)\b/.test(l)) {
        cb.checked = true;
        cb.dispatchEvent(new Event("change", { bubbles: true }));
        filledFieldsCount++;
      }
    }

    updateAssistantBar(filledFieldsCount);
    return filledFieldsCount;
  }

  function injectFieldSuggestionChip(el, answer, label) {
    if (!el || el.parentElement?.querySelector?.(".cp-ai-suggest-chip")) return;
    const chip = document.createElement("div");
    chip.className = "cp-ai-suggest-chip";
    chip.innerHTML = `
      <div class="cp-ai-suggest-head">AI suggestion${label ? `: ${escapeHtml(String(label).slice(0, 48))}` : ""}</div>
      <div class="cp-ai-suggest-body">${escapeHtml(String(answer).slice(0, 280))}${String(answer).length > 280 ? "…" : ""}</div>
      <button type="button" class="cp-ai-suggest-apply">Use this answer</button>
    `;
    const parent = el.closest("label, .field, .form-group, .form-field, [class*='field'], div") || el.parentElement;
    if (parent) parent.appendChild(chip);
    else el.insertAdjacentElement("afterend", chip);
    chip.querySelector(".cp-ai-suggest-apply")?.addEventListener("click", () => {
      setValue(el, answer);
      chip.classList.add("cp-ai-suggest-used");
      chip.querySelector(".cp-ai-suggest-apply").textContent = "Applied ✓";
    });
  }

  // ── 3. In-Page Floating Assistant Bar ───────────────────────────────────────
  function injectAssistantBar(settings) {
    let bar = document.getElementById("cp-portal-assistant-bar");
    if (bar) return bar;

    bar = document.createElement("div");
    bar.id = "cp-portal-assistant-bar";
    bar.innerHTML = `
      <div class="cp-bar-brand">
        <div class="cp-bar-logo">⚡</div>
        <div>
          <div class="cp-bar-title">AutoApply CV</div>
          <div class="cp-bar-sub">Company site · review AI suggestions</div>
        </div>
      </div>
      <div class="cp-bar-status" id="cp-bar-status-text">
        Filling profile fields for ${escapeHtml(settings.fullName || "Candidate")}…
      </div>
      <div class="cp-bar-actions">
        <button id="cp-btn-portal-apply-ai" class="cp-btn-submit" title="Apply all AI suggestions into empty fields">Use AI suggestions</button>
        <button id="cp-btn-portal-refill" class="cp-btn-refill" title="Re-fill profile fields">↺ Re-Fill</button>
        <button id="cp-btn-portal-close" class="cp-btn-close" title="Hide assistant">✕</button>
      </div>
      <div id="cp-ai-suggest-list" class="cp-ai-suggest-list" hidden></div>
    `;

    document.body.appendChild(bar);

    bar.querySelector("#cp-btn-portal-apply-ai")?.addEventListener("click", () => {
      let applied = 0;
      for (const item of pendingAiSuggestions) {
        if (item.el && item.answer && setValue(item.el, item.answer)) applied += 1;
      }
      const statusText = document.getElementById("cp-bar-status-text");
      if (statusText) statusText.innerHTML = `✓ Applied <b>${applied}</b> AI suggestion${applied === 1 ? "" : "s"}. Review before submit.`;
    });

    bar.querySelector("#cp-btn-portal-refill")?.addEventListener("click", () => {
      pendingAiSuggestions.length = 0;
      document.querySelectorAll(".cp-ai-suggest-chip").forEach((n) => n.remove());
      fillPortalApplication(cachedSettings || settings).then(() => renderSuggestionList());
    });

    bar.querySelector("#cp-btn-portal-close")?.addEventListener("click", () => {
      bar.remove();
    });

    return bar;
  }

  function renderSuggestionList() {
    const list = document.getElementById("cp-ai-suggest-list");
    if (!list) return;
    if (!pendingAiSuggestions.length) {
      list.hidden = true;
      list.innerHTML = "";
      return;
    }
    list.hidden = false;
    list.innerHTML = `<div class="cp-ai-suggest-list-title">${pendingAiSuggestions.length} AI suggestion${pendingAiSuggestions.length === 1 ? "" : "s"} — review then Use</div>` +
      pendingAiSuggestions.slice(0, 8).map((item, idx) => `
        <div class="cp-ai-suggest-row" data-idx="${idx}">
          <div class="cp-ai-suggest-q">${escapeHtml(item.label.slice(0, 60))}</div>
          <div class="cp-ai-suggest-a">${escapeHtml(item.answer.slice(0, 160))}${item.answer.length > 160 ? "…" : ""}</div>
          <button type="button" data-idx="${idx}">Use</button>
        </div>
      `).join("");
    list.querySelectorAll("button[data-idx]").forEach((btn) => {
      btn.addEventListener("click", () => {
        const item = pendingAiSuggestions[Number(btn.getAttribute("data-idx"))];
        if (item?.el && item.answer) setValue(item.el, item.answer);
        btn.textContent = "✓";
      });
    });
  }

  function updateAssistantBar(count) {
    const statusText = document.getElementById("cp-bar-status-text");
    if (statusText) {
      const suggestN = pendingAiSuggestions.length;
      statusText.innerHTML = suggestN
        ? `✓ Filled <b>${count}</b> profile fields · <b>${suggestN}</b> AI suggestion${suggestN === 1 ? "" : "s"} ready`
        : `✓ Filled <b>${count}</b> profile fields from your resume`;
    }
    renderSuggestionList();
  }

  function triggerPortalSubmit() {
    const submitBtn = document.querySelector(
      'button[type="submit"], input[type="submit"], button.submit-button, [data-test*="submit"], button[data-qa*="submit"], button.btn-submit'
    ) || [...document.querySelectorAll('button')].find((b) => /^(submit\s*application|submit|apply\s*now|send\s*application)$/i.test((b.innerText || "").trim()));

    if (submitBtn) {
      submitBtn.scrollIntoView({ behavior: "smooth", block: "center" });
      submitBtn.click();
      const statusText = document.getElementById("cp-bar-status-text");
      if (statusText) statusText.innerHTML = `🚀 Application Submitted!`;
    }
  }

  function escapeHtml(str) {
    return String(str || "").replace(/[&<>"']/g, (m) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[m]));
  }

  // ── 4. Main Execution Loop ─────────────────────────────────────────────────
  async function runPortalAutofill() {
    let settings = null;
    try {
      const res = await new Promise((resolve) => {
        chrome.runtime.sendMessage({ type: "CP_LOAD_SETTINGS" }, (response) => {
          if (chrome.runtime.lastError || !response) resolve(null);
          else resolve(response.settings);
        });
      });
      settings = res;
    } catch {}

    if (!settings) {
      // Fallback from storage
      settings = await new Promise((resolve) => {
        chrome.storage.local.get(["cpSettings"], (items) => resolve(items.cpSettings || {}));
      });
    }

    cachedSettings = settings || {};

    // Company-site AI suggestions toggle (panel: "AI suggestions on company sites")
    if (cachedSettings.autoApplyExternalPortals === false) {
      return;
    }

    // Step A: Handle auto-login or email gate
    await handleAutoLoginOrEmailGate(cachedSettings);

    // Step B: Inject Floating Assistant
    injectAssistantBar(cachedSettings);

    // Step C: Profile fields + AI suggestions (never silent-submit company portals)
    await sleep(800);
    pendingAiSuggestions.length = 0;
    await fillPortalApplication(cachedSettings);

    // Retry once after 2 seconds for dynamic SPA/React forms that render fields asynchronously
    setTimeout(async () => {
      await fillPortalApplication(cachedSettings);
      renderSuggestionList();
    }, 2200);
  }

  // Run on page load and settle
  if (document.readyState === "loading") {
    document.addEventListener("DOMContentLoaded", () => void runPortalAutofill());
  } else {
    void runPortalAutofill();
  }
})();
