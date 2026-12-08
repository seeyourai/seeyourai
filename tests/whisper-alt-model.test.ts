// Which whisper model a bot's audio gets: the host's two models
// (lib/voice/voice whisperModelFor) and the per-bot SPEECH_MODEL key (lib/voice/speech-model).

import { afterEach, beforeEach, describe, expect, test } from 'bun:test'
import { mkdir, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { voiceConfigFromEnv, whisperModelFor } from '../src/lib/voice/voice.ts'
import { setLiveEnvLine } from '../src/lib/bot/env-file.ts'
import { parseSpeechModel, readBotSpeechModel } from '../src/lib/voice/speech-model.ts'
import { mkdtemp } from './tmp'

const cfg = { model: '/m/small.bin', altModel: '/m/turbo.bin' }
const yes = async () => true
const no = async () => false

describe('whisperModelFor', () => {
  test('without the alternate asked for, always the normal model', async () => {
    expect(await whisperModelFor(cfg, false, undefined, yes)).toBe('/m/small.bin')
  })
  test('the alternate model when it is asked for and on disk', async () => {
    expect(await whisperModelFor(cfg, true, undefined, yes)).toBe('/m/turbo.bin')
  })
  test('a missing alternate degrades to the normal one, and logs it', async () => {
    const lines: string[] = []
    expect(await whisperModelFor(cfg, true, l => lines.push(l), no)).toBe('/m/small.bin')
    expect(lines[0]).toContain('alternate whisper model missing')
  })
  test('no alternate configured = the normal model', async () => {
    expect(await whisperModelFor({ model: '/m/small.bin', altModel: null }, true, undefined, yes)).toBe('/m/small.bin')
  })
})

describe('voiceConfigFromEnv', () => {
  test('reads SEEYOURAI_WHISPER_MODEL_ALT, default null', () => {
    expect(voiceConfigFromEnv({}).altModel).toBeNull()
    expect(voiceConfigFromEnv({ SEEYOURAI_WHISPER_MODEL_ALT: '/x/a.bin' }).altModel).toBe('/x/a.bin')
  })
})

describe('SPEECH_MODEL', () => {
  let home = ''
  beforeEach(async () => { home = await mkdtemp(join(tmpdir(), 'speech-model-')); await mkdir(join(home, 'bots')) })
  afterEach(async () => { await rm(home, { recursive: true, force: true }) })
  const put = (text: string) => writeFile(join(home, 'bots', 'abot.env'), text)

  test('a closed set, never a path', () => {
    expect(parseSpeechModel('default')).toBe('default')
    expect(parseSpeechModel('alt')).toBe('alt')
    for (const bad of ['', 'ALT', ' alt', 'turbo', '/models/x.bin', '../x', 'toString', 'length']) expect(parseSpeechModel(bad)).toBeNull()
  })

  test('read per call; absent, empty, missing bot and unsafe name are all default', async () => {
    expect(await readBotSpeechModel(home, 'abot')).toBe('default')
    await put('BOT_DIR=/x\n')
    expect(await readBotSpeechModel(home, 'abot')).toBe('default')
    await put('SPEECH_MODEL=alt\n')
    expect(await readBotSpeechModel(home, 'abot')).toBe('alt')
    await put("SPEECH_MODEL='alt'\n")
    expect(await readBotSpeechModel(home, 'abot')).toBe('alt')
    await put('#SPEECH_MODEL=alt\n')
    expect(await readBotSpeechModel(home, 'abot')).toBe('default')
    await put('SPEECH_MODEL=\n')
    expect(await readBotSpeechModel(home, 'abot')).toBe('default')
    expect(await readBotSpeechModel(home, null)).toBe('default')
    await writeFile(join(home, 'outside.env'), 'SPEECH_MODEL=alt\n')
    expect(await readBotSpeechModel(home, '../outside')).toBe('default')
  })

  test('an unknown value is default and logged, without echoing it', async () => {
    const lines: string[] = []
    await put('SPEECH_MODEL=/etc/passwd\n')
    expect(await readBotSpeechModel(home, 'abot', l => lines.push(l))).toBe('default')
    expect(lines).toHaveLength(1)
    expect(lines[0]).not.toContain('passwd')
  })

  test('setLiveEnvLine changes one line and keeps every other byte', () => {
    expect(setLiveEnvLine('A=1\nSPEECH_MODEL=default\nB=2\n\n', 'SPEECH_MODEL', 'alt')).toBe('A=1\nSPEECH_MODEL=alt\nB=2\n\n')
    expect(setLiveEnvLine('A=1\r\nSPEECH_MODEL=default\r\nB=2', 'SPEECH_MODEL', 'alt')).toBe('A=1\r\nSPEECH_MODEL=alt\r\nB=2')
    expect(setLiveEnvLine('A=1', 'SPEECH_MODEL', 'alt')).toBe('A=1\nSPEECH_MODEL=alt\n')
    expect(setLiveEnvLine('', 'SPEECH_MODEL', 'alt')).toBe('SPEECH_MODEL=alt\n')
    // a commented-out line is left alone
    expect(setLiveEnvLine('# SPEECH_MODEL=default\n', 'SPEECH_MODEL', 'alt')).toBe('# SPEECH_MODEL=default\nSPEECH_MODEL=alt\n')
    expect(() => setLiveEnvLine('SPEECH_MODEL=alt\nSPEECH_MODEL=default\n', 'SPEECH_MODEL', 'alt')).toThrow(/2 times/)
  })
})
