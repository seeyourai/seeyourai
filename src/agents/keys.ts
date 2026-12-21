// A front door for code outside the agents module that reads a declaration's keys: the agent's ID and which settings are
// tuning (safe to show) or secret. Kept apart from view.ts and names.ts, which stay light for the page and the schedules.
export { BOT_ID_KEY, BOT_ID_RE } from './id.ts'
export { AGENT_TUNING_KEYS, isSecretKey } from './declaration.ts'
