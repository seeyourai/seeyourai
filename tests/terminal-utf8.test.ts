// tmux draws every non-ASCII character as "_" for a client it does not think speaks UTF-8,
// and a daemon under launchd often has no locale at all.

import { afterAll, beforeAll, describe, expect, test } from 'bun:test'
import { needs } from './helpers/capabilities.ts'
import { clientEnv } from '../src/commands/terminal-ws.ts'
import { attachArgs } from '../src/lib/system/tmux-attach.ts'
import { capturePane, newSession, sendKeysLiteral } from '../src/lib/system/tmux.ts'
import { killTestServer } from './tmux-sandbox.ts'
import { mkdtempSync } from './tmp'

describe('the full terminal is a UTF-8 client', () => {
  test('attaches with -u', () => {
    expect(attachArgs('alphabot')).toEqual(['tmux', '-u', 'attach-session', '-t', '=alphabot'])
  })

  test('gets a UTF-8 locale when the daemon has none, and keeps one it has', () => {
    const saved = { LANG: process.env.LANG, LC_ALL: process.env.LC_ALL, LC_CTYPE: process.env.LC_CTYPE }
    try {
      delete process.env.LC_ALL
      delete process.env.LC_CTYPE
      delete process.env.LANG
      expect(clientEnv().LANG).toBe('en_US.UTF-8')
      process.env.LANG = 'C'
      expect(clientEnv().LANG).toBe('en_US.UTF-8')
      process.env.LANG = 'de_DE.UTF-8'
      expect(clientEnv().LANG).toBe('de_DE.UTF-8')
    } finally {
      for (const [k, v] of Object.entries(saved)) {
        if (v === undefined) delete process.env[k]
        else process.env[k] = v
      }
    }
  })
})

const hasTmux = Bun.which('tmux') !== null
needs('tmux').describe.skipIf(!hasTmux)('Watch & type (capture-pane)', () => {
  const sockDir = mkdtempSync('/tmp/bht-utf8-')
  const before = { dir: process.env.TMUX_TMPDIR, lang: process.env.LANG, all: process.env.LC_ALL, ctype: process.env.LC_CTYPE }
  beforeAll(() => {
    process.env.TMUX_TMPDIR = sockDir
    delete process.env.LC_ALL
    delete process.env.LC_CTYPE
    process.env.LANG = 'C'
  })
  afterAll(async () => {
    await killTestServer(sockDir)
    for (const [k, v] of [['TMUX_TMPDIR', before.dir], ['LANG', before.lang], ['LC_ALL', before.all], ['LC_CTYPE', before.ctype]] as const) {
      if (v === undefined) delete process.env[k]
      else process.env[k] = v
    }
  })

  test('shows ✔ and ❯ with no locale set', async () => {
    expect(await newSession('utf8bot', { cwd: '/', command: ['cat'] })).toBe(true)
    await sendKeysLiteral('utf8bot', '✔ done ❯')
    let text = ''
    for (let i = 0; i < 50 && !text.includes('done'); i++) {
      text = (await capturePane('utf8bot')) ?? ''
      if (!text.includes('done')) await Bun.sleep(50)
    }
    expect(text).toContain('✔ done ❯')
  })
})
