// The real dashboard, on loopback only. What it meets below it is the demo's: the
// host's name and address, Ollama, and for the speech shot Homebrew and the download.
import { plugin } from 'bun'
import { createHash } from 'node:crypto'
import { join } from 'node:path'
import { FakeOllama } from '../../../tests/fixtures/fake-ollama.ts'
import { hasSession } from '../../../src/lib/system/tmux.ts'
import type { SpeechDeps } from '../../../src/lib/voice/speech-setup.ts'
import { COPY, HOME, HOST, IP, mode, PORT, ROOT } from './env.ts'

// Bun has no way to change what node:os says; these three put the host's name on a page.
plugin({
  name: 'demo-host',
  setup(b) {
    b.onLoad({ filter: /\/src\/commands\/(setup|speech|bot-admin)-routes\.ts$/ }, async a => ({
      contents: (await Bun.file(a.path).text()).replaceAll('hostname()', `'${HOST}'`).replaceAll('userInfo().username', "'demo'"), loader: 'ts',
    }))
  },
})

const realFetch = globalThis.fetch
// Only a machine without bots has one: the demo's bots run on Claude.
const ollama = mode() === 'fresh' ? new FakeOllama() : null
if (ollama) ollama.pull = { lines: FakeOllama.good(1, 60), pauseMs: 100 }
globalThis.fetch = ((u: string | URL | Request, o?: RequestInit) => {
  const s = typeof u === 'string' ? u : u instanceof URL ? u.href : null
  if (s === null) return realFetch(u, o)
  if (s.startsWith('http://127.0.0.1:11434')) return ollama ? realFetch(s.replace('http://127.0.0.1:11434', ollama.url), o) : Promise.reject(new Error('connection refused'))
  return realFetch(s.replace(`http://${IP}:${PORT}`, `http://127.0.0.1:${PORT}`), o)
}) as typeof fetch

const { startDaemon } = await import('../../../src/commands/daemon.ts')
const { createVoiceService, voiceConfigFromEnv } = await import('../../../src/lib/voice/voice.ts')
const { SPEECH_MODEL } = await import('../../../src/lib/voice/speech-setup.ts')

/** The model's real name and size, with nothing in it, over about seven seconds. */
function speechStandIns(): SpeechDeps {
  const dirs = [join(ROOT, 'homebrew/bin')], env = { ...process.env, PATH: `${dirs[0]}:/usr/bin:/bin` }
  const size = SPEECH_MODEL.bytes, chunk = 4 << 20, n = Math.ceil(size / chunk)
  const part = (i: number) => {
    const b = new Uint8Array(Math.min(chunk, size - i * chunk))
    if (i === 0) b.set(Buffer.from('lmgg'))
    return b
  }
  const h = createHash('sha256')
  for (let i = 0; i < n; i++) h.update(part(i))
  let i = 0
  return {
    home: ROOT, dirs, env, model: { ...SPEECH_MODEL, sha256: h.digest('hex') },
    fetch: async () => new Response(new ReadableStream({ async pull(c) { if (i === n) return c.close(); await Bun.sleep(55); c.enqueue(part(i++)) } })),
  }
}
const speech = mode() === 'speech' ? speechStandIns() : undefined
await startDaemon({
  port: PORT, hostname: '127.0.0.1', botsDir: `${HOME}/bots`, seeyouraiHome: HOME, hasSession, version: 'demo', harnessDir: COPY, appApiPort: null, peerPort: PORT,
  ...(speech ? { speech, voice: createVoiceService(voiceConfigFromEnv(speech.env, { home: ROOT, dirs: speech.dirs })) } : {}),
  // Plenty of both, whatever this machine has.
  setup: { ollama: { freeDisk: async () => 200e9, freeMemory: async () => 70 } },
})
