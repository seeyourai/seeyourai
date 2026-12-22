// The worker's end of its Steward's chat with the primary's owner (steward-wire.ts): a loop beside the ones for jobs and commands,
// on the same pinned, signed calls. It only carries: what may be said, and to whom, is decided by the port (host/owner-link.ts).
//
// Nothing that goes wrong here ends the worker: only the primary's own "revoked" does, as on the other loops.

import type { StewardAnswer, StewardLink, StewardPort } from '../host/view.ts'
import { ASK_ID_RE, lookSig, parseAsk, parseLook, primaryNameOf } from './steward-wire.ts'
import type { Fetch } from './worker-types.ts'
import type { refusals } from './worker-primary.ts'

/** How often the thread is looked at for something new (a stat; it is read only when it changed). */
export const LOOK_EVERY_MS = 1_000
/** And read anyway this often: the session may have stopped, or a prompt come up, without a line in the thread. */
export const LOOK_AGAIN_MS = 15_000
/** An older primary does not have these routes: asked again this often, for after its update. */
export const OLD_PRIMARY_MS = 60_000

export interface StewardLoopDeps {
  port: StewardPort
  /** Wait between looks (tests: at once). */
  tick?: (ms: number) => Promise<void>
}

export async function stewardLoop(d: StewardLoopDeps & {
  f: Fetch
  url: string
  nodeId: string
  signal: AbortSignal
  /** Is the primary still the enrolled machine? False: the worker is stopping. */
  stillPrimary: () => Promise<boolean>
  refusals: ReturnType<typeof refusals>
  revoked: () => void
  wait: (ms: number) => Promise<void>
  waitS: number
  deadline: () => AbortSignal
  now: () => number
  log: (line: string) => void
}): Promise<void> {
  const { f, port, signal } = d
  const base = `${d.url}/api/worker/steward`
  const post = async (path: string, body: unknown): Promise<boolean> => {
    if (!await d.stillPrimary()) return false
    const res = await f(`${base}/${path}`, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify(body), signal: AbortSignal.any([signal, AbortSignal.timeout(20_000)]) })
    return res.ok
  }
  const say = (what: string, e: unknown) => { if (!signal.aborted) d.log(`steward: ${what}: ${e instanceof Error ? e.message : String(e)}`) }

  let link: StewardLink | null = null
  let have = ''
  let lookNow = false

  const answer = async (id: string, l: StewardLink, raw: unknown): Promise<void> => {
    if (signal.aborted) return
    const what = parseAsk(raw)
    const out: StewardAnswer = 'error' in what ? { ok: false, error: what.error, status: 400 }
      : await port.ask(l, what).catch(e => ({ ok: false as const, error: e instanceof Error ? e.message : String(e), status: 500 }))
    // The answer is sent again when the call fails; what was asked is never done twice.
    for (let i = 0; i < 3 && !signal.aborted; i++) {
      try { await post(`asks/${id}`, out); break } catch (e) { say('could not send an answer', e); await d.wait(1_000) }
    }
    lookNow = true
  }

  const tick = d.tick ?? ((ms: number) => new Promise<void>(r => { const t = setTimeout(done, ms); function done() { clearTimeout(t); signal.removeEventListener('abort', done); r() } signal.addEventListener('abort', done, { once: true }) }))
  const looks = async (): Promise<void> => {
    let stamp = ''
    let at = -Infinity
    while (!signal.aborted) {
      const l = link
      // Not marked trusted there: nothing of this computer's Steward goes up.
      if (l?.trusted) {
        try {
          const s = await port.stamp(l)
          if (lookNow || s !== stamp || d.now() - at >= LOOK_AGAIN_MS) {
            lookNow = false; stamp = s; at = d.now()
            // Its own times as they are: the primary holds them to its clock. Held to a moving "now" here, one ahead of it would make every look a new one.
            const look = parseLook(await port.look(l), Infinity)
            const sig = lookSig(look)
            if (sig !== have) { if (await post('look', { ...look, sig })) have = sig; else stamp = '' }
          }
        } catch (e) { say('could not send the chat', e); stamp = ''; await tick(LOOK_AGAIN_MS) }
      }
      await tick(LOOK_EVERY_MS)
    }
  }

  /** One at a time and in order, beside the asking: making a first Steward takes a while, and the primary must keep hearing from here. */
  let asks: Promise<void> = Promise.resolve()
  const next = async (): Promise<void> => {
    while (!signal.aborted) {
      if (!await d.stillPrimary()) return
      let res: Response
      const deadline = d.deadline()
      try {
        res = await f(`${base}/next?wait=${d.waitS}`, { signal: AbortSignal.any([signal, deadline]) })
      } catch {
        if (signal.aborted) return
        await d.wait(deadline.aborted ? 1_000 : 15_000)
        continue
      }
      if (!await d.stillPrimary()) return
      if (res.status === 401) {
        if (await d.refusals.revoked(res)) { d.revoked(); return }
        await d.wait(d.refusals.nextWait())
        continue
      }
      d.refusals.ok()
      const b = res.ok ? await res.json().catch(() => null) as { primary?: unknown; trusted?: unknown; have?: unknown; ask?: unknown } | null : null
      if (!b) { await d.wait(res.status === 404 ? OLD_PRIMARY_MS : 15_000); continue }
      const l: StewardLink = { nodeId: d.nodeId, primary: primaryNameOf(b.primary), trusted: b.trusted === true }
      link = l
      have = typeof b.have === 'string' ? b.have : ''
      const id = (b.ask as { id?: unknown } | null | undefined)?.id
      if (typeof id === 'string' && ASK_ID_RE.test(id)) asks = asks.then(() => answer(id, l, b.ask)).catch(e => say('a message failed', e))
      if (d.waitS === 0) await d.wait(50)
    }
  }
  await Promise.all([next(), looks()])
}
