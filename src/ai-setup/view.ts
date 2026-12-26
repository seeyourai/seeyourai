// Words and shapes for the dashboard page, and the one instruction for signing in that every surface gives. No files and no node: imports.

export { type AccountChoice, accountPassed, type AccountStanding, ALL_ACCOUNTS_OFF, chooseAccount, keyPassed, type KeyStanding } from './account-choice.ts'
export { type AuthInfo, authTitle, authWords } from './auth-kind.ts'
export { backWords, CREDIT_READING_MAX_AGE_MS, lowCreditReason, outOfCreditReason, outOfCreditWindows } from './credit.ts'
export { type AuthState, authWatchEnabled, statusFromTurn } from './answering.ts'
export { SAYS_NOT_SIGNED_IN, SIGN_IN_COMMAND, SIGN_IN_LINE, SIGN_IN_PAGE, signInFix } from './sign-in.ts'
export { AI_TOOLS, type AiSetup, type AiToolId, type ClaudeAccountChange, type ClaudeAccountsAnswer, type ClaudeAccountView, type LoginView, MAX_CLAUDE_ACCOUNTS, type SignInAnswer, type SignInOrder, type SignInReport, type ToolSetup, type WorkerHarnessInfo } from './types.ts'
