// Setting up speech to text: in a temp folder, with a fake Homebrew, download and voice.

import { afterEach, beforeEach, describe, expect, test } from 'bun:test'
import { needs } from './helpers/capabilities.ts'
import { Database } from 'bun:sqlite'
import { createHash } from 'node:crypto'
import { chmodSync, existsSync, lstatSync, mkdirSync, readdirSync, readFileSync, readlinkSync, renameSync, rmSync, symlinkSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import {
  BREW_ENV, createSpeechSetup, DISK_MARGIN, runSpeechSetup, speechPlan, SPEECH_MODEL, speechSetupRunning, SpeechSetupError, spawnLines, testTone,
  type ModelSpec, type SpeechDeps, type SpeechEvent,
} from '../src/lib/voice/speech-setup.ts'
import { speechSetup, speechStatus } from '../src/cli/speech-cli.ts'
import { tryMachineLock } from '../src/lib/system/machine-lock.ts'
import { findTool, voiceAvailability, voiceConfigFromEnv, VoiceError } from '../src/lib/voice/voice.ts'
import { mkdtempSync } from './tmp'

const BODY = new Uint8Array(50_000).map((_, i) => (i < 4 ? 'lmgg'.charCodeAt(i) : (i * 31) % 251))
const MODEL: ModelSpec = { name: 'ggml-small.en.bin', bytes: BODY.byteLength, sha256: createHash('sha256').update(BODY).digest('hex'), url: 'https://models.example/ggml-small.en.bin' }

let root: string
let dir: string
let model: string
let ran: { cmd: string[]; env: Record<string, string | undefined> }[]
let asked: { url: string; range: string | null }[]
let heard: number
const put = (name: string, text = '') => {
  writeFileSync(join(root, 'bin', name), text)
  chmodSync(join(root, 'bin', name), 0o755)
}
const tools = () => { put('ffmpeg'); put('whisper-cli') }
const part = () => `${model}.part`

beforeEach(() => {
  root = mkdtempSync(join(tmpdir(), 'syai-speech-'))
  mkdirSync(join(root, 'bin'))
  dir = join(root, '.local/share/whisper')
  model = join(dir, MODEL.name)
  ran = []
  asked = []
  heard = 0
})
afterEach(() => rmSync(root, { recursive: true, force: true }))

const serve = (body: Uint8Array = BODY, over: (range: number) => Response | null = () => null) => async (url: string, init: RequestInit) => {
  const range = new Headers(init.headers).get('range')
  asked.push({ url, range })
  const from = range ? Number(/bytes=(\d+)-/.exec(range)![1]) : 0
  const o = over(from)
  if (o) return o
  return new Response(body.slice(from), {
    status: from ? 206 : 200,
    headers: { 'content-length': String(body.byteLength - from), ...(from ? { 'content-range': `bytes ${from}-${body.byteLength - 1}/${body.byteLength}` } : {}) },
  })
}
const deps = (over: SpeechDeps = {}): SpeechDeps => ({
  platform: 'darwin', arch: 'arm64', home: root, env: {}, dirs: [join(root, 'bin')], model: MODEL, freeBytes: () => 1e12, osRelease: () => '',
  run: async (cmd, o) => {
    ran.push({ cmd, env: o.env })
    if (cmd.includes('ffmpeg')) put('ffmpeg')
    if (cmd.includes('whisper-cpp')) put('whisper-cli')
    return { code: 0, tail: [] }
  },
  fetch: serve(),
  check: async () => { heard++; return { text: '', empty: true, reason: 'nothing-heard', ms: 900 } },
  ...over,
})
const go = async (d: SpeechDeps = deps(), signal = new AbortController().signal) => {
  const events: SpeechEvent[] = []
  return { said: await runSpeechSetup(d, e => events.push(e), signal), events }
}
const fails = async (d: SpeechDeps, signal?: AbortSignal): Promise<SpeechSetupError> => {
  const e = await go(d, signal).then(() => null, e => e)
  expect(e).toBeInstanceOf(SpeechSetupError)
  return e
}
const left = () => (existsSync(dir) ? readdirSync(dir).filter(f => !f.startsWith('.speech-setup.')).sort() : [])

test('the real model is pinned, over https, whole numbers', () => {
  expect(SPEECH_MODEL.url).toMatch(/^https:\/\/huggingface\.co\/ggerganov\/whisper\.cpp\/resolve\/[0-9a-f]{40}\/ggml-small\.en\.bin$/)
  expect(SPEECH_MODEL).toMatchObject({ bytes: 487614201, sha256: 'c6138d6d58ecc8322097e0f987c32f1be8bb0a18532a3f88f734d1bbf9c41e5d' })
})

describe('where programs are found', () => {
  const at = (platform: NodeJS.Platform, arch: string, have: string[], PATH?: string, env = {}) =>
    voiceConfigFromEnv({ PATH, ...env }, { platform, arch, home: '/h', exists: p => have.includes(p) })
  test('Apple Silicon: as ever, whatever is or is not there', () => {
    for (const have of [[], ['/opt/homebrew/bin/ffmpeg', '/usr/local/bin/ffmpeg', '/opt/homebrew/bin/whisper-cli']]) {
      const c = at('darwin', 'arm64', have)
      expect([c.ffmpeg, c.whisper, c.model]).toEqual(['/opt/homebrew/bin/ffmpeg', '/opt/homebrew/bin/whisper-cli', '/h/.local/share/whisper/ggml-small.en.bin'])
    }
  })
  test('Intel Homebrew, Linux, PATH', () => {
    expect(at('darwin', 'x64', ['/usr/local/bin/ffmpeg', '/opt/homebrew/bin/ffmpeg']).ffmpeg).toBe('/usr/local/bin/ffmpeg')
    expect(at('darwin', 'x64', []).whisper).toBe('/usr/local/bin/whisper-cli')
    expect(at('darwin', 'arm64', ['/usr/local/bin/ffmpeg']).ffmpeg).toBe('/usr/local/bin/ffmpeg')
    expect(at('linux', 'x64', ['/usr/bin/ffmpeg', '/h/.local/bin/whisper-cli'])).toMatchObject({ ffmpeg: '/usr/bin/ffmpeg', whisper: '/h/.local/bin/whisper-cli' })
    expect(at('linux', 'x64', []).ffmpeg).toBe('/usr/local/bin/ffmpeg')
    expect(at('linux', 'x64', ['/opt/x/ffmpeg', 'rel/ffmpeg'], 'rel:/opt/x').ffmpeg).toBe('/opt/x/ffmpeg')
  })
  test('a setting wins, there or not', () => {
    expect(at('linux', 'x64', ['/usr/bin/ffmpeg'], '', { SEEYOURAI_FFMPEG: '/mine' }).ffmpeg).toBe('/mine')
  })
  test('only what can be run is a program, a setting included', () => {
    const c = voiceConfigFromEnv({}, { home: root, dirs: [join(root, 'bin')] })
    writeFileSync(join(root, 'bin', 'ffmpeg'), '', { mode: 0o644 })
    mkdirSync(join(root, 'bin', 'whisper-cli'))
    mkdirSync(dir, { recursive: true })
    writeFileSync(model, BODY)
    expect([findTool('ffmpeg', '', { dirs: [join(root, 'bin')] }), findTool('whisper-cli', '', { dirs: [join(root, 'bin')] })]).toEqual([null, null])
    expect(voiceAvailability(c).transcribe.missing).toHaveLength(2)
    expect(speechPlan(deps()).parts.map(p => p.state)).toEqual(['manual', 'manual', 'ok'])
    expect(speechPlan(deps({ env: { SEEYOURAI_FFMPEG: join(root, 'bin', 'ffmpeg') } })).manual[0]!.text).toContain('that is not a program')
    mkdirSync(join(root, 'real'))
    for (const t of ['ffmpeg', 'whisper-cli']) {
      writeFileSync(join(root, 'real', t), '', { mode: 0o755 })
      symlinkSync(join(root, 'real', t), join(root, 'real', `${t}-link`))
    }
    expect(speechPlan(deps({ env: { SEEYOURAI_FFMPEG: join(root, 'real/ffmpeg-link') }, dirs: [join(root, 'real')] })).ready).toBe(true)
  })
  test('one installed later is found without a new config', () => {
    const c = voiceConfigFromEnv({}, { platform: 'linux', home: root, dirs: [join(root, 'nothing'), join(root, 'bin')] })
    expect(voiceAvailability(c).transcribe.ok).toBe(false)
    tools()
    mkdirSync(dir, { recursive: true })
    writeFileSync(model, 'x')
    expect(voiceAvailability(c).transcribe.ok).toBe(true)
    expect(findTool('ffmpeg', '', { dirs: [join(root, 'bin')] })).toBe(join(root, 'bin/ffmpeg'))
  })
})

describe('the plan', () => {
  test('macOS with Homebrew: only what is missing, as arguments', () => {
    put('brew')
    expect(speechPlan(deps())).toMatchObject({ ready: false, can: true, brew: [join(root, 'bin/brew'), 'install', 'ffmpeg', 'whisper-cpp'], download: { url: MODEL.url, to: model, bytes: MODEL.bytes }, manual: [] })
    put('ffmpeg')
    expect(speechPlan(deps()).brew!.slice(2)).toEqual(['whisper-cpp'])
    put('whisper-cli')
    const p = speechPlan(deps())
    expect(p.brew).toBeUndefined()
    expect(p.ready).toBe(false)
    mkdirSync(dir, { recursive: true })
    writeFileSync(model, BODY)
    expect(speechPlan(deps())).toMatchObject({ ready: true, can: true })
  })
  test('what it says it will do names the sizes', () => {
    put('brew')
    const w = speechPlan(deps({ model: undefined })).will.join(' ')
    expect(w).toContain('488 MB')
    expect(w).toContain('ffmpeg and whisper-cpp with Homebrew')
    expect(w).toContain('may update libraries these need')
    expect(w).toContain('~/.local/share/whisper/ggml-small.en.bin')
    expect(w).not.toContain('Intel')
    expect(speechPlan(deps({ arch: 'x64' })).will.join(' ')).toContain('Intel')
  })
  test('no Homebrew: its command is shown, and nothing can run', async () => {
    const p = speechPlan(deps())
    expect(p.can).toBe(false)
    expect(p.manual[0]!.command).toContain('Homebrew/install')
    expect((await fails(deps())).why).toBe('manual')
    expect([ran, asked, left()]).toEqual([[], [], []])
  })
  test('a setting that points at nothing: said, and nothing installed for it', async () => {
    put('brew')
    put('ffmpeg')
    for (const [k, id] of [['SEEYOURAI_FFMPEG', 'ffmpeg'], ['SEEYOURAI_WHISPER', 'whisper'], ['SEEYOURAI_WHISPER_MODEL', 'model']] as const) {
      const d = deps({ env: { [k]: '/gone/x' } })
      const p = speechPlan(d)
      expect(p.parts.find(x => x.id === id)).toMatchObject({ state: 'manual', path: '/gone/x' })
      expect(p.manual[0]!.text).toContain(`${k} points at /gone/x`)
      expect((await fails(d)).why).toBe('manual')
    }
    expect(speechPlan(deps({ env: { SEEYOURAI_FFMPEG: '/gone/x' } })).manual[0]!.text).toContain(join(root, 'bin/ffmpeg'))
    expect([ran, asked, left()]).toEqual([[], [], []])
  })
  test('a setting that points at something is used as it is', () => {
    put('brew')
    tools()
    writeFileSync(join(root, 'mine.bin'), 'small')
    expect(speechPlan(deps({ env: { SEEYOURAI_WHISPER_MODEL: join(root, 'mine.bin') } })).ready).toBe(true)
  })
  test('any model is a model: smaller, bigger, a link to one, one that cannot be looked into', () => {
    tools()
    mkdirSync(dir, { recursive: true })
    const mine = join(root, 'mine.bin')
    for (const body of [BODY.slice(0, 100), new Uint8Array([...BODY, 1]), Buffer.from('GGUF and more')]) {
      writeFileSync(model, body)
      expect(speechPlan(deps()).ready).toBe(true)
    }
    renameSync(model, mine)
    symlinkSync(mine, model)
    expect(speechPlan(deps()).ready).toBe(true)
    expect(speechPlan(deps({ head: () => null })).ready).toBe(true)
  })
  test('what is no model at all is not one: empty, an error page, a link that leads nowhere', () => {
    tools()
    mkdirSync(dir, { recursive: true })
    for (const body of ['', '<!doctype html>']) {
      writeFileSync(model, body)
      const p = speechPlan(deps())
      expect(p).toMatchObject({ ready: false, can: true, download: { to: model } })
      expect(p.will.join(' ')).toContain('is kept, renamed')
    }
    rmSync(model)
    symlinkSync(join(root, 'nowhere'), model)
    expect(speechPlan(deps())).toMatchObject({ ready: false, can: true })
  })
  test.each([
    ['ID=ubuntu\nID_LIKE=debian\nVERSION_ID="26.04"', ['sudo apt install ffmpeg whisper.cpp']],
    ['ID=ubuntu\nID_LIKE=debian\nVERSION_ID="26.10"', ['sudo apt install ffmpeg whisper.cpp-tools']],
    ['ID=ubuntu\nID_LIKE=debian\nVERSION_ID="24.04"', ['sudo apt install ffmpeg', undefined]],
    ['ID=debian\nVERSION_ID="13"', ['sudo apt install ffmpeg', undefined]],
    ['ID=debian', ['sudo apt install ffmpeg whisper.cpp-tools']],
    ['ID=linuxmint\nID_LIKE="ubuntu debian"\nVERSION_ID="23"', ['sudo apt install ffmpeg', undefined]],
    ['ID=fedora\nVERSION_ID=44', ['sudo dnf install ffmpeg-free', undefined]],
    ['ID=arch', ['sudo pacman -S ffmpeg whisper-cpp']],
    ['ID=alpine\nVERSION_ID=3.24.1', ['sudo apk add ffmpeg whisper.cpp']],
    ['', [undefined, undefined]],
  ])('Linux, %j: the commands are shown, none is run', async (os, commands) => {
    const d = deps({ platform: 'linux', osRelease: () => os })
    const p = speechPlan(d)
    expect(p.manual.map(m => m.command)).toEqual(commands as string[])
    expect(p.can).toBe(false)
    if (commands.includes(undefined) && commands.length > 1) expect(p.manual.at(-1)!.text).toContain('docs/LINUX.md')
    await fails(d)
    expect([ran, asked]).toEqual([[], []])
  })
  test('Linux with the programs there: the model, and nothing else', async () => {
    tools()
    put('brew')
    const d = deps({ platform: 'linux', arch: 'x64' })
    expect(speechPlan(d)).toMatchObject({ can: true, manual: [] })
    await go(d)
    expect(ran).toEqual([])
    expect(readFileSync(model)).toEqual(Buffer.from(BODY))
  })
})

describe('the run', () => {
  test('installs, downloads, tries; progress on the way', async () => {
    put('brew')
    const { said, events } = await go()
    expect(ran.map(r => r.cmd.slice(1))).toEqual([['install', 'ffmpeg', 'whisper-cpp']])
    expect(ran[0]!.env).toMatchObject(BREW_ENV)
    expect(Object.keys(BREW_ENV)).toEqual(expect.arrayContaining(['HOMEBREW_NO_AUTO_UPDATE', 'HOMEBREW_NO_INSTALL_UPGRADE', 'HOMEBREW_NO_INSTALLED_DEPENDENTS_CHECK', 'HOMEBREW_NO_INSTALL_CLEANUP']))
    expect(asked).toEqual([{ url: MODEL.url, range: null }])
    expect(readFileSync(model)).toEqual(Buffer.from(BODY))
    expect(left()).toEqual([MODEL.name])
    expect(heard).toBe(1)
    expect(said).toContain('heard no words')
    expect([...new Set(events.map(e => e.step))]).toEqual(['tools', 'model', 'verify', 'check'])
    expect(events.filter(e => e.step === 'model').at(-1)).toMatchObject({ done: MODEL.bytes, total: MODEL.bytes })
    expect(speechSetupRunning(deps())).toBe(false)
  })
  test('what Homebrew says is the progress', async () => {
    put('brew')
    const { events } = await go(deps({ run: async (_, o) => { tools(); o.onLine('==> Pouring ffmpeg'); return { code: 0, tail: [] } } }))
    expect(events.map(e => e.text)).toContain('Pouring ffmpeg')
  })
  test('all there: only tries it', async () => {
    tools()
    mkdirSync(dir, { recursive: true })
    writeFileSync(model, BODY)
    await go()
    expect([ran, asked, heard]).toEqual([[], [], 1])
  })
  test('Homebrew fails: its own words, and nothing downloaded', async () => {
    put('brew')
    const e = await fails(deps({ run: async () => ({ code: 1, tail: ['Error: /opt/homebrew is not writable'] }) }))
    expect(e).toMatchObject({ why: 'tools', fix: { command: 'brew install ffmpeg whisper-cpp' } })
    expect(e.message).toContain('not writable')
    expect(asked).toEqual([])
  })
  test('Homebrew exits 0 and it is still not there: a failure', async () => {
    put('brew')
    const e = await fails(deps({ run: async () => { put('ffmpeg'); return { code: 0, tail: [] } } }))
    expect(e).toMatchObject({ why: 'tools', fix: { command: 'brew upgrade whisper-cpp' } })
    expect(heard).toBe(0)
  })
  test.each([0, 1])('Homebrew has it but not linked (exit %i): told to link it', async code => {
    put('brew')
    mkdirSync(join(root, 'Cellar/whisper-cpp/1.8.2/bin'), { recursive: true })
    writeFileSync(join(root, 'Cellar/whisper-cpp/1.8.2/bin/whisper-cli'), '')
    mkdirSync(join(root, 'Cellar/ffmpeg/8.0/bin'), { recursive: true })
    const e = await fails(deps({ run: async () => { put('ffmpeg'); return { code, tail: [] } } }))
    expect(e).toMatchObject({ why: 'tools', fix: { command: 'brew link whisper-cpp' } })
  })
  test('Homebrew exits 1 over something else, and they are there: goes on', async () => {
    put('brew')
    await go(deps({ run: async () => { tools(); return { code: 1, tail: ['Warning: not linked'] } } }))
    expect(heard).toBe(1)
  })
  test('too little room: before anything is installed', async () => {
    put('brew')
    const d = (free: number) => deps({ freeBytes: () => free })
    expect((await fails(d(MODEL.bytes + DISK_MARGIN - 1))).why).toBe('disk')
    expect([ran, asked]).toEqual([[], []])
    await go(d(MODEL.bytes + DISK_MARGIN))
  })
  test('two at once: the second is refused, from another process too', async () => {
    tools()
    let free = () => {}
    const held = new Promise<void>(r => { free = r })
    let checking = () => {}
    const atCheck = new Promise<void>(r => { checking = r })
    const first = go(deps({ check: async () => { checking(); await held; return { text: 'x', empty: false, ms: 1 } } }))
    await atCheck
    expect(speechSetupRunning(deps())).toBe(true)
    expect((await fails(deps())).why).toBe('busy')
    free()
    expect((await first).said).toContain('heard "x"')
    const other = tryMachineLock(join(dir, '.speech-setup.lock'))!
    expect((await fails(deps())).why).toBe('busy')
    other()
    await go()
  })
  test('a run that died leaves nothing in the way', async () => {
    tools()
    const lock = join(dir, '.speech-setup.lock')
    const p = Bun.spawn([process.execPath, '-e', `import { tryMachineLock } from ${JSON.stringify(join(import.meta.dir, '../src/lib/system/machine-lock.ts'))}; globalThis.kept = tryMachineLock(${JSON.stringify(lock)}); console.log('held'); setInterval(() => {}, 1000)`], { stdout: 'pipe', stderr: 'ignore' })
    try {
      await p.stdout.getReader().read()
      expect((await fails(deps())).why).toBe('busy')
    } finally {
      p.kill('SIGKILL')
      await p.exited
    }
    await go()
    expect(heard).toBe(1)
  })
})

describe('the download', () => {
  beforeEach(tools)
  const broken = BODY.map((b, i) => (i === 40_000 ? b ^ 1 : b))

  test('right size, wrong contents: deleted, not installed, not tried', async () => {
    const e = await fails(deps({ fetch: serve(broken) }))
    expect(e.why).toBe('model')
    expect(e.message).toContain('checksum')
    expect([left(), heard]).toEqual([[], 0])
  })
  test('what was there stays until the new one is proven, and is kept then too', async () => {
    mkdirSync(dir, { recursive: true })
    for (const [n, old] of [['', 'page one'], ['2', 'page two']] as const) {
      writeFileSync(model, old)
      await fails(deps({ fetch: serve(broken) }))
      expect(readFileSync(model, 'utf8')).toBe(old)
      await go()
      expect(readFileSync(model)).toEqual(Buffer.from(BODY))
      expect(readFileSync(`${model}.old${n}`, 'utf8')).toBe(old)
    }
    expect(readFileSync(`${model}.old`, 'utf8')).toBe('page one')
  })
  test('a link that leads nowhere is kept too, and not followed', async () => {
    mkdirSync(dir, { recursive: true })
    symlinkSync(join(root, 'nowhere'), model)
    await go()
    expect(readlinkSync(`${model}.old`)).toBe(join(root, 'nowhere'))
    expect(existsSync(join(root, 'nowhere'))).toBe(false)
    expect(lstatSync(model).isFile()).toBe(true)
  })
  test('the wrong size: refused before it is fetched, when the server says so', async () => {
    const e = await fails(deps({ fetch: serve(new Uint8Array(70_000)) }))
    expect(e.message).toContain('70000 bytes')
    expect(e.message).toContain('Nothing was downloaded')
    expect(left()).toEqual([])
  })
  test('a server that never stops is cut off', async () => {
    let sent = 0
    const endless = async () => new Response(new ReadableStream({ pull(c) { sent += 10_000; c.enqueue(new Uint8Array(10_000)) } }, { highWaterMark: 0 }))
    const e = await fails(deps({ fetch: endless }))
    expect(e.message).toContain('not the file')
    expect(sent).toBeLessThan(200_000)
    expect(left()).toEqual([])
  })
  test('cut short: kept, and the next one goes on from there', async () => {
    let n = 0
    const short = async (url: string, init: RequestInit) => {
      n++
      if (n > 1) return serve()(url, init)
      return new Response(BODY.slice(0, 20_000))
    }
    // No length was given, so only counting can tell.
    expect((await fails(deps({ fetch: short }))).message).toContain('20000 of 50000')
    expect(left()).toEqual([`${MODEL.name}.part`])
    await go(deps({ fetch: short }))
    expect(asked).toEqual([{ url: MODEL.url, range: 'bytes=20000-' }])
    expect(left()).toEqual([MODEL.name])
  })
  test('kept part that is wrong: found out at the end', async () => {
    mkdirSync(dir, { recursive: true })
    writeFileSync(part(), new Uint8Array(20_000))
    expect((await fails(deps())).message).toContain('checksum')
    expect(left()).toEqual([])
  })
  test.each([
    ['ignores the range', 200, {}],
    ['says the range is bad', 416, {}],
    ['sends another range', 206, { 'content-range': `bytes 5-49999/50000` }],
    ['has another file now', 206, { 'content-range': `bytes 20000-69999/70000` }],
  ])('a server that %s: from the start', async (_, status, headers) => {
    mkdirSync(dir, { recursive: true })
    writeFileSync(part(), new Uint8Array(20_000))
    await go(deps({ fetch: serve(BODY, from => (from ? new Response(status === 416 ? 'no' : BODY, { status, headers: headers as Record<string, string> }) : null)) }))
    expect(readFileSync(model)).toEqual(Buffer.from(BODY))
  })
  test('a whole part is checked, not fetched again', async () => {
    mkdirSync(dir, { recursive: true })
    writeFileSync(part(), BODY)
    await go()
    expect(asked).toEqual([])
  })
  test('a link in its place is not written through', async () => {
    mkdirSync(dir, { recursive: true })
    const mine = join(root, 'precious')
    writeFileSync(mine, 'mine')
    symlinkSync(mine, part())
    await go()
    expect(readFileSync(mine, 'utf8')).toBe('mine')
    expect(readFileSync(model)).toEqual(Buffer.from(BODY))
  })
  test('an error page, a dead connection, one that stalls: said, nothing installed', async () => {
    expect((await fails(deps({ fetch: async () => new Response('gone', { status: 404 }) }))).message).toContain('answered 404')
    expect((await fails(deps({ fetch: async () => { throw new Error('no route') } }))).message).toContain('no route')
    const hang = async () => new Response(new ReadableStream({ start(c) { c.enqueue(BODY.slice(0, 10)) } }))
    expect((await fails(deps({ fetch: hang, stallMs: 50 }))).message).toContain('nothing arrived')
    expect(left()).toEqual([`${MODEL.name}.part`])
    // Over before the first read: a slow disk, or a machine that slept.
    const late = async (_: string, init?: RequestInit) => {
      await new Promise(r => init!.signal!.addEventListener('abort', r))
      return new Response(new ReadableStream({ start() {} }))
    }
    expect((await fails(deps({ fetch: late as never, stallMs: 20 }))).message).toContain('nothing arrived')
  })
  test('stopped: at once, and what came is kept', async () => {
    const ac = new AbortController()
    const slow = async () => new Response(new ReadableStream({ start(c) { c.enqueue(BODY.slice(0, 10_000)); setTimeout(() => ac.abort(), 50) } }))
    expect((await fails(deps({ fetch: slow }), ac.signal)).why).toBe('cancelled')
    expect(left()).toEqual([`${MODEL.name}.part`])
    expect(heard).toBe(0)
    expect(speechSetupRunning(deps())).toBe(false)
  })
})

describe('does it work', () => {
  beforeEach(() => {
    mkdirSync(dir, { recursive: true })
    writeFileSync(model, BODY)
  })
  const FFMPEG = '#!/bin/sh\nfor a; do last=$a; done\ncase "$*" in *volumedetect*) echo "max_volume: PEAK dB" >&2;; *) head -c 40000 /dev/zero > "$last";; esac\n'
  const real = () => deps({ check: undefined })
  test('through the real voice service: ffmpeg and whisper both ran', async () => {
    put('ffmpeg', FFMPEG.replace('PEAK', '-12.0'))
    put('whisper-cli', `#!/bin/sh\necho "$*" > ${join(root, 'args')}\n`)
    expect((await go(real())).said).toContain('heard no words')
    expect(readFileSync(join(root, 'args'), 'utf8')).toContain(`-m ${model}`)
    expect(readFileSync(join(root, 'args'), 'utf8')).not.toContain('--prompt')
  })
  test('busy with somebody: asked again, and it is not a failure', async () => {
    tools()
    let n = 0
    const busy = (tries: number) => deps({ busyMs: 1, check: async () => { if (n++ < tries) throw new VoiceError('busy', 429); return { text: '', empty: true, ms: 1 } } })
    const r = await go(busy(3))
    expect([n, r.said]).toEqual([4, expect.stringContaining('heard no words')])
    expect(r.events.at(-1)!.text).toContain('busy')
    n = 0
    const e = await fails(busy(1e9))
    expect(e).toMatchObject({ why: 'check', message: expect.stringContaining('could not be tried') })
    expect(n).toBeLessThan(100)
    n = 0
    const other = await fails(deps({ check: async () => { n++; throw new VoiceError('no', 500) } }))
    expect([n, other.message.includes('no')]).toEqual([1, true])
  })
  test('busy, and stopped meanwhile', async () => {
    tools()
    const ac = new AbortController()
    setTimeout(() => ac.abort(), 30)
    expect((await fails(deps({ busyMs: 10, check: async () => { throw new VoiceError('busy', 429) } }), ac.signal)).why).toBe('cancelled')
  })
  test('whisper that does not run is a failure, in its own words', async () => {
    put('ffmpeg', FFMPEG.replace('PEAK', '-12.0'))
    put('whisper-cli', '#!/bin/sh\necho "failed to load model" >&2\nexit 3\n')
    const e = await fails(real())
    expect(e.why).toBe('check')
    expect(e.message).toContain('failed to load model')
  })
  test('a model that was cut: whisper says so, the file stays, and how to replace it is said', async () => {
    writeFileSync(model, BODY.slice(0, 300))
    put('ffmpeg', FFMPEG.replace('PEAK', '-12.0'))
    put('whisper-cli', '#!/bin/sh\necho "failed to load model" >&2\nexit 3\n')
    const e = await fails(real())
    expect(e.fix).toMatchObject({ text: expect.stringContaining(`300 bytes, and not the one this downloads (${MODEL.name}, 50000 bytes)`), command: `mv -n ~/.local/share/whisper/${MODEL.name} ~/.local/share/whisper/${MODEL.name}.old` })
    writeFileSync(model, BODY.map((b, i) => (i === 9 ? b ^ 1 : b)))
    expect((await fails(real())).fix!.text).toContain('is not the one')
    writeFileSync(model, BODY)
    expect((await fails(real())).fix!.command).toBe('seeyourai speech setup')
    expect([ran, asked, left()]).toEqual([[], [], [MODEL.name]])
  })
  test('a tone that got lost before whisper proves nothing', async () => {
    put('ffmpeg', FFMPEG.replace('PEAK', '-91.0'))
    put('whisper-cli', '#!/bin/sh\n')
    expect((await fails(real())).message).toContain('silence')
  })
  test('the tone is a WAV, long and loud enough to be listened to', () => {
    const w = Buffer.from(testTone())
    expect([w.toString('latin1', 0, 4), w.readUInt32LE(24), w.readUInt32LE(40)]).toEqual(['RIFF', 16000, w.length - 44])
    expect((w.length - 44) / 32).toBeGreaterThan(1000)
    let max = 0
    for (let i = 44; i < w.length; i += 2) max = Math.max(max, w.readInt16LE(i))
    expect(20 * Math.log10(max / 32768)).toBeGreaterThan(-20)
  })
})

describe('the runner', () => {
  const run = (script: string, signal = new AbortController().signal) => {
    const lines: string[] = []
    return spawnLines(['/bin/sh', '-c', script], { env: {}, signal, onLine: l => lines.push(l) }).then(r => ({ ...r, lines }))
  }
  test('lines as they come, the last ones kept, colours taken out', async () => {
    expect(await run("printf 'one\\n\\033[34mtwo\\033[0m\\rthree'; echo bad >&2; exit 4")).toMatchObject({ code: 4, lines: expect.arrayContaining(['one', 'two', 'three', 'bad']) })
    expect((await spawnLines(['/nowhere/brew'], { env: {}, signal: new AbortController().signal, onLine: () => {} })).code).toBe(127)
  })
  // Each script says when it is up, and leaves a mark as the last thing it does.
  const stopped = async (script: string) => {
    const ac = new AbortController()
    const mark = join(root, 'mark')
    let over = false
    const r = spawnLines(['/bin/sh', '-c', script.replaceAll('MARK', mark)], { env: { PATH: '/usr/bin:/bin' }, signal: ac.signal, onLine: l => { if (l === 'up') setTimeout(() => ac.abort(), 100) } })
    const t = Date.now()
    await r.then(() => { over = true })
    return { over, ms: Date.now() - t, marked: existsSync(mark) }
  }
  test('stopped: at once, when it stops at once', async () => {
    expect((await stopped('echo up; exec sleep 30')).ms).toBeLessThan(5000)
  })
  test('stopped: what it started stops too', async () => {
    const r = await stopped('/bin/sh -c "echo \\$\\$ > MARK.pid; echo up; exec sleep 8"; echo done > MARK.after')
    expect(r.ms).toBeLessThan(5000)
    expect(() => process.kill(Number(readFileSync(join(root, 'mark.pid'), 'utf8')), 0)).toThrow()
    expect(existsSync(join(root, 'mark.after'))).toBe(false)
  })
  test('stopped: one that does not listen is waited for, not killed', async () => {
    expect(await stopped("trap '' INT; echo up; sleep 12; echo done > MARK")).toMatchObject({ marked: true })
  }, 20_000)
  needs('ps').test('stopped: what it leaves behind is waited for', async () => {
    expect(await stopped("(trap '' INT; sleep 2; echo done > MARK) & trap 'exit 130' INT; echo up; wait")).toMatchObject({ marked: true })
  })
  needs('ps').test('stopped: also in a group of its own, also a grandchild of one that went', async () => {
    const own = `${process.execPath} -e 'Bun.spawn(["/bin/sh", "-c", "sleep 2; echo done > MARK"], { detached: true, stdio: ["ignore", "ignore", "ignore"] }); console.log("up"); setInterval(() => {}, 1000)'`
    expect(await stopped(own)).toMatchObject({ marked: true })
  })
  test('stopped before it started: not started', async () => {
    const ac = new AbortController()
    ac.abort()
    expect(await run(`echo x > ${join(root, 'mark')}`, ac.signal)).toMatchObject({ code: 130 })
    expect(existsSync(join(root, 'mark'))).toBe(false)
  })
  test('what it starts later, and what goes on after a stop, is not touched when nobody stops it', async () => {
    // What it starts waits for the test (a FIFO), so it is surely still there when the run is
    // over; then it is let go, and says when it is done.
    const [go, done] = [join(root, 'go'), join(root, 'done')]
    Bun.spawnSync(['mkfifo', go, done])
    const r = await run(`(trap '' INT; read x < ${go}; echo done > ${join(root, 'mark')}; echo > ${done}) > /dev/null 2>&1 & echo one`)
    expect(r).toMatchObject({ code: 0, lines: ['one'] })
    const finished = Bun.spawn(['cat', done], { stdout: 'ignore' }).exited
    await Bun.spawn(['/bin/sh', '-c', `echo > ${go}`]).exited
    await finished
    expect(existsSync(join(root, 'mark'))).toBe(true)
  })
})

describe('watched from a page', () => {
  test('start, progress, result; a second start is refused; stop', async () => {
    tools()
    let free = () => {}
    const held = new Promise<void>(r => { free = r })
    let checking = () => {}
    const atCheck = new Promise<void>(r => { checking = r })
    const s = createSpeechSetup(deps({ check: async () => { checking(); await held; return { text: '', empty: true, ms: 5 } } }))
    expect(s.status()).toMatchObject({ running: false, plan: { can: true } })
    expect(s.cancel()).toBe(false)
    expect(s.start().running).toBe(true)
    expect(() => s.start()).toThrow('already')
    // The download comes first; how long it takes is the box's business. The check says when it is reached.
    await atCheck
    expect(s.status()).toMatchObject({ running: true, progress: { step: 'check' } })
    free()
    await s.settled()
    expect(s.status()).toMatchObject({ running: false, plan: { ready: true }, result: { ok: true } })
  })
  test('a failure stays to be read, and the next start clears it', async () => {
    tools()
    let bad = true
    const s = createSpeechSetup(deps({ fetch: (u, i) => serve(bad ? BODY.map(b => b ^ 1) : BODY)(u, i) }))
    s.start()
    await s.settled()
    expect(s.status().result).toMatchObject({ ok: false, why: 'model' })
    bad = false
    expect(s.start().result).toBeUndefined()
    await s.settled()
    expect(s.status().result).toMatchObject({ ok: true })
  })
  test('how it ended is remembered: by another page, after a restart, from a terminal', async () => {
    tools()
    await fails(deps({ fetch: serve(BODY.map(b => b ^ 1)) }))
    expect(createSpeechSetup(deps()).status().result).toMatchObject({ ok: false, why: 'model', at: expect.any(Number) })
    const s = createSpeechSetup(deps())
    s.start()
    await s.settled()
    expect(createSpeechSetup(deps()).status().result).toMatchObject({ ok: true })
    // A later one, elsewhere.
    await Bun.sleep(5)
    await fails(deps({ check: async () => { throw new Error('whisper exited 3') } }))
    expect(s.status().result).toMatchObject({ ok: false, why: 'check' })
  })
  test('nothing tried: not a success', () => {
    tools()
    mkdirSync(dir, { recursive: true })
    writeFileSync(model, BODY)
    expect(createSpeechSetup(deps()).status()).not.toHaveProperty('result')
  })
  test('what it was about has changed: not tried yet, whichever way it ended', async () => {
    tools()
    for (const check of [deps().check!, async () => { throw new Error('whisper exited 3') }]) {
      const s = createSpeechSetup(deps({ check }))
      s.start()
      await s.settled()
      expect(s.status().result).toBeDefined()
      put('whisper-cli', `another ${Math.random()}${heard}`)
      expect(s.status()).not.toHaveProperty('result')
      expect(createSpeechSetup(deps()).status()).not.toHaveProperty('result')
    }
  })
  test('what is to be done by hand is not remembered, nor rubbish believed', async () => {
    await fails(deps())
    const note = join(dir, '.speech-setup.result.json')
    expect(existsSync(note)).toBe(false)
    for (const t of ['', 'null', '[]', '{"at":1}', '{"at":1,"of":"","outcome":{"ok":true}}']) {
      writeFileSync(note, t)
      expect(createSpeechSetup(deps()).status()).not.toHaveProperty('result')
    }
  })
  test('one in another process is seen, and not started over', async () => {
    tools()
    const other = tryMachineLock(join(dir, '.speech-setup.lock'))!
    writeFileSync(part(), BODY.slice(0, 7000))
    const s = createSpeechSetup(deps())
    expect(s.status()).toMatchObject({ running: true, elsewhere: true, progress: { done: 7000 } })
    expect(() => s.start()).toThrow('already')
    expect(s.cancel()).toBe(false)
    other()
    expect(s.status().running).toBe(false)
  })
  test('stopping: said, and nobody else may start, until Homebrew is gone', async () => {
    // Homebrew stays alive until the test lets it go (a file), not for a stretch of time a slow
    // runner could outlast; the loop is capped at 30 s so a lost release cannot hang it.
    const release = join(root, 'release-brew')
    put('brew', `#!/bin/sh\ntrap '' INT\necho up\ni=0\nwhile [ ! -e '${release}' ] && [ $i -lt 600 ]; do sleep 0.05; i=$((i+1)); done\n`)
    const s = createSpeechSetup(deps({ run: spawnLines, env: { PATH: '/usr/bin:/bin' } }))
    s.start()
    for (let i = 0; i < 100 && s.status().progress?.text !== 'up'; i++) await Bun.sleep(20)
    expect(s.status()).not.toHaveProperty('stopping')
    expect(s.cancel()).toBe(true)
    // Wall time on purpose (bounded): that it is still waiting a while after the stop, Homebrew
    // having ignored it, is the point; nothing marks "a while".
    await Bun.sleep(700)
    expect(s.status()).toMatchObject({ running: true, stopping: true, progress: { text: expect.stringContaining('Stopping') } })
    expect(s.cancel()).toBe(true)
    expect((await fails(deps())).why).toBe('busy')
    writeFileSync(release, '')
    await s.settled()
    expect(s.status()).toMatchObject({ running: false, result: { ok: false, why: 'cancelled' } })
    expect(asked).toEqual([])
  })
  test('looking whether it runs holds nobody up', async () => {
    tools()
    const lock = join(dir, '.speech-setup.lock')
    tryMachineLock(lock)!()
    // Another looker, in the middle of it.
    const look = new Database(lock, { readwrite: true })
    look.exec('BEGIN')
    look.query('SELECT name FROM sqlite_master').all()
    expect(speechSetupRunning(deps())).toBe(false)
    setTimeout(() => { look.exec('ROLLBACK'); look.close() }, 30)
    await go()
    expect(heard).toBe(1)
  })
  test('looking does not make anything', () => {
    createSpeechSetup(deps()).status()
    expect(readdirSync(root)).toEqual(['bin'])
  })
})

describe('seeyourai speech', () => {
  const cli = async (f: 'status' | 'setup', over: { yes?: boolean; answer?: string; speech?: SpeechDeps; tty?: boolean; dash?: string; dashState?: 'ok' } = {}) => {
    let text = ''
    const d = {
      speech: over.speech ?? deps(), out: (t: string) => { text += t }, tty: over.tty ?? false,
      ...(over.answer !== undefined ? { ask: async (q: string) => { text += q; return over.answer! } } : {}),
      ...(over.dash ? { dashboard: async () => ({ id: 'speech' as const, label: '', required: false, state: over.dashState ?? 'warn' as const, detail: over.dash! }) } : {}),
    }
    return { code: f === 'status' ? await speechStatus(d) : await speechSetup({ yes: !!over.yes }, d), text }
  }
  test('status', async () => {
    expect(await cli('status')).toMatchObject({ code: 1, text: expect.stringContaining('Homebrew/install') })
    put('brew')
    expect(await cli('status')).toMatchObject({ code: 1, text: expect.stringContaining('seeyourai speech setup') })
    tools()
    mkdirSync(dir, { recursive: true })
    writeFileSync(model, BODY)
    const r = await cli('status', { dash: 'another view' })
    expect(r.code).toBe(0)
    expect(r.text).toContain('The dashboard: another view')
  })
  test('setup says what and how big first, and does nothing without a yes', async () => {
    put('brew')
    for (const answer of ['n', '', 'yep']) {
      const r = await cli('setup', { answer })
      expect(r.code).toBe(1)
      expect(r.text).toContain(`${Math.round(MODEL.bytes / 1e6)} MB`)
      expect(r.text).toContain(MODEL.url)
      expect(r.text).toContain('install ffmpeg whisper-cpp')
    }
    const none = await cli('setup')
    expect(none).toMatchObject({ code: 1, text: expect.stringContaining('--yes') })
    expect([ran, asked]).toEqual([[], []])
    expect((await cli('setup', { answer: 'y' })).code).toBe(0)
    expect(ran).toHaveLength(1)
  })
  test('the dashboard has all it needs: said, and nothing done', async () => {
    put('brew')
    const r = await cli('setup', { yes: true, dash: 'theirs is fine', dashState: 'ok' })
    expect(r.code).toBe(0)
    expect(r.text).toContain('theirs is fine')
    expect(r.text).not.toContain('This will')
    expect([ran, asked, heard, left()]).toEqual([[], [], 0, []])
    // It does not, or cannot be asked: as ever.
    expect((await cli('setup', { yes: true, dash: 'not theirs either' })).code).toBe(0)
    expect(ran).toHaveLength(1)
    // All there: trying it changes nothing.
    await cli('setup', { yes: true, dash: 'theirs is fine', dashState: 'ok' })
    expect([ran.length, heard]).toEqual([1, 2])
  })
  test('--yes, with no terminal', async () => {
    put('brew')
    const r = await cli('setup', { yes: true })
    expect(r.code).toBe(0)
    expect(r.text).toContain('Speech to text works.')
    expect(r.text).not.toContain('\r')
  })
  test('a failure: exit 1, what and the fix', async () => {
    tools()
    const r = await cli('setup', { yes: true, speech: deps({ fetch: serve(BODY.map(b => b ^ 1)) }) })
    expect(r.code).toBe(1)
    expect(r.text).toContain('FAILED: The download is not the file')
    expect(r.text).toContain('Try again')
    expect(r.text).not.toContain('Speech to text works')
  })
})
