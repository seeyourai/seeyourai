// The dashboard's /setup: sign in to Claude, get a model from Ollama, answer Claude
// Code's startup questions. Same gate as bot-admin-routes.ts (full access only),
// behind the same Host/Origin guard. What is done is read off the machine each time;
// nothing about the setup itself is stored. docs/SECURITY.md has what this allows.

import { hostname } from 'node:os'
import { declaredBots, botBusy, declaredBot } from '../agents/index.ts'
import { describeBrainFolder, withoutAgents } from '../brain-care/app.ts'
import { isMaintainerBot } from '../host/index.ts'
import { providerStateDir } from '../screen/session-notes.ts'
import { assertSessionOurs, type OurHome } from '../lib/system/session-owner.ts'
import { answerScreen, botScreen, type ScreenDeps, ScreenError } from '../session/control.ts'
import { type AuthStatus, ClaudeLogin, DEFAULT_MODEL, memoryNotes, OLLAMA_DOWNLOAD, type OllamaDeps, ollamaNow, OllamaPull, prepareModel } from '../ai-setup/app.ts'
import { holdInput } from '../screen/index.ts'
import { blocking, machineChecks, noOllama, type MachineCheck, type MachineDeps } from './machine-check.ts'
import { errorText } from './route-kit.ts'
import { requireFull, type RouteCtx } from '../access/index.ts'
import { hiddenFrom } from '../host/index.ts'
import { no, nostore } from '../lib/core/refusal.ts'

export interface SetupDeps {
  login?: ClaudeLogin
  pull?: OllamaPull
  ollama?: OllamaDeps
  screen?: ScreenDeps
  /** Whose session it is. */
  owner?: Partial<OurHome>
  machine?: Partial<MachineDeps>
}

export interface SetupOpts {
  seeyouraiHome: string
  port: number
  hasSession: (session: string) => Promise<boolean>
  deps?: SetupDeps
  /** A page saw that Claude is signed in here (host/make.ts stewardOnSignIn). */
  onSignedIn?: () => void
}

// One sign-in and one download for this machine, whoever asks.
let theLogin: ClaudeLogin | undefined
let thePull: OllamaPull | undefined

const ok = (body: object) => Response.json(body, nostore)

// The page asks every second or two; these run programs.
interface Slow { home: string; at: number; needs: Promise<MachineCheck[]>; auth: Promise<AuthStatus>; after: string }
let slow: Slow | undefined
const SLOW_MS = 10_000

const PATH_RE = /^\/api\/setup(?:\/(ollama|login|login\/code|login\/cancel|login\/clear|pull|pull\/cancel|pull\/clear|model)|\/screen\/([A-Za-z0-9._-]+))?$/
const BODY_MAX = 16_384

export async function setupRoutes(req: Request, url: URL, ctx: RouteCtx, o: SetupOpts): Promise<Response | null> {
  const m = PATH_RE.exec(url.pathname)
  if (!m) return null
  const refused = requireFull(ctx.access)
  if (refused) return refused
  const what = m[1] ?? (m[2] !== undefined ? 'screen' : '')
  const d = o.deps ?? {}
  const login = d.login ?? (theLogin ??= new ClaudeLogin())
  const pull = d.pull ?? (thePull ??= new OllamaPull(d.ollama))
  const read = what === '' || what === 'ollama'
  if (what === 'screen' ? !['GET', 'POST'].includes(req.method) : req.method !== (read ? 'GET' : 'POST')) return no(`${what === 'screen' ? 'GET or POST' : read ? 'GET' : 'POST'} only`, 405)

  let body: Record<string, unknown> = {}
  if (req.method === 'POST') {
    if (Number(req.headers.get('content-length') ?? '0') > BODY_MAX) return no('too long', 413)
    const v: unknown = await req.json().catch(() => null)
    if (!v || typeof v !== 'object' || Array.isArray(v)) return no('that is not a request', 400)
    body = v as Record<string, unknown>
  }

  try {
    switch (what) {
      case '': {
        let view = login.state()
        if (!slow || slow.home !== o.seeyouraiHome || Date.now() - slow.at > SLOW_MS || slow.after !== view.state) {
          slow = {
            home: o.seeyouraiHome, at: Date.now(), after: view.state,
            needs: machineChecks({ seeyouraiHome: o.seeyouraiHome, port: o.port, ...noOllama, ...d.machine }).then(blocking),
            auth: login.status(),
          }
        }
        const [needs, auth, all] = await Promise.all([slow.needs, slow.auth, declaredBots(o.seeyouraiHome, o.hasSession)])
        // The steps are about the owner's own agents, not the Steward, which the sign-in may just have made.
        const bots = all.filter(b => !isMaintainerBot(o.seeyouraiHome, b.name))
        if (auth.loggedIn === true) {
          login.signedIn()
          view = login.state()
          o.onSignedIn?.()
        }
        const note = login.keychainNote()
        const hidden = hiddenFrom(ctx, o.seeyouraiHome)
        return ok({ host: hostname().split('.')[0], bots: bots.filter(b => !hidden(b.name)), needs, claude: { ...auth, ...(note ? { note } : {}) }, login: view, pull: pull.state(), brain: withoutAgents(describeBrainFolder(o.seeyouraiHome), hidden) })
      }
      case 'ollama': {
        const bots = await declaredBots(o.seeyouraiHome, o.hasSession)
        const [now, memory] = await Promise.all([ollamaNow(d.ollama), memoryNotes(bots.filter(b => b.running).length, d.ollama)])
        return ok({ ...now, memory, download: OLLAMA_DOWNLOAD, suggested: DEFAULT_MODEL })
      }
      case 'login': {
        const r = await login.start()
        return r.refused ? no(r.refused, 409) : ok({ login: login.state() })
      }
      case 'login/code': {
        const r = login.code(body.code)
        return r.error ? no(r.error, r.status ?? 400) : ok({ login: login.state() })
      }
      case 'login/cancel':
        login.cancel()
        return ok({ login: login.state() })
      case 'login/clear':
        login.clear()
        return ok({ login: login.state() })
      case 'pull': {
        const r = await pull.start(body.model as string)
        return r.refused ? no(r.refused, r.status ?? 400) : ok({ pull: pull.state() })
      }
      case 'pull/cancel':
        pull.cancel()
        return ok({ pull: pull.state() })
      case 'pull/clear':
        pull.clear()
        return ok({ pull: pull.state() })
      case 'model':
        return ok(await prepareModel(body.model as string, d.ollama).catch(e => { throw new ScreenError(errorText(e)) }))
      default: {
        const bot = await declaredBot(o.seeyouraiHome, m[2]!)
        if (!bot) return no(`unknown agent: ${m[2]} (unknown bot)`, 404)
        const deps: ScreenDeps = { ...d.screen, grantDir: providerStateDir(o.seeyouraiHome, bot.name), ready: { hasSession: o.hasSession, ...d.screen?.ready } }
        if (req.method === 'POST') {
          // Stopped or restarted under the keys, or the session of another home's bot: not ours to press in.
          const busy = await botBusy(o.seeyouraiHome, bot.name)
          if (busy) return no(busy, 409)
          const others = await assertSessionOurs(bot.session, bot.name, { seeyouraiHome: o.seeyouraiHome, ...d.owner }).then(() => null, e => errorText(e))
          if (others) return no(others, 409)
          // The lock everything that types into a bot takes, its watchdog's answers included.
          await answerScreen(bot, body.id, body.choice, { ...deps, hold: fn => holdInput(o.seeyouraiHome, bot.name, fn, 2000) })
          return ok({ ok: true })
        }
        return ok({ screen: await botScreen(bot, deps) })
      }
    }
  } catch (e) {
    return no(errorText(e), e instanceof ScreenError ? 409 : 500)
  }
}
