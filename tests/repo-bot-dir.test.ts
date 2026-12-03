// A bot declared with --repo has no BOT_DIR. Every verb must place it in its
// clone, never in the harness checkout, and nothing may create that folder
// before the clone does.
import { expect, test } from 'bun:test'
import { existsSync } from 'node:fs'
import { mkdir, mkdtemp, realpath, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { resolveBotContext, strayBotFiles, watchdogEnv } from '../src/lib/bot/config.ts'
import { mailSetup } from '../src/commands/mail-setup.ts'
import { tickAll } from '../src/commands/tick.ts'

test('a --repo bot resolves to its clone, which nothing creates early', async () => {
  const home = await realpath(await mkdtemp(join(tmpdir(), 'syai-repo-bot-')))
  const prev = process.env.SEEYOURAI_HOME
  process.env.SEEYOURAI_HOME = home
  try {
    const bots = join(home, 'bots')
    const clone = join(home, 'checkouts', 'gitbot')
    await mkdir(bots)
    await writeFile(join(bots, 'gitbot.env'), 'BOT_REPO=git@example.com:me/brain.git\n')
    const resolve = () => resolveBotContext({ selfHarnessDir: process.cwd(), botEnvPath: join(bots, 'gitbot.env'), botNameOverride: 'gitbot' })

    expect((await resolve()).botDir).toBe(clone)
    await tickAll(home, process.cwd(), async () => {})
    expect(existsSync(clone)).toBe(false)
    await expect(mailSetup(bots, 'gitbot', process.cwd(), { install: false })).rejects.toThrow(/clone it first/)

    await mkdir(clone, { recursive: true })
    expect((await mailSetup(bots, 'gitbot', process.cwd(), { install: false })).botDir).toBe(clone)
    expect(existsSync(join((await resolve()).stateDir, '.gitignore'))).toBe(true)
  } finally {
    if (prev === undefined) delete process.env.SEEYOURAI_HOME
    else process.env.SEEYOURAI_HOME = prev
    await rm(home, { recursive: true, force: true })
  }
})

// The variable is NOT in this process: the watchdog's session knows only what it is given.
test('a bot in a custom home resolves the same from what its tmux session is told', async () => {
  const home = await realpath(await mkdtemp(join(tmpdir(), 'syai-repo-bot-')))
  try {
    await mkdir(join(home, 'bots'))
    await mkdir(join(home, 'checkouts', 'gitbot'), { recursive: true })
    const botEnvPath = join(home, 'bots', 'gitbot.env')
    await writeFile(botEnvPath, 'BOT_REPO=git@example.com:me/brain.git\n')
    const resolve = (env: Record<string, string>) =>
      resolveBotContext({ selfHarnessDir: process.cwd(), botEnvPath: env.BOT_ENV ?? botEnvPath, botNameOverride: 'gitbot', env })
    const outside = await resolve({ SEEYOURAI_HOME: home })
    const inside = await resolve(watchdogEnv(outside))
    expect(inside.botDir).toBe(join(home, 'checkouts', 'gitbot'))
    expect(inside.botMailDir).toBe(join(home, 'mail'))
  } finally {
    await rm(home, { recursive: true, force: true })
  }
})

test("a bot's tmux session is told the dashboard port, when it is not the usual one", () => {
  const ctx = { seeyouraiHome: '/h', botDir: '/b', botName: 'b', botEnvPath: '/h/bots/b.env' }
  expect(watchdogEnv(ctx, { SEEYOURAI_PORT: '4310' }).SEEYOURAI_PORT).toBe('4310')
  expect('SEEYOURAI_PORT' in watchdogEnv(ctx, {})).toBe(false)
})

test('a declaration with neither a folder nor a repo does not get an empty folder', async () => {
  const home = await realpath(await mkdtemp(join(tmpdir(), 'syai-repo-bot-')))
  try {
    await mkdir(join(home, 'bots'))
    const botEnvPath = join(home, 'bots', 'bar.env')
    await writeFile(botEnvPath, 'TMUX_SESSION=bar\n')
    const ctx = await resolveBotContext({ selfHarnessDir: process.cwd(), botEnvPath, botNameOverride: 'bar', env: { SEEYOURAI_HOME: home } })
    expect(ctx.botDir).toBe(join(home, 'checkouts', 'bar'))
    expect(existsSync(ctx.botDir)).toBe(false)
  } finally {
    await rm(home, { recursive: true, force: true })
  }
})

// Until this version a bot without BOT_DIR ran in the harness's own folder.
test('files a bot left in the harness folder are found; what older versions shipped there is not', async () => {
  const old = await realpath(await mkdtemp(join(tmpdir(), 'syai-old-')))
  try {
    for (const [d, f] of [['memory', 'MEMORY.md'], ['schedules', 'example-heartbeat.md']]) {
      await mkdir(join(old, d!))
      await writeFile(join(old, d!, f!), '')
    }
    expect((await strayBotFiles(old)).files).toEqual([])
    await writeFile(join(old, 'memory', 'fact.md'), '')
    await writeFile(join(old, 'schedules', 'morning.md'), '')
    expect(await strayBotFiles(old)).toEqual({ dir: old, files: ['memory/fact.md', 'schedules/morning.md'] })
    // The harness no longer ships either folder; old checkouts may still have the two files.
    const shipped = Bun.spawnSync(['git', 'ls-files', 'memory', 'schedules'], { cwd: join(import.meta.dir, '..') }).stdout.toString().trim()
    expect(shipped).toBe('')
  } finally {
    await rm(old, { recursive: true, force: true })
  }
})

test('one bad bot does not stop the tick of the others, and is reported', async () => {
  const home = await realpath(await mkdtemp(join(tmpdir(), 'syai-repo-bot-')))
  const prev = process.env.SEEYOURAI_HOME
  process.env.SEEYOURAI_HOME = home
  try {
    await mkdir(join(home, 'bots'))
    await mkdir(join(home, 'good'))
    await writeFile(join(home, 'file'), '') // a BOT_DIR that cannot hold a state dir
    await writeFile(join(home, 'bots', 'abad.env'), `BOT_DIR=${join(home, 'file')}\n`)
    await writeFile(join(home, 'bots', 'good.env'), `BOT_DIR=${join(home, 'good')}\nGIT_SYNC=off\n`)
    const ticked: string[] = []
    await expect(tickAll(home, process.cwd(), async () => {}, async ctx => { ticked.push(ctx.botName) })).rejects.toThrow(/abad: /)
    expect(ticked).toEqual(['good'])
  } finally {
    if (prev === undefined) delete process.env.SEEYOURAI_HOME
    else process.env.SEEYOURAI_HOME = prev
    await rm(home, { recursive: true, force: true })
  }
})
