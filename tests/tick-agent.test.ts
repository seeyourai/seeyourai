// The tick on macOS: a LaunchAgent, written to a temp folder, with crontab and launchctl
// stood in for by an in-memory exec. Nothing on this machine changes.
import { afterEach, beforeEach, describe, expect, test } from 'bun:test'
import { existsSync, mkdirSync, readFileSync, realpathSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { registerTick, renderTickPlist, TICK_LABEL, tickAgentPath, withoutCronBlock } from '../src/commands/register-cron.ts'
import type { ExecResult } from '../src/lib/system/proc.ts'
import { mkdtempSync } from './tmp'

const BEGIN = '# >>> SEEYOURAI TICK (managed by seeyourai; do not edit) >>>'
const END = '# <<< SEEYOURAI TICK <<<'
const BLOCK = [BEGIN, 'PATH=/usr/bin:/bin', '* * * * * /old/seeyourai tick', END]

let dir: string, home: string, agents: string
beforeEach(() => {
  dir = realpathSync(mkdtempSync(join(tmpdir(), 'syai-tick-')))
  home = join(dir, 'home')
  agents = join(dir, 'agents')
  mkdirSync(home)
})
afterEach(() => rmSync(dir, { recursive: true, force: true }))

/** crontab and launchctl, in memory. */
function fakes(o: { crontab?: string | null; loaded?: boolean; failWrite?: boolean; failBootstrap?: number } = {}) {
  const s = { crontab: o.crontab ?? null, loaded: o.loaded ?? false, calls: [] as string[], bootstrapFails: o.failBootstrap ?? 0 }
  const ok = (stdout = ''): ExecResult => ({ code: 0, stdout, stderr: '' })
  const exec = async (cmd: string[], opts?: { stdin?: string }): Promise<ExecResult> => {
    s.calls.push(cmd.join(' '))
    const [bin, ...a] = cmd
    if (bin === 'crontab' && a[0] === '-l') return s.crontab === null ? { code: 1, stdout: '', stderr: 'crontab: no crontab for you' } : ok(s.crontab)
    if (bin === 'crontab' && a[0] === '-') {
      if (o.failWrite) return { code: 1, stdout: '', stderr: 'crontab: Operation not permitted' }
      s.crontab = (opts?.stdin ?? '').replace(/\n$/, '')
      return ok()
    }
    if (bin === 'launchctl' && a[0] === 'print') return { code: s.loaded ? 0 : 113, stdout: '', stderr: '' }
    if (bin === 'launchctl' && a[0] === 'bootout') { s.loaded = false; return ok() }
    if (bin === 'launchctl' && a[0] === 'bootstrap') {
      if (s.bootstrapFails > 0) { s.bootstrapFails--; return { code: 5, stdout: '', stderr: 'Bootstrap failed: 5: Input/output error' } }
      s.loaded = true
      return ok()
    }
    return { code: 127, stdout: '', stderr: `unexpected: ${cmd.join(' ')}` }
  }
  return { s, exec }
}

const tick = (f: ReturnType<typeof fakes>, env: Record<string, string> = {}) =>
  registerTick('/opt/sya/bin/seeyourai', { platform: 'darwin', home, uid: 501, path: '/opt/homebrew/bin:/usr/bin:/bin', exec: f.exec, retryMs: 1, env: { SEEYOURAI_LAUNCHAGENTS: agents, ...env } })
const plist = () => readFileSync(join(agents, `${TICK_LABEL}.plist`), 'utf8')

describe('the tick LaunchAgent', () => {
  test('runs `<bin> tick` at load and every minute, with PATH and HOME, and logs in the home', () => {
    const text = renderTickPlist({ bin: '/a & b/seeyourai', path: '/opt/homebrew/bin:/usr/bin', home: '/Users/x', seeyouraiHome: '/Users/x/.seeyourai' })
    expect(text).toContain(`<key>Label</key>\n  <string>ai.seeyour.tick</string>`)
    expect(text).toContain('<array>\n    <string>/a &amp; b/seeyourai</string>\n    <string>tick</string>\n  </array>')
    expect(text).toContain('<key>StartInterval</key>\n  <integer>60</integer>')
    expect(text).toContain('<key>RunAtLoad</key>\n  <true/>')
    expect(text).toContain('<key>AbandonProcessGroup</key>\n  <true/>')
    expect(text).toContain('<key>PATH</key>\n    <string>/opt/homebrew/bin:/usr/bin</string>')
    expect(text).toContain('<key>HOME</key>\n    <string>/Users/x</string>')
    expect(text).not.toContain('SEEYOURAI_HOME')
    expect(text).toContain('<string>/Users/x/.seeyourai/.watchdog/tick.launchd.log</string>')
    expect(text).not.toContain('KeepAlive')
    if (process.platform === 'darwin') {
      writeFileSync(join(dir, 't.plist'), text)
      expect(Bun.spawnSync(['/usr/bin/plutil', '-lint', join(dir, 't.plist')]).exitCode).toBe(0)
    }
  })

  test('goes beside the dashboard\'s, with the same override', () => {
    expect(tickAgentPath({}, '/Users/x')).toBe('/Users/x/Library/LaunchAgents/ai.seeyour.tick.plist')
    expect(tickAgentPath({ SEEYOURAI_LAUNCHAGENTS: '/t/a' }, '/Users/x')).toBe('/t/a/ai.seeyour.tick.plist')
  })

  test('written and loaded; a second run changes nothing', async () => {
    const f = fakes()
    expect(await tick(f)).toContain('LaunchAgent loaded')
    expect(plist()).toContain('<string>/opt/sya/bin/seeyourai</string>')
    expect(plist()).toContain(`<string>${home}</string>`)
    expect(existsSync(join(home, '.seeyourai', '.watchdog'))).toBe(true)
    expect(f.s.calls).toContain(`launchctl bootstrap gui/501 ${join(agents, 'ai.seeyour.tick.plist')}`)
    expect(f.s.calls.filter(c => c.startsWith('crontab -'))).toEqual(['crontab -l']) // read, never written
    f.s.calls = []
    expect(await tick(f)).toContain('already current')
    expect(f.s.calls.filter(c => /bootstrap|bootout|crontab -$/.test(c))).toEqual([])
  })

  test('a changed one is reloaded; a bootstrap that loses the race with its bootout is tried again', async () => {
    const f = fakes()
    await tick(f)
    f.s.calls = []
    f.s.bootstrapFails = 1
    expect(await tick(f, { SEEYOURAI_PORT: '4999' })).toContain('LaunchAgent loaded')
    expect(plist()).toContain('<key>SEEYOURAI_PORT</key>\n    <string>4999</string>')
    expect(f.s.calls.filter(c => c.startsWith('launchctl b'))).toEqual(['launchctl bootout gui/501/ai.seeyour.tick', expect.stringMatching(/^launchctl bootstrap/), expect.stringMatching(/^launchctl bootstrap/)])
  })

  test('asked to reload, a current one is loaded again', async () => {
    const f = fakes()
    await tick(f)
    const before = plist()
    f.s.calls = []
    expect(await registerTick('/opt/sya/bin/seeyourai', { platform: 'darwin', home, uid: 501, path: '/opt/homebrew/bin:/usr/bin:/bin', exec: f.exec, retryMs: 1, env: { SEEYOURAI_LAUNCHAGENTS: agents }, reload: true })).toContain('LaunchAgent loaded')
    expect(plist()).toBe(before)
    expect(f.s.calls.filter(c => /bootstrap|bootout/.test(c))).toHaveLength(2)
    expect(f.s.loaded).toBe(true)
  })

  test('a bootstrap that fails is an error', async () => {
    const f = fakes({ failBootstrap: 9 })
    await expect(tick(f)).rejects.toThrow('the tick is not running')
  })

  test('SEEYOURAI_NO_LOAD writes it and loads nothing', async () => {
    const f = fakes()
    expect(await tick(f, { SEEYOURAI_NO_LOAD: '1' })).toContain('not loaded')
    expect(plist()).toContain('ai.seeyour.tick')
    expect(f.s.calls.filter(c => c.startsWith('launchctl'))).toEqual([])
  })

  test('another home is set in it', async () => {
    await tick(fakes(), { SEEYOURAI_HOME: join(dir, 'h2') })
    expect(plist()).toContain(`<key>SEEYOURAI_HOME</key>\n    <string>${join(dir, 'h2')}</string>`)
    expect(plist()).toContain(`<string>${join(dir, 'h2', '.watchdog', 'tick.launchd.log')}</string>`)
  })

  test("another harness home's tick is not replaced", async () => {
    await tick(fakes(), { SEEYOURAI_HOME: join(dir, 'first') })
    const before = plist()
    const f = fakes({ crontab: BLOCK.join('\n') })
    await expect(tick(f, { SEEYOURAI_HOME: join(dir, 'second') })).rejects.toThrow('is the tick of')
    await expect(tick(f)).rejects.toThrow('was left alone') // the usual home is another one too
    expect(plist()).toBe(before)
    expect(f.s.crontab).toBe(BLOCK.join('\n'))
    expect(await tick(f, { SEEYOURAI_HOME: join(dir, 'first') })).toContain('LaunchAgent')
  })
})

describe('an earlier crontab tick', () => {
  test('is taken out when the LaunchAgent goes in, and the rest of the crontab stays', async () => {
    const mine = ['MAILTO=""', '0 3 * * * /usr/local/bin/backup']
    const f = fakes({ crontab: [mine[0], ...BLOCK, mine[1]].join('\n') })
    expect(await tick(f)).toContain('the crontab line is gone')
    expect(f.s.crontab).toBe(mine.join('\n'))
    // Out before the agent is loaded, so the two never tick together.
    const out = f.s.calls.indexOf('crontab -')
    expect(out).toBeGreaterThan(-1)
    expect(out).toBeLessThan(f.s.calls.findIndex(c => c.startsWith('launchctl bootstrap')))
    expect(plist()).toContain('ai.seeyour.tick')
  })

  test('that cannot be taken out: nothing is installed', async () => {
    const f = fakes({ crontab: BLOCK.join('\n'), failWrite: true })
    await expect(tick(f)).rejects.toThrow('it would tick twice')
    expect(existsSync(join(agents, `${TICK_LABEL}.plist`))).toBe(false)
    expect(f.s.calls.filter(c => c.startsWith('launchctl'))).toEqual([])
  })

  test('a crontab that cannot be read: nothing is installed', async () => {
    const f = fakes()
    const exec = async (cmd: string[], o?: { stdin?: string }) => (cmd[0] === 'crontab' ? { code: 1, stdout: '', stderr: 'crontab: Operation not permitted' } : f.exec(cmd, o))
    await expect(registerTick('/b', { platform: 'darwin', home, uid: 501, path: '/usr/bin', exec, env: { SEEYOURAI_LAUNCHAGENTS: agents } })).rejects.toThrow('could not read your crontab')
    expect(existsSync(join(agents, `${TICK_LABEL}.plist`))).toBe(false)
  })

  test('withoutCronBlock drops only the managed block', () => {
    expect(withoutCronBlock('a\nb')).toBe('a\nb')
    expect(withoutCronBlock(BLOCK.join('\n'))).toBe('')
    expect(withoutCronBlock(['x', ...BLOCK, 'y'].join('\n'))).toBe('x\ny')
  })
})

describe('on Linux', () => {
  test('it is the crontab block, and no LaunchAgent', async () => {
    const f = fakes({ crontab: 'x' })
    const r = await registerTick('/opt/sya/bin/seeyourai', { platform: 'linux', path: '/usr/bin:/bin', exec: f.exec, env: { SEEYOURAI_LAUNCHAGENTS: agents } })
    expect(r).toContain('crontab updated')
    expect(f.s.crontab).toBe(['x', BEGIN, 'PATH=/usr/bin:/bin', '* * * * * /opt/sya/bin/seeyourai tick', END].join('\n'))
    expect(existsSync(agents)).toBe(false)
    expect(f.s.calls.filter(c => c.startsWith('launchctl'))).toEqual([])
  })
})

test('under the test sandbox, the account\'s own LaunchAgents are never the target', async () => {
  const f = fakes()
  await expect(registerTick('/b', { platform: 'darwin', home, exec: f.exec, env: {} })).rejects.toThrow('test sandbox')
  expect(f.s.calls).toEqual([])
})
