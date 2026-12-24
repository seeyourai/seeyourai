// The terminal viewer: each bot's tmux pane read back, text typed into a running
// one, and standalone Claude Code sessions started and ended from the dashboard.
// Everything that acts (send, spawn, kill) first asks terminal-access, as does the full
// terminal's socket (terminal-ws); reading a pane does not. GET /api/terminal-access tells
// the page which it is, and why not.

import { requestWake, sleepStateOf } from '../session/index.ts'
import { randomBytes } from 'node:crypto'
import { homedir, hostname } from 'node:os'
import { botRoster, resolveBotRef, type RosterOpts } from '../agents/index.ts'
import { botsDirOf, readDeclared } from '../lib/core/declared.ts'
import { isTerminalKey } from '../lib/system/terminal-keys.ts'
import { attachCommand } from '../lib/system/tmux-attach.ts'
import { capturePane, hasSession, killSession, listSessions, newSession, sendEnter, sendKeysLiteral, sendTerminalKey } from '../lib/system/tmux.ts'
import { requirePower, type RouteCtx, terminalRefusalResponse, accessAt } from '../access/index.ts'
import { rosterFor } from '../host/index.ts'
import { failed, homeOf, knownBots } from './route-kit.ts'
import { no, nostore } from '../lib/core/refusal.ts'
import { harnessOf } from '../harness/which.ts'
import { autoAcceptStartupPrompts, tmuxStartupPane } from '../screen/index.ts'
import { type InstanceService, instanceSession } from '../instances/index.ts'

export interface TerminalOpts {
  botsDir?: string
  seeyouraiHome?: string
  hasSession: RosterOpts['hasSession']
}

/**
 * Every route here is a shell as the owner, so each checks for itself, not only the daemon's gate:
 * full access (in Locked, the signed-in owner), and Terminal switched on (Locked starts with it off).
 */
export function terminalRefusal(ctx: RouteCtx): Response | null {
  if (ctx.terminal === false) return no('Terminal is off on this computer. The owner can turn it on from the Access page, signed in.', 403, { reason: 'terminal-off' })
  return requirePower(ctx)
}

export async function terminalRoutes(req: Request, url: URL, ctx: RouteCtx, o: TerminalOpts): Promise<Response | null> {
  if (url.pathname.startsWith('/api/terminal/') || url.pathname === '/api/terminal') {
    const refused = terminalRefusal(ctx)
    if (refused) return refused
  }
  const bots = { ...knownBots(o), ...rosterFor(ctx, homeOf(o)) }
  const running = { ...bots, hasSession: o.hasSession }
  const permission = () => accessAt(o.seeyouraiHome).terminalPermission(req, ctx)
  // May this browser use the terminal? For the page, so it can say why not before trying.
  if (url.pathname === '/api/terminal-access') {
    const v = await permission()
    return Response.json(v.ok ? { allowed: true } : { allowed: false, reason: v.reason, error: v.error }, nostore)
  }
  // --- Terminal viewer: read-only tmux pane capture for any bot, plus an opt-in
  // send-keys endpoint. Lists declared bots and ad-hoc `adhoc-*` sessions.
  if (url.pathname === '/api/terminal/sessions') {
    try {
      const known = await botRoster(running)
      const sdk = await sdkAgents(homeOf(o))
      const adhoc = (await listSessions()).filter(s => s.name.startsWith('adhoc-'))
      return Response.json(
        { bots: known.map(b => ({ name: b.name, running: b.running, ...(sdk.has(b.name) ? { sdk: true as const } : {}) })), adhoc },
        nostore,
      )
    } catch (err) {
      return failed(err)
    }
  }
  // Spawn a standalone session in a fresh tmux session, outside the watchdog and bot
  // lifecycle so harness restarts do not kill it. With no command it is a plain login
  // shell: an admin terminal on this computer. Any command (claude, codex…) can be named.
  if (url.pathname === '/api/terminal/spawn') {
    if (req.method !== 'POST') return Response.json({ error: 'POST only' }, { status: 405 })
    const v = await permission()
    if (!v.ok) return terminalRefusalResponse(v)
    try {
      const body = (await req.json().catch(() => ({}))) as { name?: string; cwd?: string; cmd?: string }
      const slug = String(body.name ?? '').replace(/[^a-zA-Z0-9_-]/g, '').slice(0, 32)
      const session = `adhoc-${slug || randomBytes(3).toString('hex')}`
      const cwd = String(body.cwd ?? '').trim() || homedir()
      const cmd = String(body.cmd ?? '').trim() || DEFAULT_ADHOC_CMD
      if (await o.hasSession(session)) return Response.json({ error: `session '${session}' already exists` }, { status: 409 })
      const ok = await newSession(session, { cwd, command: ['sh', '-c', cmd] })
      if (!ok) return Response.json({ error: `failed to start session (does cwd '${cwd}' exist? is tmux installed?)` }, { status: 500 })
      if (/^\s*claude\b/.test(cmd)) void autoAcceptTrust(session, cwd, cmd)
      return Response.json({ ok: true, session, cwd, cmd }, nostore)
    } catch (err) {
      return failed(err, 400)
    }
  }
  const termMatch = url.pathname.match(/^\/api\/terminal\/([^/]+)(?:\/(send|kill))?$/)
  if (termMatch) {
    const name = decodeURIComponent(termMatch[1]!)
    const action = termMatch[2] // 'send' | 'kill' | undefined
    if (action) {
      if (req.method !== 'POST') return Response.json({ error: 'POST only' }, { status: 405 })
      const v = await permission()
      if (!v.ok) return terminalRefusalResponse(v)
    }
    try {
      const target = await terminalTarget(name, o)
      if (!target) return Response.json({ error: `unknown agent or session '${name}'` }, { status: 404 })
      const { session, adhoc: isAdhoc, running } = target

      if (action === 'kill') {
        if (!isAdhoc) return Response.json({ error: 'only ad-hoc sessions (adhoc-*) can be killed here' }, { status: 403 })
        await killSession(session)
        return Response.json({ ok: true }, nostore)
      }
      if (action === 'send') {
        if (!running) return Response.json({ error: `'${name}' is not running (no tmux session '${session}')` }, { status: 409 })
        // Asleep: its pane is the watchdog's, not the agent's. Woken above; the keys wait for it.
        if (target.dir && sleepStateOf(target.dir) !== 'awake') return asleepRefusal(name)
        const body = (await req.json().catch(() => ({}))) as { text?: string; key?: unknown }
        // A bare key (Enter, Esc, an arrow...): only a name from the allow-list, never a raw string.
        if (body.key !== undefined) {
          if (!isTerminalKey(body.key)) return Response.json({ error: 'unknown key' }, { status: 400 })
          if (!(await sendTerminalKey(session, body.key))) return Response.json({ error: 'tmux refused the key' }, { status: 502 })
          return Response.json({ ok: true }, nostore)
        }
        const text = String(body.text ?? '')
        if (!text) return Response.json({ error: 'text required' }, { status: 400 })
        await sendKeysLiteral(session, text)
        await sendEnter(session)
        return Response.json({ ok: true }, nostore)
      }
      const text = running ? await capturePane(session, { scrollbackLines: 500 }) : null
      return Response.json(
        { bot: name, session, running, adhoc: isAdhoc, text: text ?? '', attach: { host: hostname().split('.')[0] || hostname(), command: attachCommand(session) } },
        nostore,
      )
    } catch (err) {
      return failed(err)
    }
  }
  return null
}

/** The agents whose program seeyourai runs itself (the Claude Agent SDK): they have a transcript, not a terminal. */
export async function sdkAgents(home: string): Promise<Set<string>> {
  return new Set(((await readDeclared(botsDirOf(home), { sort: true, unreadable: 'empty' }).catch(() => null)) ?? []).filter(d => harnessOf(d.env).harness.bin === null).map(d => d.name))
}

/** The tmux session a bot or ad-hoc name stands for, and whether it runs; null = neither. */
export async function terminalTarget(name: string, o: TerminalOpts): Promise<{ session: string; adhoc: boolean; running: boolean; dir?: string } | null> {
  const ref = await resolveBotRef(name, { ...knownBots(o), seeyouraiHome: homeOf(o) })
  const session = ref?.session ?? name // ad-hoc sessions aren't bots — address them directly
  const adhoc = !ref && session.startsWith('adhoc-')
  const running = await o.hasSession(session)
  // Asleep (idle-sleep.ts): opening its terminal, or typing into it, wakes it.
  if (ref && running && sleepStateOf(ref.dir) !== 'awake') requestWake(ref.dir, 'its terminal was opened')
  return !ref && !running ? null : { session, adhoc, running, ...(ref ? { dir: ref.dir } : {}) }
}

/**
 * A clone's tmux session, by its id (i-0123abcd), for the full terminal: only a clone on this computer that is running, and whose
 * session is there. A clone on a worker has its pane on that worker: null, as for an unknown id. The caller asks the same
 * terminal-access question as for an agent: typing into a clone is a shell on this computer like typing into its agent.
 */
export async function cloneTerminalTarget(id: string, instances: Pick<InstanceService, 'get'> | undefined, has: (session: string) => Promise<boolean> = hasSession): Promise<{ session: string; adhoc: false; running: boolean; dir?: string } | null> {
  const inst = instances ? await instances.get(id).catch(() => null) : null
  if (!inst || inst.remote) return null
  // Only the clone's own session: a stored record that names any other session (the agent's own, say) is refused.
  if (inst.session !== instanceSession(inst.agent, id)) return null
  return { session: inst.session, adhoc: false, running: inst.state === 'running' && (await has(inst.session)) }
}

/** A new ad-hoc session with no command: the user's own login shell. */
export const DEFAULT_ADHOC_CMD = 'exec "${SHELL:-/bin/sh}" -l'

// Answer claude's "trust this folder?" prompt in a freshly spawned session so a remote spawn
// needs no human: the watchdog's code (startup-prompts.ts), for that dialog only. Never throws.
async function autoAcceptTrust(session: string, cwd: string, cmd: string): Promise<void> {
  const log = async (line: string) => console.error(`terminal spawn '${session}': ${line}`)
  await autoAcceptStartupPrompts({ botDir: cwd, botCmd: cmd, tmuxSession: session }, log, tmuxStartupPane(session), { prompts: [], polls: 30 }).catch(() => {})
}

/** What a send to an agent that is asleep, or still waking, answers: woken, try again shortly. */
export function asleepRefusal(name: string): Response {
  const detail = `${name} was asleep and is waking up: try again in a few seconds`
  return Response.json({ ok: false, reason: 'waking', detail, error: detail }, { status: 409, headers: { 'cache-control': 'no-store', 'retry-after': '5' } })
}
