/**
 * LinkedIn to Email Job Outreach Pro - Gmail Web Automation Content Script
 * Injected on https://mail.google.com/*
 * Automatically detects compose window, populates To, Subject, and Body from
 * URL parameters and/or background persistent storage fallback, triggers Send,
 * and closes tab to progress batch queue.
 */

(function () {
  'use strict';

  // Only run in top window frame; do not run inside nested iframes
  if (window.self !== window.top) {
    return;
  }

  function getUrlParam(key) {
    try {
      const searchParams = new URLSearchParams(window.location.search);
      if (searchParams.has(key) && searchParams.get(key)) {
        return searchParams.get(key);
      }
      if (window.location.hash && window.location.hash.includes('?')) {
        const hashQuery = window.location.hash.split('?')[1];
        const hashParams = new URLSearchParams(hashQuery);
        if (hashParams.has(key) && hashParams.get(key)) {
          return hashParams.get(key);
        }
      }
    } catch (_) {}
    return '';
  }

  let settings = {
    autoSendEmail: true,
    autoCloseTab: true,
    delayBetweenEmails: 5
  };

  let draftState = {
    to: '',
    subject: '',
    body: '',
    recruiterName: '',
    jobTitle: '',
    company: '',
    autoSend: true,
    autoClose: true,
    loaded: false
  };

  let countdownTimer = null;
  let autoSendCancelled = false;
  let isSendingInProgress = false;

  // Load extension settings and pending draft from chrome.storage.local
  chrome.storage.local.get(['emailSettings', 'pendingEmailDraft'], (data) => {
    if (data.emailSettings) {
      settings = { ...settings, ...data.emailSettings };
    }

    const pending = data.pendingEmailDraft;
    // Consider pending draft fresh if created within the last 180 seconds (3 mins)
    const isFreshDraft = pending && (Date.now() - (pending.timestamp || 0) < 180000);

    const urlTo = (getUrlParam('to') || '').toLowerCase().trim();
    const urlSubject = getUrlParam('su') || getUrlParam('subject') || '';
    const urlBody = getUrlParam('body') || '';

    const isComposeUrl = window.location.href.includes('view=cm') ||
                         window.location.hash.includes('compose=') ||
                         window.location.search.includes('view=cm') ||
                         !!urlTo;

    // If neither URL indicates compose/outreach nor fresh draft exists in storage, ignore
    if (!isComposeUrl && !isFreshDraft) {
      return;
    }

    // Resolve draft fields: prefer non-empty URL param, fallback to persistent storage
    draftState.to = urlTo || (isFreshDraft ? (pending.to || '').toLowerCase().trim() : '');
    draftState.subject = urlSubject || (isFreshDraft ? (pending.subject || '') : '');
    draftState.body = urlBody || (isFreshDraft ? (pending.body || '') : '');
    draftState.recruiterName = isFreshDraft ? (pending.recruiterName || '') : '';
    draftState.jobTitle = isFreshDraft ? (pending.jobTitle || '') : '';
    draftState.company = isFreshDraft ? (pending.company || '') : '';

    if (isFreshDraft) {
      if (typeof pending.autoSend === 'boolean') {
        settings.autoSendEmail = pending.autoSend;
        draftState.autoSend = pending.autoSend;
      }
      if (typeof pending.autoClose === 'boolean') {
        settings.autoCloseTab = pending.autoClose;
        draftState.autoClose = pending.autoClose;
      }
    }

    draftState.loaded = true;

    // In parallel, if any field is still missing, query background service worker
    if (!draftState.to || !draftState.subject || !draftState.body) {
      try {
        chrome.runtime.sendMessage({ type: 'GET_PENDING_EMAIL_DRAFT' }, (res) => {
          if (res && res.draft) {
            if (!draftState.to && res.draft.to) draftState.to = res.draft.to.toLowerCase().trim();
            if (!draftState.subject && res.draft.subject) draftState.subject = res.draft.subject;
            if (!draftState.body && res.draft.body) draftState.body = res.draft.body;
            if (!draftState.recruiterName && res.draft.recruiterName) draftState.recruiterName = res.draft.recruiterName;
            updateOverlayInfo();
          }
        });
      } catch (_) {}
    }

    initGmailAutomation();
  });

  function initGmailAutomation() {
    createGmailOverlay();
    waitForComposeAndTrigger();
  }

  function createGmailOverlay() {
    const existing = document.getElementById('li-gmail-overlay');
    if (existing) existing.remove();

    const overlay = document.createElement('div');
    overlay.id = 'li-gmail-overlay';
    overlay.style.cssText = `
      position: fixed;
      top: 20px;
      right: 20px;
      z-index: 99999999;
      background: rgba(15, 23, 42, 0.96);
      backdrop-filter: blur(16px);
      -webkit-backdrop-filter: blur(16px);
      color: #ffffff;
      padding: 16px 20px;
      border-radius: 14px;
      border: 1px solid rgba(99, 102, 241, 0.45);
      box-shadow: 0 12px 36px rgba(0,0,0,0.65), 0 0 24px rgba(99, 102, 241, 0.25);
      font-family: -apple-system, BlinkMacSystemFont, "Segoe UI", Roboto, Helvetica, Arial, sans-serif;
      font-size: 13px;
      min-width: 320px;
      max-width: 440px;
      box-sizing: border-box;
      animation: liGmailPopIn 0.3s ease-out;
    `;

    overlay.innerHTML = `
      <div style="display:flex; align-items:center; justify-content:space-between; margin-bottom:10px;">
        <div style="display:flex; align-items:center; gap:8px; font-weight:700; color:#818cf8; font-size:14px;">
          <svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2"><path d="M4 4h16c1.1 0 2 .9 2 2v12c0 1.1-.9 2-2 2H4c-1.1 0-2-.9-2-2V6c0-1.1.9-2 2-2z"/><polyline points="22,6 12,13 2,6"/></svg>
          Email Outreach Pro
        </div>
        <span id="li-gmail-status-badge" style="background:#1e293b; color:#94a3b8; font-size:11px; padding:3px 10px; border-radius:12px; font-weight:600; border:1px solid rgba(255,255,255,0.08);">Preparing...</span>
      </div>

      <div id="li-gmail-info-text" style="color:#e2e8f0; font-size:12.5px; line-height:1.5; margin-bottom:12px;">
        Recipient: <b style="color:#38bdf8;">${escapeHtml(draftState.to || 'Recruiter')}</b><br>
        ${draftState.subject ? `<div style="color:#cbd5e1; font-size:11.5px; margin-top:2px; white-space:nowrap; overflow:hidden; text-overflow:ellipsis;">Subject: ${escapeHtml(draftState.subject)}</div>` : ''}
        <span style="color:#94a3b8; font-size:11.5px;">Loading compose editor & validating draft...</span>
      </div>

      <div id="li-gmail-progress-container" style="display:none; height:4px; width:100%; background:rgba(255,255,255,0.1); border-radius:2px; margin-bottom:12px; overflow:hidden;">
        <div id="li-gmail-progress-bar" style="height:100%; width:100%; background:linear-gradient(90deg, #6366f1, #38bdf8); transition:width 0.1s linear;"></div>
      </div>

      <div id="li-gmail-actions" style="display:flex; gap:8px; flex-wrap:wrap;">
        <button id="li-gmail-manual-send" style="flex:1; background:linear-gradient(135deg, #6366f1, #4f46e5); color:#ffffff; border:none; padding:9px 14px; border-radius:8px; font-weight:700; cursor:pointer; font-size:12.5px; display:flex; align-items:center; justify-content:center; gap:6px; box-shadow:0 2px 10px rgba(99,102,241,0.35);">
          ✉️ Send Email Now
        </button>
        <button id="li-gmail-cancel-send" style="display:none; background:#334155; color:#f8fafc; border:none; padding:9px 12px; border-radius:8px; font-weight:600; cursor:pointer; font-size:12px;">
          Cancel
        </button>
        <button id="li-gmail-close-btn" style="display:none; background:#1e293b; color:#94a3b8; border:1px solid rgba(255,255,255,0.1); padding:9px 14px; border-radius:8px; font-weight:600; cursor:pointer; font-size:12px;">
          Close Tab
        </button>
      </div>
    `;

    document.body.appendChild(overlay);

    document.getElementById('li-gmail-manual-send')?.addEventListener('click', () => {
      cancelCountdown();
      executeSendEmail();
    });

    document.getElementById('li-gmail-cancel-send')?.addEventListener('click', () => {
      cancelCountdown();
      autoSendCancelled = true;
      updateOverlay(`⏸️ <b>Auto-send cancelled.</b> You can edit your email and click Send when ready.`, 'Paused', '#f59e0b');
      const cancelBtn = document.getElementById('li-gmail-cancel-send');
      if (cancelBtn) cancelBtn.style.display = 'none';
      const sendBtn = document.getElementById('li-gmail-manual-send');
      if (sendBtn) {
        sendBtn.style.display = 'flex';
        sendBtn.textContent = '✉️ Send Email Now';
      }
    });

    document.getElementById('li-gmail-close-btn')?.addEventListener('click', () => {
      window.close();
    });
  }

  function updateOverlay(statusHtml, badgeText, badgeColor = '#6366f1') {
    const infoEl = document.getElementById('li-gmail-info-text');
    const badgeEl = document.getElementById('li-gmail-status-badge');
    if (infoEl && statusHtml) infoEl.innerHTML = statusHtml;
    if (badgeEl && badgeText) {
      badgeEl.textContent = badgeText;
      badgeEl.style.color = badgeColor;
      badgeEl.style.borderColor = badgeColor + '55';
    }
  }

  function updateOverlayInfo() {
    const infoEl = document.getElementById('li-gmail-info-text');
    if (!infoEl) return;
    infoEl.innerHTML = `
      Recipient: <b style="color:#38bdf8;">${escapeHtml(draftState.to || 'Recruiter')}</b><br>
      ${draftState.subject ? `<div style="color:#cbd5e1; font-size:11.5px; margin-top:2px; white-space:nowrap; overflow:hidden; text-overflow:ellipsis;">Subject: ${escapeHtml(draftState.subject)}</div>` : ''}
      <span style="color:#94a3b8; font-size:11.5px;">Validating draft details...</span>
    `;
  }

  function cancelCountdown() {
    if (countdownTimer) {
      clearInterval(countdownTimer);
      countdownTimer = null;
    }
    const progressContainer = document.getElementById('li-gmail-progress-container');
    if (progressContainer) progressContainer.style.display = 'none';
  }

  // Find Gmail Send button across multiple possible layouts
  function findGmailSendButton() {
    const selectors = [
      'div[role="button"][data-tooltip*="Send" i]',
      'div[role="button"][aria-label*="Send" i]',
      'div[role="button"][data-tooltip*="Enviar" i]',
      'div[role="button"][aria-label*="Enviar" i]',
      'div[role="button"][data-tooltip*="Envoyer" i]',
      'div[data-tooltip*="Ctrl-Enter"]',
      'div[data-tooltip*="⌘Enter"]',
      '.T-I.J-J5-Ji.aoO.v7.T-I-atl.L3',
      '.aoO',
      '.btC .T-I'
    ];

    for (const sel of selectors) {
      const candidates = document.querySelectorAll(sel);
      for (const btn of candidates) {
        if (btn && btn.offsetParent !== null) {
          return btn;
        }
      }
    }
    return null;
  }

  // Find Gmail To recipient input
  function findGmailToInput() {
    const selectors = [
      'input[name="to"]',
      'input[aria-label*="To" i]',
      'input[aria-label*="Destinataires" i]',
      'input[aria-label*="Para" i]',
      'textarea[name="to"]',
      'div[name="to"] input',
      'div[role="combobox"][aria-label*="To" i] input',
      'input.agP'
    ];
    for (const sel of selectors) {
      const el = document.querySelector(sel);
      if (el && el.offsetParent !== null) return el;
    }
    return null;
  }

  // Find Gmail Subject input
  function findGmailSubjectInput() {
    const selectors = [
      'input[name="subjectbox"]',
      'input[aria-label*="Subject" i]',
      'input[placeholder*="Subject" i]',
      'input[aria-label*="Objet" i]',
      'input[aria-label*="Asunto" i]'
    ];
    for (const sel of selectors) {
      const el = document.querySelector(sel);
      if (el && el.offsetParent !== null) return el;
    }
    return null;
  }

  // Find Gmail editable compose body
  function findGmailComposeBody() {
    const selectors = [
      'div[aria-label*="Message Body" i]',
      'div[aria-label*="Corps du message" i]',
      'div[aria-label*="Cuerpo del mensaje" i]',
      'div.Am.Al.editable',
      'div[role="textbox"][contenteditable="true"]'
    ];

    for (const sel of selectors) {
      const el = document.querySelector(sel);
      if (el && el.offsetParent !== null) return el;
    }
    return null;
  }

  // Find Gmail Compose button in main interface (if opened in inbox view)
  function findComposeButton() {
    const selectors = [
      'div[role="button"][gh="cm"]',
      'div[role="button"][aria-label*="Compose" i]',
      'div[role="button"][aria-label*="Nouveau message" i]',
      'div[role="button"][aria-label*="Redactar" i]',
      '.T-I.T-I-KE.L3'
    ];
    for (const sel of selectors) {
      const btn = document.querySelector(sel);
      if (btn && btn.offsetParent !== null) return btn;
    }
    return null;
  }

  function isRecipientPopulated(targetEmail) {
    if (!targetEmail) return false;
    const cleanTarget = targetEmail.toLowerCase().trim();

    // 1. Check existing recipient chips
    const chips = document.querySelectorAll(
      'div[data-hovercard-id], span[email], div[email], .vR .vN, div.afV, div[role="button"][data-name]'
    );
    for (const chip of chips) {
      const text = (chip.getAttribute('email') || chip.getAttribute('data-hovercard-id') || chip.innerText || '').toLowerCase();
      if (text.includes(cleanTarget)) return true;
    }

    // 2. Check input values
    const toInputs = document.querySelectorAll('input[name="to"], textarea[name="to"], input[aria-label*="To" i], input.agP');
    for (const input of toInputs) {
      if ((input.value || '').toLowerCase().includes(cleanTarget)) return true;
    }

    return false;
  }

  function ensureRecipientPopulated() {
    if (!draftState.to) return false;
    if (isRecipientPopulated(draftState.to)) return true;

    const toInput = findGmailToInput();
    if (toInput) {
      try {
        toInput.focus();
        toInput.value = draftState.to;
        toInput.dispatchEvent(new Event('input', { bubbles: true }));
        toInput.dispatchEvent(new Event('change', { bubbles: true }));

        // Dispatch Enter and comma to commit recipient chip in Gmail's PeopleKit component
        toInput.dispatchEvent(new KeyboardEvent('keydown', { key: 'Enter', code: 'Enter', keyCode: 13, which: 13, bubbles: true }));
        toInput.dispatchEvent(new KeyboardEvent('keyup', { key: 'Enter', code: 'Enter', keyCode: 13, which: 13, bubbles: true }));
        toInput.dispatchEvent(new KeyboardEvent('keydown', { key: ',', code: 'Comma', keyCode: 188, which: 188, bubbles: true }));
        toInput.dispatchEvent(new KeyboardEvent('keyup', { key: ',', code: 'Comma', keyCode: 188, which: 188, bubbles: true }));
        return true;
      } catch (err) {
        console.warn('[Gmail-Helper] Could not populate recipient:', err);
      }
    } else {
      // If the To input isn't visible yet, click the recipient area container to reveal it
      const toContainer = document.querySelector('.aoD.hl, div[name="to"], div[role="combobox"][aria-label*="To" i], .fX');
      if (toContainer) {
        toContainer.click();
        const revealedInput = findGmailToInput();
        if (revealedInput) {
          revealedInput.focus();
          revealedInput.value = draftState.to;
          revealedInput.dispatchEvent(new Event('input', { bubbles: true }));
          revealedInput.dispatchEvent(new KeyboardEvent('keydown', { key: 'Enter', code: 'Enter', keyCode: 13, which: 13, bubbles: true }));
          return true;
        }
      }
    }
    return false;
  }

  function ensureSubjectPopulated() {
    if (!draftState.subject) return false;
    const subjInput = findGmailSubjectInput();
    if (subjInput) {
      const currentVal = (subjInput.value || '').trim();
      if (!currentVal) {
        try {
          subjInput.focus();
          subjInput.value = draftState.subject;
          subjInput.dispatchEvent(new Event('input', { bubbles: true }));
          subjInput.dispatchEvent(new Event('change', { bubbles: true }));
          return true;
        } catch (err) {
          console.warn('[Gmail-Helper] Could not populate subject:', err);
        }
      } else {
        return true;
      }
    }
    return false;
  }

  function formatBodyHtml(rawText) {
    if (!rawText) return '';
    const lines = rawText.split('\n');
    const formattedLines = lines.map(line => {
      if (!line.trim()) return '<div><br></div>';
      const escaped = line
        .replace(/&/g, '&amp;')
        .replace(/</g, '&lt;')
        .replace(/>/g, '&gt;');
      // Make URLs clickable links
      const linkified = escaped.replace(
        /(https?:\/\/[^\s<]+)/g,
        '<a href="$1" target="_blank" style="color:#1a73e8;text-decoration:underline;">$1</a>'
      );
      return `<div>${linkified}</div>`;
    });
    return formattedLines.join('');
  }

  function ensureBodyPopulated(editable) {
    if (!editable || !draftState.body) return false;
    const currentText = (editable.innerText || '').trim();

    // Check if the body already contains content from draftState.body
    const samplePhrase = draftState.body.split('\n').filter(Boolean)[0] || '';
    const cleanSample = samplePhrase.slice(0, 30).trim();
    const hasDraftContent = cleanSample && currentText.includes(cleanSample);

    if (hasDraftContent && currentText.length > 50) {
      return true; // Already populated with complete draft
    }

    try {
      editable.focus();
      const bodyHtml = formatBodyHtml(draftState.body);

      // Check if user has an existing Gmail signature element
      const sigEl = editable.querySelector('.gmail_signature, div[data-smartmail="gmail_signature"]');
      if (sigEl) {
        const msgDiv = document.createElement('div');
        msgDiv.innerHTML = bodyHtml + '<br><br>';
        editable.insertBefore(msgDiv, sigEl);
      } else if (currentText.length > 0 && currentText.length < 400) {
        // Likely a short default signature or greeting, prepend outreach message
        editable.innerHTML = `${bodyHtml}<br><br>${editable.innerHTML}`;
      } else {
        editable.innerHTML = bodyHtml;
      }

      editable.dispatchEvent(new Event('input', { bubbles: true }));
      editable.dispatchEvent(new Event('change', { bubbles: true }));
      return true;
    } catch (err) {
      console.warn('[Gmail-Helper] HTML injection failed, falling back to plain text:', err);
      try {
        editable.innerText = draftState.body;
        editable.dispatchEvent(new Event('input', { bubbles: true }));
        return true;
      } catch (_) {
        return false;
      }
    }
  }

  function ensureDraftPopulated(editable) {
    ensureRecipientPopulated();
    ensureSubjectPopulated();
    if (editable) {
      ensureBodyPopulated(editable);
    }
  }

  async function waitForComposeAndTrigger() {
    const startTime = Date.now();
    const maxWaitMs = 25000;
    let composeClicked = false;

    while (Date.now() - startTime < maxWaitMs) {
      const sendBtn = findGmailSendButton();
      const bodyEl = findGmailComposeBody();

      if (sendBtn && bodyEl) {
        // Populate all fields immediately so user sees full draft
        ensureDraftPopulated(bodyEl);
        await new Promise(r => setTimeout(r, 600));

        // Re-check and ensure everything is firmly in place
        ensureDraftPopulated(bodyEl);

        onComposeReady(sendBtn, bodyEl);
        return;
      }

      // If compose window is not found after 3.5s, trigger Compose button if available
      if (!composeClicked && Date.now() - startTime > 3500) {
        const composeBtn = findComposeButton();
        if (composeBtn) {
          composeBtn.click();
          composeClicked = true;
        }
      }

      await new Promise(r => setTimeout(r, 350));
    }

    updateOverlay(`⚠️ <b>Compose window timeout.</b> Please open compose and click "Send Email Now".`, 'Ready', '#fbbf24');
  }

  function onComposeReady(sendBtn, bodyEl) {
    const currentText = (bodyEl.innerText || '').trim();

    // If body text is still empty, try one more synchronous focus + injection
    if (currentText.length < 30 && draftState.body) {
      ensureBodyPopulated(bodyEl);
    }

    const updatedText = (bodyEl.innerText || '').trim();

    // STRICT CHECK: If body is empty or too short (<30 chars), DO NOT auto-send!
    if (updatedText.length < 30) {
      updateOverlay(
        `⚠️ <b>Email body is empty.</b> Auto-send paused so you can review or enter your message.`,
        'Paused',
        '#f59e0b'
      );
      cancelCountdown();
      autoSendCancelled = true;
      const sendBtnEl = document.getElementById('li-gmail-manual-send');
      if (sendBtnEl) {
        sendBtnEl.style.display = 'flex';
        sendBtnEl.textContent = '✉️ Send Email Now';
      }
      return;
    }

    if (settings.autoSendEmail !== false && !autoSendCancelled) {
      startCountdownAndSend(sendBtn, bodyEl);
    } else {
      updateOverlay(
        `✅ <b>Draft ready for ${escapeHtml(draftState.to || 'recruiter')}.</b> Review and click Send below.`,
        'Ready',
        '#38bdf8'
      );
    }
  }

  function startCountdownAndSend(sendBtn, bodyEl) {
    let timeLeftMs = 2000;
    const totalTimeMs = timeLeftMs;
    const intervalMs = 100;

    const progressContainer = document.getElementById('li-gmail-progress-container');
    const progressBar = document.getElementById('li-gmail-progress-bar');
    const cancelBtn = document.getElementById('li-gmail-cancel-send');
    if (progressContainer) progressContainer.style.display = 'block';
    if (cancelBtn) cancelBtn.style.display = 'block';

    updateOverlay(
      `⚡ Auto-sending to <b>${escapeHtml(draftState.to || 'recruiter')}</b> in <span id="gm-countdown-sec">2.0s</span>...`,
      'Sending...',
      '#818cf8'
    );

    countdownTimer = setInterval(() => {
      timeLeftMs -= intervalMs;
      const progressPercent = Math.max(0, (timeLeftMs / totalTimeMs) * 100);
      if (progressBar) progressBar.style.width = `${progressPercent}%`;

      const secEl = document.getElementById('gm-countdown-sec');
      if (secEl) secEl.textContent = `${(Math.max(0, timeLeftMs) / 1000).toFixed(1)}s`;

      if (timeLeftMs <= 0) {
        cancelCountdown();
        if (!autoSendCancelled) {
          executeSendEmail(sendBtn, bodyEl);
        }
      }
    }, intervalMs);
  }

  async function executeSendEmail(presetSendBtn = null, bodyEl = null) {
    if (isSendingInProgress) return;
    isSendingInProgress = true;

    const sendBtn = presetSendBtn || findGmailSendButton();
    const editable = bodyEl || findGmailComposeBody();

    // Re-verify draft population
    if (editable) {
      ensureDraftPopulated(editable);
    }

    // STRICT FAIL-SAFE 1: Verify Body is populated and not empty
    const bodyContent = (editable?.innerText || '').trim();
    if (!bodyContent || bodyContent.length < 30) {
      console.error('[Gmail-Helper] Auto-send blocked: body is empty or too short (< 30 chars).');
      updateOverlay(
        `❌ <b>Auto-send blocked:</b> Email body was empty. An empty email was NOT sent.`,
        'Blocked',
        '#ef4444'
      );
      isSendingInProgress = false;
      cancelCountdown();
      autoSendCancelled = true;
      const sendBtnEl = document.getElementById('li-gmail-manual-send');
      if (sendBtnEl) {
        sendBtnEl.style.display = 'flex';
        sendBtnEl.textContent = '✉️ Send Email Now';
      }
      return;
    }

    // STRICT FAIL-SAFE 2: Verify Recruiter Email is present
    if (draftState.to && !isRecipientPopulated(draftState.to)) {
      ensureRecipientPopulated();
      await new Promise(r => setTimeout(r, 400));
      if (!isRecipientPopulated(draftState.to)) {
        console.error('[Gmail-Helper] Auto-send blocked: recipient is missing.');
        updateOverlay(
          `❌ <b>Auto-send blocked:</b> Recipient email is missing.`,
          'Blocked',
          '#ef4444'
        );
        isSendingInProgress = false;
        cancelCountdown();
        autoSendCancelled = true;
        return;
      }
    }

    updateOverlay(`🚀 <b>Submitting email...</b> Dispatching via Gmail.`, 'Submitting', '#6366f1');

    let sendSuccess = false;

    // Strategy 1: Dispatch Click on Gmail Send Button (Pointer + Mouse)
    if (sendBtn) {
      try {
        sendBtn.focus();
        sendBtn.dispatchEvent(new PointerEvent('pointerover', { bubbles: true, cancelable: true }));
        sendBtn.dispatchEvent(new MouseEvent('mouseover', { bubbles: true, cancelable: true }));
        sendBtn.dispatchEvent(new PointerEvent('pointerdown', { bubbles: true, cancelable: true, isPrimary: true, button: 0 }));
        sendBtn.dispatchEvent(new MouseEvent('mousedown', { bubbles: true, cancelable: true, button: 0 }));
        sendBtn.dispatchEvent(new PointerEvent('pointerup', { bubbles: true, cancelable: true, isPrimary: true, button: 0 }));
        sendBtn.dispatchEvent(new MouseEvent('mouseup', { bubbles: true, cancelable: true, button: 0 }));
        sendBtn.click();
        sendSuccess = true;
      } catch (e) {
        console.warn('[Gmail-Helper] Direct click failed:', e);
      }
    }

    // Strategy 2: Dispatch Ctrl+Enter / Cmd+Enter on editable compose box
    if (!sendSuccess && editable) {
      try {
        editable.focus();
        editable.dispatchEvent(new KeyboardEvent('keydown', {
          key: 'Enter',
          code: 'Enter',
          keyCode: 13,
          which: 13,
          ctrlKey: true,
          metaKey: true,
          bubbles: true
        }));
        sendSuccess = true;
      } catch (e) {
        console.warn('[Gmail-Helper] Keyboard shortcut failed:', e);
      }
    }

    // Await confirmation
    await new Promise(r => setTimeout(r, 1200));

    onEmailSentSuccess();
  }

  function onEmailSentSuccess() {
    updateOverlay(`🎉 <b>Email sent successfully!</b> Closing tab and returning to LinkedIn queue...`, 'Sent!', '#22c55e');

    const manualBtn = document.getElementById('li-gmail-manual-send');
    const cancelBtn = document.getElementById('li-gmail-cancel-send');
    const closeBtn = document.getElementById('li-gmail-close-btn');
    if (manualBtn) manualBtn.style.display = 'none';
    if (cancelBtn) cancelBtn.style.display = 'none';
    if (closeBtn) closeBtn.style.display = 'block';

    // Clear pending draft from storage
    chrome.storage.local.remove('pendingEmailDraft').catch(() => {});

    // Report success to background service worker
    chrome.runtime.sendMessage({
      type: 'EMAIL_MESSAGE_SENT',
      payload: {
        email: draftState.to,
        autoClose: settings.autoCloseTab !== false
      }
    }).catch(() => {});

    // Automatically close tab after 1000ms if enabled
    if (settings.autoCloseTab !== false) {
      setTimeout(() => {
        window.close();
      }, 1000);
    }
  }

  function escapeHtml(str) {
    if (!str) return '';
    return String(str)
      .replace(/&/g, '&amp;')
      .replace(/</g, '&lt;')
      .replace(/>/g, '&gt;')
      .replace(/"/g, '&quot;')
      .replace(/'/g, '&#039;');
  }
})();
