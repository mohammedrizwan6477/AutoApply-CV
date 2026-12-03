/**
 * AutoApplyCV - Environment & AI Credentials Template
 * Example template for AI model credentials.
 * Copy this file to envCredentials.js for a JS-only local override, or use `.env` in the project root.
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
  openrouterModel: "nvidia/nemotron-3.5-lightning:free",
  ollamaEndpoint: "http://localhost:11434",
  ollamaModel: "llama3",
  customAiEndpoint: "",
  customAiApiKey: "",
  customAiModel: "",
  aiProvider: "groq"
};

if (typeof globalThis !== "undefined") {
  globalThis.DEFAULT_ENV_CREDENTIALS = DEFAULT_ENV_CREDENTIALS;
}
if (typeof window !== "undefined") {
  window.DEFAULT_ENV_CREDENTIALS = DEFAULT_ENV_CREDENTIALS;
}
