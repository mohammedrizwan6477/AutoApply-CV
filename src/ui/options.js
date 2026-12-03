/*
 * REA AutoApply - Minimal Platform & Cold Email Settings Script
 * Platform-driven skills/experience matching + cold email finder + safety controls
 */

async function sendMessage(message) {
  return new Promise((resolve) => {
    try {
      chrome.runtime.sendMessage(message, (response) => {
        void chrome.runtime.lastError;
        resolve(response || { ok: false, error: "No response" });
      });
    } catch (err) {
      resolve({ ok: false, error: err?.message || String(err) });
    }
  });
}

function parseList(raw) {
  if (Array.isArray(raw)) return raw.map(s => String(s).trim()).filter(Boolean);
  if (typeof raw !== "string") return [];
  return raw
    .split(/[\n,]/)
    .map(s => s.trim())
    .filter(Boolean);
}

function settingElements() {
  return Array.from(document.querySelectorAll("[data-setting]"));
}

function writeField(el, value) {
  const kind = el.dataset.kind || "text";
  if (kind === "check") {
    el.checked = Boolean(value);
    return;
  }
  if (kind === "list") {
    if (Array.isArray(value)) el.value = value.join(", ");
    else if (typeof value === "string") el.value = value;
    return;
  }
  if (value !== undefined && value !== null) {
    el.value = String(value);
  }
}

function readField(el) {
  const kind = el.dataset.kind || "text";
  if (kind === "check") return Boolean(el.checked);
  if (kind === "list") return parseList(el.value);
  if (kind === "number") {
    const n = parseFloat(el.value);
    return Number.isFinite(n) ? n : 0;
  }
  return String(el.value || "").trim();
}

function setForm(settings) {
  if (!settings || typeof settings !== "object") return;
  for (const el of settingElements()) {
    writeField(el, settings[el.dataset.setting]);
  }
}

function readForm() {
  const settings = {};
  for (const el of settingElements()) {
    settings[el.dataset.setting] = readField(el);
  }
  if (settings.currentExperience != null) {
    settings.yearsOfExperienceAnswer = String(settings.currentExperience);
  }
  if (!settings.emailKeywords || !settings.emailKeywords.length) {
    settings.emailKeywords = settings.skills || [];
  }
  // Live auto-submit requires explicit acknowledgement; otherwise force dry run.
  if (settings.autoSubmit && !settings.liveModeAcknowledged) {
    settings.autoSubmit = false;
    settings.dryRun = true;
  }
  if (settings.autoSubmit) {
    settings.dryRun = false;
    settings.pauseBeforeSubmit = false;
  } else if (settings.dryRun === undefined) {
    settings.dryRun = true;
  }
  return settings;
}

function setStatus(text, ok = true) {
  const statusEl = document.getElementById("saveStatus");
  if (!statusEl) return;
  statusEl.textContent = text;
  statusEl.style.color = ok ? "#16a34a" : "#dc2626";
  setTimeout(() => {
    if (statusEl.textContent === text) statusEl.textContent = "";
  }, 4000);
}

async function init() {
  const loaded = await sendMessage({ type: "CP_LOAD_SETTINGS" });
  const settings = loaded?.ok && loaded.settings ? loaded.settings : {};

  let emailSettings = {};
  if (typeof chrome !== "undefined" && chrome.storage?.local) {
    const data = await chrome.storage.local.get("emailSettings");
    emailSettings = data.emailSettings || {};
  }

  const defaultSubject = "Application for {job_title} - Mohammed Rizwan (Full Stack Developer | 3 Years 8 Months Exp)";
  const defaultMessage = `Hi {name},

I found your email on LinkedIn via your hiring post regarding the {job_title} role at {company} and wanted to reach out to you directly.

I'm Mohammed Rizwan, a Full Stack Developer with 3 years 8 months of experience in React.js, Next.js, TypeScript, Node.js, Express.js, GraphQL, REST APIs, and PostgreSQL.

I'm actively looking for a new role and would love to be considered for open {job_title} positions on your team. My verified work samples and credentials:

• Portfolio: https://mrizwan-portfolio-dev.vercel.app
• GitHub: https://github.com/mohammedrizwan6477
• LinkedIn: https://linkedin.com/in/mohammedrizwan6477

Could we schedule a quick 10-minute chat this week? I'd really appreciate the opportunity.

Thanks & Regards,
Mohammed Rizwan | +91 9960556477
Full Stack Developer | mohammedrizwan6477@gmail.com`;

  const isMock = (str) => /alex\s*morgan|alex-morgan|example\.com|9876543210/i.test(String(str || ""));

  let userSub = settings.emailSubjectTemplate || emailSettings.subjectTemplate || "";
  let userMsg = settings.emailMessageTemplate || emailSettings.messageTemplate || "";

  if (!userSub || isMock(userSub) || userSub.includes("{name}") || userSub.includes("3.8 Yrs") || userSub === "Application for {job_title} - Mohammed Rizwan") {
    userSub = defaultSubject;
  }
  if (!userMsg || isMock(userMsg) || userMsg.includes("3.8 years") || userMsg.includes("I have hands-on experience with {skills}") || userMsg.length < 80) {
    userMsg = defaultMessage;
  }

  let userFullName = settings.fullName;
  if (!userFullName || isMock(userFullName)) userFullName = "Mohammed Rizwan";

  let userEmail = settings.contactEmail;
  if (!userEmail || isMock(userEmail)) userEmail = "mohammedrizwan6477@gmail.com";

  let userPhone = settings.phoneNumber;
  if (!userPhone || isMock(userPhone) || userPhone === "9876543210") userPhone = "9960556477";

  let userPortfolio = settings.websiteUrl;
  if (!userPortfolio || isMock(userPortfolio)) userPortfolio = "https://mrizwan-portfolio-dev.vercel.app";

  let userLinkedin = settings.linkedinUrl;
  if (!userLinkedin || isMock(userLinkedin)) userLinkedin = "https://linkedin.com/in/mohammedrizwan6477";

  let userGithub = settings.githubUrl;
  if (!userGithub || isMock(userGithub)) userGithub = "https://github.com/mohammedrizwan6477";

  const merged = {
    ...settings,
    fullName: userFullName,
    contactEmail: userEmail,
    phoneNumber: userPhone,
    phoneCountryCode: "91",
    websiteUrl: userPortfolio,
    linkedinUrl: userLinkedin,
    githubUrl: userGithub,
    resumeUrl: userPortfolio,
    emailSubjectTemplate: userSub,
    emailMessageTemplate: userMsg,
    emailClient: settings.emailClient || emailSettings.emailClient || "gmail_web",
    autoSendEmail: settings.autoSendEmail !== undefined
      ? Boolean(settings.autoSendEmail)
      : (emailSettings.autoSendEmail !== undefined ? Boolean(emailSettings.autoSendEmail) : false),
    dryRun: settings.dryRun !== undefined ? Boolean(settings.dryRun) : true,
    autoSubmit: settings.autoSubmit !== undefined ? Boolean(settings.autoSubmit) : false,
    liveModeAcknowledged: Boolean(settings.liveModeAcknowledged),
    enableAiModel: settings.enableAiModel !== undefined ? Boolean(settings.enableAiModel) : true,
    aiProvider: settings.aiProvider || "groq",
    groqApiKey: settings.groqApiKey || ""
  };

  // Never leave live submit on without acknowledgement.
  if (merged.autoSubmit && !merged.liveModeAcknowledged) {
    merged.autoSubmit = false;
    merged.dryRun = true;
  }

  setForm(merged);

  const form = document.getElementById("settings-form");
  if (form) {
    form.addEventListener("submit", async (e) => {
      e.preventDefault();
      const current = readForm();
      if (current.autoSubmit && !current.liveModeAcknowledged) {
        setStatus("Turn on “I understand live submit risk” before Live Auto-Submit.", false);
        return;
      }
      const nextSettings = { ...settings, ...current };
      const saved = await sendMessage({ type: "CP_SAVE_SETTINGS", settings: nextSettings });
      if (saved?.ok) {
        setStatus("✓ Settings & Cold Email preferences saved!", true);
      } else {
        setStatus(`Failed to save: ${saved?.error || "Unknown error"}`, false);
      }
    });
  }

  const testAiBtn = document.getElementById("testAiBtn");
  const aiTestStatus = document.getElementById("aiTestStatus");
  if (testAiBtn) {
    testAiBtn.addEventListener("click", async () => {
      if (aiTestStatus) {
        aiTestStatus.textContent = "Testing…";
        aiTestStatus.style.color = "#64748b";
      }
      const current = readForm();
      const res = await sendMessage({
        type: "CP_TEST_AI_MODEL",
        settings: {
          aiProvider: current.aiProvider,
          enableAiModel: true,
          groqApiKey: current.groqApiKey
        }
      });
      if (aiTestStatus) {
        if (res?.ok) {
          aiTestStatus.style.color = "#16a34a";
          aiTestStatus.textContent = `OK via ${res.provider}/${res.model} (${res.elapsedMs}ms): ${String(res.answer || "").slice(0, 40)}`;
        } else {
          aiTestStatus.style.color = "#dc2626";
          aiTestStatus.textContent = res?.error || "AI test failed";
        }
      }
    });
  }
}

document.addEventListener("DOMContentLoaded", () => {
  init().catch((err) => console.error("Init error:", err));
});
