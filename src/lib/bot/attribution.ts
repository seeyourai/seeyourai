// "Credit the AI in commits and pull requests": one install-wide choice (DEFAULT_CREDIT_AI in the
// install config) that every Claude Code agent, clone and job follows. Claude Code's own
// reminder asks each session to end commits with a Co-Authored-By line and a session link; the
// settings below turn that reminder off. Not set or `on` = Claude Code's own behaviour (credit).
// Claude Code only: Codex, Grok and other tools are not touched.

import { loadGlobalConfig } from '../channels/operator.ts'

export const CREDIT_AI_KEY = 'DEFAULT_CREDIT_AI'

/** The Claude Code `attribution` settings that leave the AI out of commits, pull requests and session links. */
export const NO_CREDIT_ATTRIBUTION = { commit: '', pr: '', sessionUrl: false } as const

/** Does the owner want the AI credited? Yes unless the install config says `off`. */
export const creditsAi = (seeyouraiHome: string): boolean => (loadGlobalConfig(seeyouraiHome)[CREDIT_AI_KEY] ?? '').trim().toLowerCase() !== 'off'

/** The settings keys to add to a launch's own settings: nothing while the AI is credited. */
export const creditSettings = (seeyouraiHome: string): Record<string, unknown> => (creditsAi(seeyouraiHome) ? {} : { attribution: { ...NO_CREDIT_ATTRIBUTION } })
