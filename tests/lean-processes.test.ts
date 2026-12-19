// What a bot's long-lived processes load. Every bot runs a launcher, a watchdog and two or
// three channel servers for its whole life, each its own process (so each bot restarts on its
// own), so a package one of them loads is paid for that many times on every machine. The MCP
// SDK alone was about 8 MB in each: its schemas are all built when it is loaded.
import { describe, expect, test } from 'bun:test'
import { existsSync, readdirSync, readFileSync } from 'node:fs'
import { builtinModules } from 'node:module'
import { tmpdir } from 'node:os'
import { mkdtempSync } from './tmp.ts'
import { join } from 'node:path'

const ROOT = join(import.meta.dir, '..')

describe('what long-lived processes load', () => {
  test("the CLI's table of commands (launcher, watchdog, tick, every command) loads no package", async () => {
    const home = mkdtempSync(join(tmpdir(), 'syai-lean-'))
    const probe = `await import(${JSON.stringify(join(ROOT, 'src', 'cli.ts'))}); console.log(JSON.stringify(Object.keys(require.cache).filter(k => k.includes('/node_modules/'))))`
    const p = Bun.spawn(['bun', '-e', probe], {
      env: { PATH: process.env.PATH!, HOME: home, SEEYOURAI_HOME: home, SEEYOURAI_TEST_SANDBOX: '1' },
      stdout: 'pipe', stderr: 'pipe',
    })
    const [out, err, code] = await Promise.all([new Response(p.stdout).text(), new Response(p.stderr).text(), p.exited])
    expect({ code, err }).toEqual({ code: 0, err: '' })
    expect(JSON.parse(out)).toEqual([])
  })

  test('the channel servers import only node built-ins and files of their own', () => {
    const builtins = new Set(builtinModules)
    const files = ['channels', ...readdirSync(join(ROOT, 'channels'), { withFileTypes: true }).filter(e => e.isDirectory()).map(e => join('channels', e.name))]
      .flatMap(dir => readdirSync(join(ROOT, dir)).filter(f => f.endsWith('.ts')).map(f => join(dir, f)))
    const packages = files.flatMap(f =>
      [...readFileSync(join(ROOT, f), 'utf8').matchAll(/^import\s[^'"]*['"]([^'"]+)['"]/gm)]
        .map(m => m[1]!)
        .filter(spec => !spec.startsWith('.') && !spec.startsWith('node:') && !builtins.has(spec))
        .map(spec => `${f}: ${spec}`),
    )
    expect(files.length).toBeGreaterThan(5)
    expect(packages).toEqual([])
  })

  // Nothing to install, so nothing installs: a `bun install` on every start was slower, used
  // the network or bun's cache, and several bots starting at once raced in one node_modules.
  test('a channel server starts without installing anything: no packages, no lockfile, start = the server', () => {
    const dirs = readdirSync(join(ROOT, 'channels'), { withFileTypes: true }).filter(e => e.isDirectory()).map(e => join(ROOT, 'channels', e.name))
    const found = dirs.map(dir => {
      const pkg = JSON.parse(readFileSync(join(dir, 'package.json'), 'utf8'))
      const mcp = existsSync(join(dir, '.mcp.json')) ? (Object.values(JSON.parse(readFileSync(join(dir, '.mcp.json'), 'utf8')).mcpServers) as Array<{ args: string[] }>) : []
      return {
        dir,
        start: pkg.scripts?.start,
        packages: Object.keys({ ...pkg.dependencies, ...pkg.devDependencies, ...pkg.optionalDependencies, ...pkg.peerDependencies }),
        locks: ['bun.lock', 'bun.lockb', 'package-lock.json'].filter(f => existsSync(join(dir, f))),
        mcp: mcp.map(s => s.args.at(-1)),
      }
    })
    expect(dirs.length).toBe(6) // mail, scheduler, telegram, web, buzz + the channels check probe
    expect(found).toEqual(found.map(f => ({ dir: f.dir, start: 'bun server.ts', packages: [], locks: [], mcp: f.mcp.map(() => 'start') })))
  })
})
