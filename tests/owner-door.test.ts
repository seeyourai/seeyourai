// Telling the owner (src/owner/index.ts): what it promises, for the real one and for the fake that other tests use. The real
// one speaks through the owner's own command (NOTIFY_CMD), here a script that writes to a file: nothing leaves this computer.

import { describe, expect, test } from 'bun:test'
import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { fakeOwner } from '../src/owner/fake.ts'
import { ownerHere, ownerOf } from '../src/owner/index.ts'
import { makeTestCtx } from './fixtures/test-ctx.ts'
import { mkdtempSync } from './tmp'

function real(how: 'works' | 'fails' | 'none') {
  const dir = mkdtempSync('owner-door-')
  const said = join(dir, 'said')
  const cmd = join(dir, 'tell-owner')
  writeFileSync(cmd, how === 'fails' ? '#!/bin/sh\nexit 1\n' : `#!/bin/sh\nprintf '%s\\n' "$1" >> "${said}"\n`, { mode: 0o755 })
  const bots = join(dir, 'bots')
  mkdirSync(join(dir, 'helperbot'), { recursive: true })
  mkdirSync(bots)
  writeFileSync(join(bots, 'helperbot.env'), `BOT_NAME=helperbot\nBOT_DIR=${join(dir, 'helperbot')}\n${how === 'none' ? '' : `NOTIFY_CMD=${cmd}\n`}`)
  const agent = { ...makeTestCtx('helperbot', { botDir: join(dir, 'helperbot') }), notifyCmd: how === 'none' ? undefined : cmd, telegramBotToken: undefined, operatorChatId: undefined }
  const here = ownerHere(dir, dir)
  return { ...ownerOf(agent), alert: here.alert, here, told: () => (existsSync(said) ? readFileSync(said, 'utf8').trim().split('\n') : []) }
}
const fake = (how: 'works' | 'none') => { const o = fakeOwner({ reachable: how === 'works' }); return { ...o, told: () => o.told } }

for (const [name, make] of [['the real owner channel', real], ['the fake', fake]] as const) {
  describe(name, () => {
    test('tell hands over the message, and says so', async () => {
      const o = make('works')
      expect(o.reachable()).toBe(true)
      expect(await o.tell('The build is green.')).toBe(true)
      expect(o.told()).toEqual(['The build is green.'])
    })

    test('no way to reach the owner: false, not an error', async () => {
      const o = make('none')
      expect(o.reachable()).toBe(false)
      expect(await o.tell('hello')).toBe(false)
      expect(o.told()).toEqual([])
    })

    test('nothing to say is not sent', async () => {
      const o = make('works')
      expect(await o.tell('')).toBe(false)
      expect(o.told()).toEqual([])
    })

    test('the same alert is said once within the cooldown; another one, or cooldown 0, is said', async () => {
      const o = make('works')
      expect(await o.alert('disk full', { dedupKey: 'disk' })).toBe(true)
      expect(await o.alert('disk full', { dedupKey: 'disk' })).toBe(false)
      expect(await o.alert('clock stopped', { dedupKey: 'clock' })).toBe(true)
      expect(await o.alert('disk full', { dedupKey: 'disk', cooldownMs: 0 })).toBe(true)
      expect(o.told()).toEqual(['disk full', 'clock stopped', 'disk full'])
    })
  })
}

test('a channel that fails: tell is false, and it does not throw', async () => {
  const o = real('fails')
  expect(o.reachable()).toBe(true)
  expect(await o.tell('hello')).toBe(false)
})

test('as this computer: through the first agent that can, null when none can', async () => {
  const o = real('works')
  expect(await o.here.tell('A worker wants to join.')).toBe(true)
  expect(o.told()).toEqual(['A worker wants to join.'])
  expect((await o.here.speaker())?.botName).toBe('helperbot')
  expect(await o.here.speaker(() => false)).toBeNull()
  expect(await real('none').here.tell('x')).toBeNull()
})
