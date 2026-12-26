// The AI programs on a computer: which are installed, which are signed in and as whom, and whether an agent's Claude still answers.
//
//   const read = localAiSetupReader({ home })     this computer's programs, looked at again at most every few minutes
//   parseAiSetup(json)                             another computer's answer, or null when it is not one
//   await readAuth({ botDir, botCmd })             how one agent pays: a plan, an API key, a provider
//   authOutageTold(ctx)                            its sign-in failed, and its owner knows
//   await claudeAccountForWork(o)                  the Claude account a job or clone that starts here now uses (claudeAccountNow: from what is known)
//   claudeEnvFor(a, env)                           the environment that runs on it
//   accountSignIns(o)                              sign in or add an account here for the owner at another computer: one at a time, a link out, a code in
//   await listModels('http://localhost:11434')     what an Ollama has installed
//
// Other doors: ./view.ts (words for the dashboard page, and how to sign in; pure), ./validate.ts (only the checks of another computer's report, for
// code that must stay light) and ./app.ts (signing in, getting a local model and
// the routes, for the program that puts the pieces together). What a program can do once it runs is the harness piece.

export { maskAccount } from './accounts.ts'
export { type AuthState, authWatchEnabled, statusFromTurn } from './answering.ts'
export { authOutageTold, readAuthState } from './auth-state.ts'
export { readAuth } from './auth-read.ts'
export { keptAccountMeter, sessionPlanLeft } from './claude-account-meter.ts'
export { ACCOUNT_READ_TTL_MS, type AccountStatusOpts, changeClaudeAccounts, chosenWeekUsed, claudeAccountDetails, claudeAccountForWork, claudeAccountOnPlan, claudeAccountsNamed, claudeAccountViews, claudeSignIn, type NamedAccounts, refreshNamedAccounts, withAccountNames } from './claude-account-status.ts'
export { checkAccountFolder, type ClaudeAccount, ClaudeAccountError, claudeAccounts, claudeAccountsRoot, claudeEnvFor, usesNextAccount } from './claude-accounts.ts'
export { CREDIT_READING_MAX_AGE_MS, lowCreditReason, outOfCreditWindows } from './credit.ts'
export { type AccountChoice, type AccountStanding, ALL_ACCOUNTS_OFF, chooseAccount, keyPassed, type KeyStanding } from './account-choice.ts'
export { type AccountSignIns, accountSignIns } from './account-sign-in.ts'
export { accountStandings, claudeAccountNow, noteAccountRefused } from './claude-account-standing.ts'
export type { LoginDeps } from './claude-login.ts'
export { AI_TOOL_BINS, localAiSetupReader } from './local.ts'
export { listModels, listProviderModels, MIN_CONTEXT, type ModelList, type OllamaModel } from './ollama-models.ts'
export { signedInEmail } from './signed-in.ts'
export { parseAiSetup, parseClaudeAccounts, withoutAccounts } from './validate.ts'
