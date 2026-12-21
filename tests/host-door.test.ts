// The front door of the Host (src/host/index.ts), on a made-up home in a temp folder.

import { expect, test } from 'bun:test'
import { mkdirSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { isMaintainerBot, isMaintainerEnv, MAINTAINER_ROLE, maintainerOf, ROLE_KEY } from '../src/host/index.ts'
import { mkdtempSync } from './tmp.ts'

function home(agents: Record<string, string>) {
  const h = mkdtempSync('/tmp/host-door-')
  mkdirSync(join(h, 'bots'))
  for (const [name, env] of Object.entries(agents)) writeFileSync(join(h, 'bots', `${name}.env`), env)
  return h
}

test('the Host is the agent whose settings give it the role, whatever it is called', () => {
  const h = home({ helperbot: 'BOT_CMD=claude\n', caretaker: `${ROLE_KEY}=${MAINTAINER_ROLE}\nBOT_CMD=claude\n` })
  expect(maintainerOf(h)?.name).toBe('caretaker')
  expect([isMaintainerBot(h, 'caretaker'), isMaintainerBot(h, 'helperbot'), isMaintainerBot(h, 'nobody')]).toEqual([true, false, false])
})

test('an agent only called host is not the Host, and a computer without one has none', () => {
  const h = home({ host: 'BOT_CMD=claude\n' })
  expect(maintainerOf(h)).toBe(null)
  expect(isMaintainerBot(h, 'host')).toBe(false)
  expect(maintainerOf(mkdtempSync('/tmp/host-door-empty-'))).toBe(null)
})

test('the role is read from the settings alone', () => {
  expect(isMaintainerEnv({ [ROLE_KEY]: MAINTAINER_ROLE })).toBe(true)
  expect(isMaintainerEnv({ [ROLE_KEY]: 'helper' })).toBe(false)
  expect(isMaintainerEnv({})).toBe(false)
})
