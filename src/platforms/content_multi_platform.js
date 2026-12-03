// ─────────────────────────────────────────────────────────────────────────────
// AutoApply CV — Multi-Platform Job Application Engine
// Automated copilot for Foundit (Monster), Wellfound (AngelList), Hirist,
// Instahyre, Glassdoor, Cutshort, Internshala, Dice, and ZipRecruiter.
// ─────────────────────────────────────────────────────────────────────────────

(function () {
  'use strict';

  if (window.__cpMultiPlatformInjected) return;
  window.__cpMultiPlatformInjected = true;

  const host = location.hostname.toLowerCase();

  function detectPlatform() {
    if (host.includes("foundit")) return { id: "foundit", name: "Foundit (Monster)" };
    if (host.includes("wellfound")) return { id: "wellfound", name: "Wellfound" };
    if (host.includes("hirist") || host.includes("iimjobs")) return { id: "hirist", name: "Hirist / IIMJobs" };
    if (host.includes("instahyre")) return { id: "instahyre", name: "Instahyre" };
    if (host.includes("glassdoor")) return { id: "glassdoor", name: "Glassdoor" };
    if (host.includes("cutshort")) return { id: "cutshort", name: "Cutshort" };
    if (host.includes("internshala")) return { id: "internshala", name: "Internshala" };
    if (host.includes("dice.com")) return { id: "dice", name: "Dice" };
    if (host.includes("ziprecruiter")) return { id: "ziprecruiter", name: "ZipRecruiter" };
    return null;
  }

  const PLATFORM = detectPlatform();
  if (!PLATFORM) return;

  let isRunning = false;
  let isPaused = false;
  let runStats = { applied: 0, skipped: 0, company: 0 };
  let liveSubmit = true;
  let cachedSettings = null;
  let companyHeld = [];
  let mpActiveTab = "feed";

  function holdMpCompanyJob(job) {
    if (!job?.title && !job?.url) return;
    const key = String(job.url || job.title || "").trim().toLowerCase();
    if (!key) return;
    if (companyHeld.some((j) => String(j.url || j.title || "").trim().toLowerCase() === key)) return;
    companyHeld.unshift({
      title: job.title || "Company site job",
      company: job.company || "",
      url: job.url || "",
      ts: new Date().toISOString(),
    });
    companyHeld = companyHeld.slice(0, 120);
    runStats.company = companyHeld.length;
    updateStats();
    renderMpCompanyTab();
    try {
      chrome.runtime.sendMessage({
        type: "CP_RECORD_OUTCOME",
        outcomeType: "EXTERNAL",
        data: {
          provider: PLATFORM.id,
          jobUrl: job.url || "",
          pageUrl: job.url || location.href,
          title: job.title || "",
          company: job.company || "",
          reasonCode: "HELD_COMPANY_SITE",
          reason: "Company website job held for manual apply + AI suggestions",
        },
      });
    } catch {}
  }

  async function askAiAnswer(question, questionType = "text", options = [], jobContext = {}) {
    return new Promise((resolve) => {
      try {
        chrome.runtime.sendMessage({
          type: "CP_AI_ANSWER",
          question,
          questionType,
          options,
          jobContext
        }, (res) => {
          if (chrome.runtime?.lastError || !res?.ok) {
            resolve("");
          } else {
            resolve(res.answer || "");
          }
        });
      } catch {
        resolve("");
      }
    });
  }

  // ── Unified Experience & Skill Matcher ──────────────────────────────────────
  const MP_GENERIC_SKILLS = new Set([
    "git", "github", "gitlab", "html", "html5", "css", "css3", "sql", "agile", "scrum",
    "jira", "postman", "rest", "rest apis", "rest api", "api testing", "testing",
    "performance optimization", "web accessibility", "communication", "team player"
  ]);

  const MP_CONFLICTING_DOMAINS = [
    { name: "PHP / WordPress", regex: /\b(php\s+developer|laravel|wordpress|woocommerce|drupal|joomla|magento|codeigniter|symfony)\b/i },
    { name: "Java / Spring Boot", regex: /\b(java\s+(?:developer|engineer|fullstack|backend)|spring\s*boot|hibernate|j2ee|core\s+java)\b/i },
    { name: "C# / .NET", regex: /\b(c#|\.net\s+developer|dotnet|asp\.net|aspnet|entity\s+framework)\b/i },
    { name: "C / C++ / Embedded", regex: /\b(c\+\+|embedded\s+c|microcontroller|firmware\s+developer)\b/i },
    { name: "Ruby on Rails", regex: /\b(ruby|rails|ruby\s+on\s+rails)\b/i },
    { name: "Salesforce / SAP", regex: /\b(salesforce|apex|visualforce|sap\s+abap|abap|servicenow\s+developer)\b/i },
    { name: "Native Mobile", regex: /\b(swift|swiftui|kotlin|flutter|dart|objective-c|xcode|android\s+studio)\b/i },
    { name: "QA / Testing Only", regex: /\b(manual\s+tester|qa\s+tester|automation\s+tester|selenium|appium|cypress\s+tester|sdet)\b/i },
    { name: "Non-Engineering Role", regex: /\b(graphic\s+designer|digital\s+marketing|seo\s+specialist|content\s+writer|telecaller|bpo|inside\s+sales|recruiter|hr\s+executive|accountant)\b/i }
  ];

  function mpParseCandidateExp(s) {
    let exp = parseFloat(String(s?.yearsOfExperienceAnswer || "").replace(/[^0-9.]/g, ""));
    if (!Number.isFinite(exp) || exp < 0) exp = Number(s?.currentExperience);
    return Number.isFinite(exp) && exp >= 0 ? exp : 3;
  }

  function mpExtractJobExpRange(text, title = "") {
    const fullText = `${title}\n${text || ""}`;
    const rangeMatches = [...fullText.matchAll(/(?:experience|exp|work\s+exp)?\s*[:\-]?\s*(\d{1,2}(?:\.\d+)?)\s*(?:-|–|to|\s+to\s+)\s*(\d{1,2}(?:\.\d+)?)\s*(?:\+)?\s*(?:years?|yrs?)/gi)];
    if (rangeMatches.length > 0) {
      const mins = rangeMatches.map(m => parseFloat(m[1])).filter(n => Number.isFinite(n) && n >= 0 && n <= 30);
      const maxs = rangeMatches.map(m => parseFloat(m[2])).filter(n => Number.isFinite(n) && n >= 0 && n <= 30);
      if (mins.length && maxs.length) return { min: Math.min(...mins), max: Math.max(...maxs) };
    }
    const plusMatches = [...fullText.matchAll(/(?:min(?:imum)?|at\s*least|requir(?:es?|ing)|with)?\s*(\d{1,2}(?:\.\d+)?)\s*(?:\+|plus)\s*(?:years?|yrs?)(?:\s+(?:of\s+)?(?:work\s+)?experience)?/gi)];
    if (plusMatches.length > 0) {
      const vals = plusMatches.map(m => parseFloat(m[1])).filter(n => Number.isFinite(n) && n >= 0 && n <= 30);
      if (vals.length) return { min: Math.min(...vals), max: Math.min(...vals) + 3 };
    }
    if (/\b(intern|internship|fresher|trainee)\b/i.test(title)) return { min: 0, max: 1 };
    if (/\b(junior|jr\.?|entry\s*level|associate)\b/i.test(title)) return { min: 0, max: 2 };
    if (/\b(lead|principal|architect|director|staff)\b/i.test(title)) return { min: 6, max: 20 };
    if (/\b(senior|sr\.?)\b/i.test(title)) return { min: 4, max: 12 };
    return null;
  }

  function mpEvalExperienceMatch(candidateYears, expRange, title = "", s = {}) {
    if (!Number.isFinite(candidateYears) || candidateYears < 0) return { match: true };
    if (candidateYears < 2 && /\b(senior|sr\.?|lead|principal|architect|manager|director|head|staff)\b/i.test(title)) {
      return { match: false, reason: `Senior role ("${title}"), you have ${candidateYears} year(s) exp` };
    }
    if (candidateYears < 3 && /\b(lead|principal|architect|director|staff)\b/i.test(title)) {
      return { match: false, reason: `Lead/Staff role ("${title}"), you have ${candidateYears} yrs exp` };
    }
    if (candidateYears >= 2.5 && /\b(intern|internship|fresher|trainee)\b/i.test(title)) {
      return { match: false, reason: `Intern/Fresher role ("${title}"), you have ${candidateYears} yrs exp` };
    }
    if (!expRange) return { match: true };

    const minRequired = expRange.min;
    const maxRequired = expRange.max;
    const maxCandidateReach = candidateYears + (s?.didMasters ? 1.5 : 0) + 0.6;

    if (minRequired != null && minRequired > maxCandidateReach) {
      return { match: false, reason: `Requires ${minRequired}+ years (you have ${candidateYears} yrs)` };
    }
    if (maxRequired != null && maxRequired <= 1 && candidateYears >= 3) {
      return { match: false, reason: `Entry level 0-${maxRequired} yrs (you have ${candidateYears} yrs)` };
    }
    return { match: true };
  }

  function mpEvalSkillMatch(haystackText, s = {}) {
    const text = String(haystackText || "").toLowerCase();
    if (!text) return { match: true };

    let userSkills = [];
    if (Array.isArray(s?.skills)) userSkills = s.skills;
    else if (typeof s?.skills === "string") userSkills = s.skills.split(/[,\n]/).map(x => x.trim()).filter(Boolean);

    const core = userSkills.filter(x => !MP_GENERIC_SKILLS.has(x.toLowerCase().trim()));
    const skillsToCheck = core.length > 0 ? core : userSkills;
    if (!skillsToCheck.length) return { match: true };

    const matched = [];
    for (const skill of skillsToCheck) {
      const sk = skill.toLowerCase().trim();
      if (!sk || sk.length < 2) continue;
      const esc = sk.replace(/[+*?^$.()|[\]{}\\]/g, "\\$&");
      const reg = new RegExp(`(?:^|[\\s,;:.()/\\[\\]{}"'-])${esc}(?:$|[\\s,;:.()/\\[\\]{}"'-])`, "i");
      if (reg.test(text)) matched.push(skill);
    }

    for (const d of MP_CONFLICTING_DOMAINS) {
      if (d.regex.test(text)) {
        const hasD = skillsToCheck.some(x => d.regex.test(x));
        if (!hasD && matched.length < 2) {
          return { match: false, reason: `Requires ${d.name}, outside your platform profile skills` };
        }
      }
    }

    if (matched.length === 0) {
      return { match: false, reason: `Platform job skills do not match any of your skills (${skillsToCheck.slice(0, 4).join(", ")})` };
    }
    return { match: true, matchedSkills: matched };
  }


  function sleep(ms) {
    return new Promise((res) => setTimeout(res, ms));
  }

  function log(message, type = "info") {
    const body = document.getElementById("mp-log-body");
    if (!body) return;
    const item = document.createElement("div");
    item.className = `mp-log-item mp-${type}`;
    const time = new Date().toLocaleTimeString([], { hour: '2-digit', minute: '2-digit', second: '2-digit' });
    item.innerHTML = `<span style="color:#94a3b8;font-size:10px;margin-right:4px;">${time}</span> ${escapeHtml(message)}`;
    body.appendChild(item);
    body.scrollTop = body.scrollHeight;
  }

  function updateStats() {
    const appEl = document.getElementById("mp-stat-applied");
    const skipEl = document.getElementById("mp-stat-skipped");
    const companyEl = document.getElementById("mp-stat-company");
    const companyBadge = document.getElementById("mp-count-company");
    if (appEl) appEl.textContent = String(runStats.applied);
    if (skipEl) skipEl.textContent = String(runStats.skipped);
    if (companyEl) companyEl.textContent = String(companyHeld.length);
    if (companyBadge) {
      companyBadge.textContent = String(companyHeld.length);
      companyBadge.hidden = !companyHeld.length;
    }
  }

  function renderMpCompanyTab() {
    const body = document.getElementById("mp-company-body");
    if (!body) return;
    if (!companyHeld.length) {
      body.innerHTML = `<div class="mp-empty">No company-site jobs held yet. When a listing applies on the company website, it appears here for manual apply + AI suggestions.</div>`;
      return;
    }
    body.innerHTML = companyHeld
      .map((job) => {
        const title = job.url
          ? `<a href="${escapeHtml(job.url)}" target="_blank" rel="noopener noreferrer">${escapeHtml(job.title || "Company site job")}</a>`
          : escapeHtml(job.title || "Company site job");
        const sub = [job.company].filter(Boolean).map(escapeHtml).join(" · ");
        const open = job.url
          ? `<a class="mp-job-open" href="${escapeHtml(job.url)}" target="_blank" rel="noopener noreferrer">Open job</a>`
          : "";
        return `<div class="mp-job-card mp-job-company"><div class="mp-job-title">${title}<span class="mp-job-tag">Company site</span></div>${sub ? `<div class="mp-job-sub">${sub}</div>` : ""}<div class="mp-job-reason">Held for manual apply + AI suggestions</div>${open}</div>`;
      })
      .join("");
  }

  function setMpTab(tab) {
    mpActiveTab = tab === "company" ? "company" : "feed";
    const feedWrap = document.getElementById("mp-feed-wrap");
    const companyWrap = document.getElementById("mp-company-wrap");
    document.getElementById("mp-tab-feed")?.classList.toggle("mp-active", mpActiveTab === "feed");
    document.getElementById("mp-tab-company")?.classList.toggle("mp-active", mpActiveTab === "company");
    if (feedWrap) feedWrap.hidden = mpActiveTab !== "feed";
    if (companyWrap) companyWrap.hidden = mpActiveTab !== "company";
    if (mpActiveTab === "company") renderMpCompanyTab();
  }

  function setStatus(text, running = false) {
    const badge = document.getElementById("mp-status-badge");
    if (!badge) return;
    badge.textContent = text;
    badge.className = `mp-status-badge ${running ? 'mp-running' : ''}`;
  }

  function escapeHtml(str) {
    return String(str || "").replace(/[&<>"']/g, (m) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[m]));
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
    if (input.id) {
      const lblEl = document.querySelector(`label[for="${input.id}"]`);
      if (lblEl) label += " " + (lblEl.innerText || "");
    }
    const parentLbl = input.closest("label");
    if (parentLbl) label += " " + (parentLbl.innerText || "");
    const container = input.closest(".field, .form-group, tr, div");
    if (container) {
      const titleEl = container.querySelector("label, .label, [class*='label'], [class*='title'], h4, h5, span");
      if (titleEl && titleEl !== input) label += " " + (titleEl.innerText || "");
    }
    return label.toLowerCase().trim();
  }

  // ── Universal Form Filler ─────────────────────────────────────────────────
  async function fillModalFields(modal, settings) {
    const s = settings || {};
    const root = modal || document;
    let count = 0;

    const email = s.contactEmail || "";
    const fullName = s.fullName || "";
    const firstName = s.firstName || (s.fullName ? s.fullName.split(" ")[0] : "");
    const lastName = s.lastName || (s.fullName ? s.fullName.split(" ").slice(1).join(" ") : "");
    const phoneDigits = String(s.phoneNumber || "").replace(/\D/g, "");
    const phoneCode = String(s.phoneCountryCode || "91").replace(/\D/g, "") || "91";
    const phoneE164 = phoneDigits ? `+${phoneCode}${phoneDigits}` : "";
    const city = s.currentCity || "";
    const state = s.stateRegion || "";
    const postalCode = s.postalCode || "";
    const country = s.country || "India";
    const address = s.streetAddress || "";
    const linkedin = s.linkedinUrl || "";
    const github = s.githubUrl || "";
    const website = s.websiteUrl || "";
    const employer = s.recentEmployer || "";
    const title = s.currentJobTitle || "";
    const expYears = String(s.yearsOfExperienceAnswer || s.currentExperience || "2");
    const toAnnual = (raw, fallback) => {
      const n = Number(String(raw || "").replace(/[^0-9.]/g, ""));
      if (!Number.isFinite(n) || n <= 0) return fallback;
      return n > 0 && n < 1000 ? n * 100000 : n;
    };
    const currentCtcAnnual = toAnnual(s.currentCtc, 800000);
    const expectedCtcAnnual = toAnnual(s.desiredSalary, 900000);
    const noticePeriod = s.noticePeriodDays ?? "0";
    const servingNotice = String(s.servingNoticePeriod || "No").trim() || "No";
    const lwd = s.lastWorkingDate || (String(noticePeriod) === "0" ? "Immediate" : "");
    const gender = s.gender || "Male";
    const workAuth = s.workAuthorization || "Yes";
    const workAuthUS = s.workAuthorizationUS || s.usCitizenship || "No";
    const requireVisa = s.requireVisa || s.requiresSponsorship || "No";
    const isoDob = s.dateOfBirth || "1997-06-15";
    const dobDisplay = `${s.dobDay || isoDob.split("-")[2] || "15"}/${s.dobMonth || isoDob.split("-")[1] || "06"}/${s.dobYear || isoDob.split("-")[0] || "1997"}`;
    const summary = s.professionalSummary || s.resumeText || "";
    const salaryForLabel = (annual, label, placeholder = "") => {
      const text = `${label} ${placeholder}`;
      const monthly = /\b(month|monthly|per month|in[- ]?hand|take[- ]?home)\b/i.test(text) && !/\b(lakh|lac|lpa|annual|annum|year)\b/i.test(text);
      if (monthly) return String(Math.round(annual / 12));
      if (/\b(lpa|lac|lakh|in\s*l)\b/i.test(text)) return String(Math.round((annual / 100000) * 10) / 10).replace(/\.0$/, "");
      return String(Math.round(annual));
    };

    // 1. Text Inputs
    const inputs = root.querySelectorAll('input:not([type="hidden"]):not([type="submit"]):not([type="button"]):not([type="file"]):not([type="checkbox"]):not([type="radio"])');
    for (const input of inputs) {
      if (input.value && input.value.trim().length > 1) continue;
      const l = getFieldLabel(input);

      if (/\b(first\s*name|given\s*name)\b/.test(l)) {
        if (setValue(input, firstName)) count++;
      } else if (/\b(last\s*name|family\s*name|surname)\b/.test(l)) {
        if (setValue(input, lastName)) count++;
      } else if (/\b(full\s*name|your\s*name|name)\b/.test(l) && !/\b(company|school)\b/.test(l)) {
        if (setValue(input, fullName)) count++;
      } else if (/\b(email|e-mail)\b/.test(l)) {
        if (setValue(input, email)) count++;
      } else if (/\b(phone|mobile|contact)\b/.test(l)) {
        const wantsCode = /\b(country\s*code|dial|e\.?164|\+91|with\s*code)\b/.test(l)
          || String(input.placeholder || "").includes("+")
          || input.maxLength >= 12;
        if (setValue(input, wantsCode ? phoneE164 : phoneDigits)) count++;
      } else if (/\b(city|town)\b/.test(l)) {
        if (setValue(input, city)) count++;
      } else if (/\b(state|province)\b/.test(l)) {
        if (setValue(input, state)) count++;
      } else if (/\b(zip|postal|pincode)\b/.test(l)) {
        if (setValue(input, postalCode)) count++;
      } else if (/\b(linkedin)\b/.test(l)) {
        if (setValue(input, linkedin)) count++;
      } else if (/\b(github)\b/.test(l)) {
        if (setValue(input, github)) count++;
      } else if (/\b(portfolio|website|url)\b/.test(l)) {
        if (setValue(input, website)) count++;
      } else if (/\b(current\s*company|recent\s*employer)\b/.test(l)) {
        if (setValue(input, employer)) count++;
      } else if (/\b(current\s*title|designation|role)\b/.test(l)) {
        if (setValue(input, title)) count++;
      } else if (/\b(php|laravel|wordpress|java\b|spring|c#|\.net|dotnet|c\+\+|ruby|rails|salesforce|sap|swift|kotlin)\b/.test(l)) {
        if (setValue(input, "0")) count++;
      } else if (/\b(years?\s*of\s*experience|total\s*experience)\b/.test(l)) {
        if (setValue(input, expYears)) count++;
      } else if (/\b(current\s*ctc|current\s*salary|current\s*fixed|current\s*(?:pay|compensation))\b/.test(l)) {
        if (setValue(input, salaryForLabel(currentCtcAnnual, l, input.placeholder || ""))) count++;
      } else if (
        /\b(expected\s*ctc|desired\s*salary|expected\s*salary|monthly\s*compensation|desired\s*compensation)\b/.test(l) ||
        (/\b(month|monthly|per\s*month)\b/.test(l) && /\b(ctc|salary|compensation|pay)\b/.test(l))
      ) {
        if (setValue(input, salaryForLabel(expectedCtcAnnual, l, input.placeholder || ""))) count++;
      } else if (/\b(serving\s*notice)\b/.test(l)) {
        if (setValue(input, servingNotice)) count++;
      } else if (/\b(notice\s*period|notice)\b/.test(l)) {
        if (setValue(input, String(noticePeriod) === "0" ? "Immediate" : String(noticePeriod))) count++;
      } else if (/\b(last\s*working\s*day|lwd)\b/.test(l)) {
        if (setValue(input, lwd)) count++;
      } else if (/\b(dob|birth\s*date|date\s*of\s*birth)\b/.test(l)) {
        const dobVal = (input.type || "").toLowerCase() === "date" ? isoDob : dobDisplay;
        if (setValue(input, dobVal)) count++;
      }
    }

    // 2. Textareas (Cover letter / Why should we hire you / Note to recruiter / Pitch)
    const textareas = root.querySelectorAll('textarea');
    for (const ta of textareas) {
      if (ta.value && ta.value.trim().length > 10) continue;
      const l = getFieldLabel(ta);
      if (/\b(cover|pitch|note|message|why|summary|about|describe|reason|interest|intro|fit)\b/.test(l) || textareas.length === 1) {
        const skillsSnippet = Array.isArray(s.skills) ? s.skills.slice(0, 6).join(", ") : (s.skills || "modern tech stack");
        const expPhrase = s.experiencePhrase || `${expYears} years of experience`;
        const candidatePitch = `Hi, I am ${fullName}, a ${title} with ${expPhrase} in ${skillsSnippet}. I have built scalable microservices, high-performance web applications, and modern APIs. I would love to connect and discuss how my skill set can add value to your team.\n\nPortfolio: ${website}\nResume: ${s.resumeUrl || "Attached"}`;
        
        let aiPitch = "";
        if (s.enableAiModel !== false) {
          try {
            aiPitch = await askAiAnswer(l || "Note to recruiter / Why should we hire you?", "textarea", [], { title, company: employer });
          } catch {}
        }
        if (setValue(ta, aiPitch && aiPitch.length > 20 ? aiPitch : (summary && summary.length > 30 ? summary : candidatePitch))) count++;
      }
    }

    // 3. Dropdowns (Standard HTML Selects)
    const selects = root.querySelectorAll('select');
    for (const sel of selects) {
      const l = getFieldLabel(sel);
      if (/\b(country)\b/.test(l)) selectOption(sel, country);
      else if (/\b(state)\b/.test(l)) selectOption(sel, state);
      else if (/\b(gender)\b/.test(l)) selectOption(sel, gender);
      else if (/\b(united\s*states|u\.?s\.?a?|american).*(citizen|authoriz|eligible)|citizenship.*\b(us|u\.?s\.?)\b/.test(l)) selectOption(sel, workAuthUS);
      else if (/\b(authorized|citizenship)\b/.test(l)) selectOption(sel, workAuth);
      else if (/\b(sponsorship)\b/.test(l)) selectOption(sel, requireVisa);
      else if (/\b(serving\s*notice)\b/.test(l)) selectOption(sel, servingNotice);
      else if (/\b(notice|availability)\b/.test(l)) selectOption(sel, String(noticePeriod) === "0" ? "Immediate" : String(noticePeriod)) || selectOption(sel, "Immediate") || selectOption(sel, "0") || selectOption(sel, "0-15");
      else if (/\b(experience)\b/.test(l)) selectOption(sel, String(expYears)) || selectOption(sel, `${expYears}+`) || selectOption(sel, `${Math.floor(Number(expYears))}`) || selectOption(sel, "3-5");
    }

    // 3b. Ant Design Custom Selects (Cutshort & modern React UI)
    const antSelects = root.querySelectorAll('.ant-select');
    for (const aSel of antSelects) {
      const txt = (aSel.innerText || "").trim().toLowerCase();
      if (txt && !/select|choose|please/i.test(txt)) continue;
      const l = getFieldLabel(aSel);
      triggerClick(aSel);
      await sleep(250);
      const dropdown = document.querySelector('.ant-select-dropdown:not(.ant-select-dropdown-hidden)');
      if (dropdown) {
        const options = [...dropdown.querySelectorAll('.ant-select-item-option')];
        let targetOpt = null;
        if (/\b(notice|availability)\b/.test(l)) {
          targetOpt = options.find(o => /\b(immediate|0-15|15\s*days?|0\s*days?)\b/i.test(o.innerText || ''));
        } else if (/\b(experience)\b/.test(l)) {
          targetOpt = options.find(o => new RegExp(`\\b(${Math.floor(Number(expYears))}|${expYears}|${expYears}\\+)\\b`, 'i').test(o.innerText || ''));
          if (!targetOpt) targetOpt = options.find(o => /\b(3|4|3-5|2-4)\b/i.test(o.innerText || ''));
        } else if (/\b(serving\s*notice)\b/.test(l)) {
          const wantYes = /^yes$/i.test(servingNotice);
          targetOpt = options.find(o => wantYes ? /\byes\b/i.test(o.innerText || '') : /\bno\b/i.test(o.innerText || ''));
        } else if (/\b(gender)\b/.test(l)) {
          const g = String(gender || "Male").replace(/[^a-z]/gi, "");
          targetOpt = options.find(o => new RegExp(`\\b${g}\\b`, "i").test(o.innerText || ""));
        }
        if (targetOpt) {
          triggerClick(targetOpt);
          count++;
        }
      }
    }

    // 4. Radio Buttons
    const radios = root.querySelectorAll('input[type="radio"]');
    for (const rb of radios) {
      if (rb.checked) continue;
      const l = getFieldLabel(rb);
      const val = (rb.value || '').toLowerCase();
      if (/\b(immediate|0-15|less than 15|< 15|0\s*days?)\b/.test(l) || /\b(immediate|0-15)\b/.test(val)) {
        rb.checked = true;
        rb.dispatchEvent(new Event("change", { bubbles: true }));
        count++;
      } else if (/\b(yes|serving)\b/.test(l) && /\b(notice)\b/.test(getFieldLabel(rb.closest('div, fieldset') || rb))) {
        rb.checked = true;
        rb.dispatchEvent(new Event("change", { bubbles: true }));
        count++;
      }
    }

    // 5. Agreement Checkboxes
    const checkboxes = root.querySelectorAll('input[type="checkbox"]');
    for (const cb of checkboxes) {
      if (cb.checked) continue;
      const l = getFieldLabel(cb);
      if (/\b(agree|terms|consent|privacy|certify|acknowledge)\b/.test(l)) {
        cb.checked = true;
        cb.dispatchEvent(new Event("change", { bubbles: true }));
        count++;
      }
    }

    return count;
  }

  function triggerClick(el) {
    if (!el) return;
    try {
      el.scrollIntoView({ behavior: "smooth", block: "center" });
    } catch {}
    try {
      el.dispatchEvent(new MouseEvent("mousedown", { bubbles: true, cancelable: true, view: window }));
      el.dispatchEvent(new MouseEvent("mouseup", { bubbles: true, cancelable: true, view: window }));
      el.click();
    } catch {
      el.click();
    }
  }

  // ── Cutshort Card Selector Helper ──────────────────────────────────────────
  function getCutshortJobCards() {
    const cards = [];
    const seen = new Set();

    // Strategy 1: Find action buttons ("Apply now", "Not interested", "Interested", "Save for later", "Applied")
    // Each individual job card on Cutshort has 1-3 action buttons.
    // The feed container has all 100+ buttons.
    const allButtons = document.querySelectorAll("button, [role='button'], a.btn");
    const actionButtons = [];
    for (const b of allButtons) {
      if (b.closest("#mp-dock-panel, #mp-dock-toggle, header, nav, .ant-layout-header")) continue;
      const txt = (b.innerText || "").trim().toLowerCase();
      if (/^(apply\s*now|apply|interested|i'm\s*interested|fast\s*apply|express\s*interest|not\s*interested|save\s*for\s*later|applied|interest\s*sent)$/i.test(txt)) {
        actionButtons.push(b);
      }
    }

    for (const btn of actionButtons) {
      let curr = btn;
      let cardCandidate = null;

      // Walk up the DOM tree from the button
      while (curr && curr.parentElement && curr.parentElement !== document.body && curr.parentElement.tagName !== "BODY" && curr.parentElement.tagName !== "MAIN") {
        const parent = curr.parentElement;
        
        // Count action buttons in parent
        const parentButtons = parent.querySelectorAll("button, [role='button'], a.btn");
        let actionCountInParent = 0;
        for (const pb of parentButtons) {
          const t = (pb.innerText || "").trim().toLowerCase();
          if (/^(apply\s*now|apply|interested|i'm\s*interested|fast\s*apply|express\s*interest|not\s*interested|save\s*for\s*later|applied|interest\s*sent)$/i.test(t)) {
            actionCountInParent++;
          }
        }

        // When parent contains > 3 action buttons, parent is the list container, and curr is the individual card!
        if (actionCountInParent > 3) {
          cardCandidate = curr;
          break;
        }

        // Secondary check: if parent has significant height and job card text markers
        const pText = parent.innerText || "";
        if (/(actively reviewing|posted by|remote only|lpa|yr|yrs|\/ yr)/i.test(pText) && parent.offsetHeight > 100) {
          cardCandidate = parent;
        }

        curr = parent;
      }

      if (cardCandidate && !seen.has(cardCandidate) && cardCandidate.offsetHeight > 50) {
        // Ensure cardCandidate is an individual card (contains <= 4 action buttons)
        const insideBtns = cardCandidate.querySelectorAll("button, [role='button'], a.btn");
        let insideCount = 0;
        for (const ib of insideBtns) {
          const t = (ib.innerText || "").trim().toLowerCase();
          if (/^(apply\s*now|apply|interested|i'm\s*interested|fast\s*apply|express\s*interest|not\s*interested|save\s*for\s*later|applied|interest\s*sent)$/i.test(t)) {
            insideCount++;
          }
        }
        if (insideCount <= 4) {
          seen.add(cardCandidate);
          cards.push(cardCandidate);
        }
      }
    }

    // Strategy 2: Cutshort text markers ("Actively reviewing applications", "Posted by ...", "Read more")
    if (cards.length === 0) {
      const markers = document.querySelectorAll("div, span, p");
      for (const m of markers) {
        if (m.closest("#mp-dock-panel, #mp-dock-toggle, header, nav")) continue;
        const t = (m.innerText || "").trim();
        if (t === "Actively reviewing applications" || /^posted by\s+/i.test(t)) {
          let curr = m;
          while (curr && curr.parentElement && curr.parentElement !== document.body) {
            const p = curr.parentElement;
            const matches = ((p.innerText || "").match(/actively reviewing applications|posted by/gi) || []).length;
            if (matches > 1) {
              if (!seen.has(curr) && curr.offsetHeight > 80) {
                seen.add(curr);
                cards.push(curr);
              }
              break;
            }
            curr = p;
          }
        }
      }
    }

    // Strategy 3: Specific & CSS class selectors fallback
    if (cards.length === 0) {
      const selector = "[data-testid*='job-card'], [class*='JobCard'], [class*='jobCard'], [class*='OpportunityCard'], [class*='opportunityCard'], [class*='JobTile'], [class*='card_container'], article, .ant-card";
      const elements = document.querySelectorAll(selector);
      for (const el of elements) {
        if (!seen.has(el) && el.offsetHeight > 60 && (el.innerText || "").length > 40) {
          seen.add(el);
          cards.push(el);
        }
      }
    }

    return cards;
  }

  // ── Platform Card Selectors ────────────────────────────────────────────────
  function getJobCards() {
    switch (PLATFORM.id) {
      case "foundit": {
        // Target individual job cards on Foundit (.cardContainer / .srpResultCard)
        const selector = ".cardContainer, .srpResultCard, [data-testid*='job-card'], .cardBody";
        const cards = [...document.querySelectorAll(selector)];
        return cards.filter((el) => {
          // Exclude outer list wrappers
          if (el.classList.contains("srpCardContainer") || el.classList.contains("srpResultCardContainer") || el.classList.contains("srpCardsWrapper")) return false;
          // Exclude ads and skeleton shimmer loaders
          if (el.closest(".ad-card, .AdCard, .regBannerCont, .shimmerCard, .shimmerCardContainer")) return false;
          if (el.classList.contains("ad-card") || el.classList.contains("AdCard") || el.classList.contains("shimmerCard")) return false;
          return (el.innerText || "").trim().length > 30;
        });
      }
      case "wellfound":
        return [...document.querySelectorAll("[data-test='JobListing'], [class*='styles_jobListing'], [data-test='StartupResult']")];
      case "hirist":
        return [...document.querySelectorAll(".job-tuple-wrapper, .job-listing, .job-item, [class*='job-card']")];
      case "instahyre":
        return [...document.querySelectorAll(".employer-row, [ng-repeat*='job in candidateJobs'], .candidate-job-card")];
      case "glassdoor":
        return [...document.querySelectorAll("li[data-test='jobListing'], .react-job-listing")];
      case "cutshort":
        return getCutshortJobCards();
      case "internshala":
        return [...document.querySelectorAll(".individual_internship, .internship_meta")];
      case "dice":
        return [...document.querySelectorAll("dhi-search-card, [data-cy='search-card']")];
      case "ziprecruiter":
        return [...document.querySelectorAll(".job_result, article[data-testid*='job-card']")];
      default:
        return [];
    }
  }

  const APPLY_LABEL_REGEX = /^(apply|easy\s*apply|quick\s*apply|apply\s*now|1-click\s*apply|fast\s*apply|interested|i'm\s*interested|im\s*interested|express\s*interest|send\s*interest|connect)$/i;
  const COMPANY_APPLY_REGEX = /apply\s+on\s+(company|employer|external)|company\s+(site|website)|external\s+apply|apply\s+externally|continue\s+to\s+(company|apply)|apply\s+on\s+website|visit\s+company|employer\s+site/i;

  function isAlreadyAppliedText(txt) {
    if (!txt) return false;
    return /\b(applied|already\s*applied|interest\s*sent|expressed\s*interest|connected|contacted|under\s*review)\b/i.test(txt);
  }

  function getCardJobUrl(card) {
    if (!card) return "";
    const link = card.querySelector("a[href*='/job'], a[href*='/jobs'], a[href*='/opportunity'], a[href*='/opportunities'], a[href*='viewjob'], a[href*='jk=']");
    const href = link?.href || "";
    if (href && !/#$|javascript:/i.test(href)) return href;
    return location.href;
  }

  function getCardCompany(card) {
    if (!card) return "";
    const el = card.querySelector("[class*='company' i], [data-testid*='company' i], [class*='employer' i]");
    const text = (el?.innerText || "").trim();
    return text.length > 1 && text.length < 80 ? text.split("\n")[0].trim() : "";
  }

  function findLabeledButton(root, regex) {
    if (!root) return null;
    const nodes = root.querySelectorAll("button, [role='button'], a.btn, a");
    for (const b of nodes) {
      if (b.disabled || b.offsetParent === null) continue;
      if (b.closest("#mp-dock-panel, #mp-dock-toggle")) continue;
      const txt = (b.innerText || b.getAttribute("aria-label") || "").trim();
      if (!txt || isAlreadyAppliedText(txt)) continue;
      if (/not\s*interested|save\s*for/i.test(txt)) continue;
      if (regex.test(txt)) return b;
    }
    return null;
  }

  function getCompanySiteButton(card) {
    const fromCard = findLabeledButton(card, COMPANY_APPLY_REGEX);
    if (fromCard) return fromCard;
    return findLabeledButton(document, COMPANY_APPLY_REGEX);
  }

  function getApplyButton(card) {
    if (!card) return null;
    
    // 1. Direct search within the card for primary Apply / Interested button
    const buttons = card.querySelectorAll("button, [role='button'], a.btn, a");
    for (const b of buttons) {
      if (b.disabled) continue;
      const txt = (b.innerText || "").trim();
      // Skip negative, neutral or secondary buttons
      if (/not\s*interested|save\s*for/i.test(txt)) continue;
      if (isAlreadyAppliedText(txt)) continue;
      if (COMPANY_APPLY_REGEX.test(txt)) continue;

      if (APPLY_LABEL_REGEX.test(txt)) {
        return b;
      }
    }

    // 2. Class / testid selector search fallback
    const btn = card.querySelector(
      "button[data-testid*='apply'], button[data-testid*='interest'], button[data-test*='interest'], button[data-test*='Apply'], " +
      "button[class*='interest' i], button[class*='fast-apply' i], button.cardApplyBtn, button.btn-apply, " +
      "button[data-test='JobListingApplyButton'], .apply-button, button[data-target*='apply'], button[data-test='easy-apply-button'], " +
      "button[data-test='apply-button'], .apply_now_button, button[data-testid='job-apply-button'], .job_apply_button, #applyNowBtn, " +
      "button.ant-btn-primary"
    );
    if (btn && !btn.disabled && !isAlreadyAppliedText(btn.innerText || "")) {
      const bTxt = (btn.innerText || "").trim();
      if (!/not\s*interested|save\s*for/i.test(bTxt) && !COMPANY_APPLY_REGEX.test(bTxt)) {
        return btn;
      }
    }

    return null;
  }

  function getCardJobTitle(card, fallbackIndex) {
    if (!card) return `Job Opening #${fallbackIndex + 1}`;
    const titleEl = card.querySelector("h1, h2, h3, h4, a[href*='job' i], [class*='title' i], [class*='role' i]");
    if (titleEl) {
      const t = (titleEl.innerText || "").trim();
      if (t.length > 3 && !/^(actively reviewing|remote|posted by)/i.test(t)) {
        return t;
      }
    }
    const lines = (card.innerText || "").split("\n").map(l => l.trim()).filter(Boolean);
    for (const line of lines) {
      if (/^(actively reviewing|remote only|posted by|save for later|not interested|apply now|\d+\s*-\s*\d+\s*yrs)/i.test(line)) continue;
      if (line.length >= 3 && line.length < 80) return line;
    }
    return `Job Opening #${fallbackIndex + 1}`;
  }

  async function waitForApplyButton(card, timeoutMs = 4000) {
    const start = Date.now();
    while (Date.now() - start < timeoutMs) {
      // 1. Inside the card itself
      const cardBtn = getApplyButton(card);
      if (cardBtn && cardBtn.offsetParent !== null && !cardBtn.disabled) {
        return cardBtn;
      }

      // 2. In right-hand details pane / side drawer / view
      const detailBtn = document.querySelector(
        "#applyNowBtn, .applyBtnCont button, button[id*='applyNow'], .srpJdContainer button, #srpJdContainerTop button, " +
        "[class*='detail' i] button, [class*='drawer' i] button, [class*='sidebar' i] button, " +
        "[class*='jd_container' i] button, [class*='jobDetail' i] button, [class*='job-detail' i] button, " +
        ".ant-drawer-content button, [role='dialog'] button, .ant-modal-content button"
      );
      if (detailBtn && detailBtn.offsetParent !== null && !detailBtn.disabled) {
        const txt = (detailBtn.innerText || "").trim();
        if (APPLY_LABEL_REGEX.test(txt) && !isAlreadyAppliedText(txt)) {
          return detailBtn;
        }
      }

      // 3. Search right pane / detail containers for any button matching apply regex
      const detailContainers = document.querySelectorAll(
        "[class*='detail' i], [class*='drawer' i], [class*='pane' i], [class*='sidebar' i], #job-detail, [data-testid*='job-detail'], .ant-drawer"
      );
      for (const container of detailContainers) {
        if (container.offsetParent === null) continue;
        const btn = [...container.querySelectorAll("button, a.btn, a, [role='button']")].find((el) => {
          if (el.offsetParent === null || el.disabled) return false;
          const txt = (el.innerText || "").trim();
          return APPLY_LABEL_REGEX.test(txt) && !isAlreadyAppliedText(txt);
        });
        if (btn) return btn;
      }

      // 4. Any visible button on the page matching APPLY_LABEL_REGEX
      const anyBtn = [...document.querySelectorAll("button, a.btn, [role='button']")].find((el) => {
        if (el.offsetParent === null || el.disabled) return false;
        if (el.closest("#mp-dock-panel, #mp-dock-toggle")) return false;
        const txt = (el.innerText || "").trim();
        return APPLY_LABEL_REGEX.test(txt) && !isAlreadyAppliedText(txt);
      });
      if (anyBtn) return anyBtn;

      await sleep(300);
    }
    return null;
  }

  // ── Core Application Runner ────────────────────────────────────────────────
  async function runPlatformLoop() {
    log(`Starting AutoApply Copilot on ${PLATFORM.name}...`, "info");
    setStatus("Running", true);

    while (isRunning) {
      if (isPaused) {
        setStatus("Paused", false);
        await sleep(1000);
        continue;
      }

      const cards = getJobCards();
      log(`Found ${cards.length} active job cards on this page`, "info");

      if (!cards.length) {
        if (location.pathname === "/" || location.pathname === "") {
          log(`Notice: Please search for a role (e.g. "Full Stack Developer") to see job listings, then click Start!`, "warn");
        } else {
          log(`Waiting for job cards to render (5s)...`, "warn");
        }
        await sleep(5000);
        continue;
      }

      let processedOnPage = 0;
      for (let i = 0; i < cards.length; i++) {
        const card = cards[i];
        if (!isRunning) break;
        while (isPaused) {
          setStatus("Paused", false);
          await sleep(1000);
        }

        // Check if card was already processed in this session
        if (card.dataset.cpProcessed === "1") continue;
        card.dataset.cpProcessed = "1";

        const jobTitle = getCardJobTitle(card, i);

        log(`[${i + 1}/${cards.length}] Inspecting "${jobTitle.slice(0, 35)}"...`, "info");
        card.scrollIntoView({ behavior: "smooth", block: "center" });
        card.style.outline = "2px solid #6366f1";

        // 0. Experience & Skills Matching Check (Skip non-matching roles)
        const candidateExp = mpParseCandidateExp(cachedSettings);
        const cardText = `${jobTitle}\n${card.innerText || ""}`;
        const expRange = mpExtractJobExpRange(cardText, jobTitle);
        const expEval = mpEvalExperienceMatch(candidateExp, expRange, jobTitle, cachedSettings);
        if (!expEval.match) {
          log(`Skipped "${jobTitle.slice(0, 30)}": ${expEval.reason}`, "warn");
          runStats.skipped++;
          updateStats();
          card.style.outline = "";
          continue;
        }

        if (cachedSettings?.matchResumeOnly !== false) {
          const skillEval = mpEvalSkillMatch(cardText, cachedSettings);
          if (!skillEval.match) {
            log(`Skipped "${jobTitle.slice(0, 30)}": ${skillEval.reason}`, "warn");
            runStats.skipped++;
            updateStats();
            card.style.outline = "";
            continue;
          }
        }

        // 1. Direct apply button check on card
        let applyBtn = getApplyButton(card);

        // If not found on card (e.g. Foundit & Glassdoor split-views), click title to load details pane
        if (!applyBtn && PLATFORM.id !== "cutshort") {
          const clickableTitle = card.querySelector(
            ".jobTitle, .cardHead, a[href*='/job/'], a[href*='/jobs/'], a[href*='/opportunities/'], a[href*='/opportunity/'], [class*='title' i], h3, h2"
          );
          if (clickableTitle) {
            triggerClick(clickableTitle);
            await sleep(1500);
          }
          applyBtn = await waitForApplyButton(card, 3000);
        } else if (!applyBtn) {
          applyBtn = await waitForApplyButton(card, 2500);
        }

        // 2. Check if already applied
        const isCardApplied = () => {
          if (card.querySelector(".applied, [class*='applied'], [class*='interest-sent'], [class*='expressed-interest'], .mqfisrp-check-success")) return true;
          if (isAlreadyAppliedText(card.innerText || "")) return true;
          if (applyBtn) {
            if (applyBtn.classList.contains("applied") || applyBtn.disabled || isAlreadyAppliedText(applyBtn.innerText || "")) return true;
          }
          return false;
        };

        if (isCardApplied()) {
          log(`"${jobTitle.slice(0, 32)}" is already applied / interest sent. Skipping.`, "info");
          runStats.skipped++;
          updateStats();
          card.style.outline = "";
          continue;
        }

        if (!applyBtn) {
          const companyBtn = getCompanySiteButton(card);
          if (companyBtn) {
            holdMpCompanyJob({
              title: jobTitle,
              company: getCardCompany(card),
              url: companyBtn.href || getCardJobUrl(card),
            });
            log(`Held "${jobTitle.slice(0, 32)}" in Company tab (company website apply).`, "info");
            card.style.outline = "2px solid #2563eb";
            await sleep(800);
            continue;
          }
          log(`No active apply / interest button found for "${jobTitle.slice(0, 32)}". Skipping.`, "warn");
          runStats.skipped++;
          updateStats();
          card.style.outline = "";
          continue;
        }

        // Easy-apply path only — company-site CTAs are held, not auto-clicked.
        if (COMPANY_APPLY_REGEX.test((applyBtn.innerText || applyBtn.getAttribute("aria-label") || "").trim())) {
          holdMpCompanyJob({
            title: jobTitle,
            company: getCardCompany(card),
            url: applyBtn.href || getCardJobUrl(card),
          });
          log(`Held "${jobTitle.slice(0, 32)}" in Company tab (company website apply).`, "info");
          card.style.outline = "2px solid #2563eb";
          await sleep(800);
          continue;
        }

        const btnLabel = (applyBtn.innerText || "Apply").trim();
        log(`Clicking "${btnLabel}" for "${jobTitle.slice(0, 32)}"...`, "info");
        triggerClick(applyBtn);
        await sleep(2000);

        // 3. Check for application modal/popup or confirmation dialog
        const modal = document.querySelector(
          ".modal, [role='dialog'], .dialog, [data-testid*='modal'], .apply-modal, #applyModal, .popup-container, " +
          ".quickApplyPopup, .srp-login-app, .jobShareForm, .ant-modal, .ant-modal-content, .ant-drawer, " +
          ".ant-drawer-content, .ant-popconfirm, .ant-popover, [class*='Modal_' i], [class*='modal_' i], [class*='drawer_' i]"
        );

        if (modal && modal.offsetParent !== null) {
          log(`Application form detected. Auto-filling candidate profile...`, "info");

          // Handle multi-step questionnaire forms (up to 3 steps)
          for (let step = 0; step < 3; step++) {
            const filledCount = await fillModalFields(modal, cachedSettings);
            if (filledCount > 0) {
              log(`Auto-filled ${filledCount} fields in step ${step + 1}`, "info");
            }
            await sleep(1000);

            if (liveSubmit) {
              const submitBtn = modal.querySelector(
                "button[type='submit'], input[type='submit'], button.submit-button, [data-test*='submit'], button.btn-apply, button.primary-btn, .btnApply, button[data-testid*='send'], button[data-testid*='submit']"
              ) || [...modal.querySelectorAll("button, a.btn, [role='button']")].find((b) => {
                if (b.offsetParent === null || b.disabled) return false;
                const txt = (b.innerText || "").trim();
                return /^(submit|confirm|apply|send\s*application|apply\s*now|proceed|continue|next|send\s*interest|send|done|finish|connect)$/i.test(txt);
              });

              if (submitBtn) {
                const btnTxt = (submitBtn.innerText || "Submit").trim();
                log(`Clicking modal "${btnTxt}"...`, "info");
                triggerClick(submitBtn);
                await sleep(2200);

                // If modal closed, application completed
                if (!document.body.contains(modal) || modal.offsetParent === null) {
                  break;
                }
                // If it was a terminal action (not Next/Continue), finish loop
                if (!/^(next|continue|proceed)$/i.test(btnTxt)) {
                  break;
                }
              } else {
                break;
              }
            } else {
              break;
            }
          }
        }

        runStats.applied++;
        processedOnPage++;
        updateStats();
        log(`✓ Successfully applied for "${jobTitle.slice(0, 30)}"!`, "ok");
        card.style.outline = "2px solid #10b981";

        // Humanized pace delay (5 seconds between applications)
        log(`Pacing wait (5s) before next job...`, "info");
        await sleep(5000);
      }

      // Check pagination or Load More (Cutshort & infinite scroll portals)
      const nextBtn = document.querySelector(
        ".mqfisrp-arrow-right, .mqfisrp-right-arrow, a[rel='next'], button[aria-label*='Next' i], " +
        "[data-testid*='pagination-next'], .next-page, a.next, .pagination-next, [class*='loadMore' i], [class*='load-more' i]"
      ) || [...document.querySelectorAll("button, a.btn")].find((b) => {
        if (b.offsetParent === null || b.disabled) return false;
        if (b.closest("#mp-dock-panel, #mp-dock-toggle")) return false;
        return /^(load\s*more|view\s*more|show\s*more|show\s*more\s*jobs|next)$/i.test((b.innerText || "").trim());
      });

      if (nextBtn && nextBtn.offsetParent !== null && isRunning) {
        log(`Loading next batch of job listings...`, "info");
        triggerClick(nextBtn);
        await sleep(4000);
      } else if (isRunning) {
        // Trigger infinite scroll on dynamic SPA portals like Cutshort
        log(`Scrolling page to trigger infinite scroll for more jobs...`, "info");
        window.scrollBy({ top: 1000, behavior: "smooth" });
        await sleep(3500);
      }
    }

    setStatus("Idle", false);
    log(`Run stopped. Total Applied: ${runStats.applied}, Skipped: ${runStats.skipped}`, "info");
  }

  // ── Floating Docked Sidebar UI ─────────────────────────────────────────────
  function injectDockedPanel() {
    if (document.getElementById("mp-dock-panel")) return;

    // Edge Pill Toggle
    const toggle = document.createElement("button");
    toggle.id = "mp-dock-toggle";
    toggle.innerHTML = `<span>⚡</span> <span>AutoApply (${PLATFORM.name})</span>`;
    document.body.appendChild(toggle);

    // Main Sidebar Panel
    const panel = document.createElement("div");
    panel.id = "mp-dock-panel";
    // Auto-open by default or when #autoapply-open=1 is present
    const startCollapsed = localStorage.getItem("cpPanelClosedManual") === "1" && !window.location.hash.includes("autoapply-open=1");
    panel.className = startCollapsed ? "mp-collapsed" : "";
    panel.innerHTML = `
      <div class="mp-head">
        <div class="mp-brand">
          <div class="mp-logo-badge">⚡</div>
          <div>
            <div class="mp-title">AutoApply CV</div>
            <div class="mp-sub">${escapeHtml(PLATFORM.name)} Copilot</div>
          </div>
        </div>
        <div style="display:flex;align-items:center;gap:6px;">
          <div class="mp-status-badge" id="mp-status-badge">Idle</div>
          <button id="mp-close-btn" title="Collapse panel" style="background:transparent;border:0;font-size:16px;cursor:pointer;color:#64748b;padding:2px 6px;line-height:1;">✕</button>
        </div>
      </div>

      <div class="mp-controls">
        <div class="mp-btn-row">
          <button id="mp-btn-start" class="mp-btn mp-btn-start">▶ Start</button>
          <button id="mp-btn-pause" class="mp-btn mp-btn-pause">⏸ Pause</button>
          <button id="mp-btn-stop" class="mp-btn mp-btn-stop">⏹ Stop</button>
        </div>

        <div class="mp-switch-row">
          <span class="mp-switch-text">Live Auto Submit</span>
          <input type="checkbox" id="mp-live-toggle" checked style="cursor:pointer;" />
        </div>

        <div class="mp-stats-row mp-stats-row-3">
          <div class="mp-stat-card">
            <div class="mp-stat-num" id="mp-stat-applied">0</div>
            <div class="mp-stat-lbl">Applied</div>
          </div>
          <div class="mp-stat-card">
            <div class="mp-stat-num" id="mp-stat-skipped">0</div>
            <div class="mp-stat-lbl">Skipped</div>
          </div>
          <div class="mp-stat-card">
            <div class="mp-stat-num" id="mp-stat-company">0</div>
            <div class="mp-stat-lbl">Company</div>
          </div>
        </div>
      </div>

      <div class="mp-tabs">
        <button id="mp-tab-feed" class="mp-tab mp-active" type="button">Activity</button>
        <button id="mp-tab-company" class="mp-tab" type="button" title="Company website jobs held for manual apply">Company <b class="mp-tab-count" id="mp-count-company" hidden>0</b></button>
      </div>

      <div class="mp-log-wrap" id="mp-feed-wrap">
        <div class="mp-log-head">Real-Time Activity</div>
        <div class="mp-log-body" id="mp-log-body">
          <div class="mp-log-item mp-info">Ready on ${escapeHtml(PLATFORM.name)}. Click Start to begin auto-applying. Company-site jobs go to the Company tab.</div>
        </div>
      </div>
      <div class="mp-log-wrap" id="mp-company-wrap" hidden>
        <div class="mp-log-head">Company site · Manual apply</div>
        <div class="mp-log-body" id="mp-company-body"></div>
      </div>
    `;

    document.body.appendChild(panel);
    renderMpCompanyTab();

    // Close button click
    panel.querySelector("#mp-close-btn")?.addEventListener("click", () => {
      panel.classList.add("mp-collapsed");
      try { localStorage.setItem("cpPanelClosedManual", "1"); } catch {}
    });

    // Toggle click
    toggle.addEventListener("click", () => {
      panel.classList.toggle("mp-collapsed");
      if (!panel.classList.contains("mp-collapsed")) {
        try { localStorage.removeItem("cpPanelClosedManual"); } catch {}
      }
    });

    panel.querySelector("#mp-tab-feed")?.addEventListener("click", () => setMpTab("feed"));
    panel.querySelector("#mp-tab-company")?.addEventListener("click", () => setMpTab("company"));

    // Button actions
    panel.querySelector("#mp-btn-start").addEventListener("click", async () => {
      if (isRunning && isPaused) {
        isPaused = false;
        setStatus("Running", true);
        log("Resumed run.", "info");
        return;
      }
      if (isRunning) return;
      isRunning = true;
      isPaused = false;
      void runPlatformLoop();
    });

    panel.querySelector("#mp-btn-pause").addEventListener("click", () => {
      if (!isRunning) return;
      isPaused = !isPaused;
      setStatus(isPaused ? "Paused" : "Running", !isPaused);
      log(isPaused ? "Run paused." : "Run resumed.", "info");
    });

    panel.querySelector("#mp-btn-stop").addEventListener("click", () => {
      isRunning = false;
      isPaused = false;
      setStatus("Idle", false);
      log("Run stopped by user.", "warn");
    });

    panel.querySelector("#mp-live-toggle").addEventListener("change", (e) => {
      liveSubmit = Boolean(e.target.checked);
      log(`Live Submit set to: ${liveSubmit ? "ON (Auto-Submitting)" : "OFF (Dry Run Mode)"}`, "info");
    });
  }

  // ── Load Candidate Settings & Auto-Sanitize URLs ─────────────────────────
  async function init() {
    // If landed with #autoapply-open in the URL on platforms like Foundit, sanitize it so search returns results
    if (location.href.includes("#autoapply-open") || location.search.includes("#autoapply-open") || location.search.includes("%23autoapply-open")) {
      const cleanHref = location.href.replace(/(#|%23)autoapply-open.*/, "");
      if (cleanHref !== location.href) {
        window.history.replaceState(null, "", cleanHref);
      }
      // If the query parameter itself was mangled with #autoapply-open (e.g. query=full+stack+developer#autoapply-open)
      if (location.search.includes("#autoapply-open") || location.search.includes("%23autoapply-open")) {
        const cleanSearch = location.search.replace(/(#|%23)autoapply-open.*/, "");
        location.href = location.pathname + cleanSearch;
        return;
      }
    }

    try {
      const res = await new Promise((resolve) => {
        chrome.runtime.sendMessage({ type: "CP_LOAD_SETTINGS" }, (response) => {
          if (chrome.runtime.lastError || !response) resolve(null);
          else resolve(response.settings);
        });
      });
      cachedSettings = res;
    } catch {}

    if (!cachedSettings) {
      cachedSettings = await new Promise((resolve) => {
        chrome.storage.local.get(["cpSettings"], (items) => resolve(items.cpSettings || {}));
      });
    }

    injectDockedPanel();
  }

  if (document.readyState === "loading") {
    document.addEventListener("DOMContentLoaded", () => void init());
  } else {
    void init();
  }
})();
