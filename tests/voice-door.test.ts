// Voice's front door (src/voice/index.ts): what it promises. Every test runs twice, against the real service with its programs stubbed
// and against the fake that other tests use, so the two cannot drift apart.

import { afterEach, describe, expect, test } from 'bun:test'
import { rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { createVoiceService, MAX_AUDIO_BYTES, VoiceError, type VoiceConfig, type VoiceService } from '../src/voice/index.ts'
import { fakeVoice } from '../src/voice/fake.ts'
import { mkdtemp } from './tmp'

const CFG: VoiceConfig = {
  ffmpeg: '/bin/ffmpeg', whisper: '/bin/whisper-cli', model: '/models/ggml-small.en.bin', threads: 4, promptOverride: null,
  piper: '/bin/piper', piperVoices: '/voices', piperVoice: 'en_US-lessac-medium',
}
const ok = (stdout = '', stderr = '') => ({ code: 0, stdout, stderr, timedOut: false })
const clip = (n = 4096) => new Uint8Array(n).fill(7)

const dirs: string[] = []
afterEach(async () => { for (const d of dirs.splice(0)) await rm(d, { recursive: true, force: true }) })

/** The real service, its programs answering like the real ones: whisper says the next of `hears`. */
async function real(o: { hears?: string[]; ready?: boolean } = {}): Promise<VoiceService> {
  const tmpRoot = await mkdtemp(join(tmpdir(), 'voice-door-'))
  dirs.push(tmpRoot)
  const queue = [...(o.hears ?? [])]
  const run = async (cmd: string[]) => {
    if (cmd[0] === CFG.ffmpeg && cmd.includes('volumedetect')) return ok('', '[Parsed_volumedetect_0] max_volume: -12.5 dB\n')
    if (cmd[0] === CFG.whisper) return ok(` ${queue.shift() ?? ''}\n`)
    if (cmd[0] === CFG.piper) { await writeFile(cmd[cmd.indexOf('-f') + 1]!, new Uint8Array(8000)); return ok() }
    return ok()
  }
  return createVoiceService(CFG, { run, exists: () => o.ready !== false, tmpRoot, log: () => {} })
}

for (const [name, make] of [['the real service', real], ['the fake', async (o: { hears?: string[]; ready?: boolean } = {}) => fakeVoice(o)]] as const) {
  describe(name, () => {
    test('what a clip says comes back as one line of text', async () => {
      const voice = await make({ hears: ['Hello there.'] })
      const r = await voice.transcribe(clip(), 'audio/wav')
      expect([r.text, r.empty]).toEqual(['Hello there.', false])
    })

    test('a clip with nothing in it says so, and is not an error', async () => {
      const voice = await make({ hears: ['[BLANK_AUDIO]'] })
      const r = await voice.transcribe(clip(), 'audio/wav')
      expect([r.text, r.empty, r.reason]).toEqual(['', true, 'nothing-heard'])
    })

    test('an empty or too big recording is refused with its reason', async () => {
      const voice = await make({ hears: ['x'] })
      const status = (audio: Uint8Array) => voice.transcribe(audio, 'audio/wav').then(() => 0, e => (e instanceof VoiceError ? e.status : -1))
      expect(await status(new Uint8Array(10))).toBe(400)
      expect(await status(new Uint8Array(MAX_AUDIO_BYTES + 1))).toBe(413)
    })

    test('text is spoken as audio, and says which engine did it', async () => {
      const voice = await make()
      const r = await voice.render('Hello there.')
      expect([r.engine, r.wav.byteLength > 1000]).toEqual(['piper', true])
      expect((await voice.speak('Hello again.')).byteLength).toBeGreaterThan(1000)
      expect(await voice.speak(' ').then(() => 0, e => e.status)).toBe(400)
    })

    test('availability says what is ready, and a computer without speech refuses with 503', async () => {
      const ready = await make()
      expect([ready.availability().transcribe.ok, ready.availability().speak.ok]).toEqual([true, true])
      const bare = await make({ ready: false })
      expect([bare.availability().transcribe.ok, bare.availability().speak.ok]).toEqual([false, false])
      expect(await bare.transcribe(clip(), 'audio/wav').then(() => 0, e => e.status)).toBe(503)
      expect(await bare.speak('Hi').then(() => 0, e => e.status)).toBe(503)
    })

    test('nothing is waiting, and it can be closed more than once', async () => {
      const voice = await make()
      expect(voice.pending).toBe(0)
      await voice.close()
      await voice.close()
    })
  })
}

test('the fake keeps what it heard and spoke, for the test that used it', async () => {
  const voice = fakeVoice({ hears: ['One.'] })
  await voice.transcribe(clip(2000), 'audio/wav', { bot: 'helperbot' })
  await voice.speak('Two.', { voice: 'x' })
  expect([voice.heard.length, voice.heard[0]!.bytes, voice.spoken]).toEqual([1, 2000, [{ text: 'Two.', opts: { voice: 'x' } }]])
})
