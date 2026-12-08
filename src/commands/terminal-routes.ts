// The terminal viewer: each bot's tmux pane read back, text typed into a running
// one, and standalone Claude Code sessions started and ended from the dashboard.

import { randomBytes } from 'node:crypto'
import { homedir, hostname } from 'node:os'
import { botRoster, resolveBotRef, type RosterOpts } from '../lib/bot/bot-roster.ts'
import { isTerminalKey } from '../lib/system/terminal-keys.ts'
import { attachCommand } from '../lib/system/tmux-attach.ts'
import { capturePane, killSession, listSessions, newSession, sendEnter, sendKeysLiteral, sendTerminalKey } from '../lib/system/tmux.ts'
import { failed, homeOf, knownBots, nostore, type RouteCtx } from './route-kit.ts'
import { autoAcceptStartupPrompts, tmuxStartupPane } from './startup-prompts.ts'

export interface TerminalOpts {
  botsDir?: string
  seeyouraiHome?: string
  hasSession: RosterOpts['hasSession']
}

export async function terminalRoutes(req: Request, url: URL, _ctx: RouteCtx, o: TerminalOpts): Promise<Response | null> {
  const bots = knownBots(o)
  const running = { ...bots, hasSession: o.hasSession }
  // --- Terminal viewer: read-only tmux pane capture for any bot, plus an opt-in
  // send-keys endpoint. Lists declared bots and ad-hoc `adhoc-*` sessions.
  if (url.pathname === '/api/terminal/sessions') {
    try {
      const known = await botRoster(running)
      const adhoc = (await listSessions()).filter(s => s.name.startsWith('adhoc-'))
      return Response.json(
        { bots: known.map(b => ({ name: b.name, running: b.running })), adhoc },
        nostore,
      )
    } catch (err) {
      return failed(err)
    }
  }
  // Spawn a standalone Claude Code session in a fresh tmux session, outside the
  // watchdog and bot lifecycle so harness restarts do not kill it.
  if (url.pathname === '/api/terminal/spawn') {
    if (req.method !== 'POST') return Response.json({ error: 'POST only' }, { status: 405 })
    try {
      const body = (await req.json().catch(() => ({}))) as { name?: string; cwd?: string; cmd?: string }
      const slug = String(body.name ?? '').replace(/[^a-zA-Z0-9_-]/g, '').slice(0, 32)
      const session = `adhoc-${slug || randomBytes(3).toString('hex')}`
      const cwd = String(body.cwd ?? '').trim() || homedir()
      const cmd = String(body.cmd ?? '').trim() || 'claude --permission-mode auto'
      if (await o.hasSession(session)) return Response.json({ error: `session '${session}' already exists` }, { status: 409 })
      const ok = await newSession(session, { cwd, command: ['sh', '-c', cmd] })
      if (!ok) return Response.json({ error: `failed to start session (does cwd '${cwd}' exist? is tmux installed?)` }, { status: 500 })
      void autoAcceptTrust(session, cwd, cmd)
      return Response.json({ ok: true, session, cwd, cmd }, nostore)
    } catch (err) {
      return failed(err, 400)
    }
  }
  const termMatch = url.pathname.match(/^\/api\/terminal\/([^/]+)(?:\/(send|kill))?$/)
  if (termMatch) {
    const name = decodeURIComponent(termMatch[1]!)
    const action = termMatch[2] // 'send' | 'kill' | undefined
    try {
      const ref = await resolveBotRef(name, { ...bots, seeyouraiHome: homeOf(o) })
      const session = ref?.session ?? name // ad-hoc sessions aren't bots — address them directly
      const isAdhoc = !ref && session.startsWith('adhoc-')
      const running = await o.hasSession(session)
      if (!ref && !running) return Response.json({ error: `unknown bot or session '${name}'` }, { status: 404 })

      if (action === 'kill') {
        if (req.method !== 'POST') return Response.json({ error: 'POST only' }, { status: 405 })
        if (!isAdhoc) return Response.json({ error: 'only ad-hoc sessions (adhoc-*) can be killed here' }, { status: 403 })
        await killSession(session)
        return Response.json({ ok: true }, nostore)
      }
      if (action === 'send') {
        if (req.method !== 'POST') return Response.json({ error: 'POST only' }, { status: 405 })
        if (!running) return Response.json({ error: `'${name}' is not running (no tmux session '${session}')` }, { status: 409 })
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

// Answer claude's "trust this folder?" prompt in a freshly spawned session so a remote spawn
// needs no human: the watchdog's code (startup-prompts.ts), for that dialog only. Never throws.
async function autoAcceptTrust(session: string, cwd: string, cmd: string): Promise<void> {
  const log = async (line: string) => console.error(`terminal spawn '${session}': ${line}`)
  await autoAcceptStartupPrompts({ botDir: cwd, botCmd: cmd, tmuxSession: session }, log, tmuxStartupPane(session), { prompts: [], polls: 30 }).catch(() => {})
}
