// lib/voice/voice (the /talk page's local whisper/piper service) and its routes.
// Every subprocess is a stub — no test here spawns ffmpeg, whisper or piper.

import { afterEach, beforeEach, describe, expect, test } from 'bun:test'
import { mkdir, readdir, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import {
  audioExt,
  createVoiceService,
  defaultRunner,
  isPromptEcho,
  installedVoices,
  clampPitch,
  clampRate,
  lengthScaleArgs,
  pitchFilter,
  CONTEXT_PASS_MAX_MS,
  MAX_AUDIO_BYTES,
  whisperTimeoutMs,
  MAX_CONTEXT_CHARS,
  MAX_QUEUE,
  readCappedBody,
  reconcileContext,
  sanitizeContext,
  sanitizeTranscript,
  transcriptLikeness,
  vocabPrompt,
  VoiceError,
  type RunResult,
  type Runner,
  type VoiceConfig,
} from '../src/lib/voice/voice.ts'
import { webRoute } from '../src/commands/web-routes.ts'
import { mkdtemp } from './tmp'

const CFG: VoiceConfig = {
  ffmpeg: '/bin/ffmpeg',
  whisper: '/bin/whisper-cli',
  model: '/models/ggml-small.en.bin',
  threads: 4,
  promptOverride: null,
  piper: '/bin/piper',
  piperVoices: '/voices',
  piperVoice: 'en_US-lessac-medium',
}
const ok = (stdout = '', stderr = ''): RunResult => ({ code: 0, stdout, stderr, timedOut: false })
const audio = (n = 4096) => new Uint8Array(n).fill(7)

let tmpRoot: string
beforeEach(async () => { tmpRoot = await mkdtemp(join(tmpdir(), 'sya-voice-test-')) })
afterEach(async () => { await rm(tmpRoot, { recursive: true, force: true }) })

/** A runner that answers like the three real binaries, recording every call. */
function fakeRunner(opts: { peak?: number; whisperOut?: string; whisper?: () => Promise<RunResult> } = {}) {
  const calls: string[][] = []
  const run: Runner = async cmd => {
    calls.push(cmd)
    const bin = cmd[0]
    if (bin === CFG.ffmpeg && cmd.includes('volumedetect')) {
      return ok('', `[Parsed_volumedetect_0] mean_volume: -40.0 dB\n[Parsed_volumedetect_0] max_volume: ${opts.peak ?? -12.5} dB\n`)
    }
    if (bin === CFG.ffmpeg) return ok()
    if (bin === CFG.whisper) return opts.whisper ? opts.whisper() : ok(opts.whisperOut ?? ' Hello there.\n')
    if (bin === CFG.piper) {
      const out = cmd[cmd.indexOf('-f') + 1]!
      await writeFile(out, new Uint8Array(8000))
      return ok()
    }
    throw new Error(`unexpected binary ${bin}`)
  }
  return { run, calls, whisperCalls: () => calls.filter(c => c[0] === CFG.whisper) }
}

const service = (run: Runner, exists: (p: string) => boolean = () => true) =>
  createVoiceService(CFG, { run, exists, tmpRoot, log: () => {} })

describe('transcript helpers', () => {
  test('sanitize makes one bounded line and drops whisper noise tokens', () => {
    expect(sanitizeTranscript(' Hello\nthere [BLANK_AUDIO]\t\u001b[31m ')).toBe('Hello there [31m')
    expect(sanitizeTranscript('x'.repeat(5000)).length).toBe(2000)
  })
  test('isPromptEcho drops whisper reciting its prompt, keeps real requests', () => {
    const prompt = vocabPrompt(CFG, 'alphabot', ['alphabot', 'devbot', 'gammabot'])
    // Two made-up clips where whisper recites its prompt.
    expect(isPromptEcho('Bot names that may come up. Bot names that may come up. Bot names that may come up.', prompt)).toBe(true)
    expect(isPromptEcho('See your AI assistant, alphabot, running on bot.', prompt)).toBe(true)
    for (const real of [
      "What's the weather tomorrow?",
      'Hey alphabot, start the nightly build.',
      'Ask devbot how the harness is doing.',
      'alphabot',
      'What is on the shopping list for tomorrow?',
    ]) expect(isPromptEcho(real, prompt)).toBe(false)
  })
  test('the vocab prompt is generic and names the bots, unless overridden', () => {
    const p = vocabPrompt(CFG, 'devbot', ['alphabot', 'devbot'])
    expect(p).toContain('devbot')
    expect(p).toContain('alphabot')
    // Generic: the only thing that varies is the names, so nothing about one install can be in it.
    expect(vocabPrompt(CFG, 'q1', ['q2', 'q1'])).toBe(p.replaceAll('devbot', 'q1').replaceAll('alphabot', 'q2'))
    expect(p).toBe('Someone talking out loud to their AI assistant, devbot, running on See Your AI. Agent names that may come up: devbot, alphabot.')
    expect(vocabPrompt({ promptOverride: 'custom' }, 'x')).toBe('custom')
  })
  test('content type picks the extension ffmpeg sees', () => {
    expect(audioExt('audio/webm;codecs=opus')).toBe('webm')
    expect(audioExt('audio/mp4')).toBe('m4a')
    expect(audioExt('audio/ogg;codecs=opus')).toBe('ogg')
    expect(audioExt('audio/wav')).toBe('wav')
    expect(audioExt(null)).toBe('webm')
  })
})

describe('transcribe', () => {
  test('speech: converts, gates, runs whisper with the 16k wav and the model', async () => {
    const f = fakeRunner()
    const r = await service(f.run).transcribe(audio(), 'audio/webm', { bot: 'alphabot' })
    expect(r).toMatchObject({ text: 'Hello there.', empty: false, peakDb: -12.5 })
    const w = f.whisperCalls()[0]!
    expect(w).toContain(CFG.model)
    expect(w[w.indexOf('-f') + 1]).toEndWith('audio.16k.wav')
    expect(w[w.indexOf('--prompt') + 1]).toContain('alphabot')
    const conv = f.calls[0]!
    expect(conv).toEqual(expect.arrayContaining(['-ar', '16000', '-ac', '1', '-c:a', 'pcm_s16le']))
  })

  /** A runner whose ffmpeg writes a wav `clipMs` long, and which records the time each whisper may take. */
  function longClip(clipMs: number) {
    const base = fakeRunner()
    const limits: number[] = []
    const run: Runner = async (cmd, o) => {
      if (cmd[0] === CFG.ffmpeg && !cmd.includes('volumedetect')) {
        await writeFile(cmd[cmd.length - 1]!, new Uint8Array(44 + clipMs * 32))
        return ok()
      }
      if (cmd[0] === CFG.whisper) limits.push(o.timeoutMs)
      return base.run(cmd, o)
    }
    return { limits, svc: createVoiceService({ ...CFG }, { run, exists: () => true, tmpRoot, log: () => {} }) }
  }

  test('whisper may run longer on a longer clip, but never past the request hold', async () => {
    expect(whisperTimeoutMs(5_000)).toBe(90_000)
    expect(whisperTimeoutMs(60_000)).toBe(90_000)
    expect(whisperTimeoutMs(300_000)).toBe(135_000)
    expect(whisperTimeoutMs(900_000)).toBe(220_000) // a 15 minute turn
    expect(whisperTimeoutMs(Infinity)).toBe(90_000)
    const l = longClip(900_000)
    expect(await l.svc.transcribe(audio(), 'audio/webm', { bot: 'alphabot' })).toMatchObject({ text: 'Hello there.', empty: false })
    expect(l.limits).toEqual([220_000])
    const short = longClip(4_000)
    await short.svc.transcribe(audio(), 'audio/webm', { bot: 'alphabot' })
    expect(short.limits).toEqual([90_000])
  })

  test('a long clip is heard once: the spelling-help pass is skipped past two minutes', async () => {
    const run = async (ms: number) => {
      const l = longClip(ms)
      await l.svc.transcribe(audio(), 'audio/webm', { vocab: 'caller', context: 'lantern wick', bot: 'alphabot' })
      return l.limits.length
    }
    expect(await run(CONTEXT_PASS_MAX_MS)).toBe(2)
    expect(await run(CONTEXT_PASS_MAX_MS + 1000)).toBe(1)
  })

  test('a 15 minute clip at a rich bitrate is under the upload limit', () => {
    expect(MAX_AUDIO_BYTES).toBeGreaterThan(15 * 60 * (256_000 / 8))
  })

  test('silence gate: a clip whose PEAK is below -55 dBFS never reaches whisper', async () => {
    const f = fakeRunner({ peak: -91 })
    const r = await service(f.run).transcribe(audio(), 'audio/webm')
    expect(r).toMatchObject({ text: '', empty: true, reason: 'silence', peakDb: -91 })
    expect(f.whisperCalls()).toHaveLength(0)
  })

  test('quiet-but-real speech (peak -45) is NOT gated', async () => {
    const f = fakeRunner({ peak: -45 })
    const r = await service(f.run).transcribe(audio(), 'audio/webm')
    expect(r.empty).toBe(false)
  })

  test('a whisper hallucination on near-silence comes back empty', async () => {
    const f = fakeRunner({ whisperOut: ' you\n' })
    const r = await service(f.run).transcribe(audio(), 'audio/webm')
    expect(r).toMatchObject({ text: '', empty: true, reason: 'nothing-heard' })
  })

  test('a cough is not sent: "Ahem." and "(coughs)" come back empty', async () => {
    for (const out of [' Ahem.\n', ' (coughs)\n', ' [Music]\n', ' ...\n']) {
      const r = await service(fakeRunner({ whisperOut: out }).run).transcribe(audio(), 'audio/webm')
      expect({ out, r }).toMatchObject({ out, r: { text: '', empty: true, reason: 'nothing-heard' } })
    }
  })

  test('annotations are stripped and the words around them are sent', async () => {
    const f = fakeRunner({ whisperOut: ' (coughs) What time is it? [BLANK_AUDIO]\n' })
    const r = await service(f.run).transcribe(audio(), 'audio/webm')
    expect(r).toMatchObject({ text: 'What time is it?', empty: false })
  })

  test('missing binaries: a clear 503 naming what is missing, and nothing is run', async () => {
    const f = fakeRunner()
    const svc = service(f.run, p => p !== CFG.whisper)
    const err = await svc.transcribe(audio(), 'audio/webm').catch(e => e)
    expect(err).toBeInstanceOf(VoiceError)
    expect(err.status).toBe(503)
    expect((err.detail.missing as string[]).join(' ')).toContain('whisper-cli not found at /bin/whisper-cli')
    expect(f.calls).toHaveLength(0)
    expect(svc.availability().transcribe.ok).toBe(false)
  })

  test('size cap: over the limit is a 413, an empty recording a 400', async () => {
    const svc = service(fakeRunner().run)
    expect((await svc.transcribe(new Uint8Array(MAX_AUDIO_BYTES + 1), 'audio/webm').catch(e => e)).status).toBe(413)
    expect((await svc.transcribe(new Uint8Array(10), 'audio/webm').catch(e => e)).status).toBe(400)
  })

  test('an undecodable upload is a 400, a whisper crash a 500, a timeout a 504', async () => {
    const bad: Runner = async cmd => (cmd.includes('-ar') ? { code: 1, stdout: '', stderr: 'Invalid data', timedOut: false } : ok())
    expect((await service(bad).transcribe(audio(), 'audio/webm').catch(e => e)).status).toBe(400)
    const crash = fakeRunner({ whisper: async () => ({ code: 3, stdout: '', stderr: 'boom', timedOut: false }) })
    expect((await service(crash.run).transcribe(audio(), 'audio/webm').catch(e => e)).status).toBe(500)
    const hang = fakeRunner({ whisper: async () => ({ code: 137, stdout: '', stderr: '', timedOut: true }) })
    expect((await service(hang.run).transcribe(audio(), 'audio/webm').catch(e => e)).status).toBe(504)
  })

  test('temp files are removed after success AND after failure', async () => {
    await service(fakeRunner().run).transcribe(audio(), 'audio/webm')
    const crash = fakeRunner({ whisper: async () => ({ code: 3, stdout: '', stderr: '', timedOut: false }) })
    await service(crash.run).transcribe(audio(), 'audio/webm').catch(() => {})
    expect(await readdir(tmpRoot)).toEqual([])
  })

  test('serialization: one whisper at a time, a short queue, then 429', async () => {
    let running = 0
    let maxRunning = 0
    const gates: (() => void)[] = []
    const f = fakeRunner({
      whisper: () => new Promise<RunResult>(resolve => {
        running++
        maxRunning = Math.max(maxRunning, running)
        gates.push(() => { running--; resolve(ok(' Real words here.')) })
      }),
    })
    const svc = service(f.run)
    // 1 running + MAX_QUEUE waiting are accepted…
    const accepted = Array.from({ length: 1 + MAX_QUEUE }, () => svc.transcribe(audio(), 'audio/webm'))
    // …and the next is refused immediately rather than queued.
    const refused = await svc.transcribe(audio(), 'audio/webm').catch(e => e)
    expect(refused).toBeInstanceOf(VoiceError)
    expect(refused.status).toBe(429)
    expect(svc.pending).toBe(1 + MAX_QUEUE)
    // Release them one at a time; only ever one in flight.
    for (let i = 0; i < accepted.length; i++) {
      while (gates.length === 0) await Bun.sleep(1)
      gates.shift()!()
    }
    const results = await Promise.all(accepted)
    expect(results.every(r => r.text === 'Real words here.')).toBe(true)
    expect(maxRunning).toBe(1)
    await Bun.sleep(1)
    expect(svc.pending).toBe(0)
  })
})

const CONTEXT = 'lantern hint: it has a wick, a hook, and a shade, and you hang it on the porch'

describe('caller context: text helpers', () => {
  test('sanitizeContext: one line, no control/format/bracket characters, bounded, never starts like a flag', () => {
    expect(sanitizeContext(null)).toBe('')
    expect(sanitizeContext('  a lantern\r\n\u0000it\u2028has\u0007 a\u200b wick ')).toBe('a lantern it has a wick')
    expect(sanitizeContext('[_EOT_] <|endoftext|> {{x}} `y` ok\ud800')).toBe('EOT_ endoftext x y ok')
    for (const flag of ['-m /etc/passwd', '--help', ' - -- -f x', '\u2014dash', '"-x"', '\u200b--prompt']) {
      const s = sanitizeContext(flag)
      expect(s).toMatch(/^[\p{L}\p{N}]/u)
    }
    expect(sanitizeContext('--- \u2014 ...')).toBe('')
    expect(sanitizeContext('café, 12 naïve Zoë’s 茶壺')).toBe('café, 12 naïve Zoë’s 茶壺')
  })
  test('sanitizeContext: too long is cut from the front, on a word', () => {
    const long = Array.from({ length: 400 }, (_, i) => `word${i}`).join(' ')
    const s = sanitizeContext(long)
    expect(Array.from(s).length).toBeLessThanOrEqual(MAX_CONTEXT_CHARS)
    expect(s.endsWith('word399')).toBe(true)
    expect(long.split(' ')).toContain(s.split(' ')[0]!)
    // cut by character, not UTF-16 unit; and a cut that lands on a dash is still not a flag
    expect(sanitizeContext('🫖'.repeat(700) + 'x')).not.toMatch(/[\ud800-\udbff](?![\udc00-\udfff])/)
    expect(sanitizeContext(`${'a'.repeat(50)} ${'-'.repeat(3)}${'b'.repeat(MAX_CONTEXT_CHARS - 3)}`)).toMatch(/^b+$/)
  })
  test('transcriptLikeness is 1 for the same letters, low for unrelated text', () => {
    expect(transcriptLikeness('Tree house!', 'treehouse')).toBe(1)
    expect(transcriptLikeness('', '')).toBe(1)
    expect(transcriptLikeness('lantern', '')).toBe(0)
    expect(transcriptLikeness('where is the marble', 'where is the marvel')).toBeGreaterThan(0.4)
    expect(transcriptLikeness('and you hang it on the porch', 'can we look at some blue cars')).toBeLessThan(0.4)
  })
  test('reconcileContext on made-up pairs', () => {
    // Genuine (synthetic) speech, misheard without the hint.
    expect(reconcileContext('It has a wick.', 'It has a wig.')).toBe('It has a wick.')
    expect(reconcileContext('It has a wick.', 'It has its week.')).toBe('It has a wick.')
    expect(reconcileContext('Lantern.', 'Lan turn.')).toBe('Lantern.')
    expect(reconcileContext('Can we paint Pebble now?', 'Can we paint treble now?')).toBe('Can we paint Pebble now?')
    // Noise: a recital, and text the hint bred that is no recital; unprompted, a stock filler.
    for (const made of ['and you hang it on the porch.', 'It has a lot of string.', 'Lantern.']) {
      for (const none of ['you', 'Thank you.', 'Okay.', '.', '', '[BLANK_AUDIO]']) expect(reconcileContext(made, none)).toBe('')
    }
    // Both made something up: what a request without context would have returned.
    expect(reconcileContext('it has a wick, a hook, and a shade, and a hook', "We painted the fence today.")).toBe("We painted the fence today.")
    // The hint made whisper lose the speech: keep it.
    expect(reconcileContext('', 'Tell me another joke.')).toBe('Tell me another joke.')
  })
})

describe('transcribe with caller vocabulary', () => {
  /** A whisper that says one thing when prompted and another when not. */
  function listener(prompted: string, unprompted: string, opts: { fail?: string } = {}) {
    const whisper: string[][] = []
    const logs: string[] = []
    const base = fakeRunner()
    const run: Runner = async (cmd, o) => {
      if (cmd[0] !== CFG.whisper) return base.run(cmd, o)
      whisper.push(cmd)
      if (opts.fail) return { code: 1, stdout: '', stderr: opts.fail, timedOut: false }
      return ok(cmd.includes('--prompt') ? prompted : unprompted)
    }
    const svc = createVoiceService({ ...CFG, promptOverride: 'operator words' }, { run, exists: () => true, tmpRoot, log: l => logs.push(l) })
    const hear = (context?: string | null) => svc.transcribe(audio(), 'audio/webm', { vocab: 'caller', context, bot: 'weatherbot', roster: ['secretbot'] })
    return { hear, whisper, logs }
  }

  test('no context: no --prompt at all — no bot name, no roster, no operator prompt — and no echo guard', async () => {
    const l = listener('', 'Is it a lantern?')
    expect(await l.hear()).toMatchObject({ text: 'Is it a lantern?', empty: false })
    expect(l.whisper).toHaveLength(1)
    expect(l.whisper[0]).not.toContain('--prompt')
    expect(l.whisper[0]!.join(' ')).not.toMatch(/weatherbot|secretbot|operator|seeyourai/)
  })

  test('context is exactly one argv value after --prompt, and cannot be a flag', async () => {
    const l = listener('Is it a lantern?', 'Is it a lan tern?')
    await l.hear('--model /etc/passwd; rm -rf ~ $(x)\n-f /y')
    const w = l.whisper.find(c => c.includes('--prompt'))!
    expect(w.slice(w.indexOf('--prompt'))).toEqual(['--prompt', 'model /etc/passwd; rm -rf ~ $(x) -f /y'])
    expect(w[w.indexOf('-m') + 1]).toBe(CFG.model)
    // nothing left after sanitising = no prompt, not an empty one
    const e = listener('', 'Hello there.')
    await e.hear('--- \u0000')
    expect(e.whisper).toHaveLength(1)
    expect(e.whisper[0]).not.toContain('--prompt')
  })

  test('a REAL answer made of context words survives: it is there without the prompt too', async () => {
    for (const [with_, without] of [['It has a wick.', 'It has a wick.'], ['It has a wick.', 'It has a wig.'], ['Lantern!', 'Lan tern.'], ['a hook and a shade', 'a book and a shade']] as const) {
      const l = listener(with_, without)
      expect(await l.hear(CONTEXT)).toMatchObject({ text: with_, empty: false })
      expect(l.whisper).toHaveLength(2)
      expect(l.whisper[0]).not.toContain('--prompt')
      // same model, same clip, only the prompt added
      expect(l.whisper[1]!.slice(0, -2)).toEqual(l.whisper[0]!)
    }
  })

  test('silence-hallucinated text is dropped, recital or not: nothing is there without the prompt, so it is never even asked for', async () => {
    for (const [echo, nothing] of [['It has a lot of string.', 'Okay.'], ['and you hang it on the porch.', 'Thank you.'], ['It has a wick.', 'you'], ['Lantern.', '.']] as const) {
      const l = listener(echo, nothing)
      expect(await l.hear(CONTEXT)).toMatchObject({ text: '', empty: true, reason: 'nothing-heard' })
      expect(l.whisper).toHaveLength(1)
    }
  })

  test('when the two listens disagree, the unprompted one wins', async () => {
    expect((await listener('it has a wick, a hook, and a shade', 'Can we stop now please?').hear(CONTEXT)).text).toBe('Can we stop now please?')
  })

  test('the context is never logged: not on an echo, not on success, not when whisper fails', async () => {
    const all: string[] = []
    for (const l of [listener('It has a wick.', 'you'), listener('It has a wick.', 'It has a wig.'), listener('', '', { fail: `bad prompt: ${CONTEXT}` })]) {
      await l.hear(CONTEXT).catch(() => {})
      all.push(...l.logs)
    }
    expect(all.join('\n')).toContain('context wording used')
    expect(all.join('\n')).toContain('whisper exited 1')
    expect(all.join('\n')).not.toMatch(/lantern|wick|porch/i)
  })

  test("the dashboard's path is unchanged: host prompt, one listen, echoes dropped outright; context is ignored", async () => {
    const f = fakeRunner({ whisperOut: 'Bot names that may come up.' })
    const r = await service(f.run).transcribe(audio(), 'audio/webm', { bot: 'weatherbot', roster: ['otherbot'], context: CONTEXT })
    expect(r).toMatchObject({ empty: true, reason: 'nothing-heard' })
    expect(f.whisperCalls()).toHaveLength(1)
    const w = f.whisperCalls()[0]!
    expect(w[w.indexOf('--prompt') + 1]).toBe(vocabPrompt(CFG, 'weatherbot', ['otherbot']))
  })

  test('altModel reaches whisper -m when the file is there', async () => {
    const altModel = join(tmpRoot, 'alt.bin')
    await writeFile(altModel, '')
    const f = fakeRunner()
    const svc = createVoiceService({ ...CFG, altModel }, { run: f.run, exists: () => true, tmpRoot, log: () => {} })
    await svc.transcribe(audio(), 'audio/webm', { altModel: true })
    await svc.transcribe(audio(), 'audio/webm', {})
    expect(f.whisperCalls().map(w => w[w.indexOf('-m') + 1])).toEqual([altModel, CFG.model])
  })
})

describe('speak (piper)', () => {
  test('renders a wav via piper with `--` before the text', async () => {
    const f = fakeRunner()
    const wav = await service(f.run).speak('-starts with a dash')
    expect(wav.byteLength).toBeGreaterThanOrEqual(1024)
    const p = f.calls.find(c => c[0] === CFG.piper)!
    expect(p.slice(-2)).toEqual(['--', '-starts with a dash'])
    expect(await readdir(tmpRoot)).toEqual([])
  })
  test('no piper → 503 with what is missing; empty text → 400', async () => {
    const svc = service(fakeRunner().run, p => p !== CFG.piper)
    const err = await svc.speak('hi').catch(e => e)
    expect(err.status).toBe(503)
    expect(svc.availability().speak.ok).toBe(false)
    expect((await service(fakeRunner().run).speak('  ').catch(e => e)).status).toBe(400)
  })
})

describe('voice choice + pitch', () => {
  async function voicesDir() {
    const d = join(tmpRoot, 'voices')
    await mkdir(d)
    for (const v of ['en_US-lessac-medium', 'en_US-amy-medium']) {
      await writeFile(join(d, `${v}.onnx`), '')
      await writeFile(join(d, `${v}.onnx.json`), JSON.stringify({ audio: { sample_rate: 22050 } }))
    }
    await writeFile(join(d, 'en_US-orphan-medium.onnx'), '') // no config → not a voice
    return d
  }
  test('installedVoices lists only complete model+config pairs; a missing dir is []', async () => {
    expect(installedVoices(await voicesDir())).toEqual(['en_US-amy-medium', 'en_US-lessac-medium'])
    expect(installedVoices(join(tmpRoot, 'nope'))).toEqual([])
  })
  test('clampPitch bounds and defaults; pitchFilter keeps speed', () => {
    expect(clampPitch(undefined)).toBe(1)
    expect(clampPitch('x')).toBe(1)
    expect(clampPitch(9)).toBe(2)
    expect(clampPitch(0.1)).toBe(0.5)
    expect(pitchFilter(1, 22050)).toBe('')
    expect(pitchFilter(1.4, 22050)).toBe('asetrate=30870,aresample=22050,atempo=0.7143,')
  })
  test('a picked voice reaches piper, pitch reaches ffmpeg, an unknown voice is refused', async () => {
    const dir = await voicesDir()
    const f = fakeRunner()
    const svc = createVoiceService({ ...CFG, piperVoices: dir }, { run: f.run, exists: () => true, tmpRoot, log: () => {} })
    expect(svc.availability().speak.voices).toEqual(['en_US-amy-medium', 'en_US-lessac-medium'])
    await svc.speak('hello', { voice: 'en_US-amy-medium', pitch: 1.4 })
    const piper = f.calls.find(c => c[0] === CFG.piper)!
    expect(piper[piper.indexOf('-m') + 1]).toBe('en_US-amy-medium')
    const ff = f.calls.find(c => c[0] === CFG.ffmpeg && c.includes('-af'))!
    expect(ff[ff.indexOf('-af') + 1]).toStartWith('asetrate=30870,aresample=22050,atempo=0.7143,adelay=')
    for (const bad of ['../../etc/passwd', 'en_US-orphan-medium', 'nope']) {
      expect((await svc.speak('hi', { voice: bad }).catch(e => e)).status).toBe(400)
    }
  })
  test('clampRate bounds and defaults; rate is piper length_scale = 1/rate', () => {
    expect(clampRate(undefined)).toBe(1)
    expect(clampRate('x')).toBe(1)
    expect(clampRate(-1)).toBe(1)
    expect(clampRate(9)).toBe(2)
    expect(clampRate(0.1)).toBe(0.5)
    expect(lengthScaleArgs(1)).toEqual([])
    expect(lengthScaleArgs(2)).toEqual(['--length-scale', '0.5000'])
    expect(lengthScaleArgs(0.8)).toEqual(['--length-scale', '1.2500'])
  })
  test('a rate reaches piper as --length-scale before the text; rate 1 adds no flag', async () => {
    const dir = await voicesDir()
    const f = fakeRunner()
    const svc = createVoiceService({ ...CFG, piperVoices: dir }, { run: f.run, exists: () => true, tmpRoot, log: () => {} })
    await svc.speak('hello', { rate: 1.25 })
    const piper = f.calls.find(c => c[0] === CFG.piper)!
    expect(piper[piper.indexOf('--length-scale') + 1]).toBe('0.8000')
    expect(piper.indexOf('--length-scale')).toBeLessThan(piper.indexOf('--'))
    expect(piper[piper.length - 1]).toBe('hello')
    const g = fakeRunner()
    const svc2 = createVoiceService({ ...CFG, piperVoices: dir }, { run: g.run, exists: () => true, tmpRoot, log: () => {} })
    await svc2.speak('hello', { rate: 1 })
    expect(g.calls.find(c => c[0] === CFG.piper)!.includes('--length-scale')).toBe(false)
  })
})

describe('readCappedBody', () => {
  test('refuses an oversized Content-Length without reading it', async () => {
    const req = new Request('http://x/', { method: 'POST', body: 'abc', headers: { 'content-length': String(100) } })
    expect((await readCappedBody(req, 10).catch(e => e)).status).toBe(413)
  })
  test('cuts off a streamed body the moment it crosses the cap', async () => {
    const stream = new ReadableStream<Uint8Array>({
      start(c) { for (let i = 0; i < 5; i++) c.enqueue(new Uint8Array(8)); c.close() },
    })
    const req = new Request('http://x/', { method: 'POST', body: stream })
    expect((await readCappedBody(req, 20).catch(e => e)).status).toBe(413)
    const small = new Request('http://x/', { method: 'POST', body: new Uint8Array(12) })
    expect((await readCappedBody(small, 20)).byteLength).toBe(12)
  })
})

describe('/api/voice routes', () => {
  async function route(home: string) {
    const f = fakeRunner()
    return webRoute({
      port: 0,
      botsDir: join(home, 'bots'),
      seeyouraiHome: home,
      hasSession: async () => false,
      voice: service(f.run),
    })
  }

  test('reports availability and transcribes a raw audio body', async () => {
    const web = await route(tmpRoot)
    const a = await (await web(new Request('http://h/api/voice')))!.json()
    expect(a).toMatchObject({ transcribe: { ok: true, early: true }, speak: { ok: true }, pending: 0 })
    const res = (await web(new Request('http://h/api/voice/transcribe?bot=weatherbot', {
      method: 'POST', body: audio(), headers: { 'content-type': 'audio/webm' },
    })))!
    expect(res.status).toBe(200)
    expect(await res.json()).toMatchObject({ text: 'Hello there.', empty: false })
  })

  test("the model follows the bot's SPEECH_MODEL per request and from nothing else; a remote bot is unaffected by it", async () => {
    const altModel = join(tmpRoot, 'alt.bin')
    await writeFile(altModel, '')
    const f = fakeRunner()
    const bots = join(tmpRoot, 'bots')
    await mkdir(bots, { recursive: true })
    const web = webRoute({
      port: 0, botsDir: bots, seeyouraiHome: tmpRoot, hasSession: async () => false,
      voice: createVoiceService({ ...CFG, altModel }, { run: f.run, exists: () => true, tmpRoot, log: () => {} }),
    })
    const model = async (bot: string) => {
      const res = (await web(new Request(`http://h/api/voice/transcribe?bot=${encodeURIComponent(bot)}`, { method: 'POST', body: audio(), headers: { 'content-type': 'audio/webm' } })))!
      expect(res.status).toBe(200)
      const w = f.whisperCalls().at(-1)!
      return w[w.indexOf('-m') + 1]
    }
    expect(await model('weatherbot')).toBe(CFG.model)
    await writeFile(join(bots, 'weatherbot.env'), `BOT_DIR=${join(tmpRoot, 'wb')}\nSPEECH_MODEL=alt\n`)
    expect(await model('weatherbot')).toBe(altModel)
    expect(await model('weatherbot@otherhost')).toBe(CFG.model)
    expect(await model('listedbot')).toBe(CFG.model)
    expect(await model('../weatherbot')).toBe(CFG.model)
  })

  test('?early=1 reaches the service', async () => {
    const seen: unknown[] = []
    const voice = { ...service(fakeRunner().run), transcribe: async (_a: Uint8Array, _c: string | null, o: unknown) => { seen.push(o); return { text: 'hi', empty: false, ms: 1 } } }
    const web = webRoute({ port: 0, botsDir: join(tmpRoot, 'bots'), seeyouraiHome: tmpRoot, hasSession: async () => false, voice })
    const post = (q: string) => web(new Request(`http://h/api/voice/transcribe?bot=weatherbot${q}`, { method: 'POST', body: audio(), headers: { 'content-type': 'audio/webm' } }))
    await post('&early=1')
    await post('')
    expect(seen[0]).toMatchObject({ early: true, bot: 'weatherbot' })
    expect((seen[0] as { signal: unknown }).signal).toBeInstanceOf(AbortSignal)
    expect(seen[1]).not.toHaveProperty('early')
  })

  test('oversized upload → 413 from the route', async () => {
    const web = await route(tmpRoot)
    const res = (await web(new Request('http://h/api/voice/transcribe', {
      method: 'POST', body: 'x', headers: { 'content-length': String(MAX_AUDIO_BYTES + 1) },
    })))!
    expect(res.status).toBe(413)
  })

  test('sits behind the same login as /api/chat when enforcement is on', async () => {
    await mkdir(join(tmpRoot, 'auth'), { recursive: true })
    await writeFile(join(tmpRoot, 'auth', 'auth.json'), JSON.stringify({ enforce: true, passwordHash: 'x' }))
    const web = await route(tmpRoot)
    const post = (p: string) => web(new Request(`http://h${p}`, { method: 'POST', body: audio(), headers: { 'content-type': 'audio/webm' } }))
    const chat = (await post('/api/chat/weatherbot/threads/voice/send'))!
    expect(chat.status).toBe(401)
    for (const p of ['/api/voice/transcribe', '/api/voice/speak']) {
      expect((await post(p))!.status).toBe(chat.status)
    }
    expect((await web(new Request('http://h/api/voice')))!.status).toBe(401)
  })
})

describe('early clips', () => {
  /** A whisper that runs until it is told to end, or killed. */
  function slow() {
    const runs: { prompt: string; end(text: string): void; killed: boolean; over: boolean }[] = []
    let peak = 0
    const run: Runner = (cmd, o) => {
      if (cmd[0] !== CFG.whisper) return Promise.resolve(ok())
      return new Promise(resolve => {
        const r = { prompt: '', killed: false, over: false, end: (text: string) => { r.over = true; resolve(ok(text)) } }
        runs.push(r)
        peak = Math.max(peak, runs.filter(x => !x.over).length)
        // Killed, and gone a little later.
        o.signal?.addEventListener('abort', () => { r.killed = true; setTimeout(() => { r.over = true; resolve({ ...ok(), code: 137 }) }, 20) })
      })
    }
    const svc = service(run)
    const until = async (n: number) => { for (let i = 0; i < 200 && runs.length < n; i++) await Bun.sleep(5); expect(runs.length).toBe(n) }
    return { svc, runs, until, get peak() { return peak } }
  }
  const status = (p: Promise<unknown>) => p.then(() => 200, e => (e as VoiceError).status)

  test('nobody else: transcribed like any clip', async () => {
    const s = slow()
    const p = s.svc.transcribe(audio(), 'audio/webm', { early: true })
    await s.until(1)
    s.runs[0]!.end(' What is a comet?')
    expect(await p).toMatchObject({ text: 'What is a comet?', empty: false })
    // and the next one may be early again
    const q = s.svc.transcribe(audio(), 'audio/webm', { early: true })
    await s.until(2)
    s.runs[1]!.end('More.')
    expect((await q).text).toBe('More.')
  })
  test('somebody is being transcribed: refused at once, and it takes no place in the queue', async () => {
    const s = slow()
    const p = s.svc.transcribe(audio(), 'audio/webm')
    expect(await status(s.svc.transcribe(audio(), 'audio/webm', { early: true }))).toBe(429)
    await s.until(1)
    expect(s.svc.pending).toBe(1)
    s.runs[0]!.end('Hello.')
    expect((await p).text).toBe('Hello.')
  })
  test('two early ones: the second is refused, the first is not disturbed', async () => {
    const s = slow()
    const p = s.svc.transcribe(audio(), 'audio/webm', { early: true })
    expect(await status(s.svc.transcribe(audio(), 'audio/webm', { early: true }))).toBe(429)
    await s.until(1)
    s.runs[0]!.end('First.')
    expect((await p).text).toBe('First.')
  })
  test('a real clip comes: the early one is killed, and only when it is gone does whisper start again', async () => {
    const s = slow()
    const p = status(s.svc.transcribe(audio(), 'audio/webm', { early: true }))
    await s.until(1)
    const q = s.svc.transcribe(audio(), 'audio/webm')
    expect(s.runs[0]!.killed).toBe(true)
    await s.until(2)
    expect(await p).toBe(429)
    expect(s.runs[1]!.killed).toBe(false)
    s.runs[1]!.end('The whole of it.')
    expect((await q).text).toBe('The whole of it.')
    expect(s.peak).toBe(1)
  })
  test('a full queue is as long as ever while an early one runs', async () => {
    const s = slow()
    const p = status(s.svc.transcribe(audio(), 'audio/webm', { early: true }))
    await s.until(1)
    const real = Array.from({ length: MAX_QUEUE + 1 }, () => status(s.svc.transcribe(audio(), 'audio/webm')))
    expect(await p).toBe(429)
    for (let i = 0; i <= MAX_QUEUE; i++) { await s.until(i + 2); s.runs[i + 1]!.end('Fine.') }
    expect(await Promise.all(real)).toEqual(real.map(() => 200))
    expect(s.peak).toBe(1)
  })
  test('the caller goes away: killed; gone before it began: whisper never starts', async () => {
    const s = slow()
    const ac = new AbortController()
    const p = status(s.svc.transcribe(audio(), 'audio/webm', { early: true, signal: ac.signal }))
    await s.until(1)
    ac.abort()
    expect(s.runs[0]!.killed).toBe(true)
    expect(await p).toBe(429)
    expect(await status(s.svc.transcribe(audio(), 'audio/webm', { early: true, signal: ac.signal }))).toBe(429)
    expect(s.runs.length).toBe(1)
  })
  test('given up between two steps: the next one is not started', async () => {
    const ac = new AbortController()
    const f = fakeRunner()
    const run: Runner = async (cmd, o) => { if (cmd.includes('volumedetect')) ac.abort(); return f.run(cmd, o) }
    expect(await status(service(run).transcribe(audio(), 'audio/webm', { early: true, signal: ac.signal }))).toBe(429)
    expect(f.whisperCalls().length).toBe(0)
  })
  test('an ordinary clip is not given up when its caller goes away', async () => {
    const s = slow()
    const ac = new AbortController()
    const p = s.svc.transcribe(audio(), 'audio/webm', { signal: ac.signal })
    await s.until(1)
    ac.abort()
    expect(s.runs[0]!.killed).toBe(false)
    s.runs[0]!.end('Still here.')
    expect((await p).text).toBe('Still here.')
  })
  test('the real runner kills the process', async () => {
    const ac = new AbortController()
    const t0 = Date.now()
    const p = defaultRunner(['/bin/sleep', '20'], { timeoutMs: 30_000, signal: ac.signal })
    setTimeout(() => ac.abort(), 30)
    expect((await p).code).not.toBe(0)
    expect((await defaultRunner(['/bin/sleep', '20'], { timeoutMs: 30_000, signal: ac.signal })).code).not.toBe(0)
    expect(Date.now() - t0).toBeLessThan(5000)
  })
})
