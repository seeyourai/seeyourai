// AN APP'S THREAD for the talk SDK (sdk.ts). The app talk API (docs/app-talk-api.md) says
// `role` user/bot; the talk SDK says `direction` in/out. A browser may not call that API, so an
// app's own server proxies it and the HTTP here is the app's: these only translate and follow.
//
//   const { sdk, host } = createPageSDK({ ...browserDeps({ transport: appTransport(mine), render }),
//                                         profile: 'app', bot: 'alphabot', spokenSuffix: '' })
//   const unfollow = followThread((after, signal) => myServer.lines(after, signal), host.setLines)

import type { ChatLine } from './conversation.ts'
import type { TranscribeOptions, Transcript } from './live-chat.ts'
import { SdkRefused } from './profiles.ts'
import type { Transport } from './sdk.ts'

/** A line as the app talk API returns it (`GET /bots/<bot>/messages`). */
export interface AppLine { id: string; role: 'user' | 'bot'; text: string; ts?: string; speech?: string }

export const fromAppLine = (l: AppLine): ChatLine => ({ id: String(l.id), direction: l.role === 'bot' ? 'out' : 'in', text: String(l.text ?? ''), ts: l.ts ?? '' })

/** What an app's page does over its own server. The bot is the server's choice, so none is passed. */
export interface AppCalls {
  transcribe(audio: Blob, o: TranscribeOptions): Promise<Transcript>
  /** Put a line on the bot's thread; the line's id comes back. */
  send(text: string): Promise<{ id: string }>
}

/** A talk-SDK Transport over an app's own server. Pictures and reactions are not part of it. */
export function appTransport(calls: AppCalls): Transport {
  const no = () => Promise.reject(new SdkRefused('not available in this app'))
  return {
    transcribe: (audio, _bot, o) => calls.transcribe(audio, o ?? {}),
    chatSend: (_bot, _thread, text) => calls.send(text),
    chatAttach: no,
    chatImage: no,
    chatReact: no,
  }
}

export interface FollowOptions {
  /** After a failure, and between looks at an empty thread (2000). */
  retryMs?: number
  /** A look that came back empty faster than this waits out the rest (1000): `get` need not long-poll. */
  minPollMs?: number
  /** How many lines are kept and handed on (200). */
  keep?: number
  now?: () => number
  setTimeout?: (fn: () => void, ms: number) => unknown
  clearTimeout?: (t: unknown) => void
}

/**
 * Follow the thread: `get(null)` the recent lines, then `get(<last id>)` again and again (a long
 * poll, ideally: the API holds `?after=<id>&waitMs=25000` until the bot says something). Every
 * change hands the WHOLE thread so far to `onLines` (pass host.setLines). A failure is retried
 * after `retryMs` from the recent lines again, so an `after` the host forgot resyncs by itself.
 * Returns the function that stops it.
 */
export function followThread(
  get: (after: string | null, signal: AbortSignal) => Promise<readonly AppLine[]>,
  onLines: (lines: ChatLine[]) => void,
  o: FollowOptions = {},
): () => void {
  const retryMs = o.retryMs ?? 2000
  const minPollMs = o.minPollMs ?? 1000
  const keep = o.keep ?? 200
  const now = o.now ?? Date.now
  const setT = o.setTimeout ?? ((fn: () => void, ms: number) => setTimeout(fn, ms))
  const clearT = o.clearTimeout ?? ((t: unknown) => clearTimeout(t as ReturnType<typeof setTimeout>))
  const ac = new AbortController()
  const sleep = (ms: number) => new Promise<void>(res => {
    if (ms <= 0 || ac.signal.aborted) return res()
    const stop = () => { clearT(t); res() }
    const t = setT(() => { ac.signal.removeEventListener('abort', stop); res() }, ms)
    ac.signal.addEventListener('abort', stop, { once: true })
  })
  let lines: ChatLine[] = []
  void (async () => {
    let after: string | null = null
    while (!ac.signal.aborted) {
      const at = now()
      let got: readonly AppLine[]
      try { got = await get(after, ac.signal) } catch {
        if (ac.signal.aborted) return
        after = null
        await sleep(retryMs)
        continue
      }
      if (ac.signal.aborted) return
      const known = new Set(lines.map(l => l.id))
      const fresh = got.map(fromAppLine).filter(l => after === null || !known.has(l.id))
      if (after === null || fresh.length) {
        lines = (after === null ? fresh : [...lines, ...fresh]).slice(-keep)
        try { onLines([...lines]) } catch { /* the page's bug is not ours */ }
      }
      after = lines.at(-1)?.id ?? null
      if (after === null) await sleep(retryMs)
      else if (!fresh.length) await sleep(minPollMs - (now() - at))
    }
  })()
  return () => ac.abort()
}
