// Which files may this bot send into its chat?
//
// `reply { files }` runs with the CHANNEL SERVER's rights, so a bot launched locked down
// (`claude --restricted`) could copy any file on the host into its chat. A restricted bot may
// only send files from inside its own folder (BOT_DIR), nothing under a dot-name there.
//
// How this process knows:
//   - BOT_RESTRICTED=1|0   set by the harness at launch (src/lib/bot/config.ts). The declaration's
//                          own keys (PROVISIONED_PROFILE, BOT_CMD) are NOT exported.
//   - BOT_ENV              path of the declaration, readable here: covers a bot whose watchdog
//                          predates BOT_RESTRICTED.
// A bot on a local model (BOT_PROVIDER, docs/OLLAMA.md) is limited the same way, unless it
// may act without asking: `reply` is usually allowed without asking. How its messages arrive
// (BOT_CHANNEL_DELIVERY) has nothing to do with it.
//
// Restricted if EITHER says so; unrestricted only if one positively says so; neither readable:
// restricted.
//
// Self-contained; mirrors src/lib/bot/restricted.ts (tests/web-file-policy.test.ts compares them).

import { readFileSync, realpathSync, statSync } from 'fs'
import { homedir } from 'os'
import { basename, join, sep } from 'path'

export type FilePolicy =
  | { kind: 'any' }
  /** Only regular files inside `root` (a real path), under no dot-name. */
  | { kind: 'inside'; root: string }
  | { kind: 'none'; why: string }

export const RESTRICTED_FLAG_RE = /(^|[\s'"])--restricted(?=$|[\s'"=;&|)])/

/** Does this declaration file describe a restricted bot? null = it describes no bot at all. */
export function declarationRestricted(text: string): boolean | null {
  let any = false
  for (const raw of text.split('\n')) {
    const m = /^\s*(?:export\s+)?([A-Za-z_][A-Za-z0-9_]*)=(.*?)\s*$/.exec(raw.replace(/\r$/, ''))
    if (!m) continue
    any = true
    const [, key, value] = m as unknown as [string, string, string]
    if (key === 'BOT_CMD' && RESTRICTED_FLAG_RE.test(value)) return true
    if (key === 'PROVISIONED' || key === 'PROVISIONED_PROFILE') {
      const v = value.replace(/^['"]|['"]$/g, '')
      if (v && v !== '0') return true
    }
  }
  return any ? false : null
}

function declaration(env: NodeJS.ProcessEnv): boolean | null {
  const bot = env.BOT_NAME
  if (!bot) return null
  // BOT_ENV can be inherited from another bot's session; only trust it if it is ours.
  const own = env.BOT_ENV && basename(env.BOT_ENV) === `${bot}.env` ? env.BOT_ENV : undefined
  const path = own ?? join(env.SEEYOURAI_HOME || join(homedir(), '.seeyourai'), 'bots', `${bot}.env`)
  try {
    return declarationRestricted(readFileSync(path, 'utf8'))
  } catch {
    return null
  }
}

/**
 * Is this bot launched locked down (restricted or provisioned)? The same two sources as the file
 * policy, and the same rule: restricted if either says so, unrestricted only if one positively
 * says so, neither readable = restricted. A model provider does not count here.
 */
export function botRestricted(env: NodeJS.ProcessEnv): boolean {
  const declared = declaration(env)
  if (env.BOT_RESTRICTED === '1' || declared === true) return true
  return !(env.BOT_RESTRICTED === '0' || declared === false)
}

export function resolveFilePolicy(env: NodeJS.ProcessEnv): FilePolicy {
  const declared = declaration(env)
  const prompted = !!env.BOT_PROVIDER && env.BOT_PROVIDER_ALLOW_BYPASS !== '1'
  const restricted = env.BOT_RESTRICTED === '1' || declared === true || prompted
  if (!restricted && (env.BOT_RESTRICTED === '0' || declared === false)) return { kind: 'any' }

  if (!env.BOT_DIR) return { kind: 'none', why: 'this agent has no BOT_DIR' }
  let root: string
  try {
    root = realpathSync(env.BOT_DIR)
    if (!statSync(root).isDirectory()) throw new Error('not a directory')
  } catch {
    return { kind: 'none', why: 'this agent’s BOT_DIR is not a readable folder' }
  }
  // A BOT_DIR that CONTAINS the home directory or the harness home is no boundary.
  for (const wide of [homedir(), env.SEEYOURAI_HOME || join(homedir(), '.seeyourai')]) {
    let real = wide
    try {
      real = realpathSync(wide)
    } catch { /* compare the literal path */ }
    if (isInside(root, real) || root === real) return { kind: 'none', why: 'this agent’s BOT_DIR is too broad to be a boundary' }
  }
  return { kind: 'inside', root }
}

/** `path` is strictly below `root`. Both must already be real paths. */
export function isInside(root: string, path: string): boolean {
  return path.startsWith(root.endsWith(sep) ? root : root + sep)
}

/** A REAL path this policy lets out. */
export function allowsPath(policy: FilePolicy, real: string): boolean {
  if (policy.kind === 'any') return true
  if (policy.kind === 'none' || !isInside(policy.root, real)) return false
  return !real.slice(policy.root.length).split(sep).some(seg => seg.startsWith('.'))
}

/** What to tell the bot about the limit: for the tool text and for a refusal. */
export function describePolicy(policy: FilePolicy): string {
  if (policy.kind === 'any') return ''
  if (policy.kind === 'none') return `You cannot send files: ${policy.why}.`
  return `You can only send files from inside ${policy.root}, and nothing whose name or folder starts with a dot. Anything else is refused and the whole reply is not sent.`
}
