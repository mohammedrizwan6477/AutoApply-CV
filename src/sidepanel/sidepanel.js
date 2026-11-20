// Chrome side panel: shows the copilot sidebar of its tab (src/sidepanel/bridge.js runs it in the page,
// off-screen) and sends clicks, typing and keys back to it. The panel is set per tab and only on job sites
// (background.js syncTabSurface), so it closes when the tab moves to another site.
const root = document.getElementById("cp-linkedin-copilot-panel");
const empty = document.getElementById("cp-sp-empty");
const emptyText = document.getElementById("cp-sp-empty-text");
const SITES = /^https:\/\/([a-z0-9-]+\.)*(linkedin\.com\/jobs|naukri\.com|indeed\.com|upwork\.com)/i;
// Classes that hide / shrink the sidebar in the page; the side panel always shows it full size.
const PAGE_ONLY_CLASSES = ["cp-sidebar-collapsed", "cp-hidden", "cp-minimized", "cp-maximized", "cp-dragging"];

let port = null;
let tabId = null;
let reconnectTimer = 0;
let connectRun = 0; // only the newest connect() call opens a port

// Our own extension URL: the page copy may use the web-accessible (dynamic) id for icons.
const OWN_ORIGIN = chrome.runtime.getURL("");
const fixUrls = (html) => html.replace(/chrome-extension:\/\/[a-z0-9-]+\//gi, OWN_ORIGIN);

function showEmpty(text) {
  root.hidden = true;
  root.innerHTML = "";
  empty.hidden = false;
  if (text) emptyText.textContent = text;
}

// ---------------------------------------------------------------- render (keeps focus, typing, scroll)
function sameNode(a, b) {
  if (a.nodeType !== b.nodeType) return false;
  if (a.nodeType !== Node.ELEMENT_NODE) return true;
  return a.tagName === b.tagName && (a.id || "") === (b.id || "");
}

function morph(from, to) {
  if (from.nodeType === Node.TEXT_NODE || from.nodeType === Node.COMMENT_NODE) {
    if (from.nodeValue !== to.nodeValue) from.nodeValue = to.nodeValue;
    return;
  }
  for (const attr of [...from.attributes]) if (!to.hasAttribute(attr.name)) from.removeAttribute(attr.name);
  for (const attr of [...to.attributes]) if (from.getAttribute(attr.name) !== attr.value) from.setAttribute(attr.name, attr.value);

  const focused = from === document.activeElement;
  if (from.tagName === "INPUT") {
    if (from.type === "checkbox" || from.type === "radio") from.checked = to.hasAttribute("checked");
    else if (!focused) from.value = to.getAttribute("value") ?? "";
    return;
  }
  if (from.tagName === "TEXTAREA") {
    if (!focused) from.value = to.textContent;
    return;
  }

  const a = [...from.childNodes];
  const b = [...to.childNodes];
  for (let i = 0; i < b.length; i += 1) {
    if (!a[i]) from.appendChild(b[i]);
    else if (sameNode(a[i], b[i])) morph(a[i], b[i]);
    else from.replaceChild(b[i], a[i]);
  }
  for (let i = b.length; i < a.length; i += 1) a[i].remove();

  if (from.tagName === "SELECT" && !focused) {
    const chosen = [...to.querySelectorAll("option")].findIndex((o) => o.hasAttribute("selected"));
    if (chosen >= 0) from.selectedIndex = chosen;
  }
}

function render(snapshot) {
  empty.hidden = true;
  root.hidden = false;
  const next = document.createElement("div");
  next.innerHTML = fixUrls(snapshot.html || "");
  const classes = String(snapshot.className || "")
    .split(/\s+/)
    .filter((c) => c && !PAGE_ONLY_CLASSES.includes(c));
  root.className = classes.join(" ");
  morph(root, Object.assign(next, { id: root.id }));
  root.hidden = false;
  root.className = classes.join(" ");
}

// ---------------------------------------------------------------- events -> page
function pathOf(el) {
  const path = [];
  for (let node = el; node && node !== root; node = node.parentElement) {
    const parent = node.parentElement;
    if (!parent) return null;
    path.unshift([...parent.children].indexOf(node));
  }
  return path;
}

function send(kind, el, extra = {}) {
  if (!port || !el || !root.contains(el) || el === root) return;
  try {
    port.postMessage({ type: "event", kind, path: pathOf(el), id: el.id || "", ...extra });
  } catch {
    /* reconnects below */
  }
}

root.addEventListener("click", (e) => {
  const link = e.target.closest("a[href]");
  const href = link?.getAttribute("href") || "";
  e.preventDefault();
  if (link && href && !href.startsWith("#") && !href.startsWith("javascript:")) {
    chrome.tabs.create({ url: link.href });
    return;
  }
  // The element itself (a button's icon, a label, a tab): the page's handlers see the same target.
  send("click", e.target);
});

root.addEventListener("input", (e) => {
  const el = e.target;
  if (el.type === "checkbox" || el.type === "radio") return;
  send("value", el, { value: el.value });
});

root.addEventListener("change", (e) => {
  const el = e.target;
  if (el.tagName === "SELECT") send("value", el, { value: el.value });
});

root.addEventListener("keydown", (e) => {
  if (!["Enter", "Escape", "Tab", "ArrowUp", "ArrowDown"].includes(e.key)) return;
  if (e.key === "Enter" && e.target.tagName === "TEXTAREA" && e.shiftKey) return;
  if (e.key === "Enter") e.preventDefault();
  send("key", e.target, { key: e.key, code: e.code, shiftKey: e.shiftKey });
});

// ---------------------------------------------------------------- connection to the active tab
async function connect() {
  clearTimeout(reconnectTimer);
  const run = ++connectRun;
  // ?tab=<id> pins the panel to one tab (debugging and tests open this page in a normal tab).
  const pinned = Number(new URLSearchParams(location.search).get("tab"));
  const [tab] = pinned ? [await chrome.tabs.get(pinned).catch(() => null)] : await chrome.tabs.query({ active: true, currentWindow: true });
  if (run !== connectRun) return;
  if (port) {
    try {
      port.disconnect();
    } catch {
      /* already closed */
    }
    port = null;
  }
  tabId = tab?.id ?? null;
  if (!tab || !SITES.test(tab.url || "")) {
    showEmpty("Open LinkedIn, Naukri, Indeed or Upwork jobs in this window. The copilot shows here.");
    return;
  }
  const p = chrome.tabs.connect(tab.id, { name: "cp-sidepanel" });
  port = p;
  p.onMessage.addListener((msg) => {
    if (msg?.type === "snapshot") render(msg);
    else if (msg?.type === "empty") showEmpty("The copilot shows here on the job search page. Open the search results to start.");
  });
  p.onDisconnect.addListener(() => {
    void chrome.runtime.lastError;
    if (port !== p) return;
    port = null;
    // The page is loading or has no copilot yet: try again shortly.
    reconnectTimer = setTimeout(() => void connect(), 1500);
  });
  p.postMessage({ type: "hello" });
}

chrome.tabs.onActivated.addListener(() => void connect());
chrome.tabs.onUpdated.addListener((id, info) => {
  if (id === tabId && (info.status === "complete" || info.url)) void connect();
});
chrome.windows.onFocusChanged.addListener(() => void connect());

document.querySelectorAll("[data-open]").forEach((btn) =>
  btn.addEventListener("click", () => chrome.tabs.create({ url: btn.getAttribute("data-open") }))
);

// Settings opens the local options / profile page directly
document.getElementById("cp-sp-account").addEventListener("click", () => {
  chrome.runtime.openOptionsPage();
});

document.getElementById("cp-sp-in-page").addEventListener("click", async () => {
  await chrome.storage.local.set({ cpSidePanelMode: false });
  window.close();
});

void connect();
