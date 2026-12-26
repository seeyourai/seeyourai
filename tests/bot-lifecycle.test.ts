import { afterEach, beforeEach, describe, expect, test } from 'bun:test'
import { chmodSync, existsSync, mkdirSync, readdirSync, readFileSync, rmSync, symlinkSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { botService, botServices, removeDeclaration, retireServices, startBot, startFleet, stayedStopped, STAYS_MS, stopAndRemove, stopBot, type LifecycleDeps } from '../src/session/lifecycle.ts'
import { declaredBot, managedElsewhere } from '../src/agents/declared.ts'
import { aliasBot, noteShortcut } from '../src/agents/shortcut.ts'
import { BotBusyError, withBotLock } from '../src/agents/lock.ts'
import { mkdtempSync } from './tmp'

let root: string
let home: string
let services: string
let sessions: Set<string>
let loaded: Set<string>
let calls: string[]
let killMode: string
let sessionOf: string | null

// A launchd/systemd that does what those do, with nothing real behind it.
function deps(over: Partial<LifecycleDeps> = {}): LifecycleDeps {
  return {
    seeyouraiHome: home,
    harnessDir: join(root, 'harness'),
    platform: 'darwin',
    uid: 501,
    home: root,
    serviceDir: services,
    exec: async cmd => {
      calls.push(cmd.join(' '))
      const id = cmd.at(-1)!.split('/').at(-1)!
      const ok = { code: 0, stdout: '', stderr: '' }
      switch (cmd[1]) {
        case 'print': return { ...ok, code: loaded.has(id) ? 0 : 113 }
        case 'bootout': loaded.delete(id); return ok
        case 'bootstrap': loaded.add(/<string>(com[^<]*)/.exec(readFileSync(cmd.at(-1)!, 'utf8'))![1]!); sessions.add('one'); return ok
        case 'kickstart': sessions.add('one'); return ok
      }
      if (cmd[2] === 'is-active') return loaded.has(id) ? { ...ok, stdout: 'active' } : { ...ok, code: 3, stdout: 'inactive' }
      if (cmd[2] === 'show') return { ...ok, stdout: killMode && `ActiveState=active\nKillMode=${killMode}` }
      if (cmd[2] === 'stop') loaded.delete(id)
      if (cmd[2] === 'start') { loaded.add(id); sessions.add('one') }
      return ok
    },
    hasSession: async s => sessions.has(s),
    killSession: async s => {
      calls.push(`kill ${s}`)
      sessions.delete(s)
      // What KeepAlive does.
      if (loaded.size) sessions.add(s)
      return true
    },
    newSession: async (s, o) => {
      if (sessions.has(s)) return false
      calls.push(`new ${s} ${o.cwd} ${o.env?.SEEYOURAI_HOME}`)
      sessions.add(s)
      return true
    },
    currentSession: async () => null,
    sessionHome: async () => sessionOf,
    tmuxAvailable: () => true,
    sleep: async () => {},
    env: {},
    ready: { which: () => '/usr/bin/claude', path: async () => null },
    ...over,
  }
}

function declare(name: string, extra = ''): string {
  const dir = join(root, 'bots', name)
  mkdirSync(dir, { recursive: true })
  writeFileSync(join(dir, 'CLAUDE.md'), 'mine')
  writeFileSync(join(home, 'bots', `${name}.env`), `BOT_DIR=${dir}\nBOT_CMD='claude'\n${extra}`)
  return dir
}

const plist = (bot: string, label = `com.example.${bot}`) =>
  `<plist><dict><key>Label</key><string>${label}</string><key>ProgramArguments</key><array><string>seeyourai</string><string>launch</string><string>${bot}</string></array></dict></plist>`

beforeEach(() => {
  root = mkdtempSync(join(tmpdir(), 'syai-lifecycle-'))
  home = join(root, 'home')
  services = join(root, 'services')
  mkdirSync(join(home, 'bots'), { recursive: true })
  mkdirSync(services)
  mkdirSync(join(root, 'harness'))
  sessions = new Set()
  loaded = new Set()
  calls = []
  killMode = 'process'
  sessionOf = null
})
afterEach(() => rmSync(root, { recursive: true, force: true }))

describe('start', () => {
  test('start --all skips running agents and keeps going after a failed start', async () => {
    declare('activebot', 'TMUX_SESSION=demo-session\n')
    sessions.add('demo-session')
    writeFileSync(join(services, 'activebot.plist'), plist('activebot'))
    declare('firstbot')
    const missing = declare('missingbot')
    rmSync(missing, { recursive: true })
    declare('nextbot')
    declare('appbot', 'PROVISIONED=1\n')

    const reports: string[] = []
    const lifecycle = deps()
    const code = await startFleet({ ...lifecycle, newSession: async (session, opts) => {
      if (session === 'nextbot') expect(reports).toContain(`missingbot: failed — its folder does not exist: ${missing}`)
      return lifecycle.newSession!(session, opts)
    } }, line => reports.push(line))

    expect(code).toBe(1)
    expect(reports.filter(line => !line.startsWith('  '))).toEqual([
      'activebot: already running',
      'appbot: skipped — appbot was made by an app through provisioning. It is managed there, or with: seeyourai provision remove --bot appbot',
      'firstbot: started',
      `missingbot: failed — its folder does not exist: ${missing}`,
      'nextbot: started',
    ])
    expect(calls.map(line => line.split(' ').slice(0, 2).join(' '))).toEqual(['new firstbot', 'new nextbot'])

    reports.length = 0
    calls.length = 0
    rmSync(join(home, 'bots', 'missingbot.env'))
    expect(await startFleet(lifecycle, line => reports.push(line))).toBe(0)
    expect(reports.filter(line => !line.startsWith('appbot:'))).toEqual(['activebot: already running', 'firstbot: already running', 'nextbot: already running'])
    expect(calls).toEqual([])
  })

  test('a detached session in its folder, told which home it belongs to', async () => {
    const dir = declare('one')
    const r = await startBot('one', deps())
    expect(calls).toEqual([`new one ${dir} ${home}`])
    expect(r.did).toEqual(["Started session 'one'."])
    // Asked for, so its owner is not told that it is back (session/planned-start.ts).
    expect(existsSync(join(dir, '.watchdog', 'planned_start'))).toBe(true)
  })

  test('a start tmux cannot make leaves no marker to silence a later one', async () => {
    const dir = declare('one')
    await expect(startBot('one', deps({ newSession: async () => false }))).rejects.toThrow('could not start')
    expect(existsSync(join(dir, '.watchdog', 'planned_start'))).toBe(false)
  })

  test('running already: nothing is started', async () => {
    declare('one')
    sessions.add('one')
    expect((await startBot('one', deps())).did[0]).toContain('already running')
    expect(calls).toEqual([])
  })

  test('two starts at once make one session', async () => {
    declare('one')
    await Promise.all([startBot('one', deps()), startBot('one', deps())])
    expect(calls.filter(c => c.startsWith('new '))).toHaveLength(1)
  })

  test('no claude where bots look: refused before anything is started', async () => {
    declare('one')
    writeFileSync(join(services, 'x.plist'), plist('one'))
    const none = (path: string | null) => deps({ ready: { which: () => null, path: async () => path } })
    await expect(startBot('one', none('/usr/bin'))).rejects.toThrow("'claude' is not installed")
    expect(calls.filter(c => !c.includes(' print '))).toEqual([])
    expect(sessions.size).toBe(0)
    // No tmux server yet: the service brings a PATH that is not known here.
    await startBot('one', none(null))
    expect(sessions.has('one')).toBe(true)
  })

  test('a launch command that is more than one program is not second-guessed', async () => {
    for (const [i, cmd] of ['. ~/.nvm/nvm.sh; claude', 'source x; claude', 'export A=1; claude'].entries()) {
      declare(`b${i}`, `BOT_CMD='${cmd}'\n`)
      await startBot(`b${i}`, deps({ ready: { which: () => null, path: async () => '/usr/bin' } }))
      expect(sessions.has(`b${i}`), cmd).toBe(true)
    }
  })

  test("a program in the bot's own folder", async () => {
    const dir = declare('one', "BOT_CMD='./run.sh --x'\n")
    const real = () => deps({ ready: { path: async () => '/usr/bin' } })
    await expect(startBot('one', real())).rejects.toThrow("'./run.sh'")
    writeFileSync(join(dir, 'run.sh'), '#!/bin/sh\n')
    chmodSync(join(dir, 'run.sh'), 0o755)
    await startBot('one', real())
    expect(sessions.has('one')).toBe(true)
  })

  test('running but unsupervised after a stop: its service is loaded again', async () => {
    declare('one')
    sessions.add('one')
    loaded.add('com.example.one')
    writeFileSync(join(services, 'x.plist'), plist('one'))
    await stopBot('one', deps())
    sessions.add('one') // `run`
    expect((await startBot('one', deps())).did.join(' ')).toContain('it is again')
    expect(loaded.has('com.example.one')).toBe(true)
  })

  test('two services and neither loaded: which one is not for us to choose', async () => {
    declare('one')
    writeFileSync(join(services, 'a.plist'), plist('one', 'com.example.a'))
    writeFileSync(join(services, 'b.plist'), plist('one', 'com.example.b'))
    await expect(startBot('one', deps())).rejects.toThrow(/a\.plist.*b\.plist/)
    expect(sessions.size).toBe(0)
  })

  test('a missing folder says so, and how to get it', async () => {
    const dir = declare('one', 'BOT_REPO=https://example.com/x.git\n')
    rmSync(dir, { recursive: true })
    await expect(startBot('one', deps())).rejects.toThrow('seeyourai agent run one')
  })

  test('a supervised bot goes through its service: loaded again after a stop', async () => {
    declare('one')
    writeFileSync(join(services, 'x.plist'), plist('one'))
    await startBot('one', deps())
    expect(calls).toContain(`launchctl bootstrap gui/501 ${join(services, 'x.plist')}`)
    expect(calls.some(c => c.startsWith('new '))).toBe(false)
  })

  test('a service that will not start: started directly, and said', async () => {
    declare('one')
    writeFileSync(join(services, 'x.plist'), plist('one'))
    const r = await startBot('one', deps({ exec: async c => ({ code: c[1] === 'print' ? 113 : 5, stdout: '', stderr: 'Input/output error' }) }))
    expect(r.did[0]).toContain('nothing supervises it')
    expect(sessions.has('one')).toBe(true)
  })

  describe('over SSH on macOS', () => {
    const ssh = (over: Partial<LifecycleDeps> = {}) => deps({ env: { SSH_CONNECTION: 'x' }, tmuxServer: async () => false, askDaemon: async b => (calls.push(`ask ${b}`), ['Started session.']), ...over })
    test('the dashboard starts it, so the tmux server is not made by the SSH session', async () => {
      declare('one')
      expect((await startBot('one', ssh())).did.join(' ')).toContain('dashboard was asked')
      expect(calls).toEqual(['ask one'])
    })
    test('no dashboard to ask: started, and said what may be wrong', async () => {
      declare('one')
      expect((await startBot('one', ssh({ askDaemon: async () => null }))).did.join(' ')).toContain('signed out')
      expect(sessions.has('one')).toBe(true)
    })
    test('it says why it could not: nothing is started here', async () => {
      declare('one')
      await expect(startBot('one', ssh({ askDaemon: async () => { throw new Error('no folder') } }))).rejects.toThrow('no folder')
      expect(sessions.size).toBe(0)
    })
    test('not asked: a tmux server is there, at the machine, or on Linux', async () => {
      for (const over of [{ tmuxServer: async () => true }, { env: {} }, { platform: 'linux' as const }]) {
        sessions.clear()
        declare('one')
        expect((await startBot('one', ssh(over))).did.join(' ')).not.toContain('SSH')
      }
      expect(calls.filter(c => c.startsWith('ask'))).toEqual([])
    })
    test('its service comes first', async () => {
      declare('one')
      writeFileSync(join(services, 'one.plist'), plist('one'))
      await startBot('one', ssh())
      expect(calls.filter(c => c.startsWith('ask'))).toEqual([])
    })
  })
  test('not a path', async () => {
    writeFileSync(join(home, 'x.env'), 'BOT_CMD=claude\n')
    for (const n of ['../x', '..', '.', '', 'a/b']) await expect(startBot(n, deps())).rejects.toThrow('no such agent')
  })
})

describe('stop', () => {
  test('an unsupervised agent: its session is ended', async () => {
    declare('one')
    sessions.add('one')
    const r = await stopBot('one', deps())
    expect(sessions.has('one')).toBe(false)
    expect(r.did).toEqual(["Ended its session 'one' (the agent and its watchdog)."])
  })

  test('a supervised agent: the service is unloaded first, or it would come straight back', async () => {
    declare('one')
    sessions.add('one')
    loaded.add('com.example.one')
    writeFileSync(join(services, 'x.plist'), plist('one'))
    const r = await stopBot('one', deps())
    expect(sessions.has('one')).toBe(false)
    expect(calls.indexOf('launchctl bootout gui/501/com.example.one')).toBeLessThan(calls.indexOf('kill one'))
    expect(r.did.join(' ')).toContain('starts again at your next login')
    expect(existsSync(join(services, 'x.plist'))).toBe(true)
  })

  test('a service that will not unload: nothing is stopped', async () => {
    declare('one')
    sessions.add('one')
    writeFileSync(join(services, 'x.plist'), plist('one'))
    await expect(stopBot('one', deps({ exec: async () => ({ code: 0, stdout: '', stderr: '' }) }))).rejects.toThrow('Nothing was stopped')
    expect(calls).toEqual([])
    expect(sessions.has('one')).toBe(true)
  })

  test('a session that survives is not reported stopped', async () => {
    declare('one')
    sessions.add('one')
    await expect(stopBot('one', deps({ killSession: async () => true }))).rejects.toThrow('still running')
  })

  test('not from inside itself', async () => {
    declare('one')
    sessions.add('one')
    await expect(stopBot('one', deps({ currentSession: async () => 'one' }))).rejects.toThrow('own session')
    expect(sessions.has('one')).toBe(true)
  })

  test('systemd', async () => {
    declare('one')
    sessions.add('one')
    loaded.add('bot-one')
    writeFileSync(join(services, 'bot-one.service'), '[Service]\nExecStart=/usr/bin/seeyourai launch one\nRestart=always\n')
    await stopBot('one', deps({ platform: 'linux' }))
    expect(calls).toContain('systemctl --user stop bot-one')
    expect(sessions.has('one')).toBe(false)
  })

  test('two services: both are unloaded, or the second brings it back', async () => {
    declare('one')
    sessions.add('one')
    for (const l of ['com.example.a', 'com.example.b']) {
      loaded.add(l)
      writeFileSync(join(services, `${l}.plist`), plist('one', l))
    }
    await stopBot('one', deps())
    expect(loaded.size).toBe(0)
    expect(sessions.has('one')).toBe(false)
  })

  describe('whose service', () => {
    const forHome = (h: string | null) => plist('one').replace('</array>', `</array>${h === null ? '' : `<key>EnvironmentVariables</key><dict><key>SEEYOURAI_HOME</key><string>${h}</string></dict>`}`)
    const put = (text: string) => {
      declare('one')
      sessions.add('one')
      loaded.add('com.example.one')
      writeFileSync(join(services, 'x.plist'), text)
    }

    test("another home's bot of the same name is left alone", async () => {
      put(forHome(join(root, 'other')))
      // Its session too: by name it looks like ours.
      for (const of of [join(root, 'other'), null]) {
        sessionOf = of
        for (const what of [stopBot, startBot]) await expect(what('one', deps())).rejects.toThrow(of ?? 'does not say which harness home')
        await expect(stopAndRemove('one', { ...deps(), bindir: null })).rejects.toThrow('Nothing was done')
      }
      expect(sessions.has('one') && loaded.has('com.example.one') && existsSync(join(home, 'bots', 'one.env'))).toBe(true)
      expect(calls).toEqual([])
      // Ours is stopped, whatever else there is.
      sessionOf = home
      loaded.clear()
      await stopBot('one', deps())
      expect(calls).toEqual(['kill one'])
    })

    test('a session that says nothing is stopped, with nothing that says otherwise', async () => {
      put(forHome(home))
      await stopBot('one', deps())
      expect(calls).toContain('launchctl bootout gui/501/com.example.one')
      expect(sessions.has('one')).toBe(false)
    })

    const shell = (line: string, sh = '/bin/bash') => plist('one').replace('<string>seeyourai</string><string>launch</string><string>one</string>', `<string>${sh}</string><string>-lc</string><string>${line}</string>`)
    const whose = async (file: string, text: string, d = deps()) => {
      for (const f of readdirSync(services)) rmSync(join(services, f))
      writeFileSync(join(services, file), text)
      return (await botServices('one', d)).map(s => s.whose)
    }

    test('a shell that reads the home from a file', async () => {
      declare('one')
      const text = shell('exec seeyourai launch one')
      expect(await whose('x.plist', text)).toEqual(['ours'])
      // Read, when it can be.
      writeFileSync(join(root, '.bash_profile'), '# SEEYOURAI_HOME=/no\nexport SEEYOURAI_HOME="$HOME/other"\n')
      expect(await whose('x.plist', text)).toEqual([])
      expect(await whose('x.plist', text, deps({ seeyouraiHome: join(root, 'other') }))).toEqual(['ours'])
      writeFileSync(join(root, '.bash_profile'), 'export SEEYOURAI_HOME="$(pick-a-home)"\n')
      expect(await whose('x.plist', text)).toEqual(['unsure'])
      await expect(retireServices('one', deps())).rejects.toThrow('without saying for which')
      // Not a file this shell reads.
      expect(await whose('x.plist', shell('exec seeyourai launch one', '/bin/zsh'))).toEqual(['ours'])
      writeFileSync(join(root, '.zshenv'), 'export SEEYOURAI_HOME=~/other\n')
      expect(await whose('x.plist', shell('exec seeyourai launch one', '/bin/zsh'))).toEqual([])
      expect(await whose('x.plist', text)).toEqual(['unsure'])
      // The line itself wins.
      expect(await whose('x.plist', shell(`SEEYOURAI_HOME=${home} exec seeyourai launch one`))).toEqual(['ours'])
      rmSync(join(root, '.bash_profile'))
      expect(await whose('x.plist', shell('. ~/nowhere.env; exec seeyourai launch one'))).toEqual(['unsure'])
      writeFileSync(join(root, 'a.env'), 'PATH=/x\n')
      expect(await whose('x.plist', shell('source ~/a.env &amp;&amp; exec seeyourai launch one'))).toEqual(['ours'])
    })

    test('a unit that reads the home from a file', async () => {
      declare('one')
      const linux = deps({ platform: 'linux' })
      const unit = (lines: string) => `[Service]\n${lines}\nExecStart=/usr/bin/seeyourai launch one\n`
      const at = (lines: string, d = linux) => whose('one.service', unit(lines), d)
      expect(await at('EnvironmentFile=%h/missing.env')).toEqual(['unsure'])
      expect(await at('EnvironmentFile=-%h/missing.env')).toEqual(['ours'])
      expect(await at('EnvironmentFile=%h/*.env')).toEqual(['unsure'])
      writeFileSync(join(root, 'b.env'), `SEEYOURAI_HOME='${join(root, 'other')}'\n`)
      expect(await at(`Environment=SEEYOURAI_HOME=${home}\nEnvironmentFile=%h/b.env`)).toEqual([])
      expect(await at('EnvironmentFile=%h/b.env', deps({ platform: 'linux', seeyouraiHome: join(root, 'other') }))).toEqual(['ours'])
      expect(await at('EnvironmentFile=%h/b.env\nEnvironmentFile=')).toEqual(['ours'])
    })

    test('a shell line can say it too', async () => {
      put(plist('one').replace('<string>seeyourai</string><string>launch</string><string>one</string>', `<string>/bin/bash</string><string>-lc</string><string>export SEEYOURAI_HOME="$HOME/other"; exec seeyourai launch one</string>`))
      expect(await botServices('one', deps())).toEqual([])
      expect(await botServices('one', deps({ seeyouraiHome: join(root, 'other') }))).toHaveLength(1)
    })

    test('it does not say, and the usual home has a bot of that name: nothing is touched', async () => {
      put(forHome(null))
      expect(await botServices('one', deps())).toHaveLength(1)
      mkdirSync(join(root, '.seeyourai', 'bots'), { recursive: true })
      writeFileSync(join(root, '.seeyourai', 'bots', 'one.env'), 'BOT_CMD=claude\n')
      for (const what of [stopBot, startBot, retireServices]) await expect(what('one', deps())).rejects.toThrow('without saying for which SEEYOURAI_HOME')
      expect(sessions.has('one') && loaded.has('com.example.one') && existsSync(join(services, 'x.plist'))).toBe(true)
      expect(calls.filter(c => !c.includes(' print '))).toEqual([])
    })

    test('a command named in a comment is not one it runs', async () => {
      put(plist('two').replace('<dict>', '<dict><!-- <key>ProgramArguments</key><array><string>seeyourai</string><string>launch</string><string>one</string></array> like: seeyourai launch one -->'))
      expect(await botServices('one', deps())).toEqual([])
      await stopBot('one', deps({ killSession: async s => sessions.delete(s) }))
      expect(loaded.has('com.example.one')).toBe(true)
    })
  })

  test('a unit whose stop would end the tmux server: nothing is stopped', async () => {
    declare('one')
    sessions.add('one')
    loaded.add('bot-one')
    writeFileSync(join(services, 'bot-one.service'), '[Service]\nExecStart=/usr/bin/seeyourai launch one\n')
    for (const m of ['control-group', 'mixed', '', 'nonsense']) {
      killMode = m
      await expect(stopBot('one', deps({ platform: 'linux' }))).rejects.toThrow('Add KillMode=process under [Service]')
      await expect(retireServices('one', deps({ platform: 'linux' }))).rejects.toThrow(m ? `has KillMode=${m}` : 'could not be asked')
    }
    expect(sessions.has('one') && loaded.has('bot-one')).toBe(true)
    expect(calls.filter(c => c.includes(' stop '))).toEqual([])
    for (const m of ['none', 'process']) {
      killMode = m
      sessions.add('one')
      loaded.add('bot-one')
      await stopBot('one', deps({ platform: 'linux' }))
      expect(sessions.has('one')).toBe(false)
    }
  })

  test('two units and the second may not be stopped: neither is', async () => {
    declare('one')
    sessions.add('one')
    for (const u of ['a', 'b']) {
      loaded.add(u)
      writeFileSync(join(services, `${u}.service`), '[Service]\nExecStart=/usr/bin/seeyourai launch one\n')
    }
    const d = deps({ platform: 'linux' })
    const exec = async (c: string[]) => (killMode = c.at(-1) === 'b' ? 'control-group' : 'process', d.exec!(c))
    for (const what of [stopBot, retireServices]) await expect(what('one', { ...d, exec })).rejects.toThrow("unit 'b' has KillMode=control-group")
    expect([...loaded]).toEqual(['a', 'b'])
    // One that will not go: what did go is said.
    killMode = 'process'
    const stuck = async (c: string[]) => (c[2] === 'stop' && c.at(-1) === 'b' ? { code: 1, stdout: '', stderr: 'no' } : d.exec!(c))
    await expect(stopBot('one', { ...d, exec: stuck })).rejects.toThrow('Unloaded before that: a.')
    expect(sessions.has('one')).toBe(true)
  })

  test('whether it stayed stopped', async () => {
    declare('one')
    const waits: number[] = []
    expect(await stayedStopped('one', deps({ sleep: async ms => void waits.push(ms) }))).toBe(true)
    expect([STAYS_MS, waits.reduce((a, b) => a + b, 0)]).toEqual([12_000, 12_000]) // as `bot stop` tells it
    let n = 0
    expect(await stayedStopped('one', deps({ sleep: async () => { if (++n === 18) sessions.add('one') } }))).toBe(false)
  })

  test('one thing at a time, whoever asks', async () => {
    declare('one')
    sessions.add('one')
    await withBotLock(home, 'one', 'restart', async () => {
      await expect(startBot('one', deps())).rejects.toThrow(BotBusyError)
      await expect(stopBot('one', deps())).rejects.toThrow(BotBusyError)
      await expect(stopAndRemove('one', { ...deps(), bindir: null })).rejects.toThrow(BotBusyError)
    })
    expect(sessions.has('one')).toBe(true)
    expect(existsSync(join(home, 'bots', 'one.env'))).toBe(true)
    await stopBot('one', deps())
    // Held by something that is gone.
    const p = Bun.spawn(['true'])
    await p.exited
    for (const left of [JSON.stringify({ id: 'x', pid: p.pid, what: 'stop', at: Date.now() }), JSON.stringify({ id: 'x', pid: process.pid, what: 'stop', at: Date.now() - 3_600_000 }), 'garbage']) {
      sessions.clear()
      writeFileSync(join(home, 'locks', 'one.lock'), left)
      await startBot('one', deps())
      expect(sessions.has('one')).toBe(true)
    }
    expect(existsSync(join(home, 'locks', 'one.lock'))).toBe(false)
  })

  test('a lock that cannot be read or taken is an error, not a wait for ever', async () => {
    declare('one')
    const file = join(home, 'locks', 'one.lock')
    mkdirSync(join(home, 'locks'))
    writeFileSync(file, '{}', { mode: 0o000 })
    if (process.getuid?.() !== 0) await expect(stopBot('one', deps())).rejects.toThrow(`cannot read the lock ${file} (EACCES)`)
    rmSync(file)
    symlinkSync(join(root, 'nowhere'), file)
    await expect(withBotLock(home, 'one', 'stop', async () => 'ran', 200)).rejects.toThrow(`cannot take the lock ${file}`)
    rmSync(file)
    expect(await withBotLock(home, 'one', 'stop', async () => 'ran', 200)).toBe('ran')
    // Stale, in a folder that cannot be changed.
    if (process.getuid?.() === 0) return
    writeFileSync(file, 'garbage')
    chmodSync(join(home, 'locks'), 0o500)
    try {
      await expect(withBotLock(home, 'one', 'stop', async () => 'ran', 200)).rejects.toThrow('EACCES')
    } finally {
      chmodSync(join(home, 'locks'), 0o700)
    }
  }, 5000)

  test("another bot's service is left alone", async () => {
    declare('one')
    writeFileSync(join(services, 'x.plist'), plist('one-more'))
    writeFileSync(join(services, 'y.plist'), plist('not-one'))
    expect(await botService('one', deps())).toBeNull()
  })
})

describe('remove', () => {
  test('stops it, removes declaration and shortcut, keeps the folder', async () => {
    const dir = declare('one')
    sessions.add('one')
    const bindir = join(root, 'bin')
    mkdirSync(bindir)
    writeFileSync(join(bindir, 'one'), 'somebody else\'s program')
    const r = await stopAndRemove('one', { ...deps(), bindir })
    expect(sessions.has('one')).toBe(false)
    expect(existsSync(join(home, 'bots', 'one.env'))).toBe(false)
    expect(readFileSync(join(dir, 'CLAUDE.md'), 'utf8')).toBe('mine')
    expect(existsSync(join(bindir, 'one'))).toBe(true)
    expect(r.did.at(-1)).toBe(`Its folder stays: ${dir}`)
  })

  test('a service file someone wrote: unloaded and put aside, not lost', async () => {
    declare('one')
    sessions.add('one')
    loaded.add('com.example.one')
    writeFileSync(join(services, 'x.plist'), plist('one'))
    const r = await stopAndRemove('one', { ...deps(), bindir: null })
    expect(loaded.size).toBe(0)
    expect(existsSync(join(services, 'x.plist'))).toBe(false)
    expect(readFileSync(join(services, 'x.plist.removed'), 'utf8')).toBe(plist('one'))
    expect(r.did.join(' ')).toContain('x.plist.removed')
    expect(r.did.join(' ')).not.toContain('starts again')
  })

  test('only its declaration is removed: what would launch it goes, its session stays', async () => {
    declare('one')
    sessions.add('one')
    loaded.add('com.example.one')
    writeFileSync(join(services, 'x.plist'), plist('one'))
    await retireServices('one', deps())
    expect(loaded.size).toBe(0)
    expect(sessions.has('one')).toBe(true)
    expect(existsSync(join(services, 'x.plist'))).toBe(false)
  })

  test('its shortcut is removed where it was put, whatever the PATH is now', async () => {
    declare('one')
    const [was, now] = [join(root, 'was'), join(root, 'now')]
    mkdirSync(was)
    mkdirSync(now)
    const link = await aliasBot(['/opt/seeyourai'], was, 'one')
    await noteShortcut(home, 'one', link)
    expect((await removeDeclaration(join(home, 'bots'), 'one', now)).alias).toBe(link)
    expect(existsSync(link)).toBe(false)
    // Noted, but somebody else's by now.
    declare('one')
    writeFileSync(link, 'mine')
    await noteShortcut(home, 'one', link)
    expect((await removeDeclaration(join(home, 'bots'), 'one', now)).alias).toBeNull()
    expect(existsSync(link)).toBe(true)
  })

  test('its schedule runs go with it, those of others stay', async () => {
    declare('one')
    for (const bot of ['one', 'two']) mkdirSync(join(home, 'scheduler', bot, 'due'), { recursive: true })
    await removeDeclaration(join(home, 'bots'), 'one', null)
    expect(readdirSync(join(home, 'scheduler'))).toEqual(['two'])
    await expect(removeDeclaration(join(home, 'bots'), 'two', null)).rejects.toThrow()
    expect(readdirSync(join(home, 'scheduler'))).toEqual(['two'])
  })

  test('not stopped, not removed', async () => {
    declare('one')
    sessions.add('one')
    await expect(stopAndRemove('one', { ...deps({ killSession: async () => true }), bindir: null })).rejects.toThrow()
    expect(existsSync(join(home, 'bots', 'one.env'))).toBe(true)
  })

  test('provisioned bots are managed by their own command', async () => {
    declare('one', 'PROVISIONED=1\n')
    declare('two')
    expect(managedElsewhere((await declaredBot(home, 'one'))!)).toContain('provision remove --bot one')
    expect(managedElsewhere((await declaredBot(home, 'two'))!)).toBeNull()
  })
})
