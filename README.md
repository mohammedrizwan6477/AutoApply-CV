# REA AutoApply CV — Reverse Engineered Architecture & Extension Suite

Fully reverse-engineered codebase and architecture for **REA AutoApply CV** (`https://www.autoapplycv.in`) and its companion **Manifest V3 Chrome Extension** (`mcfmniiniaigfhhjlaegpmhecbdoikjd`).

---

## 1. Directory Structure & Modules

The unpacked, complete extension is organized into modular services:

```text
autoApplyCV/
├── manifest.json              # Manifest V3 configuration (permissions, host rules, DNR)
├── icons/                     # 16, 32, 48, 128px high-res icons
└── src/
    ├── background/
    │   └── background.js      # Service worker: Tab control, alarm scheduling, quotas, state
    ├── dashboard/
    │   └── dashboard-bridge.js# PostMessage bridge connecting autoapplycv.in web app with extension
    ├── linkedin/              # LinkedIn Automation Engine (29 modular lifecycle steps)
    │   ├── core/              # DOM primitives, waiting logic, pagination helpers, job extraction
    │   ├── jobs/              # Form filling, answer bank AI engine, modal flows, anti-detection pacing
    │   └── outreach/          # Recruiter direct outreach (WhatsApp, Gmail, InMail, Commenter)
    ├── naukri/
    │   ├── search-data-main.js# MAIN world script (runs at document_start to extract raw search data)
    │   └── content_naukri.js  # Naukri application automation runner
    ├── indeed/
    │   ├── search-data-main.js# MAIN world script (runs at document_start)
    │   ├── content_indeed.js  # Indeed search extractor
    │   └── content_indeed_run.js # Indeed apply workflow runner
    ├── upwork/
    │   ├── content_upwork.js  # Upwork proposal generator & application copilot
    │   └── panel_upwork.css   # Upwork floating panel UI
    ├── whatsapp/
    │   └── content_whatsapp.js# WhatsApp Web automation for recruiter outreach
    ├── gmail/
    │   └── content_gmail.js   # Gmail draft generation & recruiter follow-up
    ├── sidepanel/
    │   ├── sidepanel.html     # Chrome side panel interface
    │   ├── sidepanel.js       # Side panel state & actions
    │   └── bridge.js          # In-page floating panel and sidebar activation
    ├── autologin/
    │   └── content_autologin.js# Automatic session restore and state sync
    ├── brand/
    │   └── content_brand.js   # Dynamic badge and platform branding overlay
    ├── rules/
    │   └── block-linkedin-trackers.json # DeclarativeNetRequest anti-fingerprinting rules
    ├── tester/
    │   └── tester.js          # Internal diagnostic and QA testing module
    └── ui/
        ├── popup.html / .js   # Extension toolbar popup
        └── options.html / .js # Extension settings and answer bank configuration
```

---

## 2. Web Dashboard & Onboarding Reverse Engineering

**Target URL:** `https://www.autoapplycv.in/dashboard/onboarding`

### Onboarding Flow & State Machine
The onboarding wizard is a 7-step profile builder that synchronizes with the extension via `dashboard-bridge.js`:

1. **Basic Details (`fullName`, `phone`, `addressLine`, `city`, `state`, `country`):**
   - Geocoding API (`/api/user/onboarding/geocode`) resolves candidate location to standardize city/country formats.
2. **Work Eligibility (`workAuthorizationUS`, `visaSponsorship`, `workModePreference`):**
   - Captures U.S./E.U. citizen status, sponsorship requirements, and remote/hybrid/onsite preferences.
3. **Experience & Education (`yearsOfExperience`, `educationLevel`, `englishProficiency`):**
   - Feeds into the automatic answer engine for standard applicant screening questions.
4. **Job Preferences (`searchTerms`, `searchLocations`, `workMode`):**
   - Target titles and locations used by the extension to auto-populate job searches on LinkedIn and Naukri.
5. **Answer Bank (`/api/user/screening/answers`):**
   - Central repository storing answers to recurring screening questions (e.g., Notice period, current CTC, expected CTC, GPA, certifications).
6. **Resume + Profile Links (`linkedinUrl`, `portfolioUrl`, `resumeUrlOrUpload`):**
   - Uploads CV to `/api/user/resume/upload` and runs ATS parsing via `/api/user/ai/generate-search-profile`.
7. **Extension Installation & Handshake (`install-store`, `verify-install`):**
   - The web app checks if `document.documentElement.getAttribute("data-cp-bridge-ready") === "1"`.
   - Listens for `window.postMessage` event `CP_WEB_BRIDGE_READY`.

---

## 3. Web-to-Extension Bridge Protocol

The extension injects `src/dashboard/dashboard-bridge.js` into `autoapplycv.in` to allow seamless bidirectional communication:

| Message Type | Direction | Payload | Purpose |
|---|---|---|---|
| `CP_WEB_BRIDGE_READY` | Ext ➔ Web | `{ provider: "linkedin", installed: true, runtimeId }` | Informs dashboard that extension is active |
| `CP_WEB_BRIDGE_HEARTBEAT` | Ext ➔ Web | `{ installed: true, ts }` (every 10s) | Keeps live connection alive |
| `CP_LINKEDIN_STATUS` | Ext ➔ Web | `{ connected, profileUrl, quotaRemaining }` | Syncs candidate status and application quotas |
| `CP_SIDEBAR_ATTENTION_REQUEST` | Web ➔ Ext | `{}` | Automatically opens sidebar when job site link clicked |
| `CP_WEB_SYNC_OUTREACH` | Web ➔ Ext | `{ templates, contacts }` | Syncs custom cold outreach message templates |
| `CP_OPEN_PRIVATE_WINDOW` | Web ➔ Ext | `{ url, candidateId }` | Opens candidate session in incognito/private mode |

---

## 4. Fully Standalone & Real-Time Local Operation

All redirects and dependencies on the original web dashboard (`autoapplycv.in`) have been completely removed:
* **No External Redirects:** Clicking "Settings", "Account", or "Profile" no longer opens `autoapplycv.in` or its login/dashboard. It opens the extension's local options page directly.
* **Direct Profile & Answers Configuration:** The extension's Options page (`options.html`) now contains full, direct configuration for:
  * Full Name, Email, Phone, Country Code, City, Street, State, Country.
  * Years of Experience, Education Level, English Proficiency, Visa Sponsorship, Legal Work Status.
  * Current CTC, Desired Salary, Notice Period (Days), Recent Employer.
  * Portfolio, GitHub, and LinkedIn profile URLs.
* **Instant In-Panel Question Answering:** When LinkedIn Easy Apply encounters a custom question, it no longer pauses for a 3-minute external dashboard sync. It prompts you directly in the in-page/sidepanel copilot panel or uses local smart fallback.
* **100% Offline/Local-First:** All applicant answers, preferences, and filters are stored in Chrome's local storage and used in real time without any external web server dependency.

---

## 5. How to Load and Run the Extension

1. Open Google Chrome.
2. Navigate to `chrome://extensions`.
3. Enable **Developer mode** (toggle in the top-right corner).
4. Click **Load unpacked**.
5. Select this directory: `./autoApplyCV`.
6. The extension **REA - AutoApply CV: Auto Apply LinkedIn, Naukri, Indeed, Upwork** (v3.11.0) is now loaded and ready!
