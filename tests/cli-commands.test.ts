// The CLI's command table (src/cli.ts and src/cli/): every word runs one command, the help
// lists every command that has help once, and the bot verbs are the ones help lists under `bot`.

import { describe, expect, test } from 'bun:test'
import { mkdtempSync } from './tmp.ts'
import { mkdirSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { usageOf } from '../src/lib/core/args.ts'
import { BOT_VERBS, COMMANDS, commandFor, healsDaemon, HELP_SECTIONS } from '../src/cli.ts'

describe('the command table', () => {
  test('a word runs one command', () => {
    const words = COMMANDS.flatMap(c => [c.name, ...(c.aliases ?? [])])
    expect(words.length).toBe(new Set(words).size)
    for (const w of words) expect(commandFor(w)).toBeDefined()
  })

  test('help lists every command that has help, once, and only those', () => {
    const listed = HELP_SECTIONS.flatMap(([, names]) => names)
    expect(listed.length).toBe(new Set(listed).size)
    for (const n of listed) expect([n, commandFor(n)?.help?.length]).toEqual([n, expect.any(Number)])
    const withHelp = COMMANDS.filter(c => c.help).map(c => c.name)
    expect([...withHelp].sort()).toEqual([...listed].sort())
  })

  test('each help line is found under its own command', () => {
    for (const c of COMMANDS.filter(c => c.help)) {
      const head = c.botVerb ? `  seeyourai agent ${c.name}` : `  seeyourai ${c.name}`
      expect([c.name, c.help!.every(l => l.startsWith(head) || /^ {3}/.test(l))]).toEqual([c.name, true])
      const path = c.botVerb ? ['agent', c.name] : [c.name]
      expect(usageOf(c.help!.join('\n'), path)).toBe(c.help!.join('\n') + '\n')
    }
  })

  test('the bot verbs are the ones marked so, in the order help lists them', () => {
    expect([...BOT_VERBS].sort()).toEqual(COMMANDS.filter(c => c.botVerb).map(c => c.name).sort())
    // Named in `seeyourai bot <unknown>`'s error, in this order.
    expect(BOT_VERBS).toEqual([
      'list', 'new', 'add', 'remove',
      'start', 'wake', 'sleep', 'stop', 'disable', 'enable', 'service', 'restart', 'sync', 'run', 'launch',
      'attach', 'peek', 'answer', 'interrupt', 'logs',
      'status', 'brain-check', 'info', 'config', 'rename', 'rename-id', 'lead',
      'provider', 'permissions', 'billing', 'access', 'alias',
    ])
  })

  test('which commands leave the dashboard service alone', () => {
    const leave = COMMANDS.flatMap(c => [c.name, ...(c.aliases ?? [])]).filter(w => w !== 'signing' && !healsDaemon(w, []))
    expect(healsDaemon('signing', [])).toBe(false) // it signs a file; the owner restarts the dashboard
    // Reads or writes a setting of this computer, and is not part of the older list below.
    expect(leave.splice(leave.indexOf('tailscale'), 1)).toEqual(['tailscale'])
    expect(leave.sort()).toEqual(['update', 'app', 'buzz', 'provision', 'version', '-v', '--version', '-h', '--help', 'help', 'inbox', 'admin', 'attach', 'tmux', 'instance', 'peek', 'answer', 'mail', 'maintainer', 'migrate', 'limits', 'daemon', 'journal', 'board', 'heartbeat', 'boards', 'skills', 'fleet', 'stop', 'disable', 'wake', 'sleep', 'service', 'doctor', 'backup', 'index', 'runtime', 'delivery', 'setup', 'speech', 'dashboard', 'background', 'install-cron', 'uninstall', 'worker', 'job', 'brain', 'learn', 'queue', 'tier', 'memory-inbox', 'credit-ai', 'dream', 'responsibility', 'picture', 'portal'].sort())
    for (const sub of ['daemon', 'journal', 'inject', 'reply-fallback', 'buzz-bridge']) expect(healsDaemon('internal', [sub])).toBe(false)
    for (const sub of ['watchdog', 'notify-restart', 'limits-context']) expect(healsDaemon('internal', [sub])).toBe(true)
    expect(healsDaemon('internal', ['notify-restart', '--help'])).toBe(false) // only asked about
  })

  test('an unknown command does not start the dashboard service: it is a typo', () => {
    for (const verb of ['frobnicate', 'dashbord', 'stauts']) expect([verb, healsDaemon(verb, [])]).toEqual([verb, false])
  })
})

describe('job and worker help', () => {
  const text = (n: string) => commandFor(n)!.help!.join('\n')
  test('job lists every verb under headings, the exit codes and the timeout maximum', () => {
    for (const v of ['run', 'say', 'answer', 'package', 'logs', 'status', 'list', 'cancel', 'fetch']) expect(text('job')).toContain(`seeyourai job ${v}`)
    for (const h of ['Start', 'Follow', 'Steer', 'Results']) expect(text('job')).toContain(`   ${h}`)
    expect(text('job')).toContain('done 0, failed 1, cancelled 130')
    expect(text('job')).toContain('the most is 2h')
  })
  test('worker groups its verbs, and no help line is wider than 80 columns', () => {
    for (const h of ['Enrol', 'Manage', 'This computer']) expect(text('worker')).toContain(`   ${h}`)
    for (const n of ['job', 'worker']) for (const l of text(n).split('\n')) expect([l, l.length <= 80]).toEqual([l, true])
  })
})

describe('the Steward has no top-level command', () => {
  const run = (...args: string[]) => Bun.spawnSync(['bun', 'src/cli.ts', ...args], { env: { ...process.env, SEEYOURAI_HOME: mkdtempSync(join(tmpdir(), 'syai-host-')), SEEYOURAI_TEST_SANDBOX: '1' }, stdout: 'pipe', stderr: 'pipe' })
  test('neither host nor maintainer is listed in the help', () => {
    expect(commandFor('host')).toBeUndefined()
    const lines = COMMANDS.flatMap(c => c.help ?? []).join('\n')
    expect(lines).not.toMatch(/seeyourai (host|maintainer)\b/)
  })
  test('the old word prints one line pointing to the dashboard', () => {
    const r = run('maintainer', 'status')
    expect(r.exitCode).not.toBe(0)
    expect(r.stderr.toString() + r.stdout.toString()).toContain('now the Steward')
  })
  test('inside the Steward\'s own session the old word forwards to the Steward verb; elsewhere it still points to the dashboard', () => {
    const home = mkdtempSync(join(tmpdir(), 'syai-host-'))
    mkdirSync(join(home, 'bots'), { recursive: true })
    writeFileSync(join(home, 'bots', 'host.env'), `BOT_ID=bot_${'ab12'.repeat(8)}\nBOT_DIR=${home}\nBOT_ROLE=maintainer\n`)
    const go = (env: Record<string, string | undefined>) => Bun.spawnSync(['bun', 'src/cli.ts', 'maintainer', 'status'], { env: { ...process.env, SEEYOURAI_HOME: home, SEEYOURAI_TEST_SANDBOX: '1', SEEYOURAI_AGENT_SESSION: '', BOT_NAME: '', ...env }, stdout: 'pipe', stderr: 'pipe' })
    const inside = go({ SEEYOURAI_AGENT_SESSION: 'host', BOT_NAME: 'host' })
    expect(inside.exitCode).toBe(0)
    expect(inside.stdout.toString()).toContain('Steward:')
    for (const env of [{}, { SEEYOURAI_AGENT_SESSION: 'helperbot', BOT_NAME: 'helperbot' }, { SEEYOURAI_AGENT_SESSION: 'host' }]) {
      const out = go(env)
      expect(out.exitCode).not.toBe(0)
      expect(out.stderr.toString() + out.stdout.toString()).toContain('now the Steward')
    }
  })
  test('`internal steward status` runs, and the older `internal host` still does', () => {
    for (const word of ['steward', 'host']) {
      const r = run('internal', word, 'status')
      expect(r.exitCode, word).toBe(0)
      expect(r.stdout.toString(), word).toContain('Steward:')
    }
  })
})
