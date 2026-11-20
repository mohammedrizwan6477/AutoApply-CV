/**
 * AutoApplyCV - Environment & AI Credentials Template
 * Example template for AI model credentials.
 * Copy this file to envCredentials.js or configure your .env file in the extension root.
 */

var DEFAULT_ENV_CREDENTIALS = {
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

if (typeof globalThis !== "undefined") {
  globalThis.DEFAULT_ENV_CREDENTIALS = DEFAULT_ENV_CREDENTIALS;
}
if (typeof window !== "undefined") {
  window.DEFAULT_ENV_CREDENTIALS = DEFAULT_ENV_CREDENTIALS;
}
