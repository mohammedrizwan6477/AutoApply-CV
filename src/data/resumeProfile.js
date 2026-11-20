/**
 * Alex Morgan - AutoApply CV Candidate Resume Profile
 * Extracted from Alex_Morgan_Resume_ATS.pdf
 * Single source of truth for dynamic form filling in options.html, background.js, and content scripts.
 */

const RESUME_PROFILE = {
  // Identity & Contact
  fullName: "Alex Morgan",
  firstName: "Alex",
  lastName: "Morgan",
  contactEmail: "alex.morgan@example.com",
  phoneCountryCode: "91",
  phoneNumber: "9876543210",
  currentCity: "Bengaluru",
  stateRegion: "Karnataka",
  country: "India",
  streetAddress: "Bengaluru, Karnataka",
  postalCode: "560001",
  linkedinUrl: "https://www.linkedin.com/in/alex-morgan/",
  websiteUrl: "https://alex-morgan.example.com",
  githubUrl: "https://github.com/alex-morgan",
  resumeUrl: "https://example.com/resume.pdf",
  resumePdfUrl: "https://example.com/resume.pdf",

  // Professional Summary
  currentJobTitle: "Full Stack Developer",
  experiencePhrase: "3 years of experience",
  coreSkillsSummary: "PostgreSQL, MongoDB, Express.js, React.js, and Node.js",
  careerInterest: "AI engineering",
  professionalSummary:
    "Full Stack Developer with 3 years of experience in PostgreSQL, MongoDB, Express.js, React.js, and Node.js, and a strong interest in AI engineering. Experienced in building responsive web applications for US-based clients, microservices, testing, RBAC, AWS, Git, and Agile/Scrum delivery, with proven results in performance optimization, web accessibility, and application security.",

  // Experience & Qualifications
  yearsOfExperienceAnswer: "3+",
  currentExperience: 3,
  educationLevel: "Bachelor's Degree",
  englishProficiency: "Professional",
  desiredSalary: "800000",
  currentCtc: "800000",
  noticePeriodDays: "0",
  lastWorkingDate: "Immediate",
  servingNoticePeriod: "Yes",
  dateOfBirth: "1998-01-01",
  dobDay: "01",
  dobMonth: "01",
  dobYear: "1998",
  preferredJobType: "Full Time, Permanent",
  preferredWorkMode: "Remote / Hybrid",
  preferredShift: "Day / Flexible",
  openToRelocation: "Yes",
  recentEmployer: "Example Tech Solutions Pvt Ltd",
  confidenceLevel: "9",
  requireVisa: "No",
  usCitizenship: "Yes",
  gender: "Male",
  marketingConsent: "Yes",
  didMasters: false,
  securityClearance: false,

  // Technical Skills List
  skills: [
    "JavaScript",
    "TypeScript",
    "React.js",
    "Next.js",
    "Node.js",
    "Express.js",
    "Python",
    "GraphQL",
    "REST APIs",
    "PostgreSQL",
    "MongoDB",
    "Redux",
    "Redux Toolkit",
    "React Native",
    "Tailwind CSS",
    "Material UI",
    "Bootstrap",
    "ShadCN",
    "Prisma ORM",
    "NeonDB",
    "FastAPI",
    "HTML5",
    "CSS3",
    "SQL",
    "Git",
    "GitHub",
    "GitLab",
    "Docker",
    "AWS",
    "Azure",
    "Jest",
    "React Testing Library",
    "API Testing",
    "Postman",
    "Agile",
    "Scrum",
    "Jira",
    "Performance Optimization",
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
  filterLocations: ["Pune", "Mumbai", "Bengaluru", "Remote", "Bengaluru"],
  onSite: ["Remote", "Hybrid"],
  jobType: ["Full-time"],
  experienceLevel: ["Associate", "Mid-Senior level"],
  datePosted: "Past week",
  easyApplyOnly: true,
  matchResumeOnly: true,

  // Full Resume Text (for AI / heuristic question answering)
  resumeText: `Alex Morgan
Full Stack Developer | Software Engineer | React.js | Next.js | Node.js | TypeScript
Karnataka, India | +91 9876543210 | alex.morgan@example.com
LinkedIn: linkedin.com/in/alex-morgan | GitHub: github.com/alex-morgan | Portfolio: alex-morgan.example.com
Immediate Joiner | Open to Pune, Mumbai, Bengaluru, and Remote

PROFESSIONAL SUMMARY
Full Stack Developer with 3 years of experience in PostgreSQL, MongoDB, Express.js, React.js, and Node.js, and a strong interest in AI engineering. Experienced in building responsive web applications for US-based clients using React.js, Next.js, TypeScript, Node.js, GraphQL, REST APIs, and PostgreSQL. Experienced in testing, RBAC, AWS, Git, and Agile/Scrum delivery, with proven results in performance optimization, web accessibility, and application security.

WORK EXPERIENCE
Software Engineer (Jan 2025 – Jan 2026)
Example Tech Solutions Pvt Ltd (Client: Example Client, USA) – Bengaluru, India
– Led frontend migration of the Example Platform from Angular to Next.js with full feature parity, building reusable components and reducing page-load time by 35%.
– Developed Example Title features across the UI, GraphQL APIs, and PostgreSQL layer using TypeScript and Prisma ORM.
– Resolved 90%+ of WCAG/ADA accessibility issues using ARC Toolkit and ARIA attributes, improving keyboard and screen-reader usability.
– Implemented business-rule-driven endorsement-template functionality for property states.
– Remediated penetration-testing vulnerabilities and verified fixes through GraphQL and API testing.
– Wrote Jest and React Testing Library tests for every user story and verified all test cases passed before pushing code to GitHub.
– Collaborated in a 20+ member Agile/Scrum team (about 16 full stack developers, business analysts, a team lead, and a manager); reduced bug count and API response time sprint over sprint.

Full Stack Developer (MERN Stack) (Jan 2023 – Jan 2025)
Example Learning Technologies Pvt Ltd – Pune, India
– Built the Learner Module of a blockchain-based credential platform, enabling API-driven transcript requests between learners and universities.
– Developed responsive React.js interfaces with Redux Toolkit and reusable components.
– Implemented authentication, JWT, and role-based access control (RBAC) using Node.js and Express.js REST APIs.
– Optimized frontend rendering and API handling to improve page-load performance.

Software Engineer (Jun 2022 – Mar 2023)
Example Systems Pvt Ltd – Bengaluru, India
– Built reusable, responsive MERN-stack UI components across modules.
– Partnered with QA and business teams to debug and resolve frontend and backend defects.

PROJECTS
– Example Title (title-genius.example.com) – Engineered a secure title-order platform for a sample US client (Jan 2025 – Jan 2026).
– Example Platform (platform.example.com) – Rebuilt a legacy application as a modular web platform (Jan 2025 – Jan 2025).
– Example Learning (example-learning.example.com) – Created learner modules for a digital credential platform (Jan 2023 – Jan 2025).

EDUCATION
– Example University, Bengaluru – P.G. Diploma in Taxation Law (PGDTL) 2018 – 2020
– Example University, Bengaluru – Bachelor of Commerce (B.Com) 2014 – 2017

TECHNICAL SKILLS
– Languages: JavaScript (ES6+), TypeScript, Python, HTML5, CSS3, SQL
– Frontend: React.js (ReactJS), Next.js (NextJS, SSR/SSG), Redux, Redux Toolkit, React Native, Tailwind CSS, Material UI, Bootstrap, ShadCN
– Backend: Node.js (NodeJS), Express.js, FastAPI, REST APIs, GraphQL, JWT Authentication, RBAC
– Databases & Cloud: PostgreSQL, MongoDB, Prisma ORM, NeonDB, AWS, Azure, Docker, Git, GitHub, GitLab
– Testing: Jest, React Testing Library, API Testing, Postman
– Practices: Agile, Scrum, Jira, Web Accessibility (WCAG, ADA, ARIA), Application Security, Performance Optimization
– AI Tools: ChatGPT, Claude, AI-assisted development

LANGUAGES
– English (Professional), Hindi (Fluent), Marathi (Fluent), Urdu (Fluent)`,

  // Screening Question Answers Bank
  screeningAnswers: {
    years_of_experience: "3 years",
    total_experience: "3 years",
    notice_period: "Immediate Joiner",
    notice_period_days: "0",
    immediate_joiner: "Yes",
    current_ctc: "800000",
    expected_ctc: "800000",
    desired_salary: "800000",
    bachelors_degree_completed: "Yes",
    masters_degree_completed: "Yes",
    comfortable_commuting: "Yes",
    comfortable_working_onsite: "Yes",
    comfortable_relocation: "Yes",
    willing_to_relocate: "Yes",
    authorized_to_work: "Yes",
    require_visa_sponsorship: "No",
    javascript_experience: "3 years",
    react_experience: "3 years",
    nodejs_experience: "3 years",
    typescript_experience: "3 years",
    python_experience: "3 years",
    nextjs_experience: "3 years",
    sql_experience: "3 years",
    last_working_date: "Immediate",
    last_working_day: "Immediate",
    lwd: "Immediate",
    serving_notice_period: "Yes",
    date_of_birth: "01/01/1998",
    dob: "01/01/1998",
    preferred_job_type: "Full Time, Permanent",
    preferred_work_mode: "Remote / Hybrid",
    shift_preference: "Day Shift",
    preferred_shift: "Day Shift",
    rotational_shifts: "Yes"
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
  openrouterModel: "google/gemini-2.0-flash-exp:free",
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
