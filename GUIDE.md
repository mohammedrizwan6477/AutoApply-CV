# 🚀 REA AutoApply CV — Full User & Operation Guide

Welcome to **REA AutoApply CV**! Yeh ek powerful, 100% local, multi-platform AI Job Application & Recruiter Outreach Copilot hai. Yeh tool aapka samay bachata hai aur LinkedIn, Naukri, Indeed, aur external company portals par automated job applications aur cold outreach handle karta hai.

---

## 📑 Table of Contents (Index)
1. [Extension Ka Use Kya Hai? (Overview)](#1-extension-ka-use-kya-hai-overview)
2. [Installation & Setup (Extension Kaise Install Karein)](#2-installation--setup-extension-kaise-install-karein)
3. [Resume Data Auto-Fetch & Options Configuration](#3-resume-data-auto-fetch--options-configuration)
4. [LinkedIn Job Auto-Apply Kaise Operate Karein](#4-linkedin-job-auto-apply-kaise-operate-karein)
5. [External Company Portals & ATS Auto-Apply (Greenhouse, Lever, Workday, etc.)](#5-external-company-portals--ats-auto-apply)
6. [LinkedIn 1st Connection Cold Message & Referral (Confidentiality Controlled)](#6-linkedin-1st-connection-cold-message--referral)
7. [LinkedIn to Gmail Auto Cold Email Outreach](#7-linkedin-to-gmail-auto-cold-email-outreach)
8. [Naukri & Indeed Auto-Apply Guide](#8-naukri--indeed-auto-apply-guide)
9. [Famous Job Platforms Hub (Foundit, Wellfound, Hirist, Instahyre, Glassdoor, Cutshort, Internshala, Dice, ZipRecruiter)](#9-famous-job-platforms-hub)
10. [AI Engine Setup (Groq, Gemini, DeepSeek, ChatGPT)](#10-ai-engine-setup-groq-gemini-deepseek-chatgpt)
11. [Safety Rules & Best Practices](#11-safety-rules--best-practices)

---

## 1. Extension Ka Use Kya Hai? (Overview)

### 🎯 Main Capabilities:
- **LinkedIn Easy Apply Automation**: Automatic card selection, modal filling, smart screening answers, aur auto-submission.
- **External Company Portals Auto-Fill & Apply**: Job agar external company website (Greenhouse, Lever, Workday, Ashby, SmartRecruiters, BambooHR) par redirect karti hai, toh new tab me auto-login aur full candidate details as-is fill ho jati hain.
- **1st Connection Referral Outreach**: Agar kisi job opening me aapka 1st-degree connection ya hiring team member hai, toh confidentiality toggle on hone par unhe auto cold message & resume referral request bheji jati hai.
- **Auto Cold Email (LinkedIn ➔ Gmail)**: "We are hiring" posts se recruiter emails extract karke seedha Gmail draft me personalized cold pitch create karta hai.
- **Naukri & Indeed Support**: Last Working Date (LWD), Date of Birth (DOB), Current/Expected CTC, Notice period, aur strict skills matching.
- **Multi-Provider AI Auto-Answer**: Groq (Free & Fast), Google Gemini, DeepSeek, ya OpenAI se custom recruiter questions ke accurate answers.
- **100% Local & Confidential**: Aapka personal data browser me locally save hota hai, koi external third-party server dependency nahi hai.

---

## 2. Installation & Setup (Extension Kaise Install Karein)

### Step 1: Chrome Extensions Page Open Karein
Chrome browser ke address bar me type karein:
```text
chrome://extensions
```

### Step 2: Developer Mode Enable Karein
- Top-right corner me **"Developer mode"** toggle ko **ON** karein.

### Step 3: Load Unpacked Extension
1. Top-left corner me **"Load unpacked"** button par click karein.
2. File picker me repository ka `autoApplyCV` folder select karein:
   ```text
   ./autoApplyCV
   ```
3. Extension load ho jayegi aur toolbar me **REA AutoApply CV** icon dikhne lagega.

### Step 4: Extension Ko Pin Karein
- Chrome toolbar me Puzzle icon par click karein aur **REA AutoApply CV** ko pin karein taaki ek click me access ho sake.

---

## 3. Resume Data Auto-Fetch & Options Configuration

Settings page par aapka candidate profile aur preferences manage hoti hain.

### 🌐 Options Page Open Karne Ka Tareeqa:
- Extension icon par right-click karein ➔ **Options** select karein, YA
- Address bar me direct open karein:
  ```text
  chrome-extension://<EXTENSION_ID>/src/ui/options.html
  ```

### ⚡ 1-Click Auto-Fetch From Resume Profile:
1. Options page ke top par **"⚡ Auto-Fetch Data from Resume Profile"** button par click karein.
2. Form automatically aapke verified resume facts se pre-fill ho jayega:
   - **Full Name**: Alex Morgan
   - **Email**: `alex.morgan@example.com`
   - **Phone**: `9876543210` (+91)
   - **City / State / Postal Code**: Bengaluru, Karnataka - 560001
   - **Experience**: 3 Years (3 years)
   - **Compensation**: Current CTC: 8,00,000 | Expected CTC: 8,00,000
   - **Availability**: Notice Period: 0 Days (Immediate) | LWD: Immediate
   - **Date of Birth**: 1998-01-01
   - **Links**: Portfolio, GitHub, LinkedIn Profile
   - **Core Tech Stack**: PostgreSQL, MongoDB, Express.js, React.js, Node.js, Next.js, TypeScript, etc.
3. **📁 Choose Resume File (PDF / JSON / TXT)**:
   - Agar aap apna latest resume file upload karna chahte hain, toh yahan file select karein; parser automatically text aur contact info extract karke fields me bhar dega.
4. Niche **"Save settings"** button par click karein.

---

## 4. LinkedIn Job Auto-Apply Kaise Operate Karein

### Step 1: LinkedIn Jobs Page Open Karein
LinkedIn par jaakar Jobs section open karein:
```text
https://www.linkedin.com/jobs/
```

### Step 2: Floating Copilot Panel Dikhayi Dega
Right side par AutoApply CV ka floating panel dock ho jayega jisme live controls hain:
- **Start (▶)**: Automated applying shuru karega.
- **Pause (⏸)**: Run ko temporarily pause karega.
- **Stop (⏹)**: Run ko complete stop karega.
- **Live Auto Submit Switch**:
  - **OFF (Dry Run)**: Form fill karke review karega par submit nahi karega (testing ke liye best).
  - **ON (Live)**: Form fill hone ke baad application real me submit karega.
- **Quick Filters**: Panel ke dropdowns se Date Posted (Past 24h/Past week), Experience, aur Job Type set kar sakte hain.

### Step 3: Run Start Karein
- Simply **Start** button click karein!
- Extension automatically job cards select karega, Easy Apply modal open karega, screening questions answer karega aur submit karke next job par proceed karega.

---

## 5. External Company Portals & ATS Auto-Apply

Bahut si companies LinkedIn par Easy Apply ke bajaye apne external portal (Greenhouse, Lever, Workday, Ashby, SmartRecruiters, BambooHR, etc.) par redirect karti hain.

### Yeh Kaise Kaam Karta Hai?
1. **Auto-Detection**: Jab kisi job par external Apply link hota hai, extension use detect karke **New Tab** me open karta hai.
2. **Auto-Login / Email Gate**: Agar portal pehle email mangta hai (*"Apply with Email"* ya *"Continue with Email"*), content script automatically aapki email enter karke next step par jata hai.
3. **As-It-Is Detail Fill**: Portal page par First Name, Last Name, Email, Phone, City (Bengaluru), State (Karnataka), Zip (560001), Country (India), LinkedIn, GitHub, Portfolio, Current Employer, CTC, Notice Period, DOB aur Resume summary **as-it-is** fill ho jati hain.
4. **Floating Assistant Bar**:
   - New tab me top-right par floating bar dikhta hai:
     `⚡ AutoApply CV · External Portal Auto-Filled (X fields) ✓`
   - **🚀 Submit Application** button se ek click me submit kar sakte hain.
5. **Auto-Submit Toggle (`options.html`)**:
   - Agar aap chahein ki new tab me portal fill hote hi automatically submit bhi ho jaye, toh options page me **"Auto-Submit External Portals"** checkbox ko **ON** kar dein.

---

## 6. LinkedIn 1st Connection Cold Message & Referral

Agar aap confidential job search kar rahe hain ya specific jobs ke liye network referral chahte hain, toh yeh feature uske liye design kiya gaya hai.

### 🛡️ Confidentiality Control (Important):
- **Default State: OFF (`false`)**: Jab tak aap toggle on nahi karte, extension kisi ko koi message nahi bhejega.
- **Toggle Location**:
  - Options page: `Enable Auto-Message 1st Connections & Hiring Team`
  - LinkedIn Floating Panel: `💬 Cold Message 1st Connections` checkbox

### 💬 Kaise Kaam Karta Hai?
- Jab toggle **ON** hota hai aur job card ya hiring team me koi 1st-degree connection milta hai:
  1. Extension connection ke direct chat me ek personalized message compose karta hai.
  2. Message me aapka real experience (3 years Full Stack / 3 years, React/Node/Postgres/MongoDB, AI interest), resume attachment reference, aur portfolio link mention hota hai.
  3. Message send karke chat bubble automatically close ho jata hai.
- **Safety**: 30-day cooldown system hai, yaani ek connection ko 30 din me sirf ek hi baar message jayega. Active ongoing chats ko skip kiya jata hai taaki koi disturbance na ho.

---

## 7. LinkedIn to Gmail Auto Cold Email Outreach

LinkedIn par recruiter posts (e.g., *"Hiring React Developers - send CV to hr@company.com"*) se direct outreach ke liye:

1. LinkedIn panel par **"✉️ Auto Cold Email (LinkedIn ➔ Gmail)"** button click karein.
2. Yeh aapko LinkedIn hiring posts search results par le jayega.
3. Extracted recruiter email ke saath yeh automated outreach trigger karega jo seedha **Gmail** me fully formatted cold email draft open karega:
   - Subject: `Application: Full Stack Developer / AI Engineer - Alex Morgan`
   - Body: Verified 3 years experience (3 years), tech stack, portfolio URL, aur attached resume reference.
4. Aap ek click me review karke send kar sakte hain.

---

## 8. Naukri & Indeed Auto-Apply Guide

### 🟠 Naukri.com:
1. `https://www.naukri.com` login karein aur search page par jayein.
2. Extension automatically page par activate ho jayega.
3. **Naukri Specific Answers**:
   - Notice Period: `0 Days / Immediate`
   - Serving Notice Period: `Yes`
   - Official Last Working Day (LWD): `Immediate`
   - Date of Birth: `1998-01-01`
   - Current CTC: `8 LPA` | Expected CTC: `8 LPA`
   - Location: `Bengaluru / Pune / Remote`

### 🔵 Indeed.com:
1. `https://in.indeed.com` ya international Indeed domain open karein.
2. Floating copilot start karein.
3. Indeed screening questions candidate profile se smartly answer hote hain.

---

## 9. Famous Job Platforms Hub

REA AutoApply CV ab sabhi famous global aur Indian hiring platforms ko support karta hai. Har platform par ek unified process follow hota hai:
1. Job cards scanning & skills matching.
2. 1-Click apply / Easy apply trigger.
3. Candidate Profile facts auto-fill (Full Name, Contact, CTC 8L/12L, 3 yrs Exp / 3 years, 0 Notice, Immediate LWD, DOB 1998-01-01).
4. Screening questions auto-answered via AI / Rules.
5. Submission & next job cycle.

### 🌐 Supported Platforms & Features:

| Platform | Target URL | Auto-Detect Engine | Supported Modal / Action |
|---|---|---|---|
| **Foundit (Monster)** | `foundit.in`, `foundit.com` | `.cardContainer`, `.srpResultCard` | Direct / Quick Apply Modal Auto-Fill |
| **Wellfound (AngelList)** | `wellfound.com/jobs` | `[data-test="JobListing"]` | Startup Quick Apply + Note Auto-Compose |
| **Hirist (Tech Jobs)** | `hirist.tech`, `hirist.com` | `.job-tuple-wrapper`, `.job-item` | 1-Click Easy Apply & Screening Form |
| **Instahyre** | `instahyre.com/candidate/` | `.employer-row`, `.candidate-job-card` | Instahyre Profile Instant Pitch & Apply |
| **Glassdoor** | `glassdoor.com/Job/`, `glassdoor.co.in` | `li[data-test="jobListing"]` | Easy Apply Modal + Screening Questions |
| **Cutshort** | `cutshort.io` | `[data-testid*="job-card"]`, `[class*="OpportunityCard"]`, `[class*="JobTile"]` | Interested / Fast Apply + Note & CTC Auto-Fill |
| **Internshala** | `internshala.com/jobs/` | `.individual_internship` | Job Modal + Cover Letter Auto-Fill |
| **Dice** | `dice.com/jobs` | `dhi-search-card`, `[data-cy="search-card"]` | Easy Apply / Tech Role Fast Track |
| **ZipRecruiter** | `ziprecruiter.com/jobs` | `.job_result`, `article[data-testid*="job-card"]` | 1-Click Quick Apply |
| **IIMJobs** | `iimjobs.com` | `.job-tuple-wrapper` | Recruiter Application Modal Auto-Fill |

### 🛠️ Inhe Kaise Use Karein:
1. Options Page (`options.html`) par **"Supported Famous Job Platforms Hub"** section me jayein.
2. Apne pasandeeda platform ke **Open Platform** button par click karein ya direct browser me site open karein.
3. Login karein aur search page (jaise *Full Stack Developer*, *React Developer*, *AI Engineer*) par jayein.
4. Screen ke right side par **REA Multi-Platform Copilot** floating bar dock ho jayega.
5. **▶ Start Auto-Apply** click karein.
6. Extension page ke matching job cards scan karke automatically apply aur modals fill karega!

---

## 10. AI Engine Setup (Groq, Gemini, DeepSeek, ChatGPT)

Extension me Multi-Provider AI SDK built-in hai:

| Provider | Recommendation | Cost | Speed |
|---|---|---|---|
| **Groq** | ⭐ **Highly Recommended** | 100% Free | Ultra-Fast (Sub-second) |
| **Google Gemini** | Recommended | Free Tier | Fast |
| **DeepSeek** | Good | Ultra-Low Cost | Fast & Reasoning |
| **OpenAI / ChatGPT** | Good | Paid API Key | Standard |
| **Ollama** | Offline | 100% Free | Computer Speed Pe Dependent |

### Free Groq Key Kaise Lagayein:
1. [console.groq.com/keys](https://console.groq.com/keys) par jayein (free account create karein).
2. "Create API Key" click karein aur key copy karein.
3. Options page me AI Provider me **Groq** select karein aur key paste karke **"Save settings"** click karein.
4. **"⚡ Test AI Connection"** click karein — green tick `Connection successful!` dikhega.

### 🎯 Anti-Hallucination Guardrail:
- Candidate ke verified skills (React, Next.js, Node.js, TypeScript, PostgreSQL, MongoDB, etc.) par hamesha realistic experience (3 / 4 years) answer hoga.
- Foreign stacks (PHP, Java, Spring, C#, .NET, Ruby, Salesforce, Swift, etc.) puchte hi answer strictly **"0"** ya **"No"** hoga. Fake answers prevent hote hain.

---

## 11. Safety Rules & Best Practices

1. **Daily Application Limit**:
   - LinkedIn ke liye daily **100 – 200 applications** safe limit hoti hai. Ek sath thousands of applications ek din me na karein taaki LinkedIn account 100% healthy rahe.
2. **Confidential Search**:
   - Agar aap current company me kaam karte hue chupke se job dhoondh rahe hain, toh **"Cold Message 1st Connections"** ko **OFF** rakhein.
3. **Pacing**:
   - Extension me built-in humanized delays (2-5 seconds between steps) hain, jo anti-bot detection ko bypass karte hain.
4. **Keep Options Saved**:
   - Job search shuru karne se pehle ensure karein ki options page par aapka CTC, Notice period, aur LWD correctly saved hain.

---

## 📞 Support & Quick Reference Links
- **Candidate**: Alex Morgan
- **Role**: Full Stack Developer (React.js, Next.js, Node.js, TypeScript, PostgreSQL, MongoDB, AI Engineering)
- **Portfolio**: [alex-morgan.example.com](https://alex-morgan.example.com)
- **LinkedIn**: [linkedin.com/in/alex-morgan](https://www.linkedin.com/in/alex-morgan/)
- **GitHub**: [github.com/alex-morgan](https://github.com/alex-morgan)
