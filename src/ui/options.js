function sendMessage(message) {
  return new Promise((resolve) => {
    try {
      chrome.runtime.sendMessage(message, (res) => {
        const err = chrome.runtime?.lastError;
        if (err) {
          resolve({ ok: false, error: err.message || "Extension unavailable" });
          return;
        }
        resolve(res || { ok: false });
      });
    } catch (e) {
      resolve({ ok: false, error: e?.message || "Extension unavailable" });
    }
  });
}

function setStatus(text, ok = true) {
  const el = document.getElementById("status");
  if (!el) return;
  el.textContent = text;
  el.style.color = ok ? "#166534" : "#b91c1c";
}

// Every setting on the page is an element with data-setting="<settings key>" and a data-kind:
//   text | number | check | list (comma/newline separated) | chips (a group of checkboxes).
// Only the settings that have a field here are read and saved, so values the dashboard owns
// (name, phone, address, salary, screening answers...) are never overwritten from this page.
function settingElements() {
  return Array.from(document.querySelectorAll("[data-setting]"));
}

function parseList(text) {
  return String(text || "")
    .split(/[\n,]/g)
    .map((item) => item.trim())
    .filter(Boolean);
}

const sameItem = (a, b) => String(a).trim().toLowerCase() === String(b).trim().toLowerCase();

function writeField(el, value) {
  const kind = el.dataset.kind || "text";
  const fallback = el.dataset.default;

  if (kind === "check") {
    el.checked = value === undefined || value === null ? fallback === "true" : Boolean(value);
    return;
  }
  if (kind === "chips") {
    let values = Array.isArray(value) ? value.map(String) : [];
    if (!values.length) {
      if (el.dataset.setting === "jobType") values = ["Full-time"];
      else if (el.dataset.setting === "onSite") values = ["Remote", "Hybrid"];
      else if (el.dataset.setting === "experienceLevel") values = ["Associate", "Mid-Senior level"];
    }
    const boxes = Array.from(el.querySelectorAll("input[type='checkbox']"));
    for (const box of boxes) box.checked = values.some((item) => sameItem(item, box.value));
    // Values saved earlier that have no chip stay saved instead of being dropped.
    el.dataset.extras = JSON.stringify(values.filter((item) => !boxes.some((box) => sameItem(item, box.value))));
    return;
  }
  if (kind === "list") {
    if (Array.isArray(value) && value.length) {
      el.value = value.join(", ");
    } else if (value && typeof value === "string" && value.trim()) {
      el.value = value.trim();
    }
    return;
  }
  if (el.tagName.toLowerCase() === "select") {
    const valStr = String(value ?? "");
    const matchingOpt = Array.from(el.options).find(
      (o) => o.value === valStr || o.textContent.trim().toLowerCase() === valStr.toLowerCase() || o.value.startsWith(valStr)
    );
    if (matchingOpt) {
      el.value = matchingOpt.value;
      return;
    }
  }
  const isBlank = value === undefined || value === null || String(value).trim() === "";
  if (!isBlank) {
    el.value = String(value);
  } else if (fallback !== undefined) {
    el.value = String(fallback);
  }
}

function readField(el) {
  const kind = el.dataset.kind || "text";

  if (kind === "check") return Boolean(el.checked);
  if (kind === "chips") {
    const chosen = Array.from(el.querySelectorAll("input[type='checkbox']"))
      .filter((box) => box.checked)
      .map((box) => box.value);
    let extras = [];
    try {
      extras = JSON.parse(el.dataset.extras || "[]");
    } catch {
      extras = [];
    }
    return [...chosen, ...extras];
  }
  if (kind === "list") return parseList(el.value);
  if (kind === "number") {
    const raw = String(el.value ?? "").trim();
    const parsed = raw === "" ? Number(el.dataset.default ?? 0) : Number(raw);
    const min = el.dataset.min === undefined ? -Infinity : Number(el.dataset.min);
    return Number.isFinite(parsed) ? Math.max(min, parsed) : Number(el.dataset.default ?? 0);
  }
  return String(el.value || "").trim();
}

// ── LinkedIn location ID for "Search location" ──
// LinkedIn's new job search only takes the location as an ID (?geoId=101165590), so the ID is looked up
// as the user types, shown under the box, and saved with the settings in searchGeoIds
// ({ "united kingdom": "101165590" }). The run on LinkedIn reads it from there (15-search-url.js).
let searchGeoIds = {};
const geoKey = (name) => String(name || "").trim().toLowerCase().replace(/\s+/g, " ");
let geoLookupTimer = 0;
let geoLookupSeq = 0;

function showGeoStatus(text, tone = "") {
  const el = document.getElementById("geoStatus");
  if (!el) return;
  el.textContent = text;
  el.className = `geo-status ${tone}`.trim();
}

async function refreshGeoStatus() {
  const name = String(document.getElementById("searchLocationInput")?.value || "").trim();
  if (!name) {
    showGeoStatus("");
    return;
  }
  if (/^remote$|work from home|wfh|anywhere/i.test(name)) {
    showGeoStatus('"Remote" is not a place. Leave this empty and tick Remote under Work mode.', "warn");
    return;
  }
  const known = searchGeoIds[geoKey(name)];
  if (known) {
    showGeoStatus(`LinkedIn location ID ${known} ✓`, "ok");
    return;
  }
  const seq = ++geoLookupSeq;
  showGeoStatus("Finding this place on LinkedIn…");
  const res = await sendMessage({ type: "CP_LOOKUP_GEO", name });
  if (seq !== geoLookupSeq) return; // the user typed again meanwhile
  if (!res.ok) {
    showGeoStatus("Couldn't reach LinkedIn to check this place. It will be looked up when a run starts.", "warn");
    return;
  }
  if (!res.geo) {
    showGeoStatus(`LinkedIn doesn't know "${name}". Check the spelling.`, "warn");
    return;
  }
  searchGeoIds = { ...searchGeoIds, [geoKey(name)]: res.geo.id };
  showGeoStatus(`LinkedIn location: ${res.geo.name} (ID ${res.geo.id}) ✓ Saved when you press Save.`, "ok");
}

function installGeoLookup() {
  const input = document.getElementById("searchLocationInput");
  if (!input) return;
  input.addEventListener("input", () => {
    clearTimeout(geoLookupTimer);
    geoLookupTimer = setTimeout(() => void refreshGeoStatus(), 600);
  });
}

function setForm(settings) {
  for (const el of settingElements()) writeField(el, settings[el.dataset.setting]);
  searchGeoIds = settings.searchGeoIds && typeof settings.searchGeoIds === "object" ? { ...settings.searchGeoIds } : {};
  void refreshGeoStatus();

  const chip = document.getElementById("account-chip");
  if (chip) {
    const who = settings.fullName || settings.contactEmail;
    chip.textContent = who ? `Connected as ${who}` : "Not connected. Open your dashboard to sync.";
    chip.classList.toggle("connected", Boolean(who));
  }
}

function readForm() {
  const settings = {
    // The backend sync fields are no longer used; every save clears them.
    apiBaseUrl: "",
    authToken: "",
    enableBackendSync: false,
  };
  for (const el of settingElements()) settings[el.dataset.setting] = readField(el);
  // Not a form field: the location IDs found for the places typed above (installGeoLookup).
  settings.searchGeoIds = { ...searchGeoIds };
  return settings;
}

function getResumeProfile() {
  if (typeof DEFAULT_RESUME_PROFILE !== "undefined") return DEFAULT_RESUME_PROFILE;
  if (typeof window !== "undefined" && window.DEFAULT_RESUME_PROFILE) return window.DEFAULT_RESUME_PROFILE;
  return null;
}

async function fetchResumeProfileData() {
  const local = getResumeProfile();
  if (local) return local;
  try {
    const res = await fetch(chrome.runtime.getURL("src/data/resumeProfile.json"));
    if (res.ok) {
      const data = await res.json();
      return data;
    }
  } catch {}
  try {
    const res = await fetch(chrome.runtime.getURL("src/data/resumeProfile.example.json"));
    if (res.ok) {
      const data = await res.json();
      return data;
    }
  } catch {}
  return null;
}

function isBlankOrMock(key, val) {
  if (val === undefined || val === null) return true;
  if (typeof val === "string" && !val.trim()) return true;
  if (Array.isArray(val) && val.length === 0) return true;
  if (typeof val === "object" && !Array.isArray(val) && Object.keys(val).length === 0) return true;

  const s = String(val).toLowerCase().trim();
  if (key === "phoneNumber" && (s.includes("98765") || s.includes("12345") || s.length < 10)) return true;
  if (key === "fullName" && (s.includes("john doe") || s === "candidate")) return true;
  if (key === "contactEmail" && (s.includes("example.com") || s.includes("john.doe"))) return true;
  if (key === "resumeUrl" && (!s.startsWith("http") || s.includes("example.com") || s.includes("yourportfolio.dev"))) return true;
  if (key === "currentCity" && (s === "bengaluru" || s === "maharashtra")) return true;
  if (key === "postalCode" && s === "431601") return true;
  if (key === "streetAddress" && s === "maharashtra, india") return true;
  if (key === "desiredSalary" && s === "800000") return true;
  if (key === "currentCtc" && s === "800000") return true;
  if (key === "lastWorkingDate" && s === "immediate") return true;
  if (key === "dateOfBirth" && s === "1998-05-15") return true;
  if (key === "searchLocation" && (s === "mohali, india" || s === "mohali")) return true;
  if (key === "noticePeriodDays" && (s === "30" || s === "60" || s === "90")) return true;
  if (key === "yearsOfExperienceAnswer" && (s === "1" || s === "0")) return true;
  if (key === "skills" && Array.isArray(val) && val.length < 5) return true;
  if (key === "resumeText" && s.length < 100) return true;

  return false;
}

function showResumeStatus(text, ok = true) {
  const el = document.getElementById("resumeImportStatus");
  if (!el) return;
  el.textContent = text;
  el.style.display = "block";
  el.style.color = ok ? "#166534" : "#b91c1c";
  el.style.background = ok ? "#dcfce7" : "#fee2e2";
  el.style.border = ok ? "1px solid #86efac" : "1px solid #fca5a5";
}

function extractResumeFieldsFromText(text) {
  const result = {};
  if (!text || typeof text !== "string") return result;

  // Normalize text for parsing
  const clean = text.replace(/\r/g, "");

  // Email (supports standard and kerned formats)
  const emailMatch = clean.match(/[a-zA-Z0-9._%+-]+@[a-zA-Z0-9.-]+\.[a-zA-Z]{2,}/) ||
                     clean.match(/([a-zA-Z0-9._%+-]+(?:\s+[a-zA-Z0-9._%+-]+)*)\s*@\s*([a-zA-Z0-9.-]+(?:\s+[a-zA-Z0-9.-]+)*)\s*\.\s*([a-zA-Z]{2,})/);
  if (emailMatch) {
    result.contactEmail = emailMatch[0].replace(/\s+/g, "");
  }

  // Phone (handles +91, 10-digit formats with spaces or dashes)
  const phoneMatch = clean.match(/(?:\+?91[\s-]?)?[6-9]\d{9}\b|\b[6-9]\d{3}\s*\d{3}\s*\d{4}\b|\b\d{10}\b/);
  if (phoneMatch) {
    let cleanPhone = phoneMatch[0].replace(/\D/g, "");
    if (cleanPhone.length > 10 && cleanPhone.startsWith("91")) cleanPhone = cleanPhone.slice(2);
    result.phoneNumber = cleanPhone;
    result.phoneCountryCode = "91";
  }

  // LinkedIn
  const linkedinMatch = clean.match(/(?:https?:\/\/)?(?:www\.)?linkedin\.com\/in\/[a-zA-Z0-9_-]+/i);
  if (linkedinMatch) result.linkedinUrl = linkedinMatch[0].startsWith("http") ? linkedinMatch[0] : "https://" + linkedinMatch[0];

  // GitHub
  const githubMatch = clean.match(/(?:https?:\/\/)?(?:www\.)?github\.com\/[a-zA-Z0-9_-]+/i);
  if (githubMatch) result.githubUrl = githubMatch[0].startsWith("http") ? githubMatch[0] : "https://" + githubMatch[0];

  // Portfolio
  const portfolioMatch = clean.match(/(?:https?:\/\/)?[a-zA-Z0-9_-]+\.(?:vercel\.app|netlify\.app|dev|me|io)/i);
  if (portfolioMatch) result.websiteUrl = portfolioMatch[0].startsWith("http") ? portfolioMatch[0] : "https://" + portfolioMatch[0];

  // Resume / CV link
  const resumeMatch = clean.match(/(?:https?:\/\/)?(?:drive\.google\.com\/[^\s]+|dropbox\.com\/[^\s]+|[a-zA-Z0-9_-]+\.[a-zA-Z0-9._/-]+\/resume(?:\.pdf)?)/i);
  if (resumeMatch) {
    result.resumeUrl = resumeMatch[0].startsWith("http") ? resumeMatch[0] : "https://" + resumeMatch[0];
  } else if (result.websiteUrl) {
    result.resumeUrl = `${result.websiteUrl.replace(/\/+$/, "")}/resume.pdf`;
  } else {
    result.resumeUrl = "https://example.com/resume.pdf";
  }

  // Full Name (first prominent candidate name line)
  const lines = clean.split("\n").map((l) => l.trim()).filter(Boolean);
  for (let i = 0; i < Math.min(8, lines.length); i++) {
    const line = lines[i];
    if (/^[A-Za-z\s.]{3,35}$/.test(line) && !/resume|curriculum|vitae|profile|summary|contact|engineer|developer|software|full\s*stack/i.test(line)) {
      result.fullName = line.trim();
      const parts = result.fullName.split(/\s+/);
      result.firstName = parts[0] || "";
      result.lastName = parts.slice(1).join(" ") || "";
      break;
    }
  }

  // Job Title / Designation
  const titleMatch = clean.match(/\b(Full\s*Stack\s*Developer|Software\s*Engineer|Frontend\s*Developer|Backend\s*Developer|React\s*Developer|Web\s*Developer|Node\.?js\s*Developer|AI\s*Engineer|Software\s*Developer)\b/i);
  if (titleMatch) {
    result.currentJobTitle = titleMatch[0].trim();
  }

  // Experience
  const expMatch = clean.match(/(\d+(?:\.\d+)?)\s*(?:\+)?\s*(?:years|yrs|year)\s*(?:of\s*)?experience/i) ||
                   clean.match(/experience\s*:\s*(\d+(?:\.\d+)?)\s*(?:\+)?\s*(?:years|yrs)/i);
  if (expMatch) {
    const val = parseFloat(expMatch[1]);
    result.currentExperience = val;
    result.yearsOfExperienceAnswer = "3+";
    result.experiencePhrase = `${expMatch[1]} years of experience`;
  }

  // Location
  if (/\bBengaluru\b/i.test(clean)) {
    result.currentCity = "Bengaluru";
    result.streetAddress = "Bengaluru, Karnataka";
  } else if (/\bPune\b/i.test(clean)) {
    result.currentCity = "Pune";
  } else if (/\bMumbai\b/i.test(clean)) {
    result.currentCity = "Mumbai";
  } else if (/\bBengaluru\b/i.test(clean)) {
    result.currentCity = "Bengaluru";
  } else if (/\bBengaluru\b|\bBangalore\b/i.test(clean)) {
    result.currentCity = "Bengaluru";
  }
  if (/\bKarnataka\b/i.test(clean)) result.stateRegion = "Karnataka";
  if (/\bIndia\b/i.test(clean)) result.country = "India";
  if (/\b560001\b/.test(clean)) result.postalCode = "560001";

  // Skills
  const commonTech = [
    "JavaScript", "TypeScript", "React.js", "Next.js", "Node.js", "Express.js",
    "PostgreSQL", "MongoDB", "Python", "GraphQL", "REST APIs", "Redux", "Redux Toolkit",
    "React Native", "Tailwind CSS", "Material UI", "Bootstrap", "Prisma ORM", "Docker",
    "AWS", "Azure", "Git", "GitHub", "GitLab", "Jest", "FastAPI", "SQL", "HTML5", "CSS3"
  ];
  const detectedSkills = [];
  for (const tech of commonTech) {
    const esc = tech.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
    const reg = new RegExp(`\\b${esc}\\b`, "i");
    if (reg.test(clean)) {
      detectedSkills.push(tech);
    }
  }
  if (detectedSkills.length > 0) {
    result.skills = detectedSkills;
  }

  // Professional Summary
  const summaryMatch = clean.match(/(?:Professional\s*Summary|Summary|Profile|About\s*Me)\s*[:\n\r]+\s*([^\n\r]+(?:\n[^\n\r]+){1,4})/i);
  if (summaryMatch) {
    result.professionalSummary = summaryMatch[1].trim();
  }

  result.resumeText = clean.trim();
  return result;
}

/**
 * Robust async PDF text extraction using native browser DecompressionStream for FlateDecode streams.
 */
async function extractTextFromPdfArrayBuffer(buffer) {
  const u8 = new Uint8Array(buffer);
  let text = "";

  async function decompressSlice(bytes) {
    for (const fmt of ["deflate", "deflate-raw"]) {
      try {
        const ds = new DecompressionStream(fmt);
        const writer = ds.writable.getWriter();
        writer.write(bytes);
        await writer.close();
        const resp = new Response(ds.readable);
        const ab = await resp.arrayBuffer();
        return new TextDecoder("latin1").decode(ab);
      } catch (_) {}
    }
    return "";
  }

  // 1. Scan for stream ... endstream blocks and decompress
  let idx = 0;
  while (idx < u8.length - 8) {
    let sStart = -1;
    for (let i = idx; i < u8.length - 8; i++) {
      if (u8[i] === 115 && u8[i + 1] === 116 && u8[i + 2] === 114 && u8[i + 3] === 101 && u8[i + 4] === 97 && u8[i + 5] === 109) {
        if (u8[i + 6] === 10) { sStart = i + 7; break; }
        if (u8[i + 6] === 13 && u8[i + 7] === 10) { sStart = i + 8; break; }
      }
    }
    if (sStart === -1) break;
    let sEnd = -1;
    for (let i = sStart; i < u8.length - 9; i++) {
      if (u8[i] === 101 && u8[i + 1] === 110 && u8[i + 2] === 100 && u8[i + 3] === 115 && u8[i + 4] === 116 && u8[i + 5] === 114 && u8[i + 6] === 101 && u8[i + 7] === 97 && u8[i + 8] === 109) {
        sEnd = i; break;
      }
    }
    if (sEnd === -1) break;
    while (sEnd > sStart && (u8[sEnd - 1] === 10 || u8[sEnd - 1] === 13)) sEnd--;
    const slice = u8.subarray(sStart, sEnd);
    const uncompressed = await decompressSlice(slice);
    if (uncompressed) {
      const tjMatches = uncompressed.match(/\((.*?)\)\s*Tj/g) || [];
      for (const m of tjMatches) text += m.replace(/\)\s*Tj$/, "").replace(/^\(/, "") + " ";
      const tjArray = uncompressed.match(/\[(.*?)\]\s*TJ/g) || [];
      for (const arr of tjArray) {
        const parts = arr.match(/\((.*?)\)/g) || [];
        for (const p of parts) text += p.slice(1, -1) + " ";
      }
    }
    idx = sEnd + 9;
  }

  // 2. Fallback to literal matches in raw binary if stream decode produced little
  if (!text || text.length < 50) {
    let binary = "";
    const len = Math.min(u8.byteLength, 500000);
    for (let i = 0; i < len; i++) {
      binary += String.fromCharCode(u8[i]);
    }
    const matches = binary.match(/\(([^()]{2,})\)/g) || [];
    const textPieces = [];
    for (const m of matches) {
      const raw = m.slice(1, -1);
      if (/^[\x20-\x7E\s]{2,}$/.test(raw)) textPieces.push(raw);
    }
    text = textPieces.join(" ");
  }

  return text;
}

function installResumeUploader() {
  const triggerBtn = document.getElementById("btnTriggerResumeUpload");
  const fileInput = document.getElementById("resumeFileInput");
  const fileNameDisplay = document.getElementById("resumeUploadFileName");
  const dropZone = document.getElementById("resumeDropZone");

  if (!triggerBtn || !fileInput) return;

  triggerBtn.addEventListener("click", (e) => {
    e.stopPropagation();
    fileInput.click();
  });

  if (dropZone) {
    dropZone.addEventListener("click", () => {
      fileInput.click();
    });
    dropZone.addEventListener("dragover", (e) => {
      e.preventDefault();
      dropZone.style.borderColor = "#4338ca";
      dropZone.style.background = "#eef2ff";
    });
    dropZone.addEventListener("dragleave", () => {
      dropZone.style.borderColor = "#818cf8";
      dropZone.style.background = "#ffffff";
    });
    dropZone.addEventListener("drop", (e) => {
      e.preventDefault();
      dropZone.style.borderColor = "#818cf8";
      dropZone.style.background = "#ffffff";
      if (e.dataTransfer?.files?.length) {
        handleResumeFile(e.dataTransfer.files[0]);
      }
    });
  }

  fileInput.addEventListener("change", (e) => {
    const file = e.target.files?.[0];
    if (file) handleResumeFile(file);
  });

  async function handleResumeFile(file) {
    if (fileNameDisplay) fileNameDisplay.textContent = file.name;
    showResumeStatus(`Parsing resume "${file.name}"...`, true);

    try {
      if (file.name.endsWith(".json")) {
        const text = await file.text();
        const jsonProfile = JSON.parse(text);
        const current = readForm();
        const merged = { ...current, ...jsonProfile };
        setForm(merged);
        await sendMessage({ type: "CP_SAVE_SETTINGS", settings: merged });
        showResumeStatus(`✓ Successfully auto-fetched details from "${file.name}"! Any remaining fields can be edited below.`, true);
        setStatus("Settings auto-saved from uploaded resume ✓");
        return;
      }

      if (file.name.endsWith(".pdf")) {
        const buffer = await file.arrayBuffer();
        let extractedText = await extractTextFromPdfArrayBuffer(buffer);
        if (!extractedText || extractedText.length < 50) {
          extractedText = await file.text().catch(() => "");
        }
        const parsedData = extractResumeFieldsFromText(extractedText);
        const current = readForm();
        const merged = { ...current, ...parsedData };
        setForm(merged);
        await sendMessage({ type: "CP_SAVE_SETTINGS", settings: merged });
        showResumeStatus(`✓ Successfully auto-fetched details from "${file.name}"! Any remaining fields can be edited manually below.`, true);
        setStatus("Settings auto-saved from parsed resume ✓");
        return;
      }

      // Plain text, markdown, or other text formats
      const text = await file.text();
      const parsedData = extractResumeFieldsFromText(text);
      const current = readForm();
      const merged = { ...current, ...parsedData };
      setForm(merged);
      await sendMessage({ type: "CP_SAVE_SETTINGS", settings: merged });
      showResumeStatus(`✓ Successfully auto-fetched details from "${file.name}"! Any remaining fields can be edited manually below.`, true);
      setStatus("Settings auto-saved from parsed resume ✓");
    } catch (err) {
      showResumeStatus(`Failed to parse resume: ${err?.message || "Invalid file format"}`, false);
    }
  }
}

function cleanMergeSettingsWithProfile(settings, profile) {
  const merged = { ...settings };
  for (const [key, val] of Object.entries(profile)) {
    if (isBlankOrMock(key, merged[key])) {
      merged[key] = val;
    }
  }
  if (merged.coldMessageConnectionTemplate) {
    merged.coldMessageConnectionTemplate = merged.coldMessageConnectionTemplate
      .replace(/3\.7\s*years/gi, "3 years")
      .replace(/3\s*years\s*and\s*8\s*months/gi, "3 years")
      .replace(/3\s*years\s*and\s*7\s*months/gi, "3 years");
  }
  if (merged.emailMessageTemplate) {
    merged.emailMessageTemplate = merged.emailMessageTemplate
      .replace(/3\.7\s*years/gi, "3 years")
      .replace(/3\s*years\s*and\s*8\s*months/gi, "3 years")
      .replace(/3\s*years\s*and\s*7\s*months/gi, "3 years");
  }
  return merged;
}

function parseEnvString(text) {
  if (!text || typeof text !== "string") return {};
  const mapping = {
    Google_Gemini_API_Key: "geminiApiKey",
    GEMINI_API_KEY: "geminiApiKey",
    GOOGLE_GEMINI_API_KEY: "geminiApiKey",
    OpenAI_API_Key: "openaiApiKey",
    OPENAI_API_KEY: "openaiApiKey",
    DeepSeek_API_Key: "deepseekApiKey",
    DEEPSEEK_API_KEY: "deepseekApiKey",
    Groq_API_Key: "groqApiKey",
    GROQ_API_KEY: "groqApiKey",
    OpenRouter_API_Key: "openrouterApiKey",
    OPENROUTER_API_KEY: "openrouterApiKey",
    Ollama_Endpoint_URL: "ollamaEndpoint",
    OLLAMA_ENDPOINT: "ollamaEndpoint",
    OLLAMA_ENDPOINT_URL: "ollamaEndpoint",
    Custom_AI_Endpoint: "customAiEndpoint",
    Custom_AI_API_Key: "customAiApiKey"
  };
  const result = {};
  const lines = text.split(/\r?\n/);
  for (const line of lines) {
    const trimmed = line.trim();
    if (!trimmed || trimmed.startsWith("#")) continue;
    const eq = trimmed.indexOf("=");
    if (eq > 0) {
      const rawKey = trimmed.slice(0, eq).trim();
      let rawVal = trimmed.slice(eq + 1).trim();
      if ((rawVal.startsWith('"') && rawVal.endsWith('"')) || (rawVal.startsWith("'") && rawVal.endsWith("'"))) {
        rawVal = rawVal.slice(1, -1);
      }
      const key = mapping[rawKey] || rawKey;
      if (rawVal) result[key] = rawVal;
    }
  }
  return result;
}

async function fetchEnvCredentials() {
  const staticEnv = typeof DEFAULT_ENV_CREDENTIALS !== "undefined" ? DEFAULT_ENV_CREDENTIALS : {};
  let fetched = {};
  if (typeof chrome !== "undefined" && chrome.runtime?.getURL) {
    try {
      const res = await fetch(chrome.runtime.getURL(".env"));
      if (res.ok) {
        const text = await res.text();
        fetched = parseEnvString(text);
      }
    } catch (_) {}
  }
  return { ...staticEnv, ...fetched };
}

function cleanMergeSettingsWithEnv(settings, envCreds) {
  const merged = { ...settings };
  const aiKeys = [
    "geminiApiKey",
    "openaiApiKey",
    "deepseekApiKey",
    "groqApiKey",
    "openrouterApiKey",
    "ollamaEndpoint",
    "customAiEndpoint",
    "customAiApiKey"
  ];
  for (const k of aiKeys) {
    if ((merged[k] === undefined || merged[k] === null || !String(merged[k]).trim()) && envCreds && envCreds[k]) {
      merged[k] = envCreds[k];
    }
  }
  return merged;
}

function updateEnvBadges(settings, envCreds) {
  const aiKeys = [
    { key: "geminiApiKey", selector: 'input[data-setting="geminiApiKey"]' },
    { key: "openaiApiKey", selector: 'input[data-setting="openaiApiKey"]' },
    { key: "deepseekApiKey", selector: 'input[data-setting="deepseekApiKey"]' },
    { key: "groqApiKey", selector: 'input[data-setting="groqApiKey"]' },
    { key: "openrouterApiKey", selector: 'input[data-setting="openrouterApiKey"]' },
    { key: "ollamaEndpoint", selector: 'input[data-setting="ollamaEndpoint"]' },
    { key: "customAiEndpoint", selector: 'input[data-setting="customAiEndpoint"]' },
    { key: "customAiApiKey", selector: 'input[data-setting="customAiApiKey"]' }
  ];

  for (const { key, selector } of aiKeys) {
    const el = document.querySelector(selector);
    if (!el) continue;
    const parentLabel = el.closest("label");
    const spanHeader = parentLabel ? parentLabel.querySelector(":scope > span") : null;
    if (!spanHeader) continue;

    let badge = spanHeader.querySelector(".env-source-badge");
    if (!badge) {
      badge = document.createElement("span");
      badge.className = "env-source-badge";
      spanHeader.appendChild(badge);
    }

    const currentVal = el.value || settings[key] || "";
    if (envCreds && envCreds[key] && currentVal === envCreds[key]) {
      badge.textContent = " (.env default ✓)";
      badge.style.color = "#16a34a";
      badge.style.fontSize = "11px";
      badge.style.fontWeight = "600";
      badge.style.marginLeft = "4px";
    } else if (currentVal && envCreds && envCreds[key] && currentVal !== envCreds[key]) {
      badge.textContent = " (custom override)";
      badge.style.color = "#2563eb";
      badge.style.fontSize = "11px";
      badge.style.fontWeight = "600";
      badge.style.marginLeft = "4px";
    } else {
      badge.textContent = "";
    }

    if (!el.__envBadgeInstalled) {
      el.__envBadgeInstalled = true;
      el.addEventListener("input", () => {
        const val = el.value.trim();
        if (envCreds && envCreds[key] && val === envCreds[key]) {
          badge.textContent = " (.env default ✓)";
          badge.style.color = "#16a34a";
        } else if (val && envCreds && envCreds[key] && val !== envCreds[key]) {
          badge.textContent = " (custom override)";
          badge.style.color = "#2563eb";
        } else if (!val && envCreds && envCreds[key]) {
          badge.textContent = " (empty - will use .env default)";
          badge.style.color = "#f59e0b";
        } else {
          badge.textContent = "";
        }
      });
    }
  }
}

async function populateFromResumeProfile(forceOverwrite = false) {
  const profile = (await fetchResumeProfileData()) || (typeof DEFAULT_RESUME_PROFILE !== "undefined" ? DEFAULT_RESUME_PROFILE : {});
  const envCreds = (await fetchEnvCredentials()) || (typeof DEFAULT_ENV_CREDENTIALS !== "undefined" ? DEFAULT_ENV_CREDENTIALS : {});
  if (!profile) return;

  const current = readForm();
  let merged;
  if (forceOverwrite) {
    merged = { ...current, ...profile };
  } else {
    merged = cleanMergeSettingsWithProfile(current, profile);
  }
  merged = cleanMergeSettingsWithEnv(merged, envCreds);

  setForm(merged);
  updateEnvBadges(merged, envCreds);
  const saved = await sendMessage({ type: "CP_SAVE_SETTINGS", settings: merged });
  if (saved?.ok) {
    setStatus("Dynamic pre-fill complete from Alex Morgan's Resume & .env ✓");
    showResumeStatus("✓ Auto-fetched verified candidate profile from Resume! All settings synchronized.", true);
  }
}

async function init() {
  installResumeUploader();
  const profile = (await fetchResumeProfileData()) || (typeof DEFAULT_RESUME_PROFILE !== "undefined" ? DEFAULT_RESUME_PROFILE : {});
  const envCreds = (await fetchEnvCredentials()) || (typeof DEFAULT_ENV_CREDENTIALS !== "undefined" ? DEFAULT_ENV_CREDENTIALS : {});
  const loaded = await sendMessage({ type: "CP_LOAD_SETTINGS" });
  const settings = loaded?.ok && loaded.settings ? loaded.settings : {};

  let merged = cleanMergeSettingsWithProfile(settings, profile);
  merged = cleanMergeSettingsWithEnv(merged, envCreds);

  // Pre-fill form inputs
  setForm(merged);

  // Mark which fields have been populated from .env
  updateEnvBadges(merged, envCreds);

  // Automatically sync to extension storage so background and all tabs stay in sync!
  await sendMessage({ type: "CP_SAVE_SETTINGS", settings: merged });
  setStatus("Dynamic pre-fill complete from Alex Morgan's Resume & .env ✓");
}

function installAutoRefresh() {
  try {
    chrome.storage.onChanged.addListener((changes, areaName) => {
      if (areaName !== "local") return;
      if (!changes || !changes.cpSettings) return;
      void (async () => {
        const loaded = await sendMessage({ type: "CP_LOAD_SETTINGS" });
        if (loaded.ok) {
          const profile = (await fetchResumeProfileData()) || (typeof DEFAULT_RESUME_PROFILE !== "undefined" ? DEFAULT_RESUME_PROFILE : {});
          const envCreds = (await fetchEnvCredentials()) || (typeof DEFAULT_ENV_CREDENTIALS !== "undefined" ? DEFAULT_ENV_CREDENTIALS : {});
          let merged = cleanMergeSettingsWithProfile(loaded.settings || {}, profile);
          merged = cleanMergeSettingsWithEnv(merged, envCreds);
          setForm(merged);
          updateEnvBadges(merged, envCreds);
          setStatus("Settings updated (synced).");
        }
      })();
    });
  } catch {
    // ignore
  }

  try {
    document.addEventListener("visibilitychange", () => {
      if (document.visibilityState !== "visible") return;
      void init();
    });
  } catch {
    // ignore
  }
}

document.getElementById("btnFillFromResume")?.addEventListener("click", async () => {
  await populateFromResumeProfile(true);
});

document.getElementById("settings-form").addEventListener("submit", async (e) => {
  e.preventDefault();
  const saved = await sendMessage({ type: "CP_SAVE_SETTINGS", settings: readForm() });
  if (saved.ok) {
    setStatus("Settings saved");
    return;
  }
  setStatus(saved.error || "Failed to save settings", false);
});

const TRACKER_DOMAINS = [
  "https://*.doubleclick.net/*",
  "https://*.googletagmanager.com/*",
  "https://*.google-analytics.com/*",
  "https://*.googleadservices.com/*",
  "https://*.googlesyndication.com/*",
  "https://*.demdex.net/*",
  "https://bat.bing.com/*",
  "https://*.trkn.us/*",
  "https://trkn.us/*",
  "https://*.tiqcdn.com/*",
  "https://*.facebook.com/*",
  "https://connect.facebook.net/*"
];

// Ad-tracker blocking on LinkedIn: the block rules (src/rules/block-linkedin-trackers.json) only
// take effect once the user grants these optional host permissions, so the toggle mirrors that grant.
function trackerOrigins() {
  return chrome.runtime.getManifest().optional_host_permissions || TRACKER_DOMAINS;
}

async function syncTrackerToggle() {
  const box = document.getElementById("blockLinkedInTrackers");
  if (!box || !chrome.permissions) return;
  try {
    box.checked = await chrome.permissions.contains({ origins: trackerOrigins() });
  } catch {
    box.checked = false;
  }
}

function installTrackerToggle() {
  const box = document.getElementById("blockLinkedInTrackers");
  if (!box || !chrome.permissions) return;
  box.addEventListener("change", async () => {
    try {
      if (box.checked) {
        // Must run inside the click handler: Chrome only shows the permission prompt for a user gesture.
        const granted = await chrome.permissions.request({ origins: trackerOrigins() });
        setStatus(granted ? "Ad trackers blocked on LinkedIn" : "Permission not granted; trackers not blocked", granted);
      } else {
        await chrome.permissions.remove({ origins: trackerOrigins() });
        setStatus("Ad trackers allowed again on LinkedIn");
      }
    } catch (err) {
      setStatus(err?.message || "Could not change tracker blocking", false);
    }
    await syncTrackerToggle();
  });
  void syncTrackerToggle();
}

const AI_PROVIDER_CONFIG = {
  groq: {
    model: "llama-3.3-70b-versatile",
    hint: "Groq: 100% Free ultra-fast inference (Llama 3.3 70B, Llama 3.1 8B, Mixtral)."
  },
  gemini: {
    model: "gemini-flash-latest",
    hint: "Google Gemini: Free 1,500 requests/day from Google AI Studio. Instant and highly accurate."
  },
  chatgpt: {
    model: "gpt-4o-mini",
    hint: "OpenAI: Fast and highly capable gpt-4o-mini / gpt-4o model."
  },
  deepseek: {
    model: "deepseek-chat",
    hint: "DeepSeek: Powerful deepseek-chat (V3) or deepseek-reasoner (R1) for smart screening answers."
  },
  openrouter: {
    model: "google/gemini-2.0-flash-exp:free",
    hint: "OpenRouter: Access community free models like gemini-2.0-flash-exp:free or llama-3.3-70b:free."
  },
  ollama: {
    model: "llama3",
    hint: "Ollama: 100% Free, offline and private. Make sure Ollama is running on localhost:11434."
  },
  custom: {
    model: "default",
    hint: "Custom: Connects to any OpenAI-compatible /v1/chat/completions endpoint."
  }
};

async function testAiProviderDirectly(settings) {
  const provider = String(settings.aiProvider || "groq").toLowerCase().trim();
  const start = Date.now();
  let model = settings.aiModel || "";
  let answer = "";

  if (provider === "groq") {
    const key = settings.groqApiKey || settings.aiApiKey || "";
    if (!key) throw new Error("Groq API Key is missing. Enter your key in the field below.");
    let targetModel = model || "llama-3.3-70b-versatile";
    const sendGroq = async (m) => {
      return fetch("https://api.groq.com/openai/v1/chat/completions", {
        method: "POST",
        headers: { "Content-Type": "application/json", "Authorization": `Bearer ${key}` },
        signal: AbortSignal.timeout(12000),
        body: JSON.stringify({
          model: m,
          messages: [{ role: "user", content: "Candidate has 3 years experience (3 years) with React.js. How many years experience? Reply with only the number 4 or 3." }],
          temperature: 0.1,
          max_tokens: 50
        })
      });
    };
    let res = await sendGroq(targetModel);
    if (!res.ok && (res.status === 404 || res.status === 400)) {
      for (const fallback of ["llama-3.3-70b-versatile", "llama-3.1-8b-instant", "llama3-70b-8192", "mixtral-8x7b-32768"]) {
        if (fallback === targetModel) continue;
        try {
          const fallbackRes = await sendGroq(fallback);
          if (fallbackRes.ok) {
            res = fallbackRes;
            targetModel = fallback;
            break;
          }
        } catch {}
      }
    }
    if (!res.ok) {
      const err = await res.json().catch(() => ({}));
      throw new Error(`Groq API error (${res.status}): ${err?.error?.message || res.statusText}`);
    }
    const data = await res.json();
    answer = (data?.choices?.[0]?.message?.content || "").trim();
    model = targetModel;
  } else if (provider === "gemini") {
    const key = settings.geminiApiKey || settings.aiApiKey || "";
    if (!key) throw new Error("Gemini API Key is missing. Enter your key in the field below.");
    let targetModel = model || "gemini-flash-latest";
    const sendGemini = async (m) => {
      const url = `https://generativelanguage.googleapis.com/v1beta/models/${encodeURIComponent(m)}:generateContent?key=${encodeURIComponent(key)}`;
      return fetch(url, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        signal: AbortSignal.timeout(10000),
        body: JSON.stringify({
          contents: [{ role: "user", parts: [{ text: "Candidate has 4 years experience. How many years? Answer only with 4." }] }],
          generationConfig: { temperature: 0.1, maxOutputTokens: 50 }
        })
      });
    };
    let res = await sendGemini(targetModel);
    if (!res.ok && (res.status === 404 || res.status === 400)) {
      for (const fallback of ["gemini-flash-latest", "gemini-3-flash", "gemini-2.5-flash", "gemini-1.5-flash"]) {
        if (fallback === targetModel) continue;
        try {
          const fallbackRes = await sendGemini(fallback);
          if (fallbackRes.ok) {
            res = fallbackRes;
            targetModel = fallback;
            break;
          }
        } catch {}
      }
    }
    if (!res.ok) {
      const err = await res.json().catch(() => ({}));
      throw new Error(`Gemini API error (${res.status}): ${err?.error?.message || res.statusText}`);
    }
    const data = await res.json();
    answer = (data?.candidates?.[0]?.content?.parts?.[0]?.text || "").trim();
    model = targetModel;
  } else if (provider === "chatgpt" || provider === "openai") {
    const key = settings.openaiApiKey || settings.aiApiKey || "";
    if (!key) throw new Error("OpenAI API Key is missing.");
    const targetModel = model || "gpt-4o-mini";
    const res = await fetch("https://api.openai.com/v1/chat/completions", {
      method: "POST",
      headers: { "Content-Type": "application/json", "Authorization": `Bearer ${key}` },
      signal: AbortSignal.timeout(10000),
      body: JSON.stringify({
        model: targetModel,
        messages: [{ role: "user", content: "How many years of experience? Answer only with 4." }],
        temperature: 0.1,
        max_tokens: 50
      })
    });
    if (!res.ok) {
      const err = await res.json().catch(() => ({}));
      throw new Error(`OpenAI API error (${res.status}): ${err?.error?.message || res.statusText}`);
    }
    const data = await res.json();
    answer = (data?.choices?.[0]?.message?.content || "").trim();
    model = targetModel;
  } else if (provider === "deepseek") {
    const key = settings.deepseekApiKey || settings.aiApiKey || "";
    if (!key) throw new Error("DeepSeek API Key is missing.");
    const targetModel = model || "deepseek-chat";
    const res = await fetch("https://api.deepseek.com/chat/completions", {
      method: "POST",
      headers: { "Content-Type": "application/json", "Authorization": `Bearer ${key}` },
      signal: AbortSignal.timeout(10000),
      body: JSON.stringify({
        model: targetModel,
        messages: [{ role: "user", content: "How many years of experience? Answer only with 4." }],
        temperature: 0.1,
        max_tokens: 50
      })
    });
    if (!res.ok) {
      const err = await res.json().catch(() => ({}));
      throw new Error(`DeepSeek API error (${res.status}): ${err?.error?.message || res.statusText}`);
    }
    const data = await res.json();
    answer = (data?.choices?.[0]?.message?.content || "").trim();
    model = targetModel;
  } else if (provider === "openrouter") {
    const key = settings.openrouterApiKey || settings.aiApiKey || "";
    if (!key) throw new Error("OpenRouter API Key is missing.");
    const targetModel = model || "google/gemini-2.0-flash-exp:free";
    const res = await fetch("https://openrouter.ai/api/v1/chat/completions", {
      method: "POST",
      headers: { "Content-Type": "application/json", "Authorization": `Bearer ${key}` },
      signal: AbortSignal.timeout(10000),
      body: JSON.stringify({
        model: targetModel,
        messages: [{ role: "user", content: "How many years of experience? Answer only with 4." }],
        temperature: 0.1,
        max_tokens: 50
      })
    });
    if (!res.ok) {
      const err = await res.json().catch(() => ({}));
      throw new Error(`OpenRouter API error (${res.status}): ${err?.error?.message || res.statusText}`);
    }
    const data = await res.json();
    answer = (data?.choices?.[0]?.message?.content || "").trim();
    model = targetModel;
  } else if (provider === "ollama") {
    const baseUrl = (settings.ollamaEndpoint || "http://localhost:11434").replace(/\/+$/, "");
    const targetModel = model || "llama3";
    const res = await fetch(`${baseUrl}/v1/chat/completions`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      signal: AbortSignal.timeout(8000),
      body: JSON.stringify({
        model: targetModel,
        messages: [{ role: "user", content: "How many years of experience? Answer only with 4." }],
        temperature: 0.1,
        max_tokens: 50
      })
    });
    if (!res.ok) throw new Error(`Ollama connection error. Ensure Ollama is running locally on ${baseUrl}`);
    const data = await res.json();
    answer = (data?.choices?.[0]?.message?.content || data?.response || "").trim();
    model = targetModel;
  } else {
    // Custom provider
    const baseUrl = (settings.customAiEndpoint || "http://localhost:5000/v1").replace(/\/+$/, "");
    const targetModel = model || "default";
    const headers = { "Content-Type": "application/json" };
    if (settings.customAiApiKey) headers["Authorization"] = `Bearer ${settings.customAiApiKey}`;
    const res = await fetch(`${baseUrl}/chat/completions`, {
      method: "POST",
      headers,
      signal: AbortSignal.timeout(10000),
      body: JSON.stringify({
        model: targetModel,
        messages: [{ role: "user", content: "How many years of experience? Answer only with 4." }],
        temperature: 0.1,
        max_tokens: 50
      })
    });
    if (!res.ok) throw new Error(`Custom API error (${res.status}): ${res.statusText}`);
    const data = await res.json();
    answer = (data?.choices?.[0]?.message?.content || "").trim();
    model = targetModel;
  }

  return {
    ok: true,
    provider,
    model,
    answer: answer || "Connected successfully",
    elapsedMs: Date.now() - start
  };
}

function installAiSettingsUI() {
  const provSelect = document.getElementById("aiProviderSelect");
  const modelInput = document.getElementById("aiModelInput");
  const hintEl = document.getElementById("aiProviderHint");
  const btnTest = document.getElementById("btnTestAiConnection");
  const statusEl = document.getElementById("aiTestStatus");

  function updateProviderView(provider) {
    const config = AI_PROVIDER_CONFIG[provider] || AI_PROVIDER_CONFIG.groq;
    if (hintEl) hintEl.textContent = config.hint;
    if (modelInput && (!modelInput.value || Object.values(AI_PROVIDER_CONFIG).some((c) => c.model === modelInput.value))) {
      modelInput.value = config.model;
    }
    // Highlight relevant provider key field
    document.querySelectorAll(".provider-key-field").forEach((field) => {
      const match = field.dataset.for === provider;
      field.style.opacity = match ? "1" : "0.65";
      field.style.borderColor = match ? "#2563eb" : "#e2e8f0";
    });
  }

  if (provSelect) {
    provSelect.addEventListener("change", () => {
      updateProviderView(provSelect.value);
    });
    setTimeout(() => updateProviderView(provSelect.value), 200);
  }

  if (btnTest) {
    btnTest.addEventListener("click", async () => {
      if (!statusEl) return;
      statusEl.textContent = "⏳ Testing connection...";
      statusEl.style.color = "#2563eb";

      const currentForm = readForm();
      let res = null;

      // 1. Direct browser test (bypasses service-worker sleeping/IPC channel lifetime)
      try {
        res = await testAiProviderDirectly(currentForm);
      } catch (err) {
        // 2. Fallback to background test
        try {
          const bgRes = await sendMessage({
            type: "CP_TEST_AI_MODEL",
            settings: currentForm
          });
          if (bgRes && bgRes.ok) {
            res = bgRes;
          } else {
            res = { ok: false, error: bgRes?.error || err?.message || "Connection failed" };
          }
        } catch (ipcErr) {
          res = { ok: false, error: ipcErr?.message || err?.message || "Connection failed" };
        }
      }

      if (res?.ok) {
        if (modelInput && res.model && modelInput.value !== res.model) {
          modelInput.value = res.model;
        }
        statusEl.textContent = `✅ Success! ${res.provider} (${res.model}) responded in ${res.elapsedMs}ms: "${res.answer}"`;
        statusEl.style.color = "#16a34a";
        // Auto-save the verified working configuration
        await sendMessage({ type: "CP_SAVE_SETTINGS", settings: readForm() }).catch(() => {});
      } else {
        statusEl.textContent = `❌ Connection failed: ${res?.error || "Unknown error"}`;
        statusEl.style.color = "#dc2626";
      }
    });
  }
}

init().catch(() => setStatus("Failed to load settings", false));
installAutoRefresh();
installGeoLookup();
installTrackerToggle();
installAiSettingsUI();
