// lib/voice/bot-voice: the `voice` section of a bot's memory/page.json, and nothing else.

import { afterEach, beforeEach, describe, expect, test } from 'bun:test'
import { mkdir, rm, symlink, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { botVoice, PAGE_MAX_BYTES, type BotVoice } from '../src/lib/voice/bot-voice.ts'
import { mkdtemp } from './tmp'

const VOICES = ['kokoro:af_heart', 'amy']
const NONE = { name: null, pitch: null, rate: null }
let base: string
let dir: string
beforeEach(async () => { base = await mkdtemp(join(tmpdir(), 'bot-voice-')); dir = join(base, 'bot'); await mkdir(join(dir, 'memory'), { recursive: true }) })
afterEach(async () => { await rm(base, { recursive: true, force: true }) })
const page = (text: string) => writeFile(join(dir, 'memory', 'page.json'), text)
const read = () => botVoice(dir, VOICES)

// What a bot's memory/page.json says, and the voice it gets: a name only if it is installed
// (spaces trimmed, case must match), pitch and rate clamped to 0.5-2, anything malformed ignored.
const GOLDEN: [string, BotVoice][] = [
  ['{"voice":{"name":"kokoro:af_heart","pitch":1.1,"rate":0.95}}', { name: 'kokoro:af_heart', pitch: 1.1, rate: 0.95 }],
  ['{"voice":{"name":" amy "}}', { name: 'amy', pitch: null, rate: null }],
  ['{"voice":{"name":"AMY"}}', NONE],
  ['{"voice":{"name":"not-installed","pitch":1}}', { name: null, pitch: 1, rate: null }],
  ['{"voice":{"name":["amy"],"pitch":"1","rate":null}}', NONE],
  ['{"voice":{"pitch":99,"rate":-1}}', { name: null, pitch: 2, rate: 0.5 }],
  ['{"voice":{"pitch":0.5,"rate":2}}', { name: null, pitch: 0.5, rate: 2 }],
  ['{"voice":{"pitch":1e400}}', NONE],
  ['{"title":"x","background":{"image":"gone.png"},"voice":{"rate":1}}', { name: null, pitch: null, rate: 1 }],
  ['﻿{"voice":{"pitch":1}}', { name: null, pitch: 1, rate: null }],
  ['{"voice":[]}', NONE], ['{"voice":null}', NONE], ['{"voice":"amy"}', NONE], ['[]', NONE], ['null', NONE], ['5', NONE], ['', NONE], ['{', NONE],
  ['{"__proto__":{"voice":{"pitch":1}}}', NONE], ['{"voice":{"__proto__":{"pitch":1}}}', NONE],
]

describe('botVoice', () => {
  test('the same answers as before', async () => {
    for (const [text, want] of GOLDEN) {
      await page(text)
      expect([text, await read()]).toEqual([text, want])
    }
  })

  test('file rules: size cap, regular file, inside memory/, and never an error', async () => {
    expect(await read()).toEqual(NONE)
    const body = '{"voice":{"pitch":1}}'
    await page(body + ' '.repeat(PAGE_MAX_BYTES - body.length))
    expect((await read()).pitch).toBe(1)
    await page(body + ' '.repeat(PAGE_MAX_BYTES - body.length + 1))
    expect(await read()).toEqual(NONE)
    const f = join(dir, 'memory', 'page.json')
    await rm(f); await mkdir(f)
    expect(await read()).toEqual(NONE)
    await rm(f, { recursive: true })
    await writeFile(join(base, 'outside.json'), body)
    await symlink(join(base, 'outside.json'), f)
    expect(await read()).toEqual(NONE)
    await rm(f)
    await writeFile(join(dir, 'memory', 'other.json'), body)
    await symlink('other.json', f)
    expect((await read()).pitch).toBe(1)
    // memory/ itself a link to somewhere else: not inside.
    await rm(join(dir, 'memory'), { recursive: true })
    await mkdir(join(base, 'elsewhere'))
    await writeFile(join(base, 'elsewhere', 'page.json'), body)
    await symlink(join(base, 'elsewhere'), join(dir, 'memory'))
    expect(await read()).toEqual(NONE)
    expect(await botVoice(join(base, 'nope'), VOICES)).toEqual(NONE)
  })
})
