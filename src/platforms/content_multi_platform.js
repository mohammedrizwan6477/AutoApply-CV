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
  let runStats = { applied: 0, skipped: 0 };
  let liveSubmit = true;
  let cachedSettings = null;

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
    if (appEl) appEl.textContent = String(runStats.applied);
    if (skipEl) skipEl.textContent = String(runStats.skipped);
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

    const email = s.contactEmail || "alex.morgan@example.com";
    const fullName = s.fullName || "Alex Morgan";
    const firstName = s.firstName || "Alex";
    const lastName = s.lastName || "Morgan";
    const phone = s.phoneNumber || "9876543210";
    const city = s.currentCity || "Bengaluru";
    const state = s.stateRegion || "Karnataka";
    const postalCode = s.postalCode || "560001";
    const country = s.country || "India";
    const address = s.streetAddress || "Bengaluru, Karnataka";
    const linkedin = s.linkedinUrl || "https://www.linkedin.com/in/alex-morgan/";
    const github = s.githubUrl || "https://github.com/alex-morgan";
    const website = s.websiteUrl || "https://alex-morgan.example.com";
    const employer = s.recentEmployer || "Example Tech Solutions Pvt Ltd";
    const title = s.currentJobTitle || "Full Stack Developer";
    const expYears = String(s.yearsOfExperienceAnswer || "3");
    const currentCtc = s.currentCtc || "800000";
    const expectedCtc = s.desiredSalary || "800000";
    const noticePeriod = s.noticePeriodDays || "0";
    const lwd = s.lastWorkingDate || "Immediate";
    const dob = s.dateOfBirth || "1998-01-01";
    const summary = s.professionalSummary || s.resumeText || "";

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
        if (setValue(input, phone)) count++;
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
      } else if (/\b(current\s*ctc|current\s*salary|current\s*fixed)\b/.test(l)) {
        const isLpa = /\b(lpa|lac|lakh|in\s*l)\b/.test(l) || String(input.getAttribute("placeholder") || "").toLowerCase().includes("lpa");
        const val = isLpa ? "12" : (Number(currentCtc) < 100 ? String(Number(currentCtc) * 100000) : currentCtc);
        if (setValue(input, val)) count++;
      } else if (/\b(expected\s*ctc|desired\s*salary|expected\s*salary)\b/.test(l)) {
        const isLpa = /\b(lpa|lac|lakh|in\s*l)\b/.test(l) || String(input.getAttribute("placeholder") || "").toLowerCase().includes("lpa");
        const val = isLpa ? "16" : (Number(expectedCtc) < 100 ? String(Number(expectedCtc) * 100000) : expectedCtc);
        if (setValue(input, val)) count++;
      } else if (/\b(notice\s*period|notice)\b/.test(l)) {
        if (setValue(input, noticePeriod === "0" ? "Immediate" : noticePeriod)) count++;
      } else if (/\b(last\s*working\s*day|lwd)\b/.test(l)) {
        if (setValue(input, lwd)) count++;
      } else if (/\b(dob|birth\s*date)\b/.test(l)) {
        if (setValue(input, dob)) count++;
      }
    }

    // 2. Textareas (Cover letter / Why should we hire you / Note to recruiter / Pitch)
    const textareas = root.querySelectorAll('textarea');
    for (const ta of textareas) {
      if (ta.value && ta.value.trim().length > 10) continue;
      const l = getFieldLabel(ta);
      if (/\b(cover|pitch|note|message|why|summary|about|describe|reason|interest|intro|fit)\b/.test(l) || textareas.length === 1) {
        const defaultPitch = `Hi, I am a Full Stack Developer with 3 years of experience in React.js, Next.js, Node.js, Express.js, TypeScript, PostgreSQL, and MongoDB. I have built scalable microservices, high-performance web applications, and modern APIs. I would love to connect and discuss how my skill set can add value to your team.\n\nPortfolio: https://alex-morgan.example.com\nResume: https://example.com/resume.pdf`;
        if (setValue(ta, summary && summary.length > 30 ? summary : defaultPitch)) count++;
      }
    }

    // 3. Dropdowns (Standard HTML Selects)
    const selects = root.querySelectorAll('select');
    for (const sel of selects) {
      const l = getFieldLabel(sel);
      if (/\b(country)\b/.test(l)) selectOption(sel, country);
      else if (/\b(state)\b/.test(l)) selectOption(sel, state);
      else if (/\b(gender)\b/.test(l)) selectOption(sel, "Male");
      else if (/\b(authorized|citizenship)\b/.test(l)) selectOption(sel, "Yes");
      else if (/\b(sponsorship)\b/.test(l)) selectOption(sel, "No");
      else if (/\b(serving\s*notice)\b/.test(l)) selectOption(sel, "Yes");
      else if (/\b(notice|availability)\b/.test(l)) selectOption(sel, "Immediate") || selectOption(sel, "0") || selectOption(sel, "15") || selectOption(sel, "0-15");
      else if (/\b(experience)\b/.test(l)) selectOption(sel, "3") || selectOption(sel, "4") || selectOption(sel, "3+") || selectOption(sel, "3-5");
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
          targetOpt = options.find(o => /\b(3|4|3-5|3\.8)\b/i.test(o.innerText || ''));
        } else if (/\b(gender)\b/.test(l)) {
          targetOpt = options.find(o => /\bmale\b/i.test(o.innerText || ''));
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

  function isAlreadyAppliedText(txt) {
    if (!txt) return false;
    return /\b(applied|already\s*applied|interest\s*sent|expressed\s*interest|connected|contacted|under\s*review)\b/i.test(txt);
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
      if (!/not\s*interested|save\s*for/i.test(bTxt)) {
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
          log(`No active apply / interest button found for "${jobTitle.slice(0, 32)}". Skipping.`, "warn");
          runStats.skipped++;
          updateStats();
          card.style.outline = "";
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

        <div class="mp-stats-row">
          <div class="mp-stat-card">
            <div class="mp-stat-num" id="mp-stat-applied">0</div>
            <div class="mp-stat-lbl">Applied</div>
          </div>
          <div class="mp-stat-card">
            <div class="mp-stat-num" id="mp-stat-skipped">0</div>
            <div class="mp-stat-lbl">Skipped</div>
          </div>
        </div>
      </div>

      <div class="mp-log-wrap">
        <div class="mp-log-head">Real-Time Activity</div>
        <div class="mp-log-body" id="mp-log-body">
          <div class="mp-log-item mp-info">Ready on ${escapeHtml(PLATFORM.name)}. Click Start to begin auto-applying.</div>
        </div>
      </div>
    `;

    document.body.appendChild(panel);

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
