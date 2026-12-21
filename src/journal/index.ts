// The call journal: after a call or a chat, a small model writes short notes on it into the agent's memory, so the agent knows later what
// was said. Off unless the agent's TALK_JOURNAL turns it on.
//
//   parseJournalConfig(env).enabled         is it on for this agent, and for which threads?
//   spokenText('in' | 'out', text)          what was said, without the markers a call or a card adds
//   JOURNAL_IMPORT, TOPICS_IMPORT, ...      the lines a new agent's instructions load it with, and where its files are
//   parseJournalFlag('main,garden')         the setting, as typed for a new agent; throws on a mistake
//
// ./run.ts is its other door: one careful run of a model over a text (never two at once, memory and sign-in checked), which dreaming
// uses too. The worker, its per-minute check and its commands are in ./app.ts.

export { TALK_LOG_DIR } from './log.ts'
export { JOURNAL_IMPORT, parseJournalConfig, spokenText } from './notes.ts'
export {
  DEFAULT_JOURNAL_THREADS, ENV_TALK_JOURNAL, ENV_TALK_JOURNAL_THREADS, GUIDANCE_MAX_BYTES, guidanceError, type JournalSetting, parseJournalFlag,
} from './setting.ts'
export { TOLD_IMPORT } from './told.ts'
export { TOPICS_DIR, TOPICS_IMPORT } from './topics.ts'
