// What the dashboard shows of a bot's permissions (agent-settings/permissions.ts makes it), and the
// words for it on the bot's page and Home: what it runs with now, and what changes at its next
// restart. No imports: the dashboard's bundle uses it too.

export type PermissionModeName = 'auto' | 'bypass' | 'other' | 'unset'

export interface PermissionSummary {
  /** What its launch command says now. */
  mode: PermissionModeName
  /** What the running session launched with, when its watchdog recorded it. */
  running?: PermissionModeName
  /** The running session launched with something else: it changes to `mode` at its next restart. */
  pending?: true
  /** It skips all checks only because auto mode would not work on what it runs: the owner decides. */
  warning?: string
}

const WORDS: Partial<Record<PermissionModeName, string>> = { auto: 'auto mode', bypass: 'skips nearly all checks' }

/** What its running session does now: the mode it launched with, else the declared one unless that is still to come. */
export function permissionNow(p: PermissionSummary | undefined): PermissionModeName | null {
  if (!p) return null
  return p.running ?? (p.pending ? null : p.mode)
}

/** "auto mode" or "skips nearly all checks" for the line under its name; null = nothing to say. */
export function permissionWords(p: PermissionSummary | undefined): string | null {
  const now = permissionNow(p)
  return now ? WORDS[now] ?? null : null
}

/** The line that says a change waits for a restart; null when none does. */
export function permissionPendingText(p: PermissionSummary | undefined): string | null {
  if (!p?.pending) return null
  if (p.mode === 'auto') return 'Switches to auto mode at its next restart. Until then it skips nearly all permission checks.'
  if (p.mode === 'bypass') return 'Skips nearly all permission checks from its next restart.'
  return 'Its permission setting changes at its next restart.'
}

/** The hover text for the words. */
export function permissionTitle(p: PermissionSummary | undefined): string {
  const now = permissionNow(p)
  if (now === 'auto') return 'Auto mode: Claude Code approves routine work and blocks what looks risky.'
  if (now === 'bypass') return 'Bypass: skips nearly all permission checks (--dangerously-skip-permissions). Claude Code can still ask before a removal it can\'t rule out as dangerous.'
  return ''
}
