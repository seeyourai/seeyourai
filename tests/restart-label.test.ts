// seeyourai bot restart must kickstart the RIGHT LaunchAgent. The label isn't
// derivable from the bot name (alphabot → bot.alpha, testbot → bot.testbot),
// so it's discovered from the plist that runs `seeyourai launch <botName>`.
// Guessing the old 'bot.harness' default kickstarted a nonexistent job and the
// restart only survived by accident on KeepAlive.
import { test, expect, describe, beforeEach, afterEach } from 'bun:test'
import { chmod, mkdir, readFile, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { resolveService } from '../src/commands/restart.ts'
import { serviceFiles } from '../src/lib/system/service-file.ts'
import { mkdtemp } from './tmp'

let dir: string
beforeEach(async () => {
  dir = await mkdtemp(join(tmpdir(), 'syai-la-'))
})
afterEach(async () => {
  await rm(dir, { recursive: true, force: true })
})

const plist = (label: string, botName: string) =>
  `<?xml version="1.0"?><plist><dict>` +
  `<key>Label</key><string>${label}</string>` +
  `<key>ProgramArguments</key><array>` +
  `<string>/bin/bash</string><string>-lc</string>` +
  `<string>exec "$HOME/.seeyourai/bin/seeyourai" launch ${botName}</string>` +
  `</array></dict></plist>`

const plistId = async (bot: string, at = dir) => (await serviceFiles(bot, at, '.plist'))[0]?.id ?? null
const unitId = async (bot: string) => (await serviceFiles(bot, dir, '.service'))[0]?.id ?? null

describe('the plist of a bot', () => {
  test('finds the label whose plist launches this bot (label ≠ derivable from name)', async () => {
    await writeFile(join(dir, 'bot.alpha.plist'), plist('bot.alpha', 'alphabot'))
    await writeFile(join(dir, 'bot.gamma.plist'), plist('bot.gamma', 'gammabot'))
    await writeFile(join(dir, 'bot.testbot.plist'), plist('bot.testbot', 'testbot'))
    expect(await plistId('alphabot', dir)).toBe('bot.alpha')
    expect(await plistId('gammabot', dir)).toBe('bot.gamma')
    expect(await plistId('testbot', dir)).toBe('bot.testbot')
  })

  test('returns null for a bot with no LaunchAgent (so restart skips the kickstart, not guesses)', async () => {
    await writeFile(join(dir, 'bot.alpha.plist'), plist('bot.alpha', 'alphabot'))
    expect(await plistId('ghostbot', dir)).toBeNull()
  })

  test('does not match a bot whose name is a prefix of another', async () => {
    await writeFile(join(dir, 'bot.demo2.plist'), plist('bot.demo2', 'demobot2'))
    // 'demobot' must NOT match the plist that launches 'demobot2'
    expect(await plistId('demobot', dir)).toBeNull()
    expect(await plistId('demobot2', dir)).toBe('bot.demo2')
  })

  test('missing LaunchAgents dir → null, no throw', async () => {
    expect(await plistId('alphabot', join(dir, 'does-not-exist'))).toBeNull()
  })
})

describe('the unit of a bot', () => {
  const unit = (botName: string) =>
    `# runs seeyourai launch otherbot\n[Service]\nExecStart=%h/.seeyourai/bin/seeyourai launch ${botName}\n`

  test('finds the unit that launches this bot, whatever it is called', async () => {
    await writeFile(join(dir, 'seeyourai-alpha.service'), unit('alphabot'))
    await writeFile(join(dir, 'mine.service'), unit('alphabot-two'))
    expect(await unitId('alphabot')).toBe('seeyourai-alpha')
    expect(await unitId('alphabot-two')).toBe('mine')
    expect(await unitId('otherbot')).toBeNull() // only named in a comment
  })
})

describe('resolveService', () => {
  const find = (home = join(dir, '.seeyourai')) => resolveService('alphabot', { seeyouraiHome: home, home: dir, serviceDir: dir, platform: 'darwin' })

  test('one, none, or refused', async () => {
    expect(await find()).toEqual({})
    await writeFile(join(dir, 'a.plist'), plist('bot.alpha', 'alphabot'))
    expect(await find()).toEqual({ launchdLabel: 'bot.alpha', launchdFile: join(dir, 'a.plist') })
    await writeFile(join(dir, 'b.plist'), plist('bot.alpha2', 'alphabot'))
    await expect(find()).rejects.toThrow('several services launch alphabot')
  })

  test('several, and one of them is loaded: that one, and the others named', async () => {
    for (const [f, l] of [['a', 'bot.alpha'], ['b', 'bot.alpha2']]) await writeFile(join(dir, `${f}.plist`), plist(l!, 'alphabot'))
    const find = (...on: string[]) => resolveService('alphabot', { seeyouraiHome: join(dir, '.seeyourai'), home: dir, serviceDir: dir, platform: 'darwin', uid: 501, exec: async c => ({ code: on.some(l => c.at(-1) === `gui/501/${l}`) ? 0 : 113, stdout: '', stderr: '' }) })
    expect(await find('bot.alpha2')).toEqual({ launchdLabel: 'bot.alpha2', launchdFile: join(dir, 'b.plist'), stale: [join(dir, 'a.plist')] })
    for (const on of [[], ['bot.alpha', 'bot.alpha2']]) await expect(find(...on)).rejects.toThrow('several services launch alphabot')
  })

  test("another home's is not ours; one that does not say is refused", async () => {
    await writeFile(join(dir, 'a.plist'), plist('bot.alpha', 'alphabot'))
    await mkdir(join(dir, '.seeyourai', 'bots'), { recursive: true })
    await writeFile(join(dir, '.seeyourai', 'bots', 'alphabot.env'), '')
    await expect(find(join(dir, 'second'))).rejects.toThrow('SEEYOURAI_HOME')
    await writeFile(join(dir, 'a.plist'), plist('bot.alpha', 'alphabot').replace('exec', 'SEEYOURAI_HOME=$HOME/.seeyourai exec'))
    expect(await find(join(dir, 'second'))).toEqual({})
    expect((await find()).launchdLabel).toBe('bot.alpha')
  })
})

// A bot without a working service must be started again, not just killed, and a bot
// that is not back must be reported. Run in a subprocess with a stub tmux (a session
// is a file) and stub service managers, and a throwaway HOME, so it can't find (or
// touch) anything real.
describe('restartService', () => {
  async function restart(o: { killMode?: string; sessionOf?: string; gone?: boolean; fresh?: string; service?: boolean; serviceWorks?: boolean; unloaded?: boolean; newSessionFails?: number }) {
    const bin = join(dir, 'bin')
    await mkdir(bin)
    const up = join(dir, 'session')
    const tmux = `echo "$*" >> ${dir}/log
case "$1" in
  has-session) [ -f ${up} ] ;;
  show-environment) ${o.sessionOf ? `echo "$4=${o.sessionOf}"` : 'echo "unknown variable: $4" >&2; exit 1'} ;;
  kill-session) rm -f ${up} ;;
  new-session) n=$(cat ${dir}/n 2>/dev/null || echo 0); echo $((n+1)) > ${dir}/n; [ "$n" -ge ${o.newSessionFails ?? 0} ] && touch ${up} ;;
esac`
    const manager = `echo "$(basename $0) $*" >> ${dir}/log\n${o.unloaded ? `[ "$1" = bootstrap ] && touch ${up}` : o.serviceWorks ? `touch ${up}` : 'echo "no such process" >&2; exit 113'}`
    for (const [t, body] of [['tmux', tmux], ['launchctl', manager], ['systemctl', manager]]) {
      await writeFile(join(bin, t!), `#!/bin/bash\n${body}\n`)
      await chmod(join(bin, t!), 0o755)
    }
    await writeFile(up, '')
    await mkdir(join(dir, 'home', 'bots'), { recursive: true })
    if (!o.gone) await writeFile(join(dir, 'home', 'bots', 'ghostbot.env'), '')
    const src = `
      import { restartFleet, restartService } from '${join(import.meta.dir, '../src/commands/restart.ts')}'
      const ctx = { seeyouraiHome: '${dir}/home', botEnvPath: '${dir}/home/bots/ghostbot.env', botName: 'ghostbot', tmuxSession: 'ghostbot', botDir: '${dir}', stateDir: '${dir}', logFile: 'LOG' }
      const opts = { ${o.service ? `launchdLabel: 'bot.ghost', launchdFile: '/x/bot.ghost.plist', systemdUnit: 'ghost',` : ''} watchdogCommand: ['WATCHDOG'], waitMs: 0, ${o.killMode === undefined ? `platform: 'darwin',` : `platform: 'linux', systemdUnit: 'ghost', exec: async c => (console.log(c.join(' ')), { code: 0, stdout: c.includes('show') ? 'ActiveState=active\\nKillMode=${o.killMode}' : '', stderr: '' }),`} ${o.fresh ?? ''} }
      await restartService(ctx, opts, async m => console.log(m)).then(() => console.log('OK'), e => console.log('THREW ' + e.message))
      console.log('FLEET ' + (await restartFleet([ctx], async () => {}, opts))[0].status)`
    const p = Bun.spawn([process.execPath, '-e', src], { env: { PATH: `${bin}:/usr/bin:/bin`, HOME: dir }, stdout: 'pipe', stderr: 'pipe' })
    expect(await new Response(p.stderr).text()).toBe('')
    return { out: await new Response(p.stdout).text(), log: await readFile(join(dir, 'log'), 'utf8').catch(() => '') }
  }

  test('without an OS service: starts the session again, in its own harness home', async () => {
    const { out, log } = await restart({})
    expect(out).toContain('\nOK\n')
    expect(log.indexOf('kill-session -t =ghostbot')).toBeGreaterThan(-1)
    expect(log).toMatch(/new-session -d -s ghostbot .*BOT_NAME=ghostbot.* WATCHDOG/)
    expect(log).toContain(`-e SEEYOURAI_HOME=${dir}/home `)
    expect(log).not.toMatch(/launchctl|systemctl/)
  })

  test('with a service that works: leaves the start to it', async () => {
    const { out, log } = await restart({ service: true, serviceWorks: true })
    expect(out).toContain('\nOK\n')
    expect(log).not.toContain('new-session')
  })

  test('with a service that is unloaded: says so and starts the session directly', async () => {
    const { out, log } = await restart({ service: true })
    expect(out).toMatch(/failed \(exit 113\): no such process/)
    expect(out).toContain('\nOK\n')
    expect(log).toMatch(/new-session .*WATCHDOG/)
  })

  test.skipIf(process.platform !== 'darwin')('after a Stop the service is not loaded: it is loaded again, so it supervises again', async () => {
    const { out, log } = await restart({ service: true, unloaded: true })
    expect(out).toContain('loaded it again')
    expect(log).toContain('bootstrap gui/')
    expect(log).not.toContain('new-session')
  })

  test('a unit whose restart would end the tmux server: refused before anything is ended', async () => {
    const { out, log } = await restart({ killMode: 'control-group' })
    expect(out).toContain("THREW its unit 'ghost' has KillMode=control-group")
    expect(out).toContain('Add KillMode=process under [Service]')
    expect(out).toContain('FLEET failed')
    expect(out).not.toContain('--user restart')
    expect(log).not.toContain('kill-session')
  })

  test('one that keeps it is restarted', async () => {
    const { out, log } = await restart({ killMode: 'process' })
    expect(out).toContain('systemctl --user restart ghost')
    expect(log).toContain('kill-session')
  })

  test("another home's session of that name is left alone", async () => {
    const { out, log } = await restart({ sessionOf: '/elsewhere' })
    expect(out).toContain("THREW the session 'ghostbot' is of the agent in /elsewhere")
    expect(log).not.toContain('kill-session')
  })

  test('removed just before: not started again', async () => {
    const { out, log } = await restart({ gone: true })
    expect(out).toContain('THREW no such agent: ghostbot')
    expect(log).not.toMatch(/kill-session|new-session/)
  })

  test('changed just before: what it is now counts', async () => {
    const { log } = await restart({ fresh: "fresh: async () => ({ ctx: { ...ctx, tmuxSession: 'renamed' }, service: {} })" })
    expect(log).toContain('kill-session -t =renamed')
  })

  test('tries again when tmux could not make the session at first', async () => {
    const { out } = await restart({ newSessionFails: 2 })
    expect(out).toContain('\nOK\n')
  })

  test('throws when the session is not back, and a fleet restart calls that failed', async () => {
    const { out } = await restart({ service: true, newSessionFails: 99 })
    expect(out).toContain("THREW session 'ghostbot' did not come back")
    expect(out).toContain('FLEET failed')
  }, 20_000)
})
