import { afterEach, beforeEach, describe, expect, test } from 'bun:test'
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import {
  claudeConfigDir, fixPlugin, parseEnabledPlugins, parseInstalledPlugins, pluginOfChannel, pluginProblems, pluginState, readPlugins, TELEGRAM_PLUGIN,
} from '../src/lib/claude/plugins.ts'

const TG = `plugin:${TELEGRAM_PLUGIN}`

describe('installed_plugins.json', () => {
  test('version 2: a list of installs per plugin, with their scope', () => {
    const text = JSON.stringify({ version: 2, plugins: {
      [TELEGRAM_PLUGIN]: [{ scope: 'user', installPath: '/x', version: '0.0.7', installedAt: '2026-01-01T00:00:00Z' }],
      'other@market': [{ scope: 'project', projectPath: '/srv/one', version: '1.0.0' }, { scope: 'local', projectPath: '/srv/two' }],
    } })
    expect(parseInstalledPlugins(text)).toEqual({
      [TELEGRAM_PLUGIN]: [{ scope: 'user', version: '0.0.7' }],
      'other@market': [{ scope: 'project', projectPath: '/srv/one', version: '1.0.0' }, { scope: 'local', projectPath: '/srv/two' }],
    })
  })

  test('an older file: one object per plugin and no scope is an install for the user', () => {
    expect(parseInstalledPlugins(JSON.stringify({ plugins: { [TELEGRAM_PLUGIN]: { version: '0.0.5' } } }))).toEqual({ [TELEGRAM_PLUGIN]: [{ scope: 'user', version: '0.0.5' }] })
  })

  test('anything unreadable is nothing installed', () => {
    for (const t of ['', 'not json', '[]', '{"plugins":3}', 'null']) expect(parseInstalledPlugins(t)).toEqual({})
  })

  test('enabledPlugins: only true and false count', () => {
    expect(parseEnabledPlugins(JSON.stringify({ enabledPlugins: { a: true, b: false, c: 'yes' } }))).toEqual({ a: true, b: false })
    expect(parseEnabledPlugins('nope')).toEqual({})
  })
})

describe('pluginState', () => {
  const installs = { u: [{ scope: 'user' }], p: [{ scope: 'project', projectPath: '/srv/one' }] }
  test('a user install counts everywhere; a project install only in its folder', () => {
    expect(pluginState(installs, {}, 'u', '/srv/any')).toBe('installed')
    expect(pluginState(installs, {}, 'p', '/srv/one')).toBe('installed')
    expect(pluginState(installs, {}, 'p', '/srv/two')).toBe('missing')
    expect(pluginState(installs, {}, 'p')).toBe('installed') // no folder: no false warning
    expect(pluginState(installs, {}, 'nope')).toBe('missing')
  })
  test('turned off in settings = disabled; turned on or unsaid = installed', () => {
    expect(pluginState(installs, { u: false }, 'u')).toBe('disabled')
    expect(pluginState(installs, { u: true }, 'u')).toBe('installed')
    expect(pluginState({}, { u: false }, 'u')).toBe('missing')
  })
})

describe('readPlugins', () => {
  let dir: string
  beforeEach(() => { dir = mkdtempSync(join(tmpdir(), 'syai-plugins-')) })
  afterEach(() => rmSync(dir, { recursive: true, force: true }))

  test('reads both files of a config dir; missing files = nothing installed', async () => {
    expect((await readPlugins(dir))(TELEGRAM_PLUGIN)).toBe('missing')
    mkdirSync(join(dir, 'plugins'))
    writeFileSync(join(dir, 'plugins', 'installed_plugins.json'), JSON.stringify({ version: 2, plugins: { [TELEGRAM_PLUGIN]: [{ scope: 'user' }] } }))
    expect((await readPlugins(dir))(TELEGRAM_PLUGIN)).toBe('installed')
    writeFileSync(join(dir, 'settings.json'), JSON.stringify({ enabledPlugins: { [TELEGRAM_PLUGIN]: false } }))
    expect((await readPlugins(dir))(TELEGRAM_PLUGIN)).toBe('disabled')
  })

  test('the config dir: CLAUDE_CONFIG_DIR, else ~/.claude', () => {
    expect(claudeConfigDir({ CLAUDE_CONFIG_DIR: '/cfg' }, '/home/example')).toBe('/cfg')
    expect(claudeConfigDir({}, '/home/example')).toBe('/home/example/.claude')
  })
})

describe('pluginProblems', () => {
  test('only the plugin channels BOT_CMD loads, with the one command that fixes each', () => {
    const cmd = `claude --channels ${TG} --dangerously-load-development-channels server:mail plugin:other@market`
    expect(pluginProblems(cmd, p => (p === TELEGRAM_PLUGIN ? 'missing' : 'disabled'))).toEqual([
      { spec: TG, plugin: TELEGRAM_PLUGIN, state: 'missing', fix: `claude plugin install ${TELEGRAM_PLUGIN} --scope user` },
      { spec: 'plugin:other@market', plugin: 'other@market', state: 'disabled', fix: 'claude plugin enable other@market --scope user' },
    ])
    expect(pluginProblems(cmd, () => 'installed')).toEqual([])
    expect(pluginProblems('claude', () => 'missing')).toEqual([])
  })

  test('the folder is passed through', () => {
    const asked: (string | undefined)[] = []
    pluginProblems(`claude --channels ${TG}`, (_p, d) => { asked.push(d); return 'installed' }, '/srv/one')
    expect(asked).toEqual(['/srv/one'])
  })

  test('pluginOfChannel', () => {
    expect(pluginOfChannel(TG)).toBe(TELEGRAM_PLUGIN)
    expect(pluginOfChannel('server:mail')).toBeNull()
    expect(pluginOfChannel('plugin:noat')).toBeNull()
  })
})

describe('fixPlugin', () => {
  test('install for the user, with the claude it is given; the output is the last lines', async () => {
    const ran: string[][] = []
    const r = await fixPlugin(TELEGRAM_PLUGIN, 'missing', '/bin/fake-claude', async argv => {
      ran.push(argv)
      return { code: 0, stdout: Array.from({ length: 10 }, (_, i) => `line ${i}`).join('\n'), stderr: '' }
    })
    expect(ran).toEqual([['/bin/fake-claude', 'plugin', 'install', TELEGRAM_PLUGIN, '--scope', 'user']])
    expect(r).toEqual({ ok: true, output: ['line 4', 'line 5', 'line 6', 'line 7', 'line 8', 'line 9'].join('\n') })
  })

  test('turned off: enable; already installed: nothing runs', async () => {
    const ran: string[][] = []
    const run = async (argv: string[]) => { ran.push(argv); return { code: 0, stdout: '', stderr: '' } }
    await fixPlugin(TELEGRAM_PLUGIN, 'disabled', 'claude', run)
    expect(await fixPlugin(TELEGRAM_PLUGIN, 'installed', 'claude', run)).toMatchObject({ ok: true })
    expect(ran).toEqual([['claude', 'plugin', 'enable', TELEGRAM_PLUGIN, '--scope', 'user']])
  })

  test('a failure says the command, its exit and what it printed', async () => {
    const r = await fixPlugin(TELEGRAM_PLUGIN, 'missing', 'claude', async () => ({ code: 1, stdout: '', stderr: 'marketplace not found' }))
    expect(r).toEqual({ ok: false, reason: `\`claude plugin install ${TELEGRAM_PLUGIN} --scope user\` failed (exit 1): marketplace not found` })
  })
})
