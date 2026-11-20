// Auto login on Naukri, LinkedIn and Indeed with the login the candidate's agency saved on the team dashboard
// (Team > Candidate > Job site logins). The background script asks the portal (/api/extension/job-login) for the
// SIGNED-IN AutoApply account's own login; nothing is stored in the extension.
//
//  - Login page: fills email / username and password, then submits ONCE per page (at most 2 tries in 10 minutes
//    per site, so a wrong password never loops). Indeed's email-first step is filled and continued.
//  - OTP / verification page: a Chrome notification ("Naukri needs an OTP") that brings this tab to the front,
//    plus a note on the page. The code itself is typed by a person.
//  - "Pause auto login" on the note stops it on that site for 24 hours (chrome.storage.local cpAutoLoginOff).
(() => {
  if (window.__cpAutoLogin) return;
  window.__cpAutoLogin = true;

  const host = location.hostname;
  const SITE = /(^|\.)naukri\.com$/.test(host) ? "naukri" : /(^|\.)linkedin\.com$/.test(host) ? "linkedin" : /(^|\.)indeed\.com$/.test(host) ? "indeed" : "";
  if (!SITE) return;
  const LABEL = { naukri: "Naukri", linkedin: "LinkedIn", indeed: "Indeed" }[SITE];
  const ATTEMPTS_KEY = `cpAutoLoginTries:${SITE}`;
  const OFF_KEY = "cpAutoLoginOff";
  const WATCH_MS = 3 * 60 * 1000;
  const PAUSE_MS = 24 * 60 * 60 * 1000;
  const startedAt = Date.now();

  const visible = (el) => {
    if (!el || el.disabled) return false;
    const r = el.getBoundingClientRect();
    const cs = getComputedStyle(el);
    return r.width > 0 && r.height > 0 && cs.visibility !== "hidden" && cs.display !== "none";
  };
  const all = (sel, root = document) => [...root.querySelectorAll(sel)].filter(visible);
  const pageText = () => {
    const clone = document.body ? document.body.innerText || "" : "";
    return clone.slice(0, 20000);
  };

  // ── What kind of page is this? ──────────────────────────────────────────
  function loginUrl() {
    const p = location.pathname.toLowerCase();
    if (SITE === "naukri") return p.includes("/nlogin") || p.includes("/login");
    if (SITE === "linkedin") return /^\/(login|uas\/login|checkpoint\/lg\/login|signup\/cold-join)/.test(p) || p === "/" && !document.querySelector("#global-nav");
    return host.startsWith("secure.") && (p.startsWith("/auth") || p.includes("/account/login"));
  }
  function otpField() {
    const direct = all('input[autocomplete="one-time-code"], input[name*="otp" i], input[id*="otp" i], input[name*="pin" i]:not([type="password"]), input[id*="verification" i], input[name*="verification" i], input[aria-label*="code" i], input[placeholder*="code" i], input[placeholder*="OTP" i]');
    if (direct.length) return direct[0];
    // Several one-character boxes (OTP digits).
    const boxes = all('input[maxlength="1"]');
    return boxes.length >= 4 ? boxes[0] : null;
  }
  function otpPage() {
    if (SITE === "linkedin" && location.pathname.startsWith("/checkpoint/challenge")) return true;
    const text = pageText();
    const asks = /(enter|type|verify)\s+(the\s+|your\s+)?(\d-digit\s+)?(otp|one[-\s]time\s+(password|code)|verification\s+code|security\s+code|code\s+(we\s+)?sent|login\s+code)/i.test(text);
    return Boolean(otpField()) && (asks || /otp|verification|one-time/i.test(text.slice(0, 4000)));
  }
  function passwordField() {
    return all('input[type="password"]')[0] || null;
  }
  function userField(near) {
    const form = near?.closest("form") || document;
    const sel = 'input[type="email"], input[autocomplete="username"], input[autocomplete="email"], #usernameField, #username, input[name="session_key"], input[name*="email" i], input[name*="user" i], input[id*="email" i], input[type="text"], input[type="tel"]';
    return all(sel, form).find((el) => el.type !== "password" && el.type !== "hidden") || null;
  }
  function submitButton(near) {
    const form = near?.closest("form") || document;
    const byType = all('button[type="submit"], input[type="submit"]', form)[0];
    if (byType) return byType;
    return all("button, [role='button']", form).find((b) => /^(log\s*in|login|sign\s*in|continue|next|submit)$/i.test((b.innerText || b.value || "").trim())) || null;
  }

  // ── Filling ────────────────────────────────────────────────────────────
  function setValue(el, value) {
    el.focus();
    const setter = Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, "value").set;
    setter.call(el, value);
    el.dispatchEvent(new Event("input", { bubbles: true }));
    el.dispatchEvent(new Event("change", { bubbles: true }));
    el.dispatchEvent(new Event("blur", { bubbles: true }));
  }

  function recentTries() {
    try {
      const list = JSON.parse(sessionStorage.getItem(ATTEMPTS_KEY) || "[]");
      return list.filter((t) => Date.now() - t < 10 * 60 * 1000);
    } catch {
      return [];
    }
  }
  function addTry() {
    try {
      sessionStorage.setItem(ATTEMPTS_KEY, JSON.stringify([...recentTries(), Date.now()]));
    } catch {
      // private mode
    }
  }

  // ── Note on the page ───────────────────────────────────────────────────
  function note(text, tone = "info") {
    let box = document.getElementById("cp-autologin-note");
    if (!box) {
      box = document.createElement("div");
      box.id = "cp-autologin-note";
      box.setAttribute("role", "status");
      box.style.cssText = "position:fixed;top:16px;right:16px;z-index:2147483646;max-width:340px;padding:12px 14px;border-radius:12px;font:13px/1.45 system-ui,-apple-system,Segoe UI,sans-serif;box-shadow:0 10px 30px rgba(0,0,0,.18);color:#13201B;background:#fff;border:1px solid #cfe3da";
      document.documentElement.appendChild(box);
    }
    const color = tone === "warn" ? "#B26A00" : tone === "bad" ? "#B42318" : "#0E6B57";
    box.innerHTML = "";
    const title = document.createElement("div");
    title.style.cssText = `font-weight:700;color:${color};margin-bottom:4px`;
    title.textContent = "AutoApply CV";
    const body = document.createElement("div");
    body.textContent = text;
    const off = document.createElement("button");
    off.type = "button";
    off.textContent = `Pause auto login on ${LABEL} for 24 hours`;
    off.style.cssText = "margin-top:8px;background:none;border:0;padding:0;color:#5A6862;text-decoration:underline;cursor:pointer;font:inherit";
    off.onclick = async () => {
      const cur = (await chrome.storage.local.get(OFF_KEY))[OFF_KEY] || {};
      await chrome.storage.local.set({ [OFF_KEY]: { ...cur, [SITE]: Date.now() } });
      body.textContent = `Auto login is paused on ${LABEL} for 24 hours on this computer.`;
      off.remove();
    };
    const close = document.createElement("button");
    close.type = "button";
    close.textContent = "×";
    close.setAttribute("aria-label", "Close");
    close.style.cssText = "position:absolute;top:6px;right:10px;background:none;border:0;font-size:18px;color:#5A6862;cursor:pointer";
    close.onclick = () => box.remove();
    box.append(title, body, off, close);
  }

  // ── Main ───────────────────────────────────────────────────────────────
  let credentials = null;
  let credentialsAsked = false;
  let filledThisPage = false;
  let otpNotified = false;
  let busy = false;

  async function getCredentials() {
    if (credentialsAsked) return credentials;
    credentialsAsked = true;
    try {
      const res = await chrome.runtime.sendMessage({ type: "CP_JOB_LOGIN_GET", site: SITE });
      credentials = res?.ok ? res.data : null;
    } catch {
      credentials = null;
    }
    return credentials;
  }

  async function check() {
    if (busy || Date.now() - startedAt > WATCH_MS) return;
    busy = true;
    try {
      const pausedAt = Number(((await chrome.storage.local.get(OFF_KEY))[OFF_KEY] || {})[SITE] || 0);
      if (pausedAt && Date.now() - pausedAt < PAUSE_MS) return;

      if (!otpNotified && otpPage()) {
        otpNotified = true;
        const creds = await getCredentials();
        const who = creds?.name ? ` for ${creds.name}` : "";
        note(`${LABEL} is asking for an OTP${who}. Enter the code sent to the candidate's email or phone to finish logging in.`, "warn");
        chrome.runtime.sendMessage({ type: "CP_LOGIN_OTP_NOTIFY", site: SITE, label: LABEL, name: creds?.name || "", url: location.href }).catch(() => {});
        return;
      }

      if (filledThisPage || !loginUrl()) return;
      const pw = passwordField();
      const user = userField(pw);
      // Indeed (and some LinkedIn flows) ask for the email first, then the password on the next step.
      const emailOnly = !pw && user && (SITE === "indeed" || SITE === "linkedin") && /email|username|phone/i.test(`${user.type} ${user.name} ${user.id} ${user.autocomplete}`);
      if (!pw && !emailOnly) return;

      const creds = await getCredentials();
      if (!creds?.username || !creds?.password) return;
      if (recentTries().length >= 2) {
        filledThisPage = true;
        note(`The saved ${LABEL} login didn't work twice. Check the password on the team dashboard (Candidate > Job site logins), or log in by hand.`, "bad");
        return;
      }
      filledThisPage = true;
      if (user && !user.value) setValue(user, creds.username);
      else if (user && user.value.trim().toLowerCase() !== creds.username.trim().toLowerCase()) setValue(user, creds.username);
      if (pw) setValue(pw, creds.password);
      addTry();
      note(`Logging in to ${LABEL}${creds.name ? ` as ${creds.name}` : ""} with the saved login…`);
      const btn = submitButton(pw || user);
      setTimeout(() => {
        if (btn) btn.click();
        else (pw || user).closest("form")?.requestSubmit?.();
        // Indeed's next step (password) is a new view on the same page: allow one more fill there.
        if (emailOnly) setTimeout(() => (filledThisPage = false), 2500);
      }, 600);
    } finally {
      busy = false;
    }
  }

  let timer = 0;
  const schedule = () => {
    clearTimeout(timer);
    timer = setTimeout(() => void check(), 700);
  };
  const observer = new MutationObserver(schedule);
  observer.observe(document.documentElement, { childList: true, subtree: true });
  setTimeout(() => observer.disconnect(), WATCH_MS);
  // Single-page navigation (LinkedIn checkpoint, Indeed steps).
  let lastUrl = location.href;
  setInterval(() => {
    if (location.href !== lastUrl) {
      lastUrl = location.href;
      filledThisPage = false;
      otpNotified = false;
      schedule();
    }
  }, 1000);
  schedule();
})();
