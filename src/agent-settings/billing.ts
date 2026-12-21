// Who pays for a Claude Code agent: its plan (the signed-in Claude subscription, the default)
// or an Anthropic API key. Chosen in the agent's .env, which already holds its other secrets
// (mode 600, masked by every view but the owner's reveal):
//
//   BOT_BILL_TO=api-key                 absent or `plan` = the plan
//   BOT_ANTHROPIC_API_KEY=sk-ant-…      a secret, like TELEGRAM_BOT_TOKEN
//   BOT_ANTHROPIC_WORKSPACE_ID=wrkspc_… optional, sent as the anthropic-workspace-id header
//
// At launch the harness writes a settings file whose apiKeyHelper reads a key file, both in
// the agent's own folder under the harness home (not its brain, so never committed), and
// adds `--settings <file>` to the command it runs. BOT_CMD itself is never changed, so going
// back to the plan is one line. The key is not put in BOT_CMD, an environment variable or a log.
//
// What that protects, plainly: the key is not shown in the dashboard or the config listing, and is
// not in BOT_CMD. The dashboard refuses to change what is billed (including through BOT_CMD)
// without the owner's signed-in session. The CLI's check inside an agent's session is only a
// speed bump: an agent runs as the same user, so it can read and edit these files directly (mode
// 600 keeps other users out, not the agent). See docs/SECURITY.md.

import { chmodSync, existsSync, mkdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import type { EnvRecord } from '../lib/core/env-file.ts'
import { words } from '../lib/core/command-words.ts'
import { isRestrictedBot } from '../lib/core/restricted.ts'
import { memoryInboxSettings } from './inbox-settings.ts'

export const BILL_TO_KEY = 'BOT_BILL_TO'
export const API_KEY_KEY = 'BOT_ANTHROPIC_API_KEY'
export const WORKSPACE_KEY = 'BOT_ANTHROPIC_WORKSPACE_ID'

/** The keys only the owner's signed-in session may read or change, by any route (the generic config route and CLI included). */
export function isBillingKey(key: string): boolean {
  return key === BILL_TO_KEY || key === API_KEY_KEY || key === WORKSPACE_KEY || key === 'BOT_ANTHROPIC_WORKSPACE'
    || key === 'ANTHROPIC_API_KEY' || key === 'ANTHROPIC_AUTH_TOKEN' || key === 'ANTHROPIC_BASE_URL'
}

export type BillTo = 'plan' | 'api-key'

/** The agent's billing files: outside its brain, readable by this account only. */
export const billingDir = (seeyouraiHome: string, bot: string) => join(seeyouraiHome, 'billing', bot)
export const billingSettingsFile = (seeyouraiHome: string, bot: string) => join(billingDir(seeyouraiHome, bot), 'settings.json')
const keyFile = (seeyouraiHome: string, bot: string) => join(billingDir(seeyouraiHome, bot), 'api-key')

/** An Anthropic key is one word of printable ASCII. Says nothing about whether it works. */
export function keyProblem(key: string): string | null {
  if (!key) return 'The API key is empty.'
  if (!/^[\x21-\x7e]{8,512}$/.test(key)) return 'That is not an API key: one word, no spaces.'
  return null
}

export function workspaceProblem(id: string): string | null {
  return id === '' || /^[A-Za-z0-9_-]{1,128}$/.test(id) ? null : 'A workspace ID is letters, digits, - and _ only.'
}

export interface Billing {
  to: BillTo
  hasKey: boolean
  workspace: string
}

export function billingOf(raw: EnvRecord): Billing {
  return {
    to: (raw[BILL_TO_KEY] ?? '').trim() === 'api-key' ? 'api-key' : 'plan',
    hasKey: (raw[API_KEY_KEY] ?? '').trim() !== '',
    workspace: (raw[WORKSPACE_KEY] ?? '').trim(),
  }
}

/** Billed to the key at launch: chosen, and a key to bill. */
export const billsKey = (raw: EnvRecord): boolean => {
  const b = billingOf(raw)
  return b.to === 'api-key' && b.hasKey && !workspaceProblem(b.workspace)
}

const dq = (w: string): string => w.replace(/['"\\]/g, '')
/** Shell syntax that can hide or build a word the comparison below cannot see (including brace expansion and globs). `$HOME` is the one expansion allowed. */
const SHELL_SYNTAX_RE = /[;|&<>\n`#{}*?[]|\$/
const BILLING_WORD_RE = /apiKeyHelper|ANTHROPIC_|CLAUDE_CODE_|CLAUDE_CONFIG_DIR/i

/**
 * What of a launch command can change who pays, de-quoted (quotes and backslashes stripped, as the
 * shell would join them): everything up to and including the `claude` word (an `env` wrapper, VAR=value
 * assignments, the program's path), every `--settings` with the word it takes, and any word naming an
 * apiKeyHelper or an Anthropic / Claude Code credential, endpoint or config variable.
 * null = not something to judge (unparseable, or shell syntax).
 */
function billingSignature(cmd: string): string[] | null {
  const ws = words(cmd)
  if (!ws || SHELL_SYNTAX_RE.test(cmd.replace(/\$(HOME\b|\{HOME\})/g, ''))) return null
  const d = ws.map(dq)
  const run = d.findIndex(w => /^claude[\w.-]*$/.test(w.split('/').pop() ?? ''))
  const sig: string[] = run < 0 ? [...d] : d.slice(0, run + 1)
  d.forEach((w, i) => {
    if (run >= 0 && i < run) return
    if (w === '--settings') sig.push(`${w} ${d[i + 1] ?? ''}`)
    else if (w.startsWith('--settings=') || BILLING_WORD_RE.test(w)) sig.push(w)
  })
  return sig.sort()
}

/**
 * Does moving BOT_CMD from `before` to `after` (`''` for an unset) touch anything that can change who
 * pays? An allowlist: only an identical string, or an edit whose de-quoted billing parts are identical
 * and that holds no shell syntax, passes without the owner. Everything else is the owner's call, as
 * switching billing is. A speed bump for an agent on its own files, which it could edit directly.
 */
export function changesBilling(before: string, after: string): boolean {
  if (before === after) return false
  const a = billingSignature(before), b = billingSignature(after)
  if (!a || !b) return true
  return a.length !== b.length || a.some((t, i) => t !== b[i])
}

const shq = (s: string) => `'${s.replace(/'/g, `'\\''`)}'`

/** The command a Claude Code agent launches with: BOT_CMD, plus our settings when billed to a key. */
export function billingLaunchCmd(botCmd: string, raw: EnvRecord, seeyouraiHome: string, bot: string): string {
  // A locked-down agent's own --settings holds its lockdown: a second one could replace it, so it is never added.
  return billsKey(raw) && !isRestrictedBot(raw, botCmd) ? `${botCmd} --settings ${shq(billingSettingsFile(seeyouraiHome, bot))}` : botCmd
}

/** What the settings file says. The key itself is only in the key file. */
export function billingSettings(raw: EnvRecord, seeyouraiHome: string, bot: string): Record<string, unknown> {
  const { workspace } = billingOf(raw)
  return {
    $comment: 'Written by seeyourai at each launch: this agent bills an API key (Bill to, in its Settings). Choosing Plan removes it.',
    apiKeyHelper: `cat ${shq(keyFile(seeyouraiHome, bot))}`,
    ...memoryInboxSettings(seeyouraiHome, bot),
    ...(workspace ? { env: { ANTHROPIC_CUSTOM_HEADERS: `anthropic-workspace-id: ${workspace}` } } : {}),
  }
}

const writePrivate = (f: string, text: string) => {
  if (existsSync(f) && readFileSync(f, 'utf8') === text) { chmodSync(f, 0o600); return }
  writeFileSync(f, text, { mode: 0o600 })
  chmodSync(f, 0o600)
}

/** Make the files match the .env: written when billed to a key, gone otherwise. Only before a launch (the watchdog): a live session still reads them, so a change waits for its restart. */
export function syncBillingFiles(raw: EnvRecord, seeyouraiHome: string, bot: string): void {
  const dir = billingDir(seeyouraiHome, bot)
  if (!billsKey(raw)) { rmSync(dir, { recursive: true, force: true }); return }
  mkdirSync(dir, { recursive: true, mode: 0o700 })
  chmodSync(dir, 0o700)
  writePrivate(keyFile(seeyouraiHome, bot), (raw[API_KEY_KEY] ?? '').trim())
  writePrivate(billingSettingsFile(seeyouraiHome, bot), JSON.stringify(billingSettings(raw, seeyouraiHome, bot), null, 2) + '\n')
}

/** Where a `--settings` flag is in BOT_CMD: [first word, last word]. */
function settingsAt(ws: string[]): [number, number] | null {
  const i = ws.findIndex(w => dq(w) === '--settings' || dq(w).startsWith('--settings='))
  if (i < 0) return null
  return dq(ws[i]!) === '--settings' && ws[i + 1] !== undefined ? [i, i + 1] : [i, i]
}

/** A `--settings …` written into BOT_CMD by hand (how agents were switched to a key before this). */
export function handSettings(botCmd: string): string | null {
  const ws = words(botCmd)
  const at = ws && settingsAt(ws)
  return at ? ws!.slice(at[0], at[1] + 1).join(' ') : null
}

/**
 * What may be shown of a hand-written `--settings …`: the flag and a file path, never inline
 * JSON (which may hold an apiKeyHelper with a key in it): that is only its size.
 */
export function handSettingsLabel(botCmd: string): string | null {
  const ws = words(botCmd)
  const at = ws && settingsAt(ws)
  if (!at) return null
  const flag = dq(ws![at[0]]!)
  const value = flag.startsWith('--settings=') ? flag.slice('--settings='.length) : ws![at[0] + 1] ?? ''
  const path = /^[~./A-Za-z0-9_@+-][~./A-Za-z0-9_@+ -]*$/.test(value) && !value.includes('sk-')
  return path ? `--settings ${value}` : `--settings (inline settings, ${value.length} characters)`
}

/** BOT_CMD without its hand-written `--settings …`; the same string when it has none. */
export function dropHandSettings(botCmd: string): string {
  const ws = words(botCmd)
  const at = ws && settingsAt(ws)
  if (!at) return botCmd
  return [...ws!.slice(0, at[0]), ...ws!.slice(at[1] + 1)].join(' ')
}
