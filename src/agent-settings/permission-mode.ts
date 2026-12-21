// How a bot's launch command (BOT_CMD) answers Claude Code's permission prompts, and the one edit
// that switches it. No imports, because the dashboard's bundle uses it too (ui/botcmd.ts).
//
//   auto    `--permission-mode auto`: Claude Code's classifier approves routine work and blocks
//           what looks risky. A prompt it does raise reaches the owner over the channels that
//           relay prompts (web chat's Allow / Deny card, seeyourai's Telegram channel). The default
//           for a new bot.
//   bypass  `--dangerously-skip-permissions`: nothing is checked and nothing is asked. The owner's
//           choice per bot, never the default.
//
// Anything else (`--permission-mode default`, `plan`, …, or no flag at all) is left as it is and
// reported as it is.

export const SKIP_FLAG = '--dangerously-skip-permissions'
/** Makes bypass one keypress away in the session; taken out by either switch. */
export const ALLOW_SKIP_FLAG = '--allow-dangerously-skip-permissions'
export const MODE_FLAG = '--permission-mode'

/** What a new bot's BOT_CMD carries. */
export const DEFAULT_PERMISSION_ARGS = [MODE_FLAG, 'auto'] as const

export type PermissionChoice = 'auto' | 'bypass'
/** `other` = some other `--permission-mode`; `unset` = no permission flag (Claude Code's own default). */
export type PermissionMode = PermissionChoice | 'other' | 'unset'

const unquote = (v: string): string => v.replace(/^['"]|['"]$/g, '')

/** The words of a command, as the other BOT_CMD editors split it. */
const words = (cmd: string): string[] => cmd.trim().split(/\s+/).filter(Boolean)

/** Where each permission word is: indexes into `words(cmd)`, the mode value counted with its flag. */
function permissionWords(tokens: string[]): { at: number[]; skip: boolean; mode: string | null } {
  const at: number[] = []
  let skip = false
  let mode: string | null = null
  for (let i = 0; i < tokens.length; i++) {
    const t = unquote(tokens[i]!)
    if (t === SKIP_FLAG) { skip = true; at.push(i); continue }
    if (t === ALLOW_SKIP_FLAG) { at.push(i); continue }
    if (t === MODE_FLAG) {
      at.push(i)
      const v = tokens[i + 1]
      if (v !== undefined && !v.startsWith('-')) { mode = unquote(v); at.push(++i) }
      continue
    }
    if (t.startsWith(`${MODE_FLAG}=`)) { mode = t.slice(MODE_FLAG.length + 1); at.push(i) }
  }
  return { at, skip, mode }
}

/** How this launch command answers permission prompts. */
export function permissionModeOf(cmd: string): { mode: PermissionMode; value?: string } {
  const p = permissionWords(words(cmd))
  if (p.skip || /^bypassPermissions$/i.test(p.mode ?? '')) return { mode: 'bypass' }
  if (p.mode === 'auto') return { mode: 'auto' }
  if (p.mode) return { mode: 'other', value: p.mode }
  return { mode: 'unset' }
}

/** The word that runs Claude Code: `claude`, or a path ending in it. */
const CLAUDE_WORD = /^(?:.*\/)?claude$/

/**
 * BOT_CMD switched to `auto` or `bypass`, every other word kept in its place. The permission
 * words are taken out and the new one goes where the first of them stood, else right after
 * `claude`, else at the end. Unchanged (the same string) when it already says exactly that.
 */
export function setPermissionMode(cmd: string, to: PermissionChoice): string {
  const tokens = words(cmd)
  const { at } = permissionWords(tokens)
  const drop = new Set(at)
  const kept = tokens.filter((_, i) => !drop.has(i))
  let insertAt: number
  if (at.length) insertAt = at[0]!
  else {
    const c = tokens.findIndex(t => CLAUDE_WORD.test(unquote(t)))
    insertAt = c === -1 ? tokens.length : c + 1
  }
  const add = to === 'bypass' ? [SKIP_FLAG] : [...DEFAULT_PERMISSION_ARGS]
  const next = [...kept.slice(0, insertAt), ...add, ...kept.slice(insertAt)]
  if (next.length === tokens.length && next.every((t, i) => t === tokens[i])) return cmd
  return next.join(' ')
}

/** Does going from `before` to `after` turn bypass on? That is the owner's call alone. */
export function turnsBypassOn(before: string, after: string): boolean {
  return permissionModeOf(after).mode === 'bypass' && permissionModeOf(before).mode !== 'bypass'
}

/** Is this one word of BOT_CMD a permission word (the mode value counts with its flag)? For editors. */
export function isPermissionWord(word: string): boolean {
  const t = unquote(word)
  return t === SKIP_FLAG || t === ALLOW_SKIP_FLAG || t === MODE_FLAG || t.startsWith(`${MODE_FLAG}=`)
}
