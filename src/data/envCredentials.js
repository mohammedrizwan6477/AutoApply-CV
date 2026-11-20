/**
 * Local credential placeholders. API keys are supplied through settings only.
 */
var DEFAULT_ENV_CREDENTIALS = {
  "geminiApiKey": "",
  "openaiApiKey": "",
  "deepseekApiKey": "",
  "groqApiKey": "",
  "openrouterApiKey": "",
  "ollamaEndpoint": "http://localhost:11434"
};

if (typeof globalThis !== "undefined") {
  globalThis.DEFAULT_ENV_CREDENTIALS = DEFAULT_ENV_CREDENTIALS;
}
if (typeof window !== "undefined") {
  window.DEFAULT_ENV_CREDENTIALS = DEFAULT_ENV_CREDENTIALS;
}
