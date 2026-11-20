# REA AutoApply CV

REA AutoApply CV is a Chrome Manifest V3 extension that helps manage job searches, application forms, recruiter outreach, and screening-question answers across supported job sites.

> **Important:** The included candidate profile is dummy data. Replace it with accurate information before using the extension. Review every generated application or message yourself. Automated actions may submit applications or send messages if you enable the corresponding options.

## Contents

- [Requirements](#requirements)
- [Install the extension](#install-the-extension)
- [Set up your profile](#set-up-your-profile)
- [Configure AI (optional)](#configure-ai-optional)
- [Apply to jobs](#apply-to-jobs)
- [Use recruiter cold email](#use-recruiter-cold-email)
- [Supported areas](#supported-areas)
- [Privacy and safety](#privacy-and-safety)
- [Troubleshooting](#troubleshooting)

## Requirements

- Google Chrome with extension support.
- This project folder on your computer. The folder you load must contain `manifest.json`.
- Accounts on the job sites you want to use.
- An AI provider API key only if you want to use a hosted AI provider. AI is optional.

## Install the extension

1. Download or clone this repository and keep the project folder on your computer.
2. Open `chrome://extensions` in Chrome.
3. Turn on **Developer mode**.
4. Click **Load unpacked**.
5. Select the project root folder (the folder containing `manifest.json`).
6. If Chrome asks for permissions, review them and choose whether to continue.
7. Pin **REA AutoApply CV** from Chrome's Extensions menu for convenient access.

When you change extension files, return to `chrome://extensions` and click the extension's **Reload** button.

## Set up your profile

1. Click the extension icon and open **Settings & Profile** (or open the extension's Options page).
2. In **Candidate Profile & Contact Information**, replace the dummy name, email, phone, location, profile links, and resume link with your own.
3. Fill in the experience, education, work authorization, availability, salary, and other application answers. Use values that are true for you.
4. Update **Resume & Skills Filtering** with your skills and resume text. The text is used to match jobs and answer questions.
5. Review the search terms, locations, and other filters. Adjust or remove the sample values as needed.
6. Click **Save settings** at the bottom of the page.

You can also choose a PDF, JSON, text, DOC, or DOCX resume using **Choose Resume File**, then review the fields it filled. Do not assume extraction is perfect. The extension includes a sample profile in `src/data/resumeProfile.example.js` and `src/data/resumeProfile.example.json`; those files are templates, not verified candidate information.

## Configure AI (optional)

AI is used for some custom screening questions, proposals, and outreach drafts. If you don't configure an AI provider, features that require one may be unavailable or use their non-AI fallback.

1. Open Settings and find **AI Models & Intelligent Auto-Answer**.
2. Select a provider and model.
3. Add that provider's API key, or configure a local Ollama endpoint.
4. Click **Test AI Connection** and confirm the status.
5. Click **Save settings**.

Treat API keys like passwords. Do not put real keys in source files or commit them to Git. You can also keep AI disabled if you don't want profile or job information sent to an AI provider.

## Apply to jobs

### LinkedIn

1. Sign in to LinkedIn and open **Jobs**.
2. Search for roles and set your job criteria in the extension's settings or popup.
3. Open the extension panel on the LinkedIn Jobs page.
4. Start with **Dry Run** to check job matching and form filling without submitting applications.
5. Review the answers and update your profile or answer bank if needed.
6. Only enable live submission after reviewing the form and understanding the risk. The extension requires the live-submit acknowledgement in Settings before real application submission is available.
7. Use the panel's **Start**, **Pause**, and **Stop** controls to manage a run.

### Other job sites

1. Sign in to a supported site and open its job search page.
2. Find the extension panel or use the site shortcut in the popup/settings page.
3. Check that the selected profile, filters, and answers are correct.
4. Start with a small run and review each result. Site layouts and supported flows can change.

External application forms can be filled by the portal helper. The **Auto-Submit External Portals** setting is off by default; keep it off if you want to review forms before submitting.

## Use recruiter cold email

1. In Settings, replace the sample **Recruiter Cold Email Outreach (Gmail)** subject and message templates with your own accurate information.
2. Keep **Auto-Send Email** and **Auto-Close Tab After Sending** turned off while testing. With auto-send enabled, a message may be sent without a separate review.
3. Save settings, sign in to LinkedIn and Gmail, and open LinkedIn hiring posts that include recruiter email addresses.
4. Use the extension's **Email** outreach panel to find posts and prepare a message.
5. Open the prepared Gmail message, verify the recipient, links, subject, and body, then send it yourself.

Cold email requires the recipient address to be present in a post or lead. The extension does not attach a file automatically just because a template says “attached”; include a valid resume link or attach the file yourself.

## Supported areas

The extension includes flows for LinkedIn, Naukri, Indeed, Upwork, Gmail, WhatsApp Web, external application forms, and several other job platforms listed in the extension UI. Availability depends on each site's current page structure, login state, region, and account features.

## Privacy and safety

- Profile and settings are stored in Chrome extension storage on your browser.
- If you configure a hosted AI provider, prompts and relevant profile/job content may be sent to that provider to generate responses.
- Recruiter email, WhatsApp, LinkedIn messaging, and job application actions can affect real people and accounts. Keep automatic sending/submission disabled until you have tested and reviewed the output.
- Only use information you can truthfully provide. Verify eligibility, compensation, experience, and other answers before submitting.
- Review Chrome's requested permissions and use the extension only on sites where you intend to run it.

## Troubleshooting

- **Extension does not load:** Check that you selected the folder containing `manifest.json`; then inspect errors on `chrome://extensions`.
- **Panel does not appear:** Confirm the current site is supported, reload the page, and reload the extension from `chrome://extensions`.
- **Settings don't update:** Click **Save settings**, then reload the relevant job-site tab.
- **AI test fails:** Check the selected provider/model, API key, network connection, and provider quota.
- **Form fields are wrong:** Stop the run, correct your profile/answer bank, save settings, and test again in Dry Run.
- **Gmail doesn't prepare a message:** Confirm you are signed in to Gmail, the extension is enabled, and a fresh outreach draft was opened from LinkedIn.

For code changes, first validate JSON files with `python3 -m json.tool <file>` and JavaScript files with `node --check <file>`. There is no project-wide test command documented in this repository.
