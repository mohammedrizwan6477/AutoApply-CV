/*
 * LinkedIn Jobs auto-apply - part 08: answers
 *
 * Question label normalisation and canonical keys, value formatters (phone, numbers, salary, city,
 * name), and answers to common Easy Apply questions from the profile.
 *
 * Plain content script: every part shares one scope and loads in numeric order (see manifest.json).
 * Functions here may call functions from any part; only 29-init.js runs code at load time.
 * Map of all parts and functions: docs/CODE_MAP.md
 */

function normalizeLabel(value) {
  return String(value || "")
    .toLowerCase()
    .replace(/\s+/g, " ")
    .trim();
}

/**
 * A pick-one question written into a text box: "Current work mode: 1.Remote 2.Hybrid 3.Onsite 4.Not
 * working 5.Serving NP?" -> [{ n: "1", text: "Remote" }, ...]. Numbered 1, 2, 3... in order; [] otherwise.
 */
function labelEnumeratedOptions(label) {
  const text = String(label || "").replace(/\s+/g, " ");
  const found = [...text.matchAll(/(?:^|[\s:(,;-])(\d{1,2})\s*[.)\]:-]\s*([^\d]+?)(?=\s*(?:[,;/|]\s*)?\d{1,2}\s*[.)\]:-]\s*\S|\s*[?*.)]*\s*$)/g)];
  const options = [];
  for (const m of found) {
    const n = Number(m[1]);
    if (n !== options.length + 1) break;
    const optionText = m[2].replace(/[,;/|?*]+\s*$/, "").trim();
    if (!optionText || optionText.length > 60) break;
    options.push({ n: String(n), text: optionText });
  }
  return options.length >= 2 ? options : [];
}

/**
 * Short forms recruiters use in questions, written out so the usual rules match them:
 * "What is your official NP?" -> "... notice period?". Not inside a numbered list of choices
 * ("5.Serving NP" is a choice, the question is about something else).
 */
function expandQuestionAbbreviations(text) {
  if (labelEnumeratedOptions(text).length) return String(text || "");
  return String(text || "")
    .replace(/\bNP\b/gi, "notice period")
    .replace(/\bLWD\b/gi, "last working day")
    .replace(/\bYOE\b/gi, "years of experience");
}

function canonicalQuestionKey(label) {
  const n = expandQuestionAbbreviations(label)
    .toLowerCase()
    .replace(/[^a-z0-9\s]/g, " ")
    .replace(/\s+/g, " ")
    .trim();
  if (!n) return "";
  if (n === "full name" || n === "full legal name" || n === "legal name") return "full_name";
  if (n === "first name" || n === "given name") return "first_name";
  if (n === "last name" || n === "family name" || n === "surname") return "last_name";
  if (n === "email" || n === "email address") return "email_address";
  if (n === "phone" || n === "phone number" || n === "mobile phone" || n === "mobile phone number" || n === "contact number") {
    return "phone_number";
  }
  if (n.includes("linkedin") && (n.includes("profile") || n.includes("url"))) return "linkedin_url";
  if (n.includes("portfolio") && (n.includes("url") || n.includes("website") || n.includes("site") || n === "portfolio")) {
    return "portfolio_url";
  }
  if (n === "current city" || n === "city" || n.includes("location city") || n.includes("city state")) {
    return "current_city";
  }
  if (n === "state" || n === "state region" || n === "region") return "state_region";
  if (n === "country") return "country";
  if (
    ((n.includes("authorized") && n.includes("work")) ||
      (n.includes("eligible") && n.includes("work")) ||
      (n.includes("work") && n.includes("authorization"))) &&
    (n.includes("united states") || n.includes("u s") || n.includes("us"))
  ) {
    return "work_authorization_us";
  }
  if ((n.includes("visa") && n.includes("sponsorship")) || (n.includes("require") && n.includes("sponsorship"))) {
    return "visa_sponsorship_required";
  }
  if (n.includes("onsite") || n.includes("on site")) return "comfortable_working_onsite";
  if (n.includes("commut")) return "comfortable_commuting";
  if (n.includes("relocat")) return "comfortable_relocation";
  if ((n.includes("salary") || n.includes("compensation") || n.includes("pay")) && n.includes("expect")) {
    return "expected_salary";
  }
  if (n.includes("year") && n.includes("experience")) return "years_of_experience";
  if (n.includes("bachelor") && n.includes("degree")) return "bachelors_degree_completed";
  if (n.includes("english") && n.includes("proficiency")) return "english_proficiency";
  if (n.includes("confidence") && n.includes("level")) return "cp_pref_confidence_level";
  if (n.includes("notice") && n.includes("period")) return "notice_period_days";
  if (n.includes("start") && n.includes("date")) return "start_date_availability";
  return n.replace(/[^a-z0-9]+/g, "_").replace(/^_+|_+$/g, "").slice(0, 120);
}

function questionKeyFromLabel(label) {
  return canonicalQuestionKey(label);
}

function cleanQuestionLabel(value) {
  const text = String(value || "")
    .replace(/\s+/g, " ")
    .replace(/\u00a0/g, " ")
    .replace(/\*/g, " ")
    .replace(/\s+/g, " ")
    .trim();
  // LinkedIn puts the label in the page twice (visible + screen reader): "Location (city)Location (city)".
  const doubled = text.match(/^(.{3,}?)\s*\1$/);
  return doubled ? doubled[1].trim() : text;
}

/**
 * "Tell us about your experience with 3PL." / "Describe a project ..." wants written text, not a number of
 * years, even though it says "experience". A question that names years / how long / how many stays numeric
 * ("What is your total years of experience?").
 */
function isNarrativeQuestion(label) {
  const l = normalizeLabel(label);
  if (/\byears?\b|\bmonths?\b|\bhow (long|many|much)\b/.test(l)) return false;
  return /^(please )?(tell|describe|explain|share|walk|talk|briefly|summari[sz]e|give|provide|outline|elaborate|write|what|why|how (did|do|would|have|has|are|is) )/.test(l);
}

// The user's own profile link (linkedin.com/in/<them>/), for "LinkedIn" / "LinkedIn profile" questions when
// the dashboard has none. LinkedIn redirects /in/me/ to it. Remembered in localStorage.
const OWN_PROFILE_URL_KEY = "cpOwnLinkedInProfileUrl";
let ownLinkedInProfileUrl = "";

async function loadOwnLinkedInProfileUrl() {
  try {
    ownLinkedInProfileUrl = localStorage.getItem(OWN_PROFILE_URL_KEY) || "";
  } catch { /* ignore */ }
  if (ownLinkedInProfileUrl) return ownLinkedInProfileUrl;
  try {
    const res = await fetch("https://www.linkedin.com/in/me/", { method: "HEAD", credentials: "include", redirect: "follow" });
    const slug = String(res.url || "").match(/linkedin\.com\/in\/([^/?#]+)/i)?.[1] || "";
    if (slug && slug.toLowerCase() !== "me") {
      ownLinkedInProfileUrl = `https://www.linkedin.com/in/${slug}/`;
      try {
        localStorage.setItem(OWN_PROFILE_URL_KEY, ownLinkedInProfileUrl);
      } catch { /* ignore */ }
    }
  } catch { /* offline or logged out: the question stays for the user */ }
  return ownLinkedInProfileUrl;
}

function getQuestionLabel(block) {
  if (!block) return "";
  // A block shared by several questions (class-free layouts): return the label of the FIRST control,
  // which is the one fillQuestionBlock fills; the longest-label rule below could pick another
  // question's label and put its answer into the wrong field.
  if (typeof countQuestionsIn === "function" && countQuestionsIn(block) > 1) {
    const first = block.querySelector(QUESTION_CONTROL_SELECTOR);
    const root = first?.getRootNode?.() || document;
    const own =
      (first?.id && block.querySelector(`label[for="${CSS.escape(first.id)}"]`)?.textContent) ||
      first?.getAttribute("aria-label") ||
      String(first?.getAttribute("aria-labelledby") || "")
        .split(/\s+/)
        .map((id) => (root.getElementById?.(id) || document.getElementById(id))?.textContent || "")
        .join(" ") ||
      first?.closest("label")?.textContent ||
      "";
    return cleanQuestionLabel(own);
  }
  const candidates = [];
  const labelNodes = block.querySelectorAll(
    "label, legend, .fb-dash-form-element__label, .artdeco-text-input--label, [data-test-form-builder-radio-button-form-component__title], [class*='label']"
  );
  for (const el of labelNodes) {
    const text = cleanQuestionLabel(el.textContent || "");
    if (text) candidates.push(text);
  }

  const inputLike = block.querySelector(
    "input:not([type='hidden']), textarea, select, [role='combobox'], button[aria-haspopup='listbox'], [aria-labelledby]"
  );
  if (inputLike) {
    const ariaLabel = cleanQuestionLabel(inputLike.getAttribute("aria-label") || "");
    if (ariaLabel) candidates.push(ariaLabel);
    const labelledBy = String(inputLike.getAttribute("aria-labelledby") || "").trim();
    if (labelledBy) {
      for (const id of labelledBy.split(/\s+/g)) {
        const el = document.getElementById(id);
        const txt = cleanQuestionLabel(el?.textContent || "");
        if (txt) candidates.push(txt);
      }
    }
  }

  if (!candidates.length) return "";
  candidates.sort((a, b) => b.length - a.length);
  return candidates[0];
}

function normalizePhoneForInput(value) {
  const raw = String(value || "").trim();
  if (!raw) return "";
  const digits = raw.replace(/[^\d]/g, "");
  // LinkedIn has a separate country-code dropdown, so the field must hold the national number only:
  // "+91 98055 59015" / "919805559015" / "09805559015" -> "9805559015" (India, 10 digits).
  if (digits.length === 12 && digits.startsWith("91")) return digits.slice(2);
  if (digits.length === 11 && digits.startsWith("0")) return digits.slice(1);
  return digits;
}

function normalizeNumberString(value) {
  const raw = String(value || "").trim();
  if (!raw) return "";
  const cleaned = raw.replace(/[^\d.]/g, "");
  if (!cleaned) return "";
  const n = Number(cleaned);
  if (!Number.isFinite(n)) return "";
  return String(Math.max(0, Math.round(n)));
}

function normalizeAmount(value) {
  const raw = String(value || "").trim();
  if (!raw) return null;
  const cleaned = raw.replace(/[^\d.]/g, "");
  if (!cleaned) return null;
  const n = Number(cleaned);
  if (!Number.isFinite(n) || n < 0) return null;
  return n;
}

function formatNumericAnswer(value, maxFractionDigits = 2) {
  const n = Number(value);
  if (!Number.isFinite(n)) return "";
  const rounded = Number(n.toFixed(maxFractionDigits));
  return String(rounded);
}

/** Annual CTC in INR. Values under 1000 are treated as LPA (e.g. "9" → 900000). */
function annualSalaryRupees(settings, useCurrent) {
  let amount = normalizeAmount(useCurrent ? settings.currentCtc : settings.desiredSalary);
  if (amount === null) amount = normalizeAmount(useCurrent ? settings.desiredSalary : settings.currentCtc);
  if (amount === null) return null;
  if (amount > 0 && amount < 1000) amount *= 100000;
  return amount;
}

/**
 * Salary/compensation in the unit the question asks for.
 * Profile stores annual INR (or LPA); monthly fields must get annual/12, never the raw annual figure.
 */
function getSalaryAnswer(label, settings) {
  const l = normalizeLabel(label);
  const useCurrent =
    /\b(current|present|drawn|existing|cctc)\b/.test(l) && !/\b(expect|desired|target|looking|ectc)\b/.test(l);
  const annual = annualSalaryRupees(settings, useCurrent);
  if (annual === null) return "";
  // Hourly (rare on India forms).
  if (/\b(hour|hourly|per hour|\/\s*hr)\b/.test(l)) return formatNumericAnswer(annual / 2080, 2);
  // Monthly / in-hand / take-home — never fill annual CTC here.
  if (
    /\b(month|monthly|per month|pm\b|\/\s*mo|in[- ]?hand|take[- ]?home)\b/.test(l) &&
    !/\b(lakh|lac|lpa|annual|year(?:ly)?|annum|per year)\b/.test(l)
  ) {
    return String(Math.round(annual / 12));
  }
  if (/\b(lakh|lac|lpa)\b/.test(l)) return formatNumericAnswer(annual / 100000, 2);
  return String(Math.round(annual));
}

function normalizeCityAnswer(currentCityValue, workLocationValue = "") {
  const source = String(currentCityValue || "").trim() || String(workLocationValue || "").trim();
  if (!source) return "";
  const noParen = source.split("(", 1)[0].trim();
  const firstPart = noParen.split(",", 1)[0].trim();
  const normalized = normalizeLabel(firstPart);
  // States / countries are not cities — leave blank so callers fall back to a real city.
  if (
    !firstPart ||
    ["remote", "united states", "usa", "india", "worldwide", "maharashtra", "karnataka", "telangana", "andhra pradesh", "tamil nadu"].includes(normalized)
  ) {
    return "";
  }
  return firstPart;
}

/** Yes/No for work-authorization questions, country-aware (India candidate ≠ US citizen). */
function getWorkAuthorizationAnswer(label, settings) {
  const l = normalizeLabel(label);
  const asksUs = /\b(united states|u\.?s\.?a?|america)\b/.test(l) || /\bus\b.*\b(work|authori|eligib|citizen)/.test(l);
  if (asksUs) {
    return String(settings.workAuthorizationUS || settings.usCitizenship || "No").trim() || "No";
  }
  if (/\b(india|indian)\b/.test(l)) {
    return String(settings.workAuthorization || "Yes").trim() || "Yes";
  }
  // Generic "authorized to work" for an India-based candidate applying locally → Yes.
  return String(settings.workAuthorization || "Yes").trim() || "Yes";
}

/** Preferred city list from profile (filterLocations / screeningAnswers). */
function getPreferredLocationsAnswer(settings) {
  const fromScreening = String(settings?.screeningAnswers?.preferred_locations || "").trim();
  if (fromScreening) return fromScreening;
  const list = Array.isArray(settings?.filterLocations) ? settings.filterLocations.filter(Boolean) : [];
  if (list.length) return list.join(", ");
  return "Pune, Mumbai, Hyderabad, Bengaluru, Remote";
}

/** Age in whole years from YYYY-MM-DD (or empty). */
function ageFromDateOfBirth(dob, asOf = new Date()) {
  const m = String(dob || "").match(/^(\d{4})-(\d{2})-(\d{2})$/);
  if (!m) return "";
  const birth = new Date(Number(m[1]), Number(m[2]) - 1, Number(m[3]));
  if (Number.isNaN(birth.getTime())) return "";
  let age = asOf.getFullYear() - birth.getFullYear();
  const beforeBirthday =
    asOf.getMonth() < birth.getMonth() || (asOf.getMonth() === birth.getMonth() && asOf.getDate() < birth.getDate());
  if (beforeBirthday) age -= 1;
  return age >= 0 && age < 120 ? String(age) : "";
}

function buildFullName(settings) {
  const explicit = String(settings.fullName || "").trim();
  if (explicit) return explicit;
  return [settings.firstName, settings.middleName, settings.lastName]
    .map((v) => String(v || "").trim())
    .filter(Boolean)
    .join(" ")
    .trim();
}

function visibleText(el) {
  return normalizeLabel(el?.textContent || el?.innerText || "");
}

function isMarketingConsentQuestion(label) {
  const l = normalizeLabel(label);
  return (
    (l.includes("receive") && (l.includes("email") || l.includes("text") || l.includes("phone"))) ||
    l.includes("matching opportunities") ||
    l.includes("prerecorded voice")
  );
}

function answerCommonQuestion(label, settings) {
  const l = normalizeLabel(expandQuestionAbbreviations(label));
  const key = questionKeyFromLabel(l);

  const fullName = buildFullName(settings);
  const currentCity =
    normalizeCityAnswer(settings.currentCity, currentJobContext?.workLocation) ||
    normalizeCityAnswer(settings.currentCity) ||
    String(settings.currentCity || "").trim() ||
    "Pune";
  const yearsValue =
    String(settings.yearsOfExperienceAnswer || "").trim() ||
    (Number(settings.currentExperience) >= 0 ? String(Number(settings.currentExperience)) : "3.8");
  const noticeRaw = settings.noticePeriodDays;
  const noticeDays =
    noticeRaw === 0 || noticeRaw === "0"
      ? "0"
      : normalizeNumberString(noticeRaw) || "0";
  const noticeMonths = String(Math.floor(Number(noticeDays) / 30));
  const noticeWeeks = String(Math.floor(Number(noticeDays) / 7));
  const servingNotice =
    String(settings.servingNoticePeriod || "").trim() ||
    (noticeDays === "0" ? "No" : "Yes");

  const identityKeys = new Set(["full_name", "first_name", "last_name", "phone_number", "email_address", "linkedin_url"]);
  const manualByKey = settings?.screeningAnswers?.[key];
  const manualByLabel = settings?.screeningAnswers?.[l];
  const manualValue = manualByKey ? String(manualByKey) : manualByLabel ? String(manualByLabel) : "";
  // Prefer explicit profile fields over screeningAnswers for identity fields to avoid bad/stale overrides.
  if (manualValue && !identityKeys.has(String(key || "").trim())) return manualValue;

  // 1. Visa sponsorship & Work Authorization (country-aware)
  if (
    (l.includes("visa") && l.includes("sponsor")) ||
    l.includes("require sponsorship") ||
    l.includes("need sponsorship") ||
    (l.includes("sponsorship") && !l.includes("citizen"))
  ) {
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
    return getWorkAuthorizationAnswer(l, settings);
  }

  // 2. Skill-specific / overall experience (never invent years for unmatched stacks)
  if ((l.includes("experience") || l.includes("years of work") || l.includes("how many years")) && !isNarrativeQuestion(l)) {
    const unmatched = typeof findUnmatchedSkillInQuestion === "function" ? findUnmatchedSkillInQuestion(label, settings) : null;
    if (unmatched) {
      if (/\b(year|how many|how long|level|count)\b/.test(l)) return "0";
      return "No";
    }
    const skillMatch = l.match(/(?:with|in|using|experience with|knowledge of|working with)\s+([^?.,]+)/i);
    if (skillMatch && skillMatch[1]) {
      const skillName = normalizeLabel(skillMatch[1].trim());
      const skillKey = questionKeyFromLabel(skillName);
      const skillExpKey = `${skillName.replace(/\s+/g, "_")}_experience`;
      if (settings?.screeningAnswers) {
        for (const k of [skillKey, skillName, skillExpKey, `${skillName}_experience`, `years_${skillName}`]) {
          if (k && !isBlankValue(settings.screeningAnswers[k])) {
            const raw = String(settings.screeningAnswers[k]);
            return /\d/.test(raw) ? (raw.match(/-?\d+(\.\d+)?/) || [raw])[0] : raw;
          }
        }
        for (const [k, v] of Object.entries(settings.screeningAnswers)) {
          const kNorm = normalizeLabel(k).replace(/_/g, " ");
          if ((kNorm.includes(skillName) || skillName.includes(kNorm)) && kNorm.includes("experience") && !isBlankValue(v)) {
            const raw = String(v);
            return /\d/.test(raw) ? (raw.match(/-?\d+(\.\d+)?/) || [raw])[0] : raw;
          }
        }
      }
      const skills = Array.isArray(settings?.skills) ? settings.skills.map((s) => normalizeLabel(s)) : [];
      const known = skills.some((s) => s && (s.includes(skillName) || skillName.includes(s) || s.replace(/\.| /g, "") === skillName.replace(/\.| /g, "")));
      if (!known && skillName.length >= 2 && !/\b(software|development|it|web|frontend|backend|full stack|overall|total|professional|industry|work)\b/.test(skillName)) {
        return "0";
      }
    }
    return yearsValue.replace(/[^\d.]/g, "") || yearsValue;
  }

  // 3. Education levels & degree completion (resume: B.Com + PG Diploma, not Master's)
  if (l.includes("bachelor") || l.includes("undergraduate") || l.includes("b.tech") || l.includes("b.com") || l.includes("bs degree") || l.includes("ba degree")) {
    return settings.screeningAnswers?.["bachelors_degree_completed"] || "Yes";
  }
  if (l.includes("master") || l.includes("postgraduate") || l.includes("ms degree") || l.includes("mba") || l.includes("m.tech")) {
    if (settings.screeningAnswers?.["masters_degree_completed"] != null) return String(settings.screeningAnswers.masters_degree_completed);
    return settings.didMasters ? "Yes" : "No";
  }
  if (l.includes("high school") || l.includes("ged") || l.includes("secondary education")) {
    return "Yes";
  }
  if (l.includes("highest") && (l.includes("education") || l.includes("degree") || l.includes("level of education"))) {
    return settings.educationLevel || "Bachelor's Degree";
  }
  if ((l.includes("education") || l.includes("qualification") || l.includes("degree")) && !l.includes("year")) {
    return settings.educationLevel || "Bachelor's Degree";
  }

  // 4. Commute, On-site, and Relocation
  if (l.includes("commute") || l.includes("commuting") || l.includes("reliable transportation") || l.includes("travel to")) {
    return settings.screeningAnswers?.["comfortable_commuting"] || "Yes";
  }
  if (l.includes("on-site") || l.includes("onsite") || l.includes("in-person") || l.includes("in office") || l.includes("hybrid") || l.includes("work location")) {
    return settings.screeningAnswers?.["comfortable_working_onsite"] || "Yes";
  }
  if (l.includes("relocate") || l.includes("relocation") || l.includes("willing to move")) {
    return settings.screeningAnswers?.["comfortable_relocation"] || settings.screeningAnswers?.["willing_to_relocate"] || settings.openToRelocation || "Yes";
  }
  if (l.includes("preferred") && (l.includes("location") || l.includes("city") || l.includes("cities"))) {
    return getPreferredLocationsAnswer(settings);
  }

  // 5. Background Checks, Drug Test, Driver's License
  if (l.includes("background check") || l.includes("background screening") || l.includes("background investigation")) {
    return settings.screeningAnswers?.["willing_background_check"] || "Yes";
  }
  if (l.includes("drug test") || l.includes("drug screen") || l.includes("drug screening")) {
    return settings.screeningAnswers?.["willing_drug_test"] || "Yes";
  }
  if (l.includes("driver") || l.includes("driver's license") || l.includes("driving license") || l.includes("valid license")) {
    return settings.screeningAnswers?.["valid_drivers_license"] || "Yes";
  }

  // 6. Language & English Proficiency
  if (l.includes("english") || l.includes("language proficiency") || l.includes("fluent in english") || l.includes("english proficiency")) {
    return settings.englishProficiency || settings.screeningAnswers?.["english_proficiency"] || "Professional";
  }

  // 7. Demographics & EEO
  if (l.includes("protected") && l.includes("veteran")) return settings.veteranStatus || "I am not a protected veteran";
  if (l.includes("veteran")) return settings.veteranStatus || "No";
  if (l.includes("disability") || l.includes("handicapped")) return settings.disabilityStatus || "No, I don't have a disability";
  if (l.includes("gender") || l.includes("sex")) return settings.gender || "Male";
  if (l.includes("ethnicity") || l.includes("race")) return settings.ethnicity || "";
  if (l.includes("nationality")) return settings.nationality || "Indian";
  if (isMarketingConsentQuestion(l)) {
    return settings.marketingConsent || "Yes";
  }

  // 8. Notice Period, LWD, DOB & Availability
  if (/\b(last working (date|day)|lwd|relieving date|leaving date)\b/.test(l)) {
    return settings.lastWorkingDate || (noticeDays === "0" ? "Immediate" : "");
  }
  if (/\bserving notice\b/.test(l)) return servingNotice;
  if (l.includes("notice")) {
    if (l.includes("month")) return noticeMonths;
    if (l.includes("week")) return noticeWeeks;
    if (noticeDays === "0" && !/\b(day|number|numeric)\b/.test(l)) return "Immediate";
    return noticeDays;
  }
  if (l.includes("available immediately") || l.includes("start immediately") || l.includes("immediate joiner")) {
    return noticeDays === "0" || Number(noticeDays) <= 7 ? "Yes" : "No";
  }
  if (l.includes("start date") || l.includes("when can you start") || l.includes("how soon can you start") || l.includes("earliest start")) {
    return noticeDays === "0" || Number(noticeDays) <= 7 ? "Immediately" : `${noticeDays} days`;
  }
  if (/\b(date of birth|dob|birth date|birthday)\b/.test(l)) {
    const dob = String(settings.dateOfBirth || "").trim();
    if (/^\d{4}-\d{2}-\d{2}$/.test(dob)) {
      const [y, m, d] = dob.split("-");
      return `${d}/${m}/${y}`;
    }
    return dob || settings.screeningAnswers?.date_of_birth || "";
  }
  if (/\b(your age|candidate age|what is your age)\b/.test(l) && !l.includes("experience")) {
    return ageFromDateOfBirth(settings.dateOfBirth) || "29";
  }

  // 9. Compensation
  if (l.includes("salary") || l.includes("compensation") || l.includes("ctc") || l.includes("pay") || l.includes("hourly rate")) {
    return getSalaryAnswer(l, settings);
  }

  // 10. Contact & Profile Information
  if (l.includes("phone country code") || l.includes("country code") || l.includes("phone code") || l.includes("dial code")) {
    return settings.phoneCountryCode || "91";
  }
  if (l.includes("phone") || l.includes("mobile") || l.includes("telephone") || l.includes("contact number") || l.includes("cell")) {
    return normalizePhoneForInput(settings.phoneNumber || "");
  }
  if (l.includes("current") && (l.includes("title") || l.includes("designation") || l.includes("role") || l.includes("job title"))) {
    return settings.currentJobTitle || "Full Stack Developer";
  }
  if (l.includes("preferred") && (l.includes("city") || l.includes("location") || l.includes("cities"))) {
    return getPreferredLocationsAnswer(settings);
  }
  if (l.includes("location") || l.includes("city")) return currentCity;
  if (l.includes("email")) return settings.contactEmail || "";
  if (l.includes("signature")) return fullName || settings.fullName || "";
  if (l.includes("name")) {
    if (l.includes("full") || l.includes("legal")) return fullName || settings.fullName || "";
    if (l.includes("first") && !l.includes("last")) return settings.firstName || "";
    if (l.includes("middle") && !l.includes("last")) return settings.middleName || "";
    if (l.includes("last") && !l.includes("first")) return settings.lastName || "";
    if (l.includes("employer") || l.includes("company")) return settings.recentEmployer || "";
    return fullName || settings.fullName || "";
  }
  if (l.includes("linkedin")) return settings.linkedinUrl || ownLinkedInProfileUrl || "";
  if (/\b(github|git\s*hub|git\s*repo|repository link)\b/.test(l)) return settings.githubUrl || "";
  if (l.includes("website") || l.includes("blog") || l.includes("portfolio") || l.includes("personal site")) {
    return settings.websiteUrl || "";
  }
  if (l.includes("scale of 1-10") || l.includes("confidence level")) return settings.confidenceLevel || "9";
  if ((l.includes("hear") || l.includes("come across")) && l.includes("this") && (l.includes("job") || l.includes("position") || l.includes("role"))) {
    return "LinkedIn";
  }
  if (l.includes("headline")) {
    return settings.linkedinHeadline || "Full Stack Developer | Software Engineer | React.js | Next.js | Node.js | TypeScript";
  }
  if (
    l.includes("description") ||
    l.includes("describe your") ||
    l.includes("brief description") ||
    l.includes("work description") ||
    l.includes("summary") ||
    l.includes("about yourself") ||
    l.includes("about you") ||
    l.includes("bio")
  ) {
    const userSummary =
      settings.linkedinSummary ||
      settings.professionalSummary ||
      settings.coverLetter ||
      settings.screeningAnswers?.["description"] ||
      settings.screeningAnswers?.["summary"] ||
      settings.screeningAnswers?.["profile_summary"] ||
      "";
    if (userSummary) return userSummary;
  }
  if (l.includes("cover")) return settings.coverLetter || settings.professionalSummary || "";
  if (l.includes("street") || l.includes("address")) {
    return settings.streetAddress || `${currentCity}, ${settings.stateRegion || "Maharashtra"}, ${settings.country || "India"}`;
  }
  if (l.includes("state") || l.includes("province") || l.includes("region")) return settings.stateRegion || "Maharashtra";
  if (l.includes("zip") || l.includes("postal") || l.includes("pincode") || l.includes("pin code")) return settings.postalCode || "431601";
  if (l.includes("country")) return settings.country || "India";
  return "";
}
