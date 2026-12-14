/**
 * Delivery for a bot whose Claude Code ignores channel notifications (docs/OLLAMA.md): the
 * message is typed into its tmux session, in the same <channel …> envelope, by
 * `seeyourai internal inject`. A command, not an import: this folder is also published as a
 * standalone plugin.
 */

/** `wait`: nothing is wrong, the bot is still on an earlier message. */
export type InjectResult = { ok: true } | { ok: false; reason: string; wait?: boolean }
/** Of the harness's src/commands/inject.ts. */
const EX_TEMPFAIL = 75
const EX_WAIT = 79

// C0 except \n, DEL, C1, zero-width/bidi controls, BOM.
// Claude Code attaches the file when a pasted line, or the part of it after " /", is
// the absolute path of an image (2.1.333). `[attached image: /x.jpg]` ends in `]`.
const PATH_PART = /(?<![^\s'"\\])\/[^\n]*?(?=\s\/|\n|$)/g
const isImage = (path: string) => /\.(png|jpe?g|gif|webp|bmp)$/i.test(path.replace(/\\/g, '').replace(/[\s'"]+$/, ''))
export const mapImagePaths = (text: string, fn: (path: string) => string) => text.replace(PATH_PART, p => (isImage(p) ? fn(p) : p))

const CONTROL = /[\x00-\x09\x0b-\x1f\x7f-\x9f\u200b\u200e\u200f\u202a-\u202e\u2060-\u2069\ufeff]/g

/**
 * Text someone else wrote, made safe to type at a prompt: no control character (an ESC would
 * end the bracketed paste), no `<` or `>` (it can't close the envelope or open another), no `@`
 * that starts a word (`@path` makes Claude Code read that file) and no path that would be
 * attached as an image.
 */
export function escapeInjected(text: string): string {
  const plain = text
    .replace(/\r\n?|[\u2028\u2029]/g, '\n')
    .replace(/\t/g, '    ')
    .replace(CONTROL, '')
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/(?<![A-Za-z0-9])@/g, '&#64;')
  return mapImagePaths(plain, p => `&#47;${p.slice(1)}`)
}

const attr = (v: string) => escapeInjected(v).replace(/"/g, '&quot;').replace(/\n/g, ' ')

/** Always starts with `<channel`, so it can't be read as a /command or a !shell line. */
export function channelEnvelope(content: string, meta: Record<string, string>, source: 'web' | 'telegram' | 'buzz' = 'web'): string {
  const attrs = Object.entries(meta).map(([k, v]) => ` ${k}="${attr(v)}"`)
  return `<channel source="${source}"${attrs.join('')}>\n${escapeInjected(content)}\n</channel>`
}

/** Never throws, and never falls back to a notification nobody would receive. */
export async function inject(text: string, env: Record<string, string | undefined> = process.env): Promise<InjectResult> {
  const { BOT_INJECT_CMD: cmd, BOT_TMUX_SESSION: session } = env
  if (!cmd || !session) return { ok: false, reason: 'BOT_INJECT_CMD and BOT_TMUX_SESSION are not set (was this agent launched by the harness?)' }
  try {
    const p = Bun.spawn([cmd, 'internal', 'inject', session], { stdin: new Blob([text]), stdout: 'ignore', stderr: 'pipe', env })
    const timer = setTimeout(() => p.kill(), 30_000)
    const [err, code] = await Promise.all([new Response(p.stderr).text(), p.exited])
    clearTimeout(timer)
    if (code === 0) return { ok: true }
    const why = err.trim().slice(0, 500)
    // Its own reasons are fit for the thread up to their first colon; a crash's text is not.
    if (why && (code === EX_WAIT || code === EX_TEMPFAIL)) return { ok: false, reason: why, ...(code === EX_WAIT ? { wait: true } : {}) }
    return { ok: false, reason: `the harness failed to type it: ${cmd} exited ${code}${why && ` (${why})`}` }
  } catch (e) {
    return { ok: false, reason: `the harness failed to type it: ${e instanceof Error ? e.message : String(e)}` }
  }
}
