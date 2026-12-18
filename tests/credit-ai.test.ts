// "Credit the AI in commits": one install setting (DEFAULT_CREDIT_AI) that agent and clone launches follow.

import { expect, test } from 'bun:test'
import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { CREDIT_AI_KEY, NO_CREDIT_ATTRIBUTION, creditsAi } from '../src/lib/bot/attribution.ts'
import { DEFAULT_KEYS, parseDefaultsPatch, readInstallDefaults } from '../src/lib/bot/install-defaults.ts'
import { agentSettingsFile, syncMemoryInbox } from '../src/lib/bot/memory-inbox.ts'
import { instanceArgs, mergedSettings } from '../src/lib/jobs/instance.ts'
import { checkProposedPatch } from '../src/commands/maintainer-proposals.ts'
import { writeDefaults } from '../src/commands/install-defaults.ts'
import { agentsKeepingOwnSettings } from '../src/cli/credit-ai.ts'
import { mkdtempSync } from './tmp.ts'

const home = () => mkdtempSync(join(process.env.TMPDIR ?? '/tmp', 'sya-credit-'))
const settingsOf = (a: string[]): Record<string, any> => JSON.parse(a[a.indexOf('--settings') + 1]!)
const tool = { command: 'x', args: [] as string[] }

test('the key, the default (credit) and the patch', () => {
  expect(CREDIT_AI_KEY).toBe(DEFAULT_KEYS.creditAi)
  expect(readInstallDefaults({}).creditAi).toBeNull()
  expect(readInstallDefaults({ DEFAULT_CREDIT_AI: 'off' }).creditAi).toBe(false)
  expect(parseDefaultsPatch({ creditAi: false })).toEqual({ patch: { creditAi: false } })
  expect('error' in parseDefaultsPatch({ creditAi: 'no' })).toBe(true)
  // The Host may not propose it: it is the owner's own choice.
  expect('error' in checkProposedPatch({ creditAi: false })).toBe(true)
})

test('written and read back; off is the only value that stops the credit', async () => {
  const h = home()
  expect(creditsAi(h)).toBe(true)
  await writeDefaults(h, { creditAi: false })
  expect(readFileSync(join(h, 'config'), 'utf8')).toContain('DEFAULT_CREDIT_AI=off')
  expect(creditsAi(h)).toBe(false)
  await writeDefaults(h, { creditAi: null })
  expect(creditsAi(h)).toBe(true)
})

const launch = (h: string, raw: Record<string, string>) => {
  mkdirSync(join(h, 'data', 'helperbot'), { recursive: true })
  syncMemoryInbox(raw, raw.BOT_CMD ?? 'claude', h, 'helperbot')
  const f = agentSettingsFile(h, 'helperbot')
  return existsSync(f) ? JSON.parse(readFileSync(f, 'utf8')) : null
}

test('an agent launch: off adds the attribution settings, on adds nothing', async () => {
  const h = home()
  expect(launch(h, { BOT_CMD: 'claude' }).attribution).toBeUndefined()
  await writeDefaults(h, { creditAi: false })
  expect(launch(h, { BOT_CMD: 'claude' }).attribution).toEqual({ commit: '', pr: '', sessionUrl: false })
  await writeDefaults(h, { creditAi: null })
  expect(launch(h, { BOT_CMD: 'claude' }).attribution).toBeUndefined()
})

test('an agent with its own --settings keeps them and is named', async () => {
  const h = home()
  await writeDefaults(h, { creditAi: false })
  mkdirSync(join(h, 'bots'), { recursive: true })
  writeFileSync(join(h, 'bots', 'ownbot.env'), `BOT_CMD='claude --settings /demo/own.json'\n`)
  writeFileSync(join(h, 'bots', 'plainbot.env'), `BOT_CMD='claude'\n`)
  expect(agentsKeepingOwnSettings(h)).toEqual(['ownbot'])
  // No generated file is written for it.
  expect(launch(h, { BOT_CMD: 'claude --settings /demo/own.json' })).toBeNull()
})

test('a clone launch: off adds the settings, merged into the agent\'s own; on adds nothing', () => {
  const base = { bin: 'claude', headerFile: '/h', toolServer: tool }
  expect(settingsOf(instanceArgs({ ...base, outbox: '/demo/o', noCredit: true })).attribution).toEqual(NO_CREDIT_ATTRIBUTION)
  expect(settingsOf(instanceArgs({ ...base, outbox: '/demo/o' })).attribution).toBeUndefined()
  const own = instanceArgs({ ...base, botCmd: `claude --settings '{"permissions":{"deny":["Bash"]}}'`, outbox: '/demo/o', noCredit: true })
  expect(settingsOf(own).permissions.deny).toEqual(['Bash'])
  expect(settingsOf(own).attribution).toEqual(NO_CREDIT_ATTRIBUTION)
  // Only noCredit: the settings still come out.
  expect(settingsOf(instanceArgs({ ...base, noCredit: true })).attribution).toEqual(NO_CREDIT_ATTRIBUTION)
})

test('a clone keeps an attribution its agent sets itself', () => {
  const merged = JSON.parse(mergedSettings(['--settings', '{"attribution":{"commit":"Assisted by AI"}}'], undefined, undefined, true))
  expect(merged.attribution).toEqual({ commit: 'Assisted by AI' })
})

test('a job in a repo is told in words too: a model copies the credit lines it sees in older commits', () => {
  expect(readFileSync(join(import.meta.dir, '..', 'src', 'lib', 'jobs', 'agent-package.ts'), 'utf8')).toContain('Never add a Co-Authored-By line')
})
