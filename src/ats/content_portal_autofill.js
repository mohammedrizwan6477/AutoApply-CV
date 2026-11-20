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
    const email = settings.contactEmail || "alex.morgan@example.com";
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
  async function fillPortalApplication(settings) {
    filledFieldsCount = 0;
    const email = settings.contactEmail || "alex.morgan@example.com";
    const fullName = settings.fullName || "Alex Morgan";
    const firstName = settings.firstName || "Alex";
    const lastName = settings.lastName || "Morgan";
    const phone = settings.phoneNumber || "9876543210";
    const city = settings.currentCity || "Bengaluru";
    const state = settings.stateRegion || "Karnataka";
    const postalCode = settings.postalCode || "560001";
    const country = settings.country || "India";
    const address = settings.streetAddress || "Bengaluru, Karnataka";
    const linkedin = settings.linkedinUrl || "https://www.linkedin.com/in/alex-morgan/";
    const github = settings.githubUrl || "https://github.com/alex-morgan";
    const website = settings.websiteUrl || "https://alex-morgan.example.com";
    const employer = settings.recentEmployer || "Example Tech Solutions Pvt Ltd";
    const title = settings.currentJobTitle || "Full Stack Developer";
    const expYears = String(settings.yearsOfExperienceAnswer || "3");
    const currentCtc = settings.currentCtc || "800000";
    const expectedCtc = settings.desiredSalary || "800000";
    const noticePeriod = settings.noticePeriodDays || "0";
    const lwd = settings.lastWorkingDate || "Immediate";
    const dob = settings.dateOfBirth || "1998-01-01";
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
        if (setValue(input, phone)) filledFieldsCount++;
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
      } else if (/\b(current\s*ctc|current\s*salary|present\s*salary)\b/.test(l)) {
        if (setValue(input, currentCtc)) filledFieldsCount++;
      } else if (/\b(expected\s*ctc|desired\s*salary|expected\s*salary|desired\s*ctc)\b/.test(l)) {
        if (setValue(input, expectedCtc)) filledFieldsCount++;
      } else if (/\b(notice\s*period|joining\s*time)\b/.test(l)) {
        if (setValue(input, noticePeriod === "0" ? "Immediate" : noticePeriod)) filledFieldsCount++;
      } else if (/\b(last\s*working\s*day|last\s*working\s*date|lwd)\b/.test(l)) {
        if (setValue(input, lwd)) filledFieldsCount++;
      } else if (/\b(dob|birth\s*date|date\s*of\s*birth)\b/.test(l)) {
        if (setValue(input, dob)) filledFieldsCount++;
      }
    }

    // B. Textareas (Cover letter / Summary / Note)
    const textareas = document.querySelectorAll('textarea');
    for (const ta of textareas) {
      if (ta.value && ta.value.trim().length > 10) continue;
      const l = getFieldLabel(ta);
      if (/\b(cover\s*letter|summary|about\s*you|bio|describe|pitch|note|message)\b/.test(l)) {
        if (setValue(ta, summary)) filledFieldsCount++;
      } else if (/\b(resume|cv\s*text)\b/.test(l)) {
        if (setValue(ta, settings.resumeText || summary)) filledFieldsCount++;
      }
    }

    // C. Select Dropdowns
    const selects = document.querySelectorAll('select');
    for (const sel of selects) {
      const l = getFieldLabel(sel);
      if (/\b(country)\b/.test(l)) {
        if (selectOption(sel, "India")) filledFieldsCount++;
      } else if (/\b(state|province)\b/.test(l)) {
        if (selectOption(sel, state)) filledFieldsCount++;
      } else if (/\b(gender)\b/.test(l)) {
        if (selectOption(sel, "Male")) filledFieldsCount++;
      } else if (/\b(education|degree)\b/.test(l)) {
        if (selectOption(sel, "Bachelor")) filledFieldsCount++;
      } else if (/\b(english)\b/.test(l)) {
        if (selectOption(sel, "Professional") || selectOption(sel, "Fluent")) filledFieldsCount++;
      } else if (/\b(authorized|citizenship|eligible\s*to\s*work)\b/.test(l)) {
        if (selectOption(sel, "Yes")) filledFieldsCount++;
      } else if (/\b(sponsorship|require\s*visa)\b/.test(l)) {
        if (selectOption(sel, "No")) filledFieldsCount++;
      } else if (/\b(serving\s*notice)\b/.test(l)) {
        if (selectOption(sel, "Yes")) filledFieldsCount++;
      } else if (/\b(experience)\b/.test(l)) {
        if (selectOption(sel, "3") || selectOption(sel, "4") || selectOption(sel, "3+")) filledFieldsCount++;
      }
    }

    // D. Radio & Checkbox Groups (Work auth, sponsorship, terms consent)
    const radios = document.querySelectorAll('input[type="radio"]');
    for (const radio of radios) {
      const l = getFieldLabel(radio);
      const val = (radio.value || "").toLowerCase();
      // Sponsorship question: select No
      if (/\b(sponsorship|visa\s*sponsorship|require\s*visa)\b/.test(l)) {
        if (val === "no" || val === "false" || /no/i.test(radio.parentElement?.innerText || "")) {
          radio.checked = true;
          radio.dispatchEvent(new Event("change", { bubbles: true }));
          filledFieldsCount++;
        }
      }
      // Authorized to work: select Yes
      else if (/\b(authorized|legally\s*authorized|eligible\s*to\s*work)\b/.test(l)) {
        if (val === "yes" || val === "true" || /yes/i.test(radio.parentElement?.innerText || "")) {
          radio.checked = true;
          radio.dispatchEvent(new Event("change", { bubbles: true }));
          filledFieldsCount++;
        }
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
        </div>
      </div>
      <div class="cp-bar-status" id="cp-bar-status-text">
        Auto-Filling for ${escapeHtml(settings.fullName || "Alex Morgan")}...
      </div>
      <div class="cp-bar-actions">
        <button id="cp-btn-portal-submit" class="cp-btn-submit" title="Submit this application">🚀 Submit Application</button>
        <button id="cp-btn-portal-refill" class="cp-btn-refill" title="Re-fill fields from candidate profile">↺ Re-Fill</button>
        <button id="cp-btn-portal-close" class="cp-btn-close" title="Hide assistant">✕</button>
      </div>
    `;

    document.body.appendChild(bar);

    bar.querySelector("#cp-btn-portal-submit")?.addEventListener("click", () => {
      triggerPortalSubmit();
    });

    bar.querySelector("#cp-btn-portal-refill")?.addEventListener("click", () => {
      fillPortalApplication(cachedSettings || settings);
    });

    bar.querySelector("#cp-btn-portal-close")?.addEventListener("click", () => {
      bar.remove();
    });

    return bar;
  }

  function updateAssistantBar(count) {
    const statusText = document.getElementById("cp-bar-status-text");
    if (statusText) {
      statusText.innerHTML = `✓ Auto-Filled <b>${count}</b> fields with verified resume data!`;
    }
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

    // Check if external portal autofill is enabled (default: true)
    if (cachedSettings.autoApplyExternalPortals === false) {
      return;
    }

    // Step A: Handle auto-login or email gate
    await handleAutoLoginOrEmailGate(cachedSettings);

    // Step B: Inject Floating Assistant
    injectAssistantBar(cachedSettings);

    // Step C: Run deep form-fill
    await sleep(800);
    const count = await fillPortalApplication(cachedSettings);

    // Retry once after 2 seconds for dynamic SPA/React forms that render fields asynchronously
    setTimeout(async () => {
      await fillPortalApplication(cachedSettings);
    }, 2200);

    // Auto-Submit if user configured autoSubmitExternal
    if (cachedSettings.autoSubmitExternal && count >= 3) {
      setTimeout(() => {
        triggerPortalSubmit();
      }, 3500);
    }
  }

  // Run on page load and settle
  if (document.readyState === "loading") {
    document.addEventListener("DOMContentLoaded", () => void runPortalAutofill());
  } else {
    void runPortalAutofill();
  }
})();
