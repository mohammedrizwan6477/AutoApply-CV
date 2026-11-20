/**
 * Candidate Resume Profile Template (Example)
 * Copy this file to `resumeProfile.js` or edit `resumeProfile.json` to fill in your personal details.
 * `resumeProfile.js` and `resumeProfile.json` are excluded in .gitignore to protect your personal data.
 */

const RESUME_PROFILE_EXAMPLE = {
  // Identity & Contact
  fullName: "Your Full Name",
  firstName: "YourFirstName",
  lastName: "YourLastName",
  contactEmail: "your.email@example.com",
  phoneCountryCode: "91",
  phoneNumber: "9876543210",
  currentCity: "City Name",
  stateRegion: "State Name",
  country: "India",
  streetAddress: "City, State, Country",
  postalCode: "100001",
  linkedinUrl: "https://www.linkedin.com/in/your-profile/",
  websiteUrl: "https://yourportfolio.dev",
  githubUrl: "https://github.com/your-username",
  resumePdfUrl: "https://yourportfolio.dev/resume.pdf",

  // Professional Summary
  currentJobTitle: "Full Stack Developer",
  experiencePhrase: "3+ years of experience",
  coreSkillsSummary: "React.js, Node.js, TypeScript, PostgreSQL",
  careerInterest: "AI engineering",
  professionalSummary:
    "Full Stack Developer with hands-on experience building scalable web applications, microservices, APIs, and modern frontend/backend architectures.",

  // Experience & Qualifications
  yearsOfExperienceAnswer: "3",
  currentExperience: 3,
  educationLevel: "Bachelor's Degree",
  degree: "Bachelor of Computer Applications (BCA)",
  fieldOfStudy: "Computer Science",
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
  recentEmployer: "Current / Past Employer",
  confidenceLevel: "9",
  requireVisa: "No",
  usCitizenship: "Yes",
  gender: "Male",
  ethnicity: "Decline to specify",
  veteranStatus: "No",
  disabilityStatus: "No",

  skills: [
    "JavaScript",
    "TypeScript",
    "React.js",
    "Next.js",
    "Node.js",
    "Express.js",
    "PostgreSQL",
    "MongoDB",
    "REST APIs",
    "Git",
    "Docker"
  ],

  screeningAnswers: {
    years_of_experience: "3",
    notice_period: "0",
    notice_period_days: "0",
    current_location: "City Name",
    expected_ctc: "800000",
    current_ctc: "800000",
    highest_degree: "Bachelor's Degree",
    last_working_date: "Immediate",
    serving_notice_period: "Yes",
    date_of_birth: "01/01/1998",
    dob: "01/01/1998",
    preferred_job_type: "Full Time, Permanent",
    preferred_work_mode: "Remote / Hybrid",
    shift_preference: "Day Shift",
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
  customAiModel: ""
};

var DEFAULT_RESUME_PROFILE = RESUME_PROFILE_EXAMPLE;
if (typeof globalThis !== "undefined") {
  globalThis.DEFAULT_RESUME_PROFILE = globalThis.DEFAULT_RESUME_PROFILE || RESUME_PROFILE_EXAMPLE;
  globalThis.RESUME_PROFILE = globalThis.RESUME_PROFILE || RESUME_PROFILE_EXAMPLE;
}
if (typeof window !== "undefined") {
  window.DEFAULT_RESUME_PROFILE = window.DEFAULT_RESUME_PROFILE || RESUME_PROFILE_EXAMPLE;
  window.RESUME_PROFILE = window.RESUME_PROFILE || RESUME_PROFILE_EXAMPLE;
}
if (typeof module !== "undefined" && module.exports) {
  module.exports = RESUME_PROFILE_EXAMPLE;
}
