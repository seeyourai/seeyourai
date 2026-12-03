// The dashboard's API client (src/ui/api.ts): every call reads an answer the same way. A 401
// that names a login page sends the browser there, whichever call got it; any other failure is
// an ApiError with the server's own words, or `HTTP <status>`.
import { afterEach, describe, expect, test } from 'bun:test'

type Api = {
  api: {
    fleet(): Promise<unknown>
    chatAttach(bot: string, thread: string, files: File[], caption?: string): Promise<unknown>
    speak(text: string): Promise<{ clip: Blob; engine: string | null; fellBack: boolean }>
    transcribe(audio: Blob, bot: string): Promise<unknown>
    restartBot(bot: string): Promise<unknown>
    mail(): Promise<unknown>
  }
  ApiError: new (message: string, status: number) => Error & { status: number }
}
const { api, ApiError } = (await import(`../src/ui/${'api.ts'}`)) as Api

const g = globalThis as unknown as { fetch: typeof fetch; location?: unknown }
const realFetch = g.fetch
afterEach(() => {
  g.fetch = realFetch
  delete g.location
})

/** Answer every fetch with `res`; returns where the page was sent, if anywhere. */
function serve(res: () => Response): { went: string[]; asked: { url: string; init?: RequestInit }[] } {
  const went: string[] = []
  const asked: { url: string; init?: RequestInit }[] = []
  g.fetch = (async (url: string, init?: RequestInit) => {
    asked.push({ url: String(url), init })
    return res()
  }) as unknown as typeof fetch
  g.location = { pathname: '/talk', search: '?bot=b', assign: (to: string) => went.push(to) }
  return { went, asked }
}

const signedOut = () => Response.json({ error: 'sign in', login: '/login' }, { status: 401 })
const calls: [string, () => Promise<unknown>][] = [
  ['fleet', () => api.fleet()],
  ['chatAttach', () => api.chatAttach('b', 'voice', [new File(['x'], 'a.txt')])],
  ['speak', () => api.speak('hello')],
  ['transcribe', () => api.transcribe(new Blob(['x'], { type: 'audio/webm' }), 'b')],
  ['restartBot', () => api.restartBot('b')],
  ['mail', () => api.mail()],
]

describe('a 401 that names a login page', () => {
  for (const [name, call] of calls) {
    test(`${name} goes to sign-in, and comes back to this page`, async () => {
      const { went } = serve(signedOut)
      const err = await call().catch(e => e)
      expect(err).toBeInstanceOf(ApiError)
      expect(went).toEqual([`/login?next=${encodeURIComponent('/talk?bot=b')}`])
    })
  }
})

describe('other failures', () => {
  test("a 401 with no login page is the server's words, and stays here", async () => {
    const { went } = serve(() => Response.json({ error: 'nope' }, { status: 401 }))
    const err = (await api.speak('hi').catch(e => e)) as Error & { status: number }
    expect(err.message).toBe('nope')
    expect(err.status).toBe(401)
    expect(went).toEqual([])
  })

  test('a body that is not JSON is HTTP <status>', async () => {
    serve(() => new Response('<html>', { status: 502 }))
    for (const [, call] of calls) expect(((await call().catch(e => e)) as Error).message).toBe('HTTP 502')
  })

  test('a 200 that carries an error is an error', async () => {
    serve(() => Response.json({ error: 'busy' }))
    expect(((await api.chatAttach('b', 'voice', [new File(['x'], 'a.txt')]).catch(e => e)) as Error).message).toBe('busy')
  })

  test('speak answers with the clip and what made it', async () => {
    const { asked } = serve(() => new Response(new Blob(['RIFF']), { headers: { 'x-voice-engine': 'piper', 'x-voice-fallback': '1' } }))
    const r = await api.speak('hi')
    expect(await r.clip.text()).toBe('RIFF')
    expect(r).toMatchObject({ engine: 'piper', fellBack: true })
    expect(asked[0]!.init).toMatchObject({ method: 'POST', cache: 'no-store' })
    expect(JSON.parse(String(asked[0]!.init!.body))).toEqual({ text: 'hi' })
  })
})
