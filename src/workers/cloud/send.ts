// Writing into a session that runs. The only way in is one fixed command of Claude Code, signed in as the session's own account:
//   claude -p "<text>" --cloud <session id> --output-format json
// Two things make it dangerous. `--cloud` with a value that is not a session id STARTS a session, so the id is checked here, right
// before the command. And it works for whoever is signed in, so the sign-in is looked at first and only the account's own is used.
//
// The text is one argument, never a shell's. The command gets an empty folder, a clean environment, no settings (so no hooks), no
// MCP servers and a time limit. Its answer is data: only "ok" for this very session counts as sent, only a plain "not ok" as not
// sent, and all else is not known. Nothing here tries twice.

import { mkdtemp, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { claudeAccounts, claudeEnvFor, claudeSignIn } from '../../ai-setup/index.ts'
import { findHarnessBin } from '../../harness/index.ts'
import { oneshotEnv } from '../../lib/claude/claude-oneshot.ts'
import { computerLabel } from '../../lib/core/local-worker.ts'
import { maskSecrets } from '../../lib/core/mask-secrets.ts'
import { execGroup } from '../../lib/core/proc.ts'
import { type CloudAccount, cloudWorkerName, planEmail } from './accounts.ts'
import { oneLine } from './protocol.ts'
import { SESSION_ID_RE } from './start.ts'

/** What the command runs with once its account is known: the program and its environment. */
export interface CloudSignIn { bin: string; env: Record<string, string> }
export type Sent = { is: 'sent' } | { is: 'refused'; reason: string } | { is: 'unknown'; reason: string }

export interface CloudVoice {
  /** The sign-in on this computer that is this cloud account's, or why there is none and what its owner can do. */
  signIn(account: CloudAccount): Promise<{ ok: true; as: CloudSignIn } | { ok: false; error: string }>
  /** One try. `signal` ends the command: what became of it is not known then. */
  send(as: CloudSignIn, session: string, text: string, o?: { limitMs?: number; signal?: AbortSignal }): Promise<Sent>
}

const SEND_LIMIT_MS = 60_000
const EMAILS = /[^\s@"'<>]+@[^\s@"'<>]+/g

/** The ambient environment without a key, a token or another server: only the sign-in Claude Code keeps itself counts. */
export function cleanEnv(ambient: Record<string, string | undefined>): Record<string, string> {
  const { CLAUDE_CODE_OAUTH_TOKEN: _o, ANTHROPIC_API_KEY: _k, ANTHROPIC_AUTH_TOKEN: _a, ANTHROPIC_BASE_URL: _b, ...env } = oneshotEnv(ambient)
  return env
}

/** Who each Claude account of this computer is signed in as now, and which of them is `email`. Throws when the list cannot be read. */
export async function signInsHere(o: { home: string; env: Record<string, string>; bin: string }, email: string) {
  const said = await Promise.all(claudeAccounts(o.home).map(async a => ({ a, is: await claudeSignIn({ home: o.home, env: o.env, claude: () => o.bin, now: Date.now }, a) })))
  return { said, mine: said.find(s => s.is?.account?.toLowerCase() === email) }
}

/** The emails the Claude accounts of this computer are signed in as, for the owner to choose from; [] when that cannot be told. */
export function signInEmailsHere(home: string): Promise<string[]> {
  // Asking starts Claude Code once an account: those who ask at the same time share one answer.
  let going = asking.get(home)
  if (!going) asking.set(home, going = askEmails(home).finally(() => asking.delete(home)))
  return going
}
const asking = new Map<string, Promise<string[]>>()

async function askEmails(home: string): Promise<string[]> {
  // A sandboxed test run never starts the real Claude Code of this machine.
  const bin = process.env.SEEYOURAI_TEST_SANDBOX === '1' ? null : findHarnessBin('claude', process.env.PATH)
  if (!bin) return []
  try {
    const { said } = await signInsHere({ home, env: cleanEnv(process.env), bin }, '')
    return [...new Set(said.flatMap(s => s.is?.account ? [s.is.account.toLowerCase()] : []))]
  } catch { return [] }
}

/** The command's one line of JSON; null when it is not one. */
function answerOf(stdout: string): { ok?: unknown; session_id?: unknown; error?: unknown } | null {
  try { return JSON.parse(stdout) as { ok?: unknown } } catch { return null }
}

export function createCloudVoice(o: {
  home: string
  env?: Record<string, string | undefined>
  /** The `claude` to run; null = not installed. */
  claude?: () => string | null
  limitMs?: number
}): CloudVoice {
  const ambient = o.env ?? process.env
  // A sandboxed test run never starts the real Claude Code of this machine.
  const claude = o.claude ?? (() => process.env.SEEYOURAI_TEST_SANDBOX === '1' ? null : findHarnessBin('claude', ambient.PATH))
  return {
    signIn: async account => {
      const on = computerLabel(cloudWorkerName(account.name))
      const no = (why: string, then: string) => ({ ok: false as const, error: `no message can go to ${on}: ${why}. ${then}` })
      const orThere = 'or write to the session at claude.ai'
      const email = planEmail(account)
      if (!email) return no('this computer cannot tell which Claude sign-in is its own, because its label is not an email', `The owner can set the email of its plan as the label, on its page under Computers, ${orThere}`)
      const bin = claude()
      if (!bin) return no('Claude Code was not found on this computer', `The owner can install it and sign in as that account, ${orThere}`)
      const env = cleanEnv(ambient)
      let here: Awaited<ReturnType<typeof signInsHere>>
      try { here = await signInsHere({ home: o.home, env, bin }, email) } catch (e) { return no(e instanceof Error ? e.message : String(e), `Until that is mended the owner can write to the session at claude.ai`) }
      const { said, mine } = here
      if (mine) return { ok: true, as: { bin, env: claudeEnvFor(mine.a, env) } }
      const then = `The owner can sign in to Claude as that account on this computer (under Computers), ${orThere}`
      if (said.some(s => s.is?.loggedIn === true && s.is.account)) return no('this computer is signed in to another Claude account', then)
      return said.every(s => s.is?.loggedIn === false) ? no('this computer is not signed in to Claude', then) : no('Claude Code did not say who is signed in on this computer', then)
    },
    send: async (as, session, text, how = {}) => {
      if (!SESSION_ID_RE.test(session)) return { is: 'refused', reason: 'the id of its session is not known' }
      const cwd = await mkdtemp(join(tmpdir(), 'sya-cloud-say-'))
      try {
        const r = await execGroup([as.bin, '-p', text, '--cloud', session, '--output-format', 'json', '--strict-mcp-config', '--mcp-config', '{"mcpServers":{}}', '--setting-sources', ''],
          { cwd, env: as.env, timeoutMs: how.limitMs ?? o.limitMs ?? SEND_LIMIT_MS, ...(how.signal ? { signal: how.signal } : {}) })
        if (r.ended) return { is: 'unknown', reason: 'the command did not end in time' }
        const said = answerOf(r.stdout)
        if (r.code === 0 && said?.ok === true && said.session_id === session) return { is: 'sent' }
        if (r.code !== 0 && said?.ok === false) return { is: 'refused', reason: `Claude Code said: ${typeof said.error === 'string' ? maskSecrets(oneLine(said.error)).replace(EMAILS, '[an email]').slice(0, 200) : 'no reason'}` }
        return { is: 'unknown', reason: 'Claude Code gave no clear answer' }
      } finally { await rm(cwd, { recursive: true, force: true }).catch(() => {}) }
    },
  }
}
