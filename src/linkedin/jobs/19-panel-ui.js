/*
 * LinkedIn Jobs auto-apply - part 19: panel-ui
 *
 * Builds the copilot panel (tabs, buttons, chat box) and wires its events.
 *
 * Plain content script: every part shares one scope and loads in numeric order (see manifest.json).
 * Functions here may call functions from any part; only 29-init.js runs code at load time.
 * Map of all parts and functions: docs/CODE_MAP.md
 */

function ensurePanelConnected() {
  if (!panelEl) {
    panelEl = document.getElementById(PANEL_ID);
  }
  if (panelEl && !panelEl.isConnected) {
    panelEl = document.getElementById(PANEL_ID);
  }
  return panelEl;
}

// LinkedIn's Easy Apply popup is a <dialog> opened with showModal(), which lives in the browser top layer.
// z-index can never beat the top layer, so the panel and toggle join it too (popover="manual") and are
// re-promoted whenever a new modal dialog opens, which puts them back above it.
let topLayerWatchTimer = null;
let lastSeenModalDialog = null;

function promoteToTopLayer(el) {
  if (!el || !el.isConnected || typeof el.showPopover !== "function") return;
  try {
    if (!el.hasAttribute("popover")) el.setAttribute("popover", "manual");
    if (el.matches(":popover-open")) el.hidePopover();
    el.showPopover();
  } catch {
    // popover unsupported or element not eligible; z-index fallback still applies
  }
}

function promotePanelElementsToTopLayer() {
  promoteToTopLayer(document.getElementById(PANEL_ID));
  promoteToTopLayer(document.getElementById(TOGGLE_ID));
}

function findOpenModalDialog() {
  const roots = [document, document.getElementById("interop-outlet")?.shadowRoot].filter(Boolean);
  for (const root of roots) {
    const dlg = root.querySelector("dialog[open], [role='dialog'][aria-modal='true']");
    if (dlg) return dlg;
  }
  return null;
}

function startTopLayerWatch() {
  if (topLayerWatchTimer) return;
  topLayerWatchTimer = setInterval(() => {
    const dlg = findOpenModalDialog();
    if (dlg && dlg !== lastSeenModalDialog) promotePanelElementsToTopLayer();
    lastSeenModalDialog = dlg;
  }, 400);
}

/**
 * LinkedIn's Easy Apply dialog treats a press or focus anywhere outside it as "close", and asks
 * "Save this application?" (Discard / Save). The sidebar is outside the dialog, so clicking its answer
 * box did that. Stop the press / click / focus events at the sidebar: our own handlers inside it still
 * run, LinkedIn's listeners on the page never hear them. Releases (mouseup, pointerup, touchend) are left
 * alone: the header's drag-to-resize ends on a window mouseup (06-panel-layout.js).
 */
function keepPanelEventsFromLinkedIn(el) {
  if (!el || el.__cpEventsKept) return;
  el.__cpEventsKept = true;
  for (const type of ["pointerdown", "mousedown", "click", "touchstart", "focusin"]) {
    el.addEventListener(type, (event) => event.stopPropagation());
  }
}

function ensurePanel() {
  const existing = document.getElementById(PANEL_ID);
  if (existing) {
    existing.classList.remove("cp-hidden");
    panelEl = existing;
    if (!panelEl.querySelector("#cp-log")?.children?.length) {
      lastLogRenderSignature = "";
    }
    panelEl.classList.toggle("cp-debug-ui", debugUiEnabled);
    promotePanelElementsToTopLayer();
    startTopLayerWatch();
    applyPanelLayout();
    logPanelDebug("ensure-existing");
    return;
  }
  loadPanelPrefs();
  // Debug UI should be off by default; allow opt-in via URL (?cpDebug=1) or localStorage (cpDebugUi=1).
  setDebugUiEnabled(wantsDebugUiFromUrl() || wantsDebugUiFromLocalStorage());
  ensureDebugBadge();

  const toggle = document.createElement("button");
  toggle.id = TOGGLE_ID;
  toggle.textContent = "";
  toggle.title = "AutoApply CV Copilot";
  toggle.setAttribute("aria-label", "AutoApply CV Copilot");
  try {
    const img = document.createElement("img");
    img.src = extensionAssetUrl("icons/icon32.png");
    img.alt = "";
    img.width = 26;
    img.height = 26;
    img.style.display = "block";
    img.style.margin = "0 auto";
    img.style.borderRadius = "10px";
    toggle.appendChild(img);
    const label = document.createElement("span");
    label.textContent = "Copilot";
    label.style.fontWeight = "700";
    toggle.appendChild(label);
  } catch {
    toggle.textContent = "CP";
  }

  function toggleInPageDockedSidebar() {
    const p = document.getElementById(PANEL_ID);
    if (!p) return;
    p.classList.remove("cp-hidden");
    p.classList.toggle("cp-sidebar-collapsed");
    p.style.zIndex = "2147483646";
    if (typeof syncPageAdjustment === "function") {
      syncPageAdjustment();
    }
  }

  toggle.addEventListener("click", () => {
    toggleInPageDockedSidebar();
  });
  (document.body || document.documentElement).appendChild(toggle);

  const panel = document.createElement("div");
  panel.id = PANEL_ID;
  keepPanelEventsFromLinkedIn(panel);
  keepPanelEventsFromLinkedIn(toggle);
  panel.innerHTML = `
    <div class="cp-head">
      <div class="cp-brand">
        <div class="cp-orb"><img class="cp-orb-img" alt="" /></div>
        <div>
          <div class="cp-title">AutoApply CV <span class="cp-ai-sparkle">${ICONS.sparkle}</span></div>
          <div class="cp-sub">AI Application Assistant</div>
        </div>
      </div>
      <div class="cp-head-right">
        <div class="cp-badge" id="cp-status-badge">Idle</div>
        <div class="cp-window-actions">
          <button id="cp-clear-logs" class="cp-icon-btn" title="Clear logs & reset counters">${ICONS.trash}</button>
        </div>
      </div>
    </div>
    <div class="cp-controls">
      <div class="cp-run-mode">
        <div class="cp-metric-pill cp-metric-quota" id="cp-wallet">
          <span class="cp-svg-icon cp-icon-primary">${ICONS.bolt}</span>
          <span id="cp-wallet-text">Unlimited Mode</span>
        </div>
        <label class="cp-run-mode-toggle" for="cp-auto-submit-toggle">
          <input id="cp-auto-submit-toggle" type="checkbox" />
          <span class="cp-switch-ui" aria-hidden="true"></span>
          <span class="cp-run-mode-label">Live Auto Submit</span>
        </label>
        <span class="cp-run-mode-chip" id="cp-run-mode-chip">Dry Run</span>
      </div>
      <div class="cp-quick">
        <button id="cp-start" class="cp-btn-start">${ICONS.play} <span>Start</span></button>
        <button id="cp-pause" class="cp-btn-pause">${ICONS.pause} <span>Pause</span></button>
        <button id="cp-stop" class="cp-btn-stop">${ICONS.stop} <span>Stop</span></button>
      </div>
      <div style="margin: 8px 0 6px 0;">
        <button id="cp-cold-mail-btn" type="button" style="width: 100%; display: flex; align-items: center; justify-content: center; gap: 8px; padding: 9px 12px; background: linear-gradient(135deg, #6366f1, #4f46e5); color: #ffffff; border: none; border-radius: 8px; font-weight: 700; font-size: 12.5px; cursor: pointer; box-shadow: 0 2px 10px rgba(99,102,241,0.35); transition: transform 0.15s, box-shadow 0.15s;">
          ✉️ Auto Cold Email (LinkedIn ➔ Gmail)
        </button>
      </div>
      <div style="margin: 4px 0 6px 0; padding: 6px 10px; background: #f8fafc; border: 1px solid #e2e8f0; border-radius: 8px; display: flex; align-items: center; justify-content: space-between;">
        <label for="cp-auto-msg-connections-toggle" style="display: flex; align-items: center; gap: 6px; font-size: 11.5px; font-weight: 600; color: #1e293b; cursor: pointer;">
          <span>💬 Cold Message 1st Connections</span>
        </label>
        <input id="cp-auto-msg-connections-toggle" type="checkbox" style="cursor: pointer;" title="When a 1st connection is on the job opening, auto-send a referral cold message with resume reference. Keep OFF for confidential searches." />
      </div>
      <div style="margin: 4px 0 6px 0; padding: 6px 10px; background: #eff6ff; border: 1px solid #bfdbfe; border-radius: 8px; display: flex; align-items: center; justify-content: space-between;">
        <label for="cp-auto-external-portals-toggle" style="display: flex; align-items: center; gap: 6px; font-size: 11.5px; font-weight: 600; color: #1e3a8a; cursor: pointer;">
          <span>💡 AI suggestions on company sites</span>
        </label>
        <input id="cp-auto-external-portals-toggle" type="checkbox" style="cursor: pointer;" checked title="Company-site jobs are held in the Company tab. When you open a company/ATS page to apply manually, fill profile fields and show AI answer suggestions." />
      </div>
      <!-- Inline Quick Criteria Dropdowns -->
      <div class="cp-panel-filters">
        <div class="cp-filter-cell">
          <label class="cp-filter-lbl" for="cp-panel-date">Date Posted</label>
          <select id="cp-panel-date" class="cp-filter-dropdown" title="Date Posted filter">
            <option value="Past 24 hours">Past 24 hours</option>
            <option value="Past week">Past week</option>
            <option value="Past month">Past month</option>
            <option value="Any time">Any time</option>
          </select>
        </div>
        <div class="cp-filter-cell">
          <label class="cp-filter-lbl" for="cp-panel-exp">Experience</label>
          <select id="cp-panel-exp" class="cp-filter-dropdown" title="Years of experience criteria">
            <option value="0">0 yrs (Fresher)</option>
            <option value="1">1 year</option>
            <option value="2">2 years</option>
            <option value="3">3 years</option>
            <option value="4">4 years</option>
            <option value="5">5 years</option>
            <option value="6">6 years</option>
            <option value="7">7 years</option>
            <option value="8">8+ years</option>
            <option value="10">10+ years</option>
          </select>
        </div>
        <div class="cp-filter-cell">
          <label class="cp-filter-lbl" for="cp-panel-jobtype">Job Type</label>
          <select id="cp-panel-jobtype" class="cp-filter-dropdown" title="Employment type">
            <option value="all">All Types</option>
            <option value="Full-time">Full-time</option>
            <option value="Part-time">Part-time</option>
            <option value="Contract">Contract</option>
            <option value="Temporary">Temporary</option>
            <option value="Internship">Internship</option>
          </select>
        </div>
        <div class="cp-filter-cell">
          <label class="cp-filter-lbl" for="cp-panel-workmode">Workplace</label>
          <select id="cp-panel-workmode" class="cp-filter-dropdown" title="Workplace type">
            <option value="all">All Modes</option>
            <option value="Remote">Remote</option>
            <option value="Hybrid">Hybrid</option>
            <option value="On-site">On-site</option>
          </select>
        </div>
      </div>
    </div>
    <div class="cp-tab-bar">
      <button id="cp-tab-applied" class="cp-tab"><span>Applied</span><b class="cp-tab-count" id="cp-count-applied" hidden>0</b></button>
      <button id="cp-tab-company" class="cp-tab" title="Company website jobs held for manual apply"><span>Company</span><b class="cp-tab-count" id="cp-count-company" hidden>0</b></button>
      <button id="cp-tab-skipped" class="cp-tab"><span>Skipped</span><b class="cp-tab-count" id="cp-count-skipped" hidden>0</b></button>
      <button id="cp-tab-feed" class="cp-tab cp-active"><span>Activity</span></button>
    </div>
    <div class="cp-log" id="cp-log" aria-live="polite"></div>
  `;
  (document.body || document.documentElement).appendChild(panel);
  panelEl = panel;
  lastLogRenderSignature = "";
  panelEl.classList.remove("cp-hidden", "cp-sidebar-collapsed", "cp-minimized", "cp-maximized");
  promotePanelElementsToTopLayer();
  startTopLayerWatch();

  try {
    const orbImg = panel.querySelector(".cp-orb-img");
    if (orbImg) orbImg.src = extensionAssetUrl("icons/icon48.png");
  } catch {
    // ignore
  }

  panel.querySelector("#cp-start").addEventListener("click", async () => handleChatCommand("start"));
  panel.querySelector("#cp-pause").addEventListener("click", async () => handleChatCommand("pause"));
  panel.querySelector("#cp-stop").addEventListener("click", async () => handleChatCommand("stop"));
  panel.querySelector("#cp-cold-mail-btn")?.addEventListener("click", () => {
    const searchUrl = "https://www.linkedin.com/search/results/content/?keywords=react%20developer%20hiring%20email&sortBy=%5B%22date_posted%22%5D#autoapply-module=email";
    window.location.href = searchUrl;
  });

  const tabButtons = {
    applied: panel.querySelector("#cp-tab-applied"),
    company: panel.querySelector("#cp-tab-company"),
    skipped: panel.querySelector("#cp-tab-skipped"),
    feed: panel.querySelector("#cp-tab-feed"),
  };
  const setTab = (tab) => {
    panelActiveTab = tab;
    for (const [name, button] of Object.entries(tabButtons)) button?.classList.toggle("cp-active", name === tab);
    lastLogRenderSignature = "";
    if (tab === "applied" || tab === "skipped" || tab === "company") void refreshPanelHistory();
    void getBootstrap().then((b) => renderState(b.state));
  };
  for (const [name, button] of Object.entries(tabButtons)) button?.addEventListener("click", () => setTab(name));

  panel.querySelector("#cp-clear-logs")?.addEventListener("click", async () => {
    const res = await sendMessage({ type: "CP_CLEAR_LOGS" });
    if (res?.ok) {
      runStats = { applied: 0, skipped: 0, failed: 0 };
      lastLogRenderSignature = "";
      renderState(res.state || { applied: 0, skipped: 0, failed: 0, logs: [] });
      await botChat("Logs and run counters cleared.");
    }
  });

  const liveModeToggle = panel.querySelector("#cp-auto-submit-toggle");
  liveModeToggle.addEventListener("change", async () => {
    const enableLive = Boolean(liveModeToggle?.checked);
    const ok = await setLiveAutoSubmitEnabled(enableLive, { silent: false });
    if (!ok && liveModeToggle) {
      liveModeToggle.checked = Boolean(lastBootstrapSettings?.autoSubmit && !lastBootstrapSettings?.dryRun);
    }
  });

  const msgConnToggle = panel.querySelector("#cp-auto-msg-connections-toggle");
  if (msgConnToggle) {
    msgConnToggle.checked = Boolean(lastBootstrapSettings?.autoMessageJobConnections);
    msgConnToggle.addEventListener("change", async () => {
      const enabled = Boolean(msgConnToggle.checked);
      await sendMessage({
        type: "CP_SAVE_SETTINGS",
        settings: { autoMessageJobConnections: enabled }
      });
      await botChat(enabled ? "Cold Messaging 1st Connections: ENABLED ✓" : "Cold Messaging 1st Connections: DISABLED (Confidential Mode) ✓");
    });
  }

  const extPortalsToggle = panel.querySelector("#cp-auto-external-portals-toggle");
  if (extPortalsToggle) {
    extPortalsToggle.checked = lastBootstrapSettings?.autoApplyExternalPortals !== false;
    extPortalsToggle.addEventListener("change", async () => {
      const enabled = Boolean(extPortalsToggle.checked);
      await sendMessage({
        type: "CP_SAVE_SETTINGS",
        settings: { autoApplyExternalPortals: enabled }
      });
      await botChat(
        enabled
          ? "Company-site AI suggestions: ON — held jobs stay in Company tab; ATS pages get profile fill + AI suggestions."
          : "Company-site AI suggestions: OFF — Company tab still holds jobs; no autofill/suggestions on company sites."
      );
    });
  }
  // Copy logs without surfacing debug UI controls in the panel.
  panel.querySelector(".cp-head-right").insertAdjacentHTML(
    "beforeend",
    `<button id="cp-copy-logs-mini" class="cp-icon-btn" title="Copy logs">\u29c9</button>
     <button id="cp-download-debug" class="cp-icon-btn" title="Download detailed debug log">\u2b07</button>`
  );
  panel.querySelector("#cp-copy-logs-mini").addEventListener("click", async () => {
    const res = await sendMessage({ type: "CP_GET_LOG_EXPORT" });
    if (!res?.ok || !res.logsJson) {
      await botChat("Failed to export logs.", "error");
      return;
    }
    try {
      await navigator.clipboard.writeText(res.logsJson);
      await botChat("Logs copied to clipboard.");
    } catch {
      await botChat("Clipboard write failed.", "warn");
    }
  });
  panel.querySelector("#cp-download-debug").addEventListener("click", () => {
    downloadDebugLogFile();
  });

  // Quick Criteria Dropdown wiring
  const panelDate = panel.querySelector("#cp-panel-date");
  const panelExp = panel.querySelector("#cp-panel-exp");
  const panelJobType = panel.querySelector("#cp-panel-jobtype");
  const panelWorkMode = panel.querySelector("#cp-panel-workmode");

  const syncPanelCriteria = (settings) => {
    if (!settings) return;
    if (panelDate && settings.datePosted) panelDate.value = settings.datePosted;
    if (panelExp) {
      const y = String(settings.yearsOfExperienceAnswer || (Number(settings.currentExperience) >= 0 ? settings.currentExperience : "3"));
      if (panelExp.querySelector(`option[value="${y}"]`)) panelExp.value = y;
      else if (Number(y) >= 8) panelExp.value = Number(y) >= 10 ? "10" : "8";
    }
    if (panelJobType) {
      const types = Array.isArray(settings.jobType) ? settings.jobType : [];
      panelJobType.value = types.length ? types[0] : "all";
    }
    if (panelWorkMode) {
      const modes = Array.isArray(settings.onSite) ? settings.onSite : [];
      panelWorkMode.value = modes.length ? modes[0] : "all";
    }
  };

  void getBootstrap().then((b) => syncPanelCriteria(b.settings));

  const onPanelFilterChanged = async () => {
    const patch = {
      datePosted: panelDate?.value || "Past week",
      yearsOfExperienceAnswer: String(panelExp?.value || "3"),
      currentExperience: Number(panelExp?.value || 3),
      jobType: panelJobType?.value === "all" ? [] : [panelJobType.value],
      onSite: panelWorkMode?.value === "all" ? [] : [panelWorkMode.value],
    };
    await sendMessage({ type: "CP_SAVE_SETTINGS", settings: patch });
    lastBootstrapSettings = { ...(lastBootstrapSettings || {}), ...patch };
    await botChat(`Filter updated: ${patch.datePosted} · ${patch.yearsOfExperienceAnswer} yrs exp · ${panelJobType?.value || "All"} · ${panelWorkMode?.value || "All"}`);
  };

  panelDate?.addEventListener("change", onPanelFilterChanged);
  panelExp?.addEventListener("change", onPanelFilterChanged);
  panelJobType?.addEventListener("change", onPanelFilterChanged);
  panelWorkMode?.addEventListener("change", onPanelFilterChanged);

  applyPanelLayout();
  enablePanelDragging();
  logPanelDebug("ensure-new");
}
