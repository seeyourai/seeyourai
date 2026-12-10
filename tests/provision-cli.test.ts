// `seeyourai provision add|update|list` through the real dispatcher (src/cli.ts
// as a subprocess). HOME and SEEYOURAI_HOME both point at a temp dir, so the
// plist lands in <temp>/Library/LaunchAgents, and --no-start keeps launchctl out
// of it. `provision remove` is NOT driven for real here: it would call the real
// launchctl bootout (its --dry-run is, which only prints).

import { afterEach, beforeEach, describe, expect, test } from 'bun:test'
import { mkdir, readFile, rm, writeFile } from 'node:fs/promises'
import { existsSync, realpathSync } from 'node:fs'
import { homedir, tmpdir } from 'node:os'
import { join } from 'node:path'
import { killTestServer } from './tmux-sandbox.ts'
import { mkdtemp } from './tmp'

const CLI = join(import.meta.dir, '..', 'src', 'cli.ts')
const TEMPLATE = join(import.meta.dir, '..', 'examples', 'provisioned-bot', 'CLAUDE.md')
// An id no real app will issue, so even a leak could not shadow a real bot.
const ID = '00000000-0000-4000-8000-0000000000c1'
const BOT = 'testapp-00000000'

let root = ''
let sockDir = ''
const hh = () => join(root, '.seeyourai')

async function cli(args: string[], stdin?: string): Promise<{ code: number; stdout: string; stderr: string }> {
  const proc = Bun.spawn(['bun', CLI, ...args], {
    env: { ...process.env, HOME: root, SEEYOURAI_HOME: hh(), TMUX_TMPDIR: sockDir },
    stdin: stdin === undefined ? 'ignore' : new Blob([stdin]),
    stdout: 'pipe',
    stderr: 'pipe',
  })
  const [stdout, stderr, code] = await Promise.all([new Response(proc.stdout).text(), new Response(proc.stderr).text(), proc.exited])
  return { code, stdout, stderr }
}

beforeEach(async () => {
  root = realpathSync(await mkdtemp(join(tmpdir(), 'provision-cli-')))
  sockDir = await mkdtemp('/tmp/bhp-')
  const approverDir = join(root, 'brains', 'approverbot')
  await mkdir(approverDir, { recursive: true })
  await mkdir(join(hh(), 'bots'), { recursive: true })
  await writeFile(join(hh(), 'bots', 'approverbot.env'), `BOT_DIR=${approverDir}\nTMUX_SESSION=approverbot\n`)
  const app = await cli(['app', 'create', 'testapp', '--bots', 'approverbot'])
  if (app.code !== 0) throw new Error(`app create failed: ${app.stderr}`)
})
afterEach(async () => {
  await killTestServer(sockDir)
  await rm(root, { recursive: true, force: true })
  await rm(sockDir, { recursive: true, force: true })
})

// Off macOS there is no LaunchAgent to write, and provision says so: that warning is the
// platform speaking, not the command going wrong.
const serviceless = (stderr: string) =>
  process.platform === 'darwin' ? stderr : stderr.replace(/^warning: no LaunchAgent on \w+: .*\n/m, '')

describe('provision CLI', () => {
  test('add --about, update via --about, --about-file -, --name, and --about "" (clear)', async () => {
    const md = () => readFile(join(hh(), 'provisioned', BOT, 'CLAUDE.md'), 'utf8')

    const add = await cli(['provision', 'add', '--app', 'testapp', '--external-id', ID, '--template', TEMPLATE, '--name', 'Mia', '--approver-bot', 'approverbot', '--about', 'likes @maps\nand {{trains}}', '--no-start', '--json'])
    expect(serviceless(add.stderr)).toBe('')
    expect(add.code).toBe(0)
    expect(JSON.parse(add.stdout)).toEqual({ app: 'testapp', external_id: ID, bot: BOT, bot_dir: join(hh(), 'provisioned', BOT) })
    const original = await md()
    expect(original).toContain('> likes maps and trains\n<!-- about:end -->')
    // the plist went to the temp HOME, never the real one (off macOS there is none, and it says so)
    expect(existsSync(join(root, 'Library', 'LaunchAgents', `bot.${BOT}.plist`))).toBe(process.platform === 'darwin')
    if (process.platform !== 'darwin') expect(add.stderr).toContain('no LaunchAgent on')
    if (realpathSync(homedir()) !== root) expect(existsSync(join(homedir(), 'Library', 'LaunchAgents', `bot.${BOT}.plist`))).toBe(false)

    const u1 = await cli(['provision', 'update', '--app', 'testapp', '--external-id', ID, '--about', 'Plays chess'])
    expect(u1.code).toBe(0)
    expect(u1.stdout).toContain("takes effect on the agent's next session")
    expect(await md()).toContain('> Plays chess\n')

    const u2 = await cli(['provision', 'update', '--app', 'testapp', '--external-id', ID, '--about-file', '-', '--json'], "Reads a lot.\n'; rm -rf ~ #\n")
    expect(u2.code).toBe(0)
    expect(JSON.parse(u2.stdout)).toMatchObject({ bot: BOT, changed: true, about: "Reads a lot. '; rm -rf ~ #", previous: 'Plays chess' })

    const n = await cli(['provision', 'update', '--app', 'testapp', '--external-id', ID, '--name', 'Ava'])
    expect(n.code).toBe(0)
    expect(await md()).toContain('for **Ava**')

    const clear = await cli(['provision', 'update', '--app', 'testapp', '--external-id', ID, '--about', ''])
    expect(clear.code).toBe(0)
    expect(clear.stdout).toContain('about cleared')
    expect(await md()).toContain('<!-- about:start -->\n<!-- about:end -->')
    expect(await md()).not.toContain('About (from the app)\n\n')

    const list = await cli(['provision', 'list', '--app', 'testapp', '--json'])
    expect(JSON.parse(list.stdout).map((e: { bot: string }) => e.bot)).toEqual([BOT])

    const rm1 = await cli(['provision', 'remove', '--app', 'testapp', '--external-id', ID, '--dry-run'])
    expect(rm1.code).toBe(0)
    expect(rm1.stdout).toContain('dry run')
    expect(existsSync(join(hh(), 'provisioned', BOT))).toBe(true)
  })

  test('--talk-journal and --talk-journal-guidance on add and update', async () => {
    const env = () => readFile(join(hh(), 'bots', `${BOT}.env`), 'utf8')
    const base = ['--app', 'testapp', '--external-id', ID]
    const add = ['provision', 'add', ...base, '--template', TEMPLATE, '--approver-bot', 'approverbot', '--no-start']
    const bad = await cli([...add, '--talk-journal', 'app=$(id)'])
    expect(bad.code).not.toBe(0)
    expect(bad.stderr).toContain('--talk-journal:')
    const gpath = join(root, 'guidance.md')
    await writeFile(gpath, 'Keep it short.\n')
    expect((await cli([...add, '--talk-journal-guidance', gpath])).code).toBe(0)
    expect(await env()).toContain('TALK_JOURNAL=on\nTALK_JOURNAL_THREADS=app\n')
    expect(await readFile(join(hh(), 'bots', `${BOT}.journal.md`), 'utf8')).toBe('Keep it short.\n')
    const off = await cli(['provision', 'update', ...base, '--talk-journal', 'off', '--talk-journal-guidance', ''])
    expect(off.code).toBe(0)
    expect(off.stdout).toContain('talk journal off (notes already written are kept), journal guidance cleared')
    expect(await env()).toContain('TALK_JOURNAL=off\n')
    expect((await cli(['provision', 'list'])).stdout).toContain('JOURNAL')
  })

  test('--speech-model on add and update', async () => {
    const env = () => readFile(join(hh(), 'bots', `${BOT}.env`), 'utf8')
    const base = ['--app', 'testapp', '--external-id', ID]
    const bad = await cli(['provision', 'add', ...base, '--template', TEMPLATE, '--approver-bot', 'approverbot', '--speech-model', '/x.bin', '--no-start'])
    expect(bad.code).not.toBe(0)
    expect(bad.stderr).toContain('--speech-model must be default or alt')
    const add = await cli(['provision', 'add', ...base, '--template', TEMPLATE, '--approver-bot', 'approverbot', '--speech-model', 'alt', '--no-start'])
    expect(add.code).toBe(0)
    expect(await env()).toContain('\nSPEECH_MODEL=alt\n')
    const u = await cli(['provision', 'update', ...base, '--speech-model', 'default'])
    expect(u.code).toBe(0)
    expect(u.stdout).toContain("speech model 'default'")
    expect(await env()).toContain('\nSPEECH_MODEL=default\n')
  })

  test('usage errors: add without --template, update with nothing, both about forms, unknown user, removing a bot it did not make', async () => {
    const noTpl = await cli(['provision', 'add', '--app', 'testapp', '--external-id', ID])
    expect(noTpl.code).not.toBe(0)
    expect(noTpl.stderr).toContain('usage')
    const none = await cli(['provision', 'update', '--app', 'testapp', '--external-id', ID])
    expect(none.code).not.toBe(0)
    expect(none.stderr).toContain('usage')
    const both = await cli(['provision', 'update', '--app', 'testapp', '--external-id', ID, '--about', 'a', '--about-file', '-'], 'b')
    expect(both.code).not.toBe(0)
    expect(both.stderr).toContain('not both')
    const unknown = await cli(['provision', 'update', '--app', 'testapp', '--external-id', ID, '--about', 'a'])
    expect(unknown.code).not.toBe(0)
    expect(unknown.stderr).toContain('no provisioned agent')
    const remove = await cli(['provision', 'remove', '--bot', 'approverbot'])
    expect(remove.code).not.toBe(0)
    expect(remove.stderr).toContain('not a provisioned agent')
  })
})
