// The recognisers that tell what a service file runs. One that misses does not fail: it
// says "not ours" or "cannot be told", and the guard it feeds lets through the switch or
// the duplicate it exists to stop. So each is checked against the launcher as installed
// today: <home>/bin/seeyourai, a link into a checkout's bin/seeyourai.
import { afterEach, beforeEach, expect, test } from 'bun:test'
import { mkdirSync, realpathSync, rmSync, symlinkSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { serviceCheckout, serviceFiles } from '../src/lib/system/service-file.ts'
import { mkdtempSync } from './tmp'

let dir: string, home: string, checkout: string

beforeEach(() => {
  dir = realpathSync(mkdtempSync(join(tmpdir(), 'sya-recognise-')))
  home = join(dir, 'home')
  checkout = join(dir, 'checkout')
  for (const d of [join(home, '.seeyourai', 'bin'), join(checkout, 'bin'), join(checkout, 'src'), join(dir, 'services')]) mkdirSync(d, { recursive: true })
  writeFileSync(join(checkout, 'src', 'cli.ts'), '')
  writeFileSync(join(checkout, 'bin', 'seeyourai'), '#!/bin/sh\n')
  symlinkSync(join(checkout, 'bin', 'seeyourai'), join(home, '.seeyourai', 'bin', 'seeyourai'))
})
afterEach(() => rmSync(dir, { recursive: true, force: true }))

const plist = (line: string) =>
  `<plist><dict><key>Label</key><string>ai.seeyour.daemon</string><key>ProgramArguments</key><array><string>/bin/bash</string><string>-lc</string><string>${line}</string></array></dict></plist>`
const put = (name: string, text: string) => {
  const p = join(dir, 'services', name)
  writeFileSync(p, text)
  return p
}

test('the dashboard service names the checkout its installed launcher links into', () => {
  const mac = put('ai.seeyour.daemon.plist', plist('exec "$HOME/.seeyourai/bin/seeyourai" internal daemon'))
  expect(serviceCheckout(mac, home)).toMatchObject({ checkout, label: 'ai.seeyour.daemon' })
  const linux = put('seeyourai-daemon.service', '[Service]\nExecStart=%h/.seeyourai/bin/seeyourai internal daemon\n')
  expect(serviceCheckout(linux, home).checkout).toBe(checkout)
  const direct = put('direct.service', `[Service]\nExecStart=${join(checkout, 'bin', 'seeyourai')} internal daemon\n`)
  expect(serviceCheckout(direct, home).checkout).toBe(checkout)
})

test('a launcher that is not a checkout\'s cannot be told, rather than guessed', () => {
  const own = join(dir, 'own')
  writeFileSync(own, '#!/bin/sh\n')
  const f = put('x.service', `[Service]\nExecStart=${own} internal daemon\n`)
  expect(serviceCheckout(f, home).checkout).toBeNull()
})

test("a bot's service is found by the launcher it runs, by path or by name", async () => {
  put('ai.seeyour.bot.one.plist', plist('exec "$HOME/.seeyourai/bin/seeyourai" launch one'))
  put('seeyourai-two.service', '[Service]\nExecStart=%h/.seeyourai/bin/seeyourai launch two\n')
  put('bare.service', '[Service]\nExecStart=seeyourai launch three\n')
  expect((await serviceFiles('one', join(dir, 'services'), '.plist')).map(f => f.file)).toEqual(['ai.seeyour.bot.one.plist'])
  expect((await serviceFiles('two', join(dir, 'services'), '.service')).map(f => f.file)).toEqual(['seeyourai-two.service'])
  expect((await serviceFiles('three', join(dir, 'services'), '.service')).map(f => f.file)).toEqual(['bare.service'])
  // Something else that happens to take `launch <bot>` is not ours.
  put('other.service', '[Service]\nExecStart=/usr/bin/rocket launch four\n')
  expect(await serviceFiles('four', join(dir, 'services'), '.service')).toEqual([])
})
