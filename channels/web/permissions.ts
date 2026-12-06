/**
 * Tool permission prompts, answered from the dashboard's chat (Claude Code's permission relay,
 * https://code.claude.com/docs/en/channels-reference#relay-permission-prompts).
 *
 * When the session opens an Allow / Deny prompt, Claude Code sends every channel that declared
 * `claude/channel/permission` a `notifications/claude/channel/permission_request`. This server
 * appends it as an `asked` line to permissions.jsonl in the bot's web folder
 * (src/lib/channels/permission-log.ts); the dashboard shows it to the signed-in owner and appends
 * their `answer`; this server sees that line, sends the verdict
 * (`notifications/claude/channel/permission`) once, and appends `sent`. The terminal, Telegram
 * and this all stay live: the first answer wins, and Claude Code drops later ones without a word.
 *
 * Who may answer is decided by the dashboard's route (a real signed-in session only). This side
 * only ever sends a verdict for a prompt THIS process was asked, using the request id it was
 * given: a line in the file cannot make it send a verdict for any other id. It cannot tell who
 * wrote an answer line, though: any process running as this user can append one, just as it can
 * type into the bot's terminal. It never sends `allow` for a prompt whose input was elided.
 *
 * Off for a bot launched locked down (restricted or provisioned: its users are not its owner),
 * and with BOT_WEB_PERMISSIONS=off.
 */
import { existsSync, renameSync, statSync, writeFileSync } from 'fs'
import { randomBytes } from 'crypto'
import { botRestricted } from './file-policy.ts'
import {
  appendPermissionLine, askedLine, foldPermissions, linesOf, readTail, type PermissionLine,
} from '../../src/lib/channels/permission-log.ts'

export const PERMISSION_CAPABILITY = 'claude/channel/permission'
/** Past this size the file is rewritten at start, keeping the newest prompts. */
export const COMPACT_AT_BYTES = 1024 * 1024
const KEEP_ON_COMPACT = 50

/** Does this web channel declare the permission capability? */
export function permissionsEnabled(env: NodeJS.ProcessEnv): boolean {
  if ((env.BOT_WEB_PERMISSIONS ?? '').trim().toLowerCase() === 'off') return false
  return !botRestricted(env)
}

interface Notifier {
  notification(n: { method: string; params?: unknown }): Promise<void>
}

export interface PermissionRelayOpts {
  mcp: Notifier
  /** permissions.jsonl. */
  file: string
  /** This process's session id. Default: random. */
  session?: string
  now?: () => Date
  newPid?: () => string
  log?: (s: string) => void
}

export function createPermissionRelay(o: PermissionRelayOpts) {
  const now = o.now ?? (() => new Date())
  const newPid = o.newPid ?? (() => randomBytes(16).toString('hex'))
  const log = o.log ?? ((s: string) => process.stderr.write(`web channel: ${s}\n`))
  const session = o.session ?? randomBytes(8).toString('hex')
  /** pid -> request id, for the prompts this process was asked and may still answer. */
  const mine = new Map<string, string>()
  /** pids whose input was elided: never allowed from here, whatever the file says (the dashboard refuses it too). */
  const elided = new Set<string>()
  /** Request ids this session has been given (Claude Code drops a verdict for one it issued twice). */
  const usedIds = new Set<string>()
  /** pids whose verdict has been handed over: at most once each. */
  const handed = new Set<string>()

  const append = (line: PermissionLine) => appendPermissionLine(o.file, line)

  /** A new session: what an earlier one left waiting can no longer be answered. */
  function start(): void {
    const at = now().toISOString()
    let records = foldPermissions(readTail(o.file))
    let closed = 0
    for (const r of records) {
      if (r.state !== 'pending' && r.state !== 'answered') continue
      append({ t: 'closed', pid: r.pid, reason: 'restarted', at })
      closed++
    }
    if (closed) log(`closed ${closed} permission prompt(s) left from an earlier session`)
    try {
      if (existsSync(o.file) && statSync(o.file).size > COMPACT_AT_BYTES) {
        records = foldPermissions(readTail(o.file)).slice(-KEEP_ON_COMPACT)
        const tmp = `${o.file}.${process.pid}.tmp`
        writeFileSync(tmp, linesOf(records).map(l => JSON.stringify(l) + '\n').join(''), { mode: 0o600 })
        renameSync(tmp, o.file)
        log(`permission log rewritten with its newest ${records.length} prompts`)
      }
    } catch (e) {
      log(`could not rewrite the permission log: ${e}`)
    }
  }

  /** Claude Code opened a prompt. */
  function onRequest(params: unknown): void {
    const line = askedLine(params, { pid: newPid(), session, at: now() })
    if (!line) {
      log('a permission_request without a valid request_id/tool_name, ignored')
      return
    }
    append(line)
    if (usedIds.has(line.request_id)) {
      // Claude Code drops every channel verdict for a repeated id: say so on both, answer neither.
      const at = now().toISOString()
      for (const [pid, id] of [...mine]) {
        if (id !== line.request_id) continue
        mine.delete(pid)
        append({ t: 'closed', pid, reason: 'repeated-id', at })
      }
      append({ t: 'closed', pid: line.pid, reason: 'repeated-id', at })
      log(`permission request ${line.request_id} (${line.tool}) repeats an id: answer it in the terminal`)
      return
    }
    usedIds.add(line.request_id)
    mine.set(line.pid, line.request_id)
    if (line.elided) elided.add(line.pid)
    log(`permission request ${line.request_id} (${line.tool}) stored as ${line.pid.slice(0, 8)}…`)
  }

  /** The file changed: hand over each new answer to a prompt of ours, once. */
  function drain(): void {
    if (!mine.size) return
    for (const r of foldPermissions(readTail(o.file))) {
      if (r.state !== 'answered' || !r.behavior || r.session !== session) continue
      const request_id = mine.get(r.pid)
      if (!request_id || handed.has(r.pid) || request_id !== r.request_id) continue
      handed.add(r.pid)
      mine.delete(r.pid)
      if (r.behavior === 'allow' && elided.has(r.pid)) {
        log(`permission ${request_id}: an allow for a prompt whose input was elided, NOT sent: answer it in the terminal`)
        continue
      }
      const behavior = r.behavior
      o.mcp
        .notification({ method: 'notifications/claude/channel/permission', params: { request_id, behavior } })
        .then(() => {
          append({ t: 'sent', pid: r.pid, at: now().toISOString() })
          log(`permission ${request_id}: ${behavior} sent to the session`)
        })
        .catch(e => log(`permission ${request_id}: VERDICT NOT SENT: ${e}`))
    }
  }

  return { session, start, onRequest, drain }
}
