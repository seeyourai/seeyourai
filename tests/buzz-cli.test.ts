// `seeyourai buzz status | on | off` through the real dispatcher (src/cli.ts as a subprocess), with
// HOME and SEEYOURAI_HOME in a temp dir.
import { beforeEach, describe, expect, test } from 'bun:test'
import { realpathSync } from 'node:fs'
import { mkdir, readFile, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { mkdtemp } from './tmp.ts'

const CLI = join(import.meta.dir, '..', 'src', 'cli.ts')
let root = ''
const home = () => join(root, '.seeyourai')

async function cli(args: string[]): Promise<{ code: number; stdout: string; stderr: string }> {
  const proc = Bun.spawn(['bun', CLI, ...args], { env: { ...process.env, HOME: root, SEEYOURAI_HOME: home() }, stdin: 'ignore', stdout: 'pipe', stderr: 'pipe' })
  const [stdout, stderr, code] = await Promise.all([new Response(proc.stdout).text(), new Response(proc.stderr).text(), proc.exited])
  return { code, stdout, stderr }
}

beforeEach(async () => {
  root = realpathSync(await mkdtemp(join(tmpdir(), 'buzz-cli-')))
  await mkdir(join(home(), 'bots'), { recursive: true })
  for (const name of ['mybot', 'helperbot']) {
    const dir = join(root, 'agents', name)
    await mkdir(dir, { recursive: true })
    await writeFile(join(home(), 'bots', `${name}.env`), `BOT_DIR=${dir}\nBOT_CMD='claude --dangerously-load-development-channels server:mail'\n`)
  }
})

describe('seeyourai buzz', () => {
  test('on one agent, then status, then off', async () => {
    expect((await cli(['buzz', 'status'])).stdout).toContain('Buzz may reach: none')

    const on = await cli(['buzz', 'on', 'mybot'])
    expect(on.code).toBe(0)
    expect(on.stdout).toContain('mybot: Buzz on')
    expect(await readFile(join(home(), 'bots', 'mybot.env'), 'utf8')).toContain('server:buzz')
    expect(JSON.parse(await readFile(join(home(), 'buzz', 'config.json'), 'utf8'))).toEqual({ agents: ['mybot'] })

    const st = (await cli(['buzz', 'status'])).stdout
    expect(st).toContain('Buzz may reach: mybot')
    expect(st).toMatch(/helperbot\s+off/)
    expect(st).toMatch(/mybot\s+on/)

    const off = await cli(['buzz', 'off', 'mybot'])
    expect(off.stdout).toContain('mybot: Buzz off')
    expect(await readFile(join(home(), 'bots', 'mybot.env'), 'utf8')).not.toContain('server:buzz')
  })

  test('--all covers every agent; a name that does not exist, or no argument, is an error', async () => {
    const all = await cli(['buzz', 'on', '--all'])
    expect(all.stdout).toContain('mybot: Buzz on')
    expect(all.stdout).toContain('helperbot: Buzz on')
    expect((await cli(['buzz', 'status'])).stdout).toContain('Buzz may reach: all agents')

    const ghost = await cli(['buzz', 'on', 'ghost'])
    expect(ghost.code).toBe(1)
    expect(ghost.stderr).toContain('unknown agent: ghost')
    expect((await cli(['buzz', 'on'])).code).toBe(1)
    expect((await cli(['buzz', 'off'])).code).toBe(1)
    expect((await cli(['buzz', 'wat'])).stderr).toContain("unknown subcommand 'wat'")
  })
})

describe('seeyourai buzz: mode', () => {
  test('status says the mode first; a fresh computer is "no agents"', async () => {
    expect((await cli(['buzz', 'status'])).stdout.split('\n')[0]).toBe('Buzz mode: no agents (none picked yet)')
    await cli(['buzz', 'on', 'mybot'])
    expect((await cli(['buzz', 'status'])).stdout.split('\n')[0]).toBe('Buzz mode: picked agents only')
    await cli(['buzz', 'on', '--all'])
    expect((await cli(['buzz', 'status'])).stdout.split('\n')[0]).toContain('Buzz mode: all agents')
  })

  test('off in all mode switches to pick mode, keeps every other agent on, and says so', async () => {
    await cli(['buzz', 'on', '--all'])
    const off = await cli(['buzz', 'off', 'mybot'])
    expect(off.stdout).toContain('switching to picked agents')
    expect(JSON.parse(await readFile(join(home(), 'buzz', 'config.json'), 'utf8'))).toEqual({ agents: ['helperbot'] })
    expect((await cli(['buzz', 'status'])).stdout).toContain('Buzz mode: picked agents only')
  })

  test('a missing or unreadable setting is no agents, never all', async () => {
    await mkdir(join(home(), 'buzz'), { recursive: true })
    await writeFile(join(home(), 'buzz', 'config.json'), 'garbage')
    expect((await cli(['buzz', 'status'])).stdout).toContain('Buzz may reach: none')
  })
})
