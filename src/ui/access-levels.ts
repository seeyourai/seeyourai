// The four access levels as the pages show them: our name, GitHub's name in grey, one line on what it means.
// The words live in lib/access/scope-policy so the CLI and the pages agree.

import { SCOPE_GITHUB_NAMES, SCOPE_LABELS, SCOPE_MEANINGS, type SessionScope } from '../lib/access/scope-policy.ts'

export interface LevelInfo { value: SessionScope; label: string; github: string; about: string }

export const levelInfo = (v: SessionScope): LevelInfo => ({ value: v, label: SCOPE_LABELS[v], github: SCOPE_GITHUB_NAMES[v], about: SCOPE_MEANINGS[v] })

/** What an approval may pick, in the order shown (the default first). Owner is not here: it is granted from an approved device's row (Make Owner), after a fresh sign-in, on https only. */
export const GRANTABLE_LEVELS: readonly LevelInfo[] = (['no-terminal', 'chat', 'full'] as const).map(levelInfo)

/** The level a session row shows: a session the server did not label is Owner only when it signed in (older daemons sent none). */
export const levelOf = (scope: unknown): Exclude<SessionScope, 'member'> => (scope === 'owner' || scope === 'no-terminal' || scope === 'chat' || scope === 'full' ? scope : 'full')
