/**
 * Mohammed Rizwan - AutoApply CV Candidate Resume Profile
 * Extracted from candidate resume (Rizwan_Resume.pdf)
 * Single source of truth for dynamic form filling in options.html, background.js, and content scripts.
 */

const RESUME_PROFILE = {
  // Identity & Contact
  fullName: "Mohammed Rizwan",
  firstName: "Mohammed",
  lastName: "Rizwan",
  contactEmail: "mohammedrizwan6477@gmail.com",
  phoneCountryCode: "91",
  phoneNumber: "9960556477",
  currentCity: "Pune",
  stateRegion: "Maharashtra",
  country: "India",
  streetAddress: "Pune, Maharashtra, India",
  postalCode: "431601",
  nationality: "Indian",
  workAuthorization: "Yes",
  workAuthorizationUS: "No",
  linkedinUrl: "https://linkedin.com/in/mohammedrizwan6477",
  websiteUrl: "https://mrizwan-portfolio-dev.vercel.app",
  githubUrl: "https://github.com/mohammedrizwan6477",
  resumeUrl: "https://mrizwan-portfolio-dev.vercel.app",
  resumePdfUrl: "https://mrizwan-portfolio-dev.vercel.app",

  // Professional Summary
  currentJobTitle: "Full Stack Developer",
  recentEmployer: "Vassu Tech Services Pvt Ltd (Client: Radian Group, USA)",
  experiencePhrase: "3 years 8 months of experience",
  coreSkillsSummary: "React.js, Next.js, TypeScript, Node.js, GraphQL, REST APIs, and PostgreSQL",
  careerInterest: "Full Stack and AI Engineering",
  professionalSummary:
    "Full Stack Developer and Software Engineer with 3 years 8 months of experience building responsive web applications for US-based clients using React.js, Next.js, TypeScript, Node.js, GraphQL, REST APIs, and PostgreSQL. Experienced in testing, RBAC, AWS, Git, and Agile/Scrum delivery, with proven results in performance optimization, web accessibility, and application security.",

  // Experience & Qualifications
  yearsOfExperienceAnswer: "3.8",
  currentExperience: 3.8,
  minExperienceAllowed: 2,
  maxExperienceAllowed: 5,
  // Resume: B.Com + P.G. Diploma in Taxation Law (not a Master's)
  educationLevel: "Bachelor's Degree",
  englishProficiency: "Professional",
  desiredSalary: "900000",
  currentCtc: "800000",
  noticePeriodDays: "0",
  lastWorkingDate: "Immediate",
  servingNoticePeriod: "No",
  dateOfBirth: "1997-06-15",
  dobDay: "15",
  dobMonth: "06",
  dobYear: "1997",
  preferredJobType: "Full Time, Permanent",
  preferredWorkMode: "Remote / Hybrid",
  preferredShift: "Day / Flexible",
  openToRelocation: "Yes",
  confidenceLevel: "9",
  requireVisa: "No",
  requiresSponsorship: "No",
  usCitizenship: "No",
  gender: "Male",
  marketingConsent: "Yes",
  didMasters: false,
  securityClearance: false,
  linkedinSummary:
    "Full Stack Developer and Software Engineer with 3 years 8 months of experience building responsive web applications for US-based clients using React.js, Next.js, TypeScript, Node.js, GraphQL, REST APIs, and PostgreSQL. Experienced in testing, RBAC, AWS, Git, and Agile/Scrum delivery, with proven results in performance optimization, web accessibility, and application security.",
  linkedinHeadline: "Full Stack Developer | Software Engineer | React.js | Next.js | Node.js | TypeScript",

  // Technical Skills List
  skills: [
    "JavaScript",
    "TypeScript",
    "Python",
    "HTML5",
    "CSS3",
    "SQL",
    "React.js",
    "Next.js",
    "Redux",
    "Redux Toolkit",
    "React Native",
    "Tailwind CSS",
    "Material UI",
    "Bootstrap",
    "ShadCN",
    "Node.js",
    "Express.js",
    "FastAPI",
    "REST APIs",
    "GraphQL",
    "JWT Authentication",
    "RBAC",
    "PostgreSQL",
    "MongoDB",
    "Prisma ORM",
    "NeonDB",
    "AWS",
    "Azure",
    "Docker",
    "Git",
    "GitHub",
    "GitLab",
    "Jest",
    "React Testing Library",
    "API Testing",
    "Postman",
    "Agile",
    "Scrum",
    "Jira",
    "Web Accessibility",
    "Application Security",
    "Performance Optimization",
    "ChatGPT",
    "Claude",
    "AI Tools",
  ],

  // Target Roles & Searches
  searchTerms: [
    "Full Stack Developer",
    "Software Engineer",
    "Frontend Developer",
    "React Developer",
    "Next.js Developer",
    "Node.js Developer",
  ],
  jobTitles: [
    "Full Stack Developer",
    "Software Engineer",
    "Frontend Developer",
    "React Developer",
    "Next.js Developer",
    "Node.js Developer",
  ],

  // Work Preferences
  searchLocation: "Remote",
  filterLocations: ["Pune", "Mumbai", "Hyderabad", "Bengaluru", "Remote"],
  onSite: ["Remote", "Hybrid"],
  jobType: ["Full-time"],
  experienceLevel: ["Associate", "Mid-Senior level"],
  datePosted: "Past week",
  easyApplyOnly: true,
  matchResumeOnly: true,

  // Full Resume Text (for AI / heuristic question answering)
  resumeText: `Mohammed Rizwan
Full Stack Developer | Software Engineer | React.js | Next.js | Node.js | TypeScript
Maharashtra, India | +91 9960556477 | mohammedrizwan6477@gmail.com
LinkedIn: linkedin.com/in/mohammedrizwan6477 | GitHub: github.com/mohammedrizwan6477 | Portfolio: mrizwan-portfolio-dev.vercel.app
Immediate Joiner | Open to Pune, Mumbai, Hyderabad, Bengaluru, and Remote

PROFESSIONAL SUMMARY
Full Stack Developer and Software Engineer with 3.8 years of experience building responsive web applications for US-based clients using React.js, Next.js, TypeScript, Node.js, GraphQL, REST APIs, and PostgreSQL. Experienced in testing, RBAC, AWS, Git, and Agile/Scrum delivery, with proven results in performance optimization, web accessibility, and application security.

WORK EXPERIENCE
Software Engineer (Jan 2025 – Present)
Vassu Tech Services Pvt Ltd (Client: Radian Group, USA) – Bengaluru, India
– Led frontend migration of title platform from Angular to Next.js with full feature parity, building reusable components and reducing page-load time by 35%.
– Developed title and settlement features across UI, GraphQL APIs, and PostgreSQL layer using TypeScript and Prisma ORM.
– Resolved 90%+ WCAG/ADA accessibility issues using ARC Toolkit and ARIA attributes, improving keyboard and screen-reader usability.
– Remediated penetration-testing vulnerabilities and verified fixes through GraphQL and API testing.
– Wrote Jest and React Testing Library tests for every user story and verified all test cases passed before pushing code to GitHub.
– Collaborated in a 20+ member Agile/Scrum team, reducing bug count and API response time sprint over sprint.

Full Stack Developer (MERN Stack) (Jan 2023 – Jan 2025)
TruScholar (Asset Chain Techlligence Pvt Ltd) – Pune, India
– Built the Learner Module of a blockchain-based credential platform, enabling API-driven transcript requests between learners and universities.
– Developed responsive React.js interfaces with Redux Toolkit and reusable components.
– Implemented authentication, JWT, and role-based access control (RBAC) using Node.js and Express.js REST APIs.
– Optimized frontend rendering and API handling to improve page-load performance.

Software Engineer (Jun 2022 – Mar 2023)
Prodapt Solutions Pvt Ltd – Bengaluru, India
– Built reusable, responsive MERN-stack UI components across telecom management modules.
– Partnered with QA and business teams to debug and resolve frontend and backend defects.

EDUCATION
– S.R.T.M. University, Nanded – P.G. Diploma in Taxation Law (PGDTL) 2019 – 2021
– S.R.T.M. University, Nanded – Bachelor of Commerce (B.Com) 2016 – 2019

TECHNICAL SKILLS
– Languages: JavaScript (ES6+), TypeScript, Python, HTML5, CSS3, SQL
– Frontend: React.js, Next.js (SSR/SSG), Redux, Redux Toolkit, React Native, Tailwind CSS, Material UI, Bootstrap, ShadCN
– Backend: Node.js, Express.js, FastAPI, REST APIs, GraphQL, JWT Authentication, RBAC
– Databases & Cloud: PostgreSQL, MongoDB, Prisma ORM, NeonDB, AWS, Azure, Docker, Git, GitHub, GitLab
– Testing: Jest, React Testing Library, API Testing, Postman
– Practices: Agile, Scrum, Jira, Web Accessibility (WCAG, ADA, ARIA), Application Security, Performance Optimization
– AI Tools: ChatGPT, Claude, AI-assisted development

LANGUAGES
– English (Professional), Hindi (Fluent), Marathi (Fluent), Urdu (Fluent)`,

  // Screening Question Answers Bank
  screeningAnswers: {
    years_of_experience: "3.8 years",
    total_experience: "3.8 years",
    notice_period: "Immediate Joiner",
    notice_period_days: "0",
    immediate_joiner: "Yes",
    current_ctc: "800000",
    expected_ctc: "900000",
    desired_salary: "900000",
    bachelors_degree_completed: "Yes",
    masters_degree_completed: "No",
    comfortable_commuting: "Yes",
    comfortable_working_onsite: "Yes",
    comfortable_relocation: "Yes",
    willing_to_relocate: "Yes",
    authorized_to_work: "Yes",
    work_authorization_us: "No",
    require_visa_sponsorship: "No",
    javascript_experience: "3.8",
    react_experience: "3.8",
    nodejs_experience: "3.8",
    typescript_experience: "3.8",
    python_experience: "2",
    nextjs_experience: "2",
    sql_experience: "3",
    postgresql_experience: "3",
    rest_experience: "3.8",
    api_experience: "3.8",
    django_experience: "0",
    celery_experience: "0",
    redis_experience: "0",
    last_working_date: "Immediate",
    last_working_day: "Immediate",
    lwd: "Immediate",
    serving_notice_period: "No",
    date_of_birth: "15/06/1997",
    dob: "15/06/1997",
    preferred_job_type: "Full Time, Permanent",
    preferred_work_mode: "Remote / Hybrid",
    shift_preference: "Day Shift",
    preferred_shift: "Day Shift",
    rotational_shifts: "Yes",
    current_city: "Pune",
    preferred_locations: "Pune, Mumbai, Hyderabad, Bengaluru, Remote",
  },
  enableAiModel: true,
  aiProvider: "groq",
  aiModel: "llama-3.3-70b-versatile",
  geminiApiKey: "",
  geminiModel: "gemini-flash-latest",
  openaiApiKey: "",
  openaiModel: "gpt-4o-mini",
  deepseekApiKey: "",
  deepseekModel: "deepseek-chat",
  groqApiKey: "",
  groqModel: "llama-3.3-70b-versatile",
  openrouterApiKey: "",
  openrouterModel: "nvidia/nemotron-3.5-lightning:free",
  ollamaEndpoint: "http://localhost:11434",
  ollamaModel: "llama3",
  customAiEndpoint: "",
  customAiApiKey: "",
  customAiModel: "",
};

// Global export for browsers & extension pages
var DEFAULT_RESUME_PROFILE = RESUME_PROFILE;
if (typeof globalThis !== "undefined") {
  globalThis.DEFAULT_RESUME_PROFILE = RESUME_PROFILE;
  globalThis.RESUME_PROFILE = RESUME_PROFILE;
}
if (typeof window !== "undefined") {
  window.DEFAULT_RESUME_PROFILE = RESUME_PROFILE;
  window.RESUME_PROFILE = RESUME_PROFILE;
}
if (typeof module !== "undefined" && module.exports) {
  module.exports = RESUME_PROFILE;
}
