// Requests the daemon deliberately holds open without sending a byte.
//
// Bun closes a connection that has neither sent nor received data for `idleTimeout`
// seconds (default 10, maximum 255, 0 = never), and a handler that is still waiting
// counts as idle. So a long-poll that waits 60 s for a bot's answer is cut at 10 s
// unless that one request asks for longer with `server.timeout(req, seconds)`. The
// global default stays short: a slow or dead client should still be dropped.
//
// One table, one function: a route that holds a request adds a line here.

/** Longest a single chat request may be held. A client asking for more gets this. */
export const MAX_WAIT_MS = 60_000

/** Bun's ceiling for a per-request timeout, in seconds. */
export const BUN_MAX_IDLE_S = 255
/** Beyond the hold itself: time to read the thread, answer, and (remote bots) the peer's own 10 s fetch. */
export const HOLD_MARGIN_S = 15
/** ffmpeg (20 s) + whisper (up to 220 s for a 15 minute clip, voice.ts whisperTimeoutMs): Bun's own ceiling. */
/** Speaking a reply: piper or kokoro, not a long clip. */
const SPEAK_HOLD_S = 130
export const SPEECH_HOLD_S = BUN_MAX_IDLE_S
/** A write to a bot on another computer waits for that computer, up to 60 s. */
const REMOTE_WRITE_HOLD_S = 70
/**
 * A call to the job store (`job list`, a job's status, a worker's events, commits and end report) is answered inside its
 * one-at-a-time chain (workers/job-files.ts): behind a sweep or a big upload on a busy computer it can take more
 * than 10 s before a byte goes out, and a call cut then is lost (`job list` saw ECONNRESET; a worker's finished work
 * was refused). It is given a minute.
 */
export const JOB_STORE_HOLD_S = 60
/** `seeyourai learn --said`: one model call (90 s at most, claude-oneshot.ts), and maybe one before it for the same agent. */
const LEARN_HOLD_S = 200
/** The first usage read after a start goes through every transcript, 8 to 20 s with a long history; later ones take under a second. */
export const USAGE_HOLD_S = 60
const jobStorePath = (p: string) => /^\/api\/(jobs|worker\/jobs)(\/|$)/.test(p)

/** Seconds this request may sit without a byte moving, or null for the server default. */
export function holdSeconds(method: string, url: URL): number | null {
  const m = method.toUpperCase()
  const p = url.pathname
  const cap = (s: number) => Math.min(BUN_MAX_IDLE_S, Math.ceil(s))

  // GET /api/chat/<bot>/threads/<tid>?after=<id>&waitMs=<n> waits for the bot's answer.
  const chat = p.match(/^\/api\/chat\/([^/]+)(?:\/(.*))?$/)
  if (chat) {
    let bot = chat[1]!
    try { bot = decodeURIComponent(bot) } catch { /* the route answers 400 */ }
    const wait = Number(url.searchParams.get('waitMs')) || 0
    if (m === 'GET' && url.searchParams.get('after') && wait > 0) return cap(Math.min(MAX_WAIT_MS, wait) / 1000 + HOLD_MARGIN_S)
    if (m !== 'GET' && bot.includes('@')) return REMOTE_WRITE_HOLD_S
    return null
  }
  if (m === 'POST' && p === '/api/brain-changes/learn') return LEARN_HOLD_S
  if (m === 'GET' && (p === '/api/usage' || p === '/api/usage/window' || p === '/api/board/usage')) return USAGE_HOLD_S
  // A cold AI inventory can wait for a local CLI or another computer.
  if (m === 'GET' && p === '/api/ai-setup') return cap(30 + HOLD_MARGIN_S)
  // A worker waiting for work, and `job run` waiting for a job's events (workers/job-routes.ts, at most 25 s).
  if (m === 'POST' && /^\/api\/workers\/[^/]+\/info$/.test(p) && url.searchParams.get('cached') !== '1') return cap(25 + HOLD_MARGIN_S)
  if ((m === 'GET' && (p === '/api/worker/next' || p === '/api/worker/commands/next' || p === '/api/worker/steward/next' ||
      /^\/api\/(jobs\/[^/]+\/events|workers\/[^/]+\/commands\/[^/]+)$/.test(p))) ||
      (m === 'POST' && /^\/api\/workers\/[^/]+\/(update|restart|agent)$/.test(p))) {
    const wait = Math.min(25, Math.max(0, Number(url.searchParams.get('wait')) || 0))
    return wait > 0 ? cap(wait + HOLD_MARGIN_S) : jobStorePath(p) ? JOB_STORE_HOLD_S : null
  }
  // A job's tool call (`ask` waits up to 25 s for an answer) and a live instance's inbox wait: held with no byte
  // moving, so Bun's 10 s default cut them (the job saw ECONNRESET on every ask that was not answered at once).
  if (m === 'POST' && /^\/api\/worker\/jobs\/[^/]+\/tool$/.test(p)) return cap(25 + HOLD_MARGIN_S)
  if (m === 'GET' && /^\/api\/worker\/jobs\/[^/]+\/inbox$/.test(p)) {
    const wait = Math.min(25, Math.max(0, Number(url.searchParams.get('wait')) || 0))
    return wait > 0 ? cap(wait + HOLD_MARGIN_S) : JOB_STORE_HOLD_S
  }
  // Opening a terminal on a worker waits for the worker's answer (workers/terminal-door.ts).
  if (m === 'POST' && /^\/api\/workers\/[^/]+\/terminal$/.test(p)) return cap(30 + HOLD_MARGIN_S)
  // So does a step of a Claude sign-in there (workers/claude-sign-in-door.ts).
  if (m === 'POST' && /^\/api\/workers\/[^/]+\/claude-login$/.test(p)) return cap(45 + HOLD_MARGIN_S)
  // Local speech: whisper and the text-to-speech engines run for tens of seconds.
  if (m === 'POST' && (p === '/api/voice/transcribe' || p === '/api/voice/speak')) return p === '/api/voice/speak' ? SPEAK_HOLD_S : SPEECH_HOLD_S
  if (jobStorePath(p)) return JOB_STORE_HOLD_S
  return null
}

/** Apply `holdSeconds` to a request (`server` is the Bun server that received it); returns what it set. */
export function extendHold(server: { timeout?(req: Request, seconds: number): void }, req: Request, url: URL): number | null {
  const s = holdSeconds(req.method, url)
  if (s !== null) server.timeout?.(req, s)
  return s
}
