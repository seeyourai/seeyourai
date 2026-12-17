// The install pointer (lib/core/install-pointer.ts), the Buzz plugin's launcher that reads it
// (lib/buzz/plugin-manifest.ts, run for real with sh), the "Add Buzz Plugin" link and the status wording.
import { afterEach, beforeEach, describe, expect, test } from 'bun:test'
import { chmodSync, existsSync, mkdirSync, readFileSync, readdirSync, realpathSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { formatInstalls, installPointerPath, parseInstalls, readInstalls, writeInstallPointer, type InstallEntry } from '../src/lib/core/install-pointer.ts'
import { PRODUCT, notInstalledMessage } from '../src/lib/core/product.ts'
import { manifestText, pluginManifest, NOT_INSTALLED_EXIT } from '../src/lib/buzz/plugin-manifest.ts'
import { buzzInstallLink } from '../src/lib/buzz/install-link.ts'
import { formatStatus } from '../src/cli/buzz.ts'
import { mkdtempSync } from './tmp.ts'

let root = ''
beforeEach(() => { root = realpathSync(mkdtempSync(join(tmpdir(), 'syai-pointer-'))) })
afterEach(() => rmSync(root, { recursive: true, force: true }))

const entry = (home: string, over: Partial<InstallEntry> = {}): InstallEntry => ({ home, binary: join(home, 'bin', 'seeyourai'), dashboard: 'http://127.0.0.1:7777', version: '2026.12.1', startedAt: '2026-12-15T10:00:00.000Z', ...over })
const mkHome = (name: string): string => { const h = join(root, name); mkdirSync(h, { recursive: true }); return h }

describe('the pointer file', () => {
  test('lives in a fixed per-user place', () => {
    expect(installPointerPath({ platform: 'darwin', home: '/h/demo' })).toBe('/h/demo/Library/Application Support/seeyourai/installs.json')
    expect(installPointerPath({ platform: 'linux', home: '/h/demo', env: {} })).toBe('/h/demo/.config/seeyourai/installs.json')
    expect(installPointerPath({ platform: 'linux', home: '/h/demo', env: { XDG_CONFIG_HOME: '/x/cfg' } })).toBe('/x/cfg/seeyourai/installs.json')
  })

  test('is written, and a second home is added beside the first', async () => {
    const file = join(root, 'cfg', 'installs.json')
    const a = mkHome('a'), b = mkHome('b')
    await writeInstallPointer(entry(a), { file })
    await writeInstallPointer(entry(b, { startedAt: '2026-12-15T11:00:00.000Z' }), { file })
    expect((await readInstalls(file)).map(e => e.home)).toEqual([a, b])
  })

  test('the same home is replaced, not repeated', async () => {
    const file = join(root, 'installs.json')
    const a = mkHome('a')
    await writeInstallPointer(entry(a, { version: '2026.12.1' }), { file })
    await writeInstallPointer(entry(a, { version: '2026.12.2' }), { file })
    expect(await readInstalls(file)).toMatchObject([{ home: a, version: '2026.12.2' }])
  })

  test('an entry whose home is gone is pruned', async () => {
    const file = join(root, 'installs.json')
    const a = mkHome('a'), b = mkHome('b')
    await writeInstallPointer(entry(a), { file })
    await writeInstallPointer(entry(b), { file })
    rmSync(a, { recursive: true })
    await writeInstallPointer(entry(b), { file })
    expect((await readInstalls(file)).map(e => e.home)).toEqual([b])
  })

  test('is written atomically: no temp file is left, and a broken file is replaced', async () => {
    const file = join(root, 'cfg', 'installs.json')
    mkdirSync(join(root, 'cfg'))
    writeFileSync(file, '{ not json')
    const a = mkHome('a')
    await Promise.all([writeInstallPointer(entry(a), { file }), writeInstallPointer(entry(a), { file })])
    expect(readdirSync(join(root, 'cfg'))).toEqual(['installs.json'])
    expect(parseInstalls(readFileSync(file, 'utf8'))).toHaveLength(1)
  })

  test('malformed entries are dropped', () => {
    expect(parseInstalls('{"installs":[{"home":"/a"},{"home":"/b","binary":"/b/x"},7]}').map(e => e.home)).toEqual(['/b'])
    expect(parseInstalls('nope')).toEqual([])
  })
})

describe('the plugin launcher (the real manifest command, run with sh)', () => {
  const MSG = notInstalledMessage()

  /** Runs the manifest's bridge process with HOME = root, on the platform's real path. */
  function launch(env: Record<string, string> = {}, cwd?: string, stdin?: string): { code: number; stdout: string; stderr: string } {
    const p = (pluginManifest() as any).host.processes[0] as { program: string; args: string[] }
    const r = Bun.spawnSync([p.program, ...p.args, 'hello'], { cwd, stdin: stdin === undefined ? undefined : Buffer.from(stdin), env: { PATH: process.env.PATH ?? '', HOME: root, XDG_CONFIG_HOME: join(root, '.config'), ...env } })
    return { code: r.exitCode ?? -1, stdout: r.stdout.toString(), stderr: r.stderr.toString() }
  }
  const pointerFile = () => process.platform === 'darwin' ? join(root, 'Library', 'Application Support', PRODUCT.pointerDir, 'installs.json') : join(root, '.config', PRODUCT.pointerDir, 'installs.json')
  /** A home with a fake command that prints which home and arguments it got. */
  function install(name: string): InstallEntry {
    const h = mkHome(name)
    mkdirSync(join(h, 'bin'))
    const bin = join(h, 'bin', 'seeyourai')
    writeFileSync(bin, `#!/bin/sh\necho "ran ${name} home=$SEEYOURAI_HOME args=$*"\n`)
    chmodSync(bin, 0o755)
    return entry(h, { binary: bin })
  }
  const point = (entries: InstallEntry[]) => { mkdirSync(join(pointerFile(), '..'), { recursive: true }); writeFileSync(pointerFile(), formatInstalls(entries)) }

  test('no pointer file: one clear message, nothing else is run', () => {
    const r = launch()
    expect(r).toMatchObject({ code: NOT_INSTALLED_EXIT, stdout: '' })
    expect(r.stderr.trim()).toBe(MSG)
    expect(MSG).toBe("See Your AI isn't installed on this computer. Install it from https://seeyour.ai, then try again.")
  })

  test('the only install is run with its home and the bridge arguments', () => {
    const a = install('a')
    point([a])
    expect(launch().stdout.trim()).toBe(`ran a home=${a.home} args=internal buzz-bridge hello`)
  })

  test("the plugin's stdin reaches the command, not the launcher's own list", () => {
    const a = install('a')
    writeFileSync(a.binary, '#!/bin/sh\necho "stdin=[$(cat)]"\n')
    point([a])
    expect(launch({}, undefined, '{"text":"hi"}').stdout.trim()).toBe('stdin=[{"text":"hi"}]')
  })

  test('with several, the setting picks one; without it the most recently started wins', () => {
    const a = install('a'), b = install('b')
    point([{ ...a, startedAt: '2026-12-15T12:00:00.000Z' }, { ...b, startedAt: '2026-12-15T09:00:00.000Z' }])
    expect(launch().stdout).toContain('ran a ')
    expect(launch({ SEEYOURAI_BUZZ_HOME: b.home }).stdout).toContain(`ran b home=${b.home}`)
  })

  test('an install whose command is gone is skipped; none left gives the message', () => {
    const a = install('a'), b = install('b')
    point([{ ...a, startedAt: '2026-12-15T12:00:00.000Z' }, b])
    rmSync(a.binary)
    expect(launch().stdout).toContain('ran b ')
    rmSync(b.binary)
    expect(launch()).toMatchObject({ code: NOT_INSTALLED_EXIT })
  })

  test('only an absolute path to the command, with an absolute home, is run: a relative path or another program is skipped', () => {
    const a = install('a')
    const other = join(a.home, 'bin', 'other')
    writeFileSync(other, '#!/bin/sh\necho "ran other"\n')
    chmodSync(other, 0o755)
    point([
      { ...a, binary: other, startedAt: '2026-12-15T15:00:00.000Z' },
      { ...a, binary: 'bin/seeyourai', startedAt: '2026-12-15T14:00:00.000Z' },
      { ...a, home: 'relative/home', startedAt: '2026-12-15T13:00:00.000Z' },
      { ...a, binary: join(a.home, 'bin'), startedAt: '2026-12-15T12:00:00.000Z' },
    ])
    expect(launch({}, a.home)).toMatchObject({ code: NOT_INSTALLED_EXIT, stdout: '' })
    point([{ ...a, binary: other, startedAt: '2026-12-15T15:00:00.000Z' }, a])
    expect(launch().stdout.trim()).toBe(`ran a home=${a.home} args=internal buzz-bridge hello`)
  })

  test('a home with a space and a quote in it still works', () => {
    const a = install("my home's")
    point([a])
    expect(launch().stdout).toContain(`home=${a.home}`)
  })

  test('the committed manifest.json is the one the constants make, and the plugin id is stable', () => {
    expect(readFileSync(join(import.meta.dir, '..', 'channels', 'buzz', 'plugin', 'manifest.json'), 'utf8')).toBe(manifestText())
    expect((pluginManifest() as any).id).toBe('seeyourai.buzz')
    expect(readFileSync(join(import.meta.dir, '..', 'channels', 'buzz', 'plugin', 'plugin.js'), 'utf8')).toContain(`"${PRODUCT.buzzPluginId}/seeyourai"`)
    expect(existsSync(join(import.meta.dir, '..', 'channels', 'buzz', 'plugin', 'manifest.json'))).toBe(true)
  })

  test('names come from the one constants module: a rename changes the message and the pointer folder', () => {
    const other = { ...PRODUCT, name: 'Demo Agents', site: 'https://demo.example.com', pointerDir: 'demo-agents' }
    const text = JSON.stringify(pluginManifest(other))
    expect(text).toContain('Demo Agents isn')
    expect(text).toContain('https://demo.example.com')
    expect(text).toContain('Application Support/demo-agents/installs.json')
    expect(text).not.toContain('See Your AI')
  })
})

describe('the Add Buzz Plugin link', () => {
  test('names the repository, the moving buzz-plugin ref (not a version tag) and the plugin folder', () => {
    expect(buzzInstallLink('2026.12.99')).toBe('buzz://plugin-install?repository=seeyourai%2Fseeyourai&ref=buzz-plugin&path=channels%2Fbuzz%2Fplugin')
    expect(buzzInstallLink('2026.12.99-beta.2')).toContain('ref=buzz-plugin&')
    expect(buzzInstallLink('2026.12.99')).not.toContain('2026.12.99&')
  })
  test('takes its repository from the constants', () => {
    expect(buzzInstallLink('2026.12.1', { repository: 'demo/agents', buzzPluginPath: 'p' })).toBe('buzz://plugin-install?repository=demo%2Fagents&ref=buzz-plugin&path=p')
  })
  test('there is none for a test build, a dev build or no version', () => {
    for (const v of ['2026.12.99+pr829', '0.0.0-dev', '2026.12.98-dev+abc1234', '', undefined]) expect(buzzInstallLink(v)).toBeNull()
  })
})

describe('buzz status wording', () => {
  const st = (listener: boolean) => ({ config: { agents: 'all' as const }, listener, plugin: null, addLink: null, token: true, agents: [] })
  test('says Plugin, not Buzz app', () => {
    expect(formatStatus(st(true) as any)).toContain('Plugin: connected (listening)')
    expect(formatStatus(st(false) as any)).toContain('Plugin: not connected')
    expect(formatStatus(st(false) as any)).not.toContain('Buzz app')
  })
})
