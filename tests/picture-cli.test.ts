// `seeyourai picture show | options | set`: who may set, the shared check and save, and the chooser's "Let it choose".

import { afterEach, beforeEach, describe, expect, test } from 'bun:test'
import { mkdtemp } from './tmp.ts'
import { mkdir, readdir, rm, stat, writeFile, readFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { createElement } from 'react'
import { renderToStaticMarkup } from 'react-dom/server'
import { pictureTarget, runPictureCli } from '../src/pictures/cli.ts'
import { applyPicture, applyPictureFile, PictureError } from '../src/pictures/set.ts'
import { MAX_PICTURE_IMAGE_BYTES } from '../src/pictures/view.ts'
import { chooseState, letItChooseMessage } from '../src/ui/bot-picture.ts'

// By a computed path, so the server's typecheck does not read browser code (as picture-picker.test.ts does).
const ui = (f: string) => import(`../src/ui/${f}`)

let home: string
let botsDir: string
beforeEach(async () => {
  home = await mkdtemp(join(tmpdir(), 'picture-cli-'))
  botsDir = join(home, 'bots')
  await mkdir(botsDir, { recursive: true })
  await writeFile(join(botsDir, 'helperbot.env'), `BOT_NAME=helperbot\nBOT_DIR=${join(home, 'helperbot')}\nBOT_PICTURE=text:HB:teal\n`)
  await writeFile(join(botsDir, 'otherbot.env'), `BOT_NAME=otherbot\nBOT_DIR=${join(home, 'otherbot')}\n`)
  await writeFile(join(botsDir, 'kidbot.env'), `BOT_NAME=kidbot\nBOT_DIR=${join(home, 'kidbot')}\nBOT_CMD=claude --restricted\n`)
  for (const b of ['helperbot', 'otherbot', 'kidbot']) await mkdir(join(home, b), { recursive: true })
})
afterEach(() => rm(home, { recursive: true, force: true }))

const run = async (args: string[], env: Record<string, string | undefined> = {}) => {
  let text = ''
  const code = await runPictureCli({ args, env, home, botsDir, write: s => { text += s } })
  return { code, text }
}
const kept = async (bot: string) => (await readFile(join(botsDir, `${bot}.env`), 'utf8')).match(/^BOT_PICTURE=(.*)$/m)?.[1]?.replace(/^'|'$/g, '') ?? ''

describe('picture set', () => {
  test('an agent sets its own emoji, letters and avatar', async () => {
    const env = { BOT_NAME: 'helperbot' }
    expect((await run(['set', '--emoji', '🦊', '--color', 'amber'], env)).code).toBe(0)
    expect(await kept('helperbot')).toBe('emoji:🦊:amber')
    expect((await run(['set', '--letters', 'hb', '--color', 'sky'], env)).code).toBe(0)
    expect(await kept('helperbot')).toBe('text:HB:sky')
    expect((await run(['set', '--avatar', 'eyebot'], env)).code).toBe(0)
    expect(await kept('helperbot')).toBe('avatar')
    expect((await run(['show'], env)).text).toContain('helperbot: avatar')
  })
  test('an agent naming another agent is refused, and nothing changes', async () => {
    const r = await run(['set', '--bot', 'otherbot', '--emoji', '🦊', '--color', 'amber'], { BOT_NAME: 'helperbot' })
    expect(r.code).toBe(1)
    expect(r.text).toContain('only its own')
    expect(await kept('otherbot')).toBe('')
    expect(await kept('helperbot')).toBe('text:HB:teal')
  })
  test('a clone or a job may not', async () => {
    for (const env of [{ BOT_NAME: 'helperbot', SEEYOURAI_INSTANCE: 'i-1' }, { BOT_NAME: 'helperbot', SEEYOURAI_JOB: 'j-1' }]) {
      const r = await run(['set', '--emoji', '🦊', '--color', 'amber'], env)
      expect(r.code).toBe(1)
      expect(r.text).toContain('clone or a job')
    }
    expect(await kept('helperbot')).toBe('text:HB:teal')
  })
  test('a locked-down agent is refused plainly; its owner at a terminal may set it', async () => {
    const r = await run(['set', '--emoji', '🦊', '--color', 'amber'], { BOT_NAME: 'kidbot' })
    expect(r.code).toBe(1)
    expect(r.text).toContain('locked down')
    expect(await kept('kidbot')).toBe('')
    expect((await run(['set', '--bot', 'kidbot', '--emoji', '🦊', '--color', 'amber'])).code).toBe(0)
    expect(await kept('kidbot')).toBe('emoji:🦊:amber')
  })
  test('the owner names one with --bot, and must name one', async () => {
    expect((await run(['set', '--bot', 'otherbot', '--letters', 'ob', '--color', 'rose'])).code).toBe(0)
    expect(await kept('otherbot')).toBe('text:OB:rose')
    expect((await run(['set', '--letters', 'ob', '--color', 'rose'])).code).toBe(1)
  })
  test('an unknown avatar id, a bad colour, a bad emoji, bad letters and mixed forms change nothing', async () => {
    const env = { BOT_NAME: 'helperbot' }
    const unknown = await run(['set', '--avatar', 'robot9'], env)
    expect(unknown.text).toContain("unknown avatar 'robot9'")
    expect(unknown.text).toContain('eyebot')
    expect((await run(['set', '--emoji', '🦊', '--color', 'plaid'], env)).text).toContain('color must be one of')
    expect((await run(['set', '--emoji', 'ab', '--color', 'amber'], env)).text).toContain('exactly one emoji')
    expect((await run(['set', '--letters', 'abc', '--color', 'amber'], env)).text).toContain('one or two letters')
    expect((await run(['set', '--emoji', '🦊', '--letters', 'ab', '--color', 'amber'], env)).code).toBe(2)
    expect((await run(['set', '--avatar', 'own'], env)).code).toBe(2) // no model of its own installed
    expect((await run(['set', '--avatar', 'eyebot', '--color', 'amber'], env)).code).toBe(2)
    expect((await run(['set', '--image', 'x.png'], env)).code).toBe(2) // no such form: a file is --file
    expect(await kept('helperbot')).toBe('text:HB:teal')
  })
  test('options lists the avatar ids, colours and limits; an agent with its own model is offered that one', async () => {
    const env = { BOT_NAME: 'helperbot' }
    const o = (await run(['options'], env)).text
    expect(o).toContain('eyebot')
    expect(o).toContain('amber')
    expect(o).toContain('one or two letters or digits')
    const glb = new Uint8Array(12)
    new DataView(glb.buffer).setUint32(0, 0x46546c67, true)
    new DataView(glb.buffer).setUint32(4, 2, true)
    new DataView(glb.buffer).setUint32(8, 12, true)
    await writeFile(join(home, 'helperbot', 'avatar.vrm'), glb)
    expect((await run(['options'], env)).text).toContain('own:')
    expect((await run(['set', '--avatar', 'own'], env)).code).toBe(0)
    expect((await run(['set', '--avatar', 'eyebot'], env)).code).toBe(2)
  })
})

describe('one shared check and save', () => {
  test('the dashboard route and the command both use applyPicture', async () => {
    expect(await applyPicture(botsDir, 'helperbot', { kind: 'emoji', emoji: '🦊', color: 'amber' })).toBe('emoji:🦊:amber')
    await expect(applyPicture(botsDir, 'helperbot', { kind: 'emoji', emoji: 'x', color: 'amber' })).rejects.toBeInstanceOf(PictureError)
    expect(await kept('helperbot')).toBe('emoji:🦊:amber') // the earlier picture is kept
    expect(await applyPicture(botsDir, 'helperbot', { kind: 'none' })).toBe('')
    const route = await Bun.file(new URL('../src/pictures/routes.ts', import.meta.url)).text()
    expect(route).toContain('applyPicture(')
    expect(route).not.toContain('checkPicture')
    expect(await Bun.file(new URL('../src/pictures/cli.ts', import.meta.url)).text()).toContain('applyPicture(')
  })
  test('pictureTarget: an agent is itself; the owner names one', () => {
    expect(pictureTarget({ BOT_NAME: 'helperbot' }, undefined, true)).toEqual({ name: 'helperbot' })
    expect(pictureTarget({}, 'otherbot', true)).toEqual({ name: 'otherbot' })
    expect('refusal' in pictureTarget({ CLAUDECODE: '1' }, 'otherbot', true)).toBe(true)
  })
})

describe('Let it choose', () => {
  test('states: ready, stopped, asked, chose', () => {
    const base = { bot: 'helperbot', running: true, askedFrom: null, current: 'avatar' }
    expect(chooseState(base).kind).toBe('ready')
    expect(chooseState({ ...base, running: false })).toMatchObject({ kind: 'unavailable', why: expect.stringContaining('stopped') })
    expect(chooseState({ ...base, askedFrom: 'avatar' })).toMatchObject({ kind: 'asked', text: expect.stringContaining('Asked helperbot to choose') })
    expect(chooseState({ ...base, askedFrom: 'avatar', current: 'emoji:🦊:amber' }).kind).toBe('chose')
  })
  test('the message is plain words naming the command', () => {
    const m = letItChooseMessage()
    expect(m).toContain('seeyourai picture options')
    expect(m).toContain('seeyourai picture set')
    expect(m).toContain('one line')
  })
  test('the button shows for a running agent, not without the agent, and says so for a stopped one', async () => {
    const { PicturePicker } = (await ui('components/PicturePicker.tsx')) as { PicturePicker: (p: { bot: string; agent?: { running: boolean } }) => import('react').ReactElement }
    const h = (agent?: { running: boolean }) => renderToStaticMarkup(createElement(PicturePicker, { bot: 'helperbot', agent }))
    expect(h()).not.toContain('Let it choose')
    expect(h({ running: true })).toContain('Let it choose')
    const stopped = h({ running: false })
    expect(stopped).toContain('helperbot is stopped')
    expect(stopped).toContain('disabled')
    const src = await Bun.file(new URL('../src/ui/components/PicturePicker.tsx', import.meta.url)).text()
    expect(src).toContain('api.chatSend(bot, THREAD, letItChooseMessage())')
  })
})

describe('picture set --file', () => {
  const env = { BOT_NAME: 'helperbot' }
  const png = (fill = 5, size = 200) => {
    const b = new Uint8Array(size).fill(fill)
    b.set([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 0, 0, 0, 13, 0x49, 0x48, 0x44, 0x52], 0)
    return b
  }
  const jpeg = new Uint8Array(64).fill(4)
  jpeg.set([0xff, 0xd8, 0xff], 0)
  const webp = new Uint8Array(64).fill(3)
  webp.set(new TextEncoder().encode('RIFF'), 0)
  new DataView(webp.buffer).setUint32(4, 56, true)
  webp.set(new TextEncoder().encode('WEBPVP8 '), 8)
  const file = async (name: string, bytes: Uint8Array | string) => {
    const p = join(home, name)
    await writeFile(p, bytes)
    return p
  }
  const stored = async (name: string) => new Uint8Array(await readFile(join(home, 'helperbot', name)))
  const inFolder = async () => (await readdir(join(home, 'helperbot'))).sort()

  test('a PNG, JPG or WebP is stored beside the agent and chosen; the type is its bytes', async () => {
    for (const [bytes, name] of [[png(), 'agent-picture.png'], [jpeg, 'agent-picture.jpg'], [webp, 'agent-picture.webp']] as const) {
      const r = await run(['set', '--file', await file('logo.bin', bytes)], env)
      expect(r).toEqual({ code: 0, text: 'helperbot now wears image\n' })
      expect(await stored(name)).toEqual(bytes)
      expect(await inFolder()).toEqual([name])
      expect(await kept('helperbot')).toBe('image')
    }
    expect((await run(['show'], env)).text).toBe('helperbot: image (a still picture kept beside the agent)\n')
  })
  test('a refused file leaves the old picture and setting as they were, and exits 1', async () => {
    expect((await run(['set', '--file', await file('old.png', png())], env)).code).toBe(0)
    const declaration = await readFile(join(botsDir, 'helperbot.env'))
    await mkdir(join(home, 'folder'))
    expect(Bun.spawnSync(['mkfifo', join(home, 'pipe')]).exitCode).toBe(0)
    const cases: [string, string][] = [
      [join(home, 'missing.png'), 'no file at'],
      [join(home, 'folder'), 'is not a file'],
      [join(home, 'pipe'), 'is not a file'],
      [await file('empty.png', ''), 'is empty'],
      [await file('logo.svg', '<svg xmlns="http://www.w3.org/2000/svg"/>'), 'SVG is not allowed'],
      [await file('moving.gif', 'GIF89a-and-more-bytes'), 'animated image'],
      [await file('huge.png', png(1, MAX_PICTURE_IMAGE_BYTES + 1)), 'at most 4 MB'],
      ['', 'no file at'],
    ]
    for (const [path, words] of cases) {
      const r = await run(['set', '--file', path], env)
      expect(r.code).toBe(1)
      expect(r.text).toContain(words)
    }
    expect(await inFolder()).toEqual(['agent-picture.png'])
    expect(await stored('agent-picture.png')).toEqual(png())
    expect(await readFile(join(botsDir, 'helperbot.env'))).toEqual(declaration)
  })
  test('a setting that cannot be saved puts the old image back', async () => {
    const old = join(home, 'helperbot', 'agent-picture.png')
    await writeFile(old, png())
    const before = (await stat(old)).mtimeMs
    const broken = await file('not-a-folder', 'x')
    for (const [bytes, label] of [[jpeg, 'another type'], [png(9), 'the same type']] as const) {
      // The declarations folder is a file: the image is stored, then setting the kind fails.
      await expect(applyPictureFile(broken, 'helperbot', join(home, 'helperbot'), await file('new.bin', bytes)), label).rejects.toThrow()
      expect(await inFolder()).toEqual(['agent-picture.png'])
      expect(await stored('agent-picture.png')).toEqual(png())
      expect((await stat(old)).mtimeMs).toBeCloseTo(before, -1)
    }
  })
  test('a file that cannot be stored changes nothing', async () => {
    await rm(join(home, 'helperbot'), { recursive: true })
    const r = await run(['set', '--file', await file('logo.png', png())], env)
    expect(r.code).toBe(1)
    expect(r.text).toContain('refused:')
    expect(await kept('helperbot')).toBe('text:HB:teal')
  })
  test('--file goes with no other form', async () => {
    const path = await file('logo.png', png())
    for (const other of [['--emoji', '🦊'], ['--letters', 'ab'], ['--avatar', 'eyebot'], ['--color', 'amber']]) {
      const r = await run(['set', '--file', path, ...other], env)
      expect(r.code).toBe(2)
      expect(r.text).toContain('--file takes no')
    }
    expect(await inFolder()).toEqual([])
    expect(await kept('helperbot')).toBe('text:HB:teal')
  })
  test('the same people may as for the other forms', async () => {
    const path = await file('logo.png', png())
    for (const [args, who] of [
      [['--bot', 'otherbot'], env],
      [[], { ...env, SEEYOURAI_JOB: 'j-1' }],
      [[], { BOT_NAME: 'kidbot' }],
    ] as const) expect((await run(['set', '--file', path, ...args], who)).code).toBe(1)
    expect(await inFolder()).toEqual([])
    expect(await kept('otherbot')).toBe('')
    expect((await run(['set', '--bot', 'otherbot', '--file', path])).code).toBe(0)
    expect(await kept('otherbot')).toBe('image')
  })
  test('options says the types, the size and the shape; the chooser message names --file', async () => {
    const o = (await run(['options'], env)).text
    expect(o).toContain('still JPG, PNG or WebP of up to 4 MB')
    expect(o).toContain('square')
    expect(letItChooseMessage()).toContain('--file')
  })
})
