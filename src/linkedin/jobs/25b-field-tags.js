/*
 * LinkedIn Jobs auto-apply - part 25b: field-tags
 *
 * Small tag above every question in the open Easy Apply form, in plain words: what kind of field the
 * extension thinks it is (Text, Number, Dropdown, Yes / No...), Required or Optional, its limits
 * (max characters, min / max), whether it is filled, and LinkedIn's error message when it rejects
 * the answer. It shows the user (and testers) exactly what the extension read from each field.
 *
 * Each tag is drawn inside a shadow root, so its text is NOT part of the form's textContent and
 * querySelectorAll cannot see it: label, validation and step-signature detection read the page
 * exactly as before. Tags sit before the question block (never inside it).
 *
 * On by default. Alt+Shift+T turns them off / on (remembered in localStorage "cpFieldTags").
 *
 * Plain content script: every part shares one scope and loads in numeric order (see manifest.json).
 * Functions here may call functions from any part; only 29-init.js runs code at load time.
 * Map of all parts and functions: docs/CODE_MAP.md
 */

const FIELD_TAG_ATTR = "data-cp-field-tag";
const FIELD_TAG_REFRESH_MS = 700;
let fieldTagsTimer = null;
let fieldTagsEnabled = true;

function readFieldTagsPref() {
  try {
    return localStorage.getItem("cpFieldTags") !== "0";
  } catch {
    return true;
  }
}

function setFieldTagsEnabled(enabled) {
  fieldTagsEnabled = Boolean(enabled);
  try {
    localStorage.setItem("cpFieldTags", fieldTagsEnabled ? "1" : "0");
  } catch {
    // Private window / blocked storage: the choice lasts for this page only.
  }
  if (!fieldTagsEnabled) removeAllFieldTags();
  else refreshFieldTags();
}

function removeAllFieldTags() {
  for (const tag of document.querySelectorAll(`[${FIELD_TAG_ATTR}]`)) tag.remove();
}

/** Plain-words name for the field type the extension detected. */
function fieldTagTypeText(state) {
  const options = Array.isArray(state?.options) ? state.options : [];
  const optionsText = () => {
    if (!options.length) return "";
    if (options.length <= 3) return options.map((o) => truncateDebugText(o, 18)).join(" / ");
    return `${options.length} options`;
  };
  switch (String(state?.fieldType || state?.type || "")) {
    case "text":
      return "Text";
    case "number":
      return "Number only";
    case "email":
      return "Email";
    case "tel":
      return "Phone";
    case "url":
      return "Link (URL)";
    case "textarea":
      return "Long text";
    case "select": {
      const o = optionsText();
      return o ? `Dropdown: ${o}` : "Dropdown";
    }
    case "radio": {
      const o = optionsText();
      return o ? `Choose one: ${o}` : "Choose one";
    }
    case "checkbox":
      return "Checkbox";
    case "date":
    case "date-picker":
      return "Date";
    case "combobox":
      return "Type & pick from list";
    default:
      return "Unknown field";
  }
}

/** { tone, parts, title } for one question: tone = ok | need | error | optional. */
function describeFieldTag(state) {
  const parts = [fieldTagTypeText(state), state?.required ? "Required" : "Optional"];
  if (state?.hint) parts.push(truncateDebugText(state.hint, 60));
  let tone = "optional";
  if (state?.invalid) {
    tone = "error";
    parts.push(`⚠ ${truncateDebugText(state.validationMessage || "LinkedIn says this is not valid", 70)}`);
  } else if (state?.answered && (state?.value || state?.type === "checkbox")) {
    tone = "ok";
    parts.push("✓ Filled");
  } else if (state?.required) {
    tone = "need";
    parts.push("Empty");
  } else {
    parts.push("Empty");
  }
  const title = [
    `Question: ${state?.label || "?"}`,
    state?.questionKey ? `Answer key: ${state.questionKey}` : "",
    state?.value ? `Current value: ${truncateDebugText(state.value, 80)}` : "",
    "AutoApply CV field tag (Alt+Shift+T hides tags)",
  ]
    .filter(Boolean)
    .join("\n");
  return { tone, parts, title };
}

const FIELD_TAG_STYLE = `
  :host { all: initial; display: block; margin: 6px 0 2px; }
  .t { display: inline-flex; flex-wrap: wrap; align-items: center; gap: 4px; max-width: 100%;
       font: 600 11px/1.35 -apple-system, "Segoe UI", Roboto, Arial, sans-serif; letter-spacing: 0;
       padding: 2px 7px; border-radius: 6px; border: 1px solid; box-sizing: border-box; cursor: default; }
  .t .s { opacity: .45; font-weight: 400; }
  .ok { color: #05603a; background: #ecfdf3; border-color: #abefc6; }
  .need { color: #93370d; background: #fffaeb; border-color: #fedf89; }
  .error { color: #b42318; background: #fef3f2; border-color: #fecdca; }
  .optional { color: #475467; background: #f9fafb; border-color: #eaecf0; }
  .b { font-weight: 700; color: #6941c6; }
`;

function renderFieldTag(host, info) {
  const key = `${info.tone}|${info.parts.join("|")}|${info.title}`;
  if (host.__cpKey === key) return; // unchanged: no DOM write, so no extra mutations for LinkedIn
  host.__cpKey = key;
  host.title = info.title;
  const root = host.shadowRoot || host.attachShadow({ mode: "open" });
  root.textContent = "";
  const style = document.createElement("style");
  style.textContent = FIELD_TAG_STYLE;
  const tag = document.createElement("span");
  tag.className = `t ${info.tone}`;
  const brand = document.createElement("span");
  brand.className = "b";
  brand.textContent = "CP";
  tag.appendChild(brand);
  for (const part of info.parts) {
    const sep = document.createElement("span");
    sep.className = "s";
    sep.textContent = "·";
    const text = document.createElement("span");
    text.textContent = part;
    tag.append(sep, text);
  }
  root.append(style, tag);
}

function refreshFieldTags() {
  if (!fieldTagsEnabled || document.hidden) return;
  const modal = typeof getActiveModal === "function" ? getActiveModal() : null;
  const live = new Set();
  if (modal) {
    let blocks = [];
    try {
      blocks = collectQuestionBlocks(modal);
    } catch {
      blocks = [];
    }
    for (const block of blocks) {
      if (!(block instanceof HTMLElement) || !block.parentNode || block === modal) continue;
      // A <fieldset> inside a form element can be listed as well: one tag per question (the outer block).
      if (blocks.some((other) => other !== block && other.contains(block))) continue;
      let state;
      try {
        state = getQuestionBlockState(block);
      } catch {
        continue;
      }
      let host = block.__cpFieldTag;
      if (!host || host.parentNode !== block.parentNode || host.nextSibling !== block) {
        host?.remove();
        host = document.createElement("span");
        host.setAttribute(FIELD_TAG_ATTR, "1");
        block.parentNode.insertBefore(host, block);
        block.__cpFieldTag = host;
      }
      renderFieldTag(host, describeFieldTag(state));
      live.add(host);
    }
  }
  // Tags of questions that are gone (next step, form closed, LinkedIn re-rendered).
  for (const tag of document.querySelectorAll(`[${FIELD_TAG_ATTR}]`)) {
    if (!live.has(tag)) tag.remove();
  }
}

function startFieldTags() {
  if (fieldTagsTimer) return;
  fieldTagsEnabled = readFieldTagsPref();
  fieldTagsTimer = setInterval(() => {
    try {
      refreshFieldTags();
    } catch {
      // Tags are a visual aid only; never let them break a run.
    }
  }, FIELD_TAG_REFRESH_MS);
  window.addEventListener("keydown", (event) => {
    if (event.altKey && event.shiftKey && event.key.toLowerCase() === "t") setFieldTagsEnabled(!fieldTagsEnabled);
  });
}
