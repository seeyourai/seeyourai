// The running parts: signing in to Claude from the dashboard or a terminal, getting a local model with Ollama, the minute check that an
// agent's Claude still answers, and the routes.

export { authHealthCheck } from './answering-check.ts'
export { claudeAccountRoutes } from './claude-account-routes.ts'
export { type AuthStatus, ClaudeLogin, signInEnv } from './claude-login.ts'
export { DEFAULT_MODEL, memoryNotes, OLLAMA_DOWNLOAD, type OllamaDeps, ollamaNow, OllamaPull, prepareModel, sameModel } from './ollama-setup.ts'
export { aiSetupRoutes } from './routes.ts'
