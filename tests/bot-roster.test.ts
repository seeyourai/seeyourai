// The roster (src/agents/roster.ts): which files are declarations, in which order,
// what an unreadable folder or file becomes, and how declared bots and a folder of
// brains make one list.

import { afterAll, beforeAll, describe, expect, test } from 'bun:test'
import { mkdirSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import {
  botRefs,
  botRoster,
  resolveBotRef,
  sessionOf,
} from '../src/agents/roster.ts'
import { botEnvPath, botsDirOf, declaredFiles, declaredFilesIn, readDeclared, type RosterFs } from '../src/lib/core/declared.ts'
import { mkdtempSync } from './tmp'

describe('one declaration', () => {
  test('where it is, and its session', () => {
    expect(botsDirOf('/h')).toBe('/h/bots')
    expect(botEnvPath('/h/bots', 'pip')).toBe('/h/bots/pip.env')
    expect(sessionOf('pip', {})).toBe('pip')
    expect(sessionOf('pip', { TMUX_SESSION: '' })).toBe('pip')
    expect(sessionOf('pip', { TMUX_SESSION: 'pip-2' })).toBe('pip-2')
  })
})

describe('declaredFilesIn', () => {
  const entries = ['zed.env', 'notes.md', 'a.env', 'a-b.env', 'x.env.bak', 'pip.journal.md']

  test('only .env files count', () => {
    expect(declaredFilesIn('/b', entries, { sort: false }).map(f => f.name)).toEqual(['zed', 'a', 'a-b'])
  })

  test('sorted by file name, not by bot name', () => {
    // 'a-b.env' < 'a.env' because '-' < '.'; by bot name 'a' would come first.
    expect(declaredFilesIn('/b', entries, { sort: true })).toEqual([
      { name: 'a-b', envPath: '/b/a-b.env' },
      { name: 'a', envPath: '/b/a.env' },
      { name: 'zed', envPath: '/b/zed.env' },
    ])
  })

  test('does not change the listing it is given', () => {
    const copy = [...entries]
    declaredFilesIn('/b', copy, { sort: true })
    expect(copy).toEqual(entries)
  })
})

// A file system in memory: `null` contents is a file that cannot be read.
const memFs = (files: Record<string, string | null>, dirs: Record<string, string[]>): RosterFs => ({
  readdir: async d => {
    if (!(d in dirs)) throw Object.assign(new Error('ENOENT'), { code: 'ENOENT' })
    return [...dirs[d]!]
  },
  readFile: async p => {
    const t = files[p]
    if (t === undefined || t === null) throw Object.assign(new Error(`EACCES ${p}`), { code: 'EACCES' })
    return t
  },
})

describe('declaredFiles and readDeclared', () => {
  const fs = memFs({ '/b/ok.env': 'BOT_DIR=/x\nTMUX_SESSION=s\n', '/b/bad.env': null }, { '/b': ['ok.env', 'bad.env', 'README'] })

  test('a folder that cannot be read is null, not an empty list', async () => {
    expect(await declaredFiles('/nope', { sort: true, fs })).toBeNull()
    expect(await readDeclared('/nope', { sort: true, unreadable: 'empty', fs })).toBeNull()
  })

  test('an unreadable file is left out, empty, or fails the read, as asked', async () => {
    expect((await readDeclared('/b', { sort: false, unreadable: 'skip', fs }))!.map(d => d.name)).toEqual(['ok'])
    expect(await readDeclared('/b', { sort: true, unreadable: 'empty', fs })).toEqual([
      { name: 'bad', envPath: '/b/bad.env', env: {} },
      { name: 'ok', envPath: '/b/ok.env', env: { BOT_DIR: '/x', TMUX_SESSION: 's' } },
    ])
    expect(readDeclared('/b', { sort: true, unreadable: 'throw', fs })).rejects.toThrow('EACCES /b/bad.env')
  })
})

describe('every bot: declared and in a folder of brains', () => {
  let home = ''
  beforeAll(() => {
    home = mkdtempSync(join(tmpdir(), 'syai-roster-'))
    const brains = join(home, 'brains')
    for (const b of ['zeta', 'alpha', 'shared']) mkdirSync(join(brains, b, 'schedules'), { recursive: true })
    mkdirSync(join(brains, 'not-a-bot'))
    writeFileSync(join(brains, 'loose-file'), '')
    mkdirSync(join(home, 'bots'))
    // Declared at the same folder as the scanned 'shared' brain: one bot.
    writeFileSync(join(home, 'bots', 'declared-shared.env'), `BOT_DIR=${brains}/shared\nSCHEDULE_DELIVERY=channel\n`)
    writeFileSync(join(home, 'bots', 'beta.env'), `BOT_DIR=${home}/beta-dir\nTMUX_SESSION=beta-s\nHEARTBEAT=off\n`)
    writeFileSync(join(home, 'bots', 'noted.env'), 'HEARTBEAT=off\n') // no BOT_DIR: its clone under checkouts/
  })
  afterAll(() => rmSync(home, { recursive: true, force: true }))

  test('the union, in name order; a brain also declared keeps the scanned name and is followed', async () => {
    const refs = await botRefs({ botsDir: join(home, 'brains'), seeyouraiHome: home, includeDeclared: true })
    expect(refs).toEqual([
      { name: 'alpha', dir: join(home, 'brains', 'alpha'), session: 'alpha' },
      { name: 'beta', dir: join(home, 'beta-dir'), session: 'beta-s', followed: undefined },
      { name: 'noted', dir: join(home, 'checkouts', 'noted'), session: 'noted', followed: undefined },
      { name: 'shared', dir: join(home, 'brains', 'shared'), session: 'shared', followed: 'declared-shared' },
      { name: 'zeta', dir: join(home, 'brains', 'zeta'), session: 'zeta' },
    ])
  })

  test('declared bots only with a home and includeDeclared', async () => {
    expect((await botRefs({ seeyouraiHome: home })).length).toBe(0)
    expect((await botRefs({ includeDeclared: true })).length).toBe(0)
    expect((await botRefs({ seeyouraiHome: home, includeDeclared: true })).map(r => r.name)).toEqual(['beta', 'declared-shared', 'noted'])
  })

  test('one bot by name, and whether each runs, asked by its session', async () => {
    const opts = { seeyouraiHome: home, includeDeclared: true }
    expect((await resolveBotRef('beta', opts))?.session).toBe('beta-s')
    expect(await resolveBotRef('nope', opts)).toBeNull()
    const asked: string[] = []
    const roster = await botRoster({ ...opts, hasSession: async s => (asked.push(s), s === 'beta-s') })
    expect(roster.map(b => [b.name, b.running])).toEqual([['beta', true], ['declared-shared', false], ['noted', false]])
    expect(asked).toEqual(['beta-s', 'declared-shared', 'noted'])
  })
})
