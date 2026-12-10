// Where a new bot's folder goes: <brain>/agents/<its ID>. Temp homes only.

import { beforeEach, describe, expect, test } from 'bun:test'
import { mkdirSync, realpathSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { BOT_ID_RE } from '../src/lib/bot/bot-id.ts'
import { planBot } from '../src/commands/bot-new.ts'
import { brainRoot } from '../src/lib/core/brain-root.ts'
import { usernameFromName } from '../src/lib/bot/display-name.ts'
import { mkdtempSync } from './tmp'

let root: string
let user: string
let sy: string

beforeEach(() => {
  root = realpathSync(mkdtempSync(join(tmpdir(), 'syai-botsfolder-')))
  user = join(root, 'user')
  sy = join(user, '.seeyourai')
  mkdirSync(join(sy, 'bots'), { recursive: true })
})

describe('a new bot', () => {
  const deps = () => ({
    seeyouraiHome: sy, harnessDir: join(root, 'harness'), home: user, shortcut: null,
    hasSession: async () => false, which: () => null,
    clone: async () => { throw new Error('no cloning here') },
    ready: { which: () => '/usr/bin/claude', path: async () => null },
  })
  const ask = { name: 'gardenbot', purpose: 'Keeps the garden log.', where: 'new' as const, consent: true }

  test('a new folder is <brain>/agents/<its ID>, the brain from BRAIN_ROOT; a typed folder is honoured', async () => {
    const a = await planBot(ask, deps())
    expect(a.id).toMatch(BOT_ID_RE)
    expect(a.dir).toBe(join(brainRoot(sy, {}), 'agents', a.id))
    const agents = join(root, 'agents')
    writeFileSync(join(sy, 'config'), `BRAIN_ROOT=${agents}\n`)
    const b = await planBot({ ...ask, id: a.id }, deps())
    expect([b.id, b.dir]).toEqual([a.id, join(agents, 'agents', a.id)])
    expect((await planBot({ ...ask, dir: join(user, 'mine') }, deps())).dir).toBe(join(user, 'mine'))
  })

  test('the CLI-only existing folder still plans', async () => {
    const dir = join(user, 'mine')
    mkdirSync(dir)
    const p = await planBot({ ...ask, where: 'existing', dir }, deps())
    expect([p.dir, p.errors.dir]).toEqual([dir, undefined])
  })

  test('a made-up ID in a request is not used for the folder', async () => {
    const p = await planBot({ ...ask, id: '../../etc' }, deps())
    expect(p.id).toMatch(BOT_ID_RE)
  })
})

describe('the display name', () => {
  test('a username is derived from it', () => {
    expect(usernameFromName("Helper's Bot")).toBe('helpers-bot')
    expect(usernameFromName('  Garden  Bot 2! ')).toBe('garden-bot-2')
    expect(usernameFromName('--Ünï cøde__x')).toBe('n-c-de__x')
    expect(usernameFromName('!!!')).toBe('')
    expect(usernameFromName('a'.repeat(80))).toHaveLength(64)
  })
})
