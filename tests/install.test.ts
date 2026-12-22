// install.sh, run for real against a small fake checkout in a temp dir: stub
// bun, stub service managers, throwaway HOME. Nothing on this machine changes.
import { afterEach, beforeEach, describe, expect, test } from 'bun:test'
import { chmodSync, closeSync, cpSync, existsSync, openSync, mkdirSync, readdirSync, readFileSync, readlinkSync, realpathSync, rmSync, statSync, symlinkSync, writeFileSync, writeSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { mkdtempSync } from './tmp'

const REPO = join(import.meta.dir, '..')
let dir: string, root: string, home: string, stubs: string, path: string

const stub = (name: string, body: string) => {
  const p = join(stubs, name)
  writeFileSync(p, `#!/bin/bash\n${body}\n`)
  chmodSync(p, 0o755)
}

beforeEach(() => {
  dir = realpathSync(mkdtempSync(join(tmpdir(), 'syai-install-')))
  root = join(dir, 'checkout')
  home = join(dir, 'home')
  stubs = join(dir, 'stubs')
  path = `${stubs}:/usr/bin:/bin:/usr/sbin:/sbin`
  for (const d of [home, stubs, join(root, 'bin'), join(root, 'src')]) mkdirSync(d, { recursive: true })
  cpSync(join(REPO, 'install.sh'), join(root, 'install.sh'))
  cpSync(join(REPO, 'src', 'templates'), join(root, 'src', 'templates'), { recursive: true })
  writeFileSync(join(root, 'src', 'cli.ts'), '')
  writeFileSync(join(root, 'VERSION'), '0.0.0\n')
  writeFileSync(join(root, 'bin', 'seeyourai'), `#!/bin/bash\necho "cli $*" >> "${dir}/calls"\necho "seeyourai 0.0.0"\n`)
  stub('bun', `echo "bun $*" >> "${dir}/calls"`)
  for (const t of ['tmux', 'claude', 'git']) stub(t, ':')
  for (const t of ['launchctl', 'systemctl', 'crontab']) stub(t, `echo "${t} $*" >> "${dir}/calls"`)
  stub('curl', 'exit 7') // no daemon anywhere
  for (const t of ['open', 'xdg-open']) stub(t, `echo "${t} $*" >> "${dir}/calls"`)
})
afterEach(() => rmSync(dir, { recursive: true, force: true }))

/** A pretend Mac on any computer: this one's system tools, without the ones a new Mac lacks (Linux may have tmux and git in /usr/bin). */
function pretendMac() {
  stub('uname', `[ "$1" = -m ] && echo arm64 || echo Darwin`)
  const sys = join(dir, 'sys')
  mkdirSync(sys)
  const seen = new Set(['git', 'tmux', 'claude', 'brew'])
  for (const from of ['/usr/bin', '/bin', '/usr/sbin', '/sbin']) for (const n of readdirSync(from)) {
    if (!seen.has(n)) { seen.add(n); symlinkSync(join(from, n), join(sys, n)) }
  }
  path = `${stubs}:${sys}`
}

function install(args: string[] = [], env: Record<string, string> = {}) {
  const r = Bun.spawnSync(['/bin/bash', join(root, 'install.sh'), ...args], {
    cwd: root, // a relative path must land in the temp dir, not in this checkout
    env: {
      HOME: home, SHELL: '/bin/zsh', PATH: path,
      SEEYOURAI_TOOL_DIRS: '', SEEYOURAI_TTY: join(dir, 'no-tty'), // never the terminal the tests run in
      SEEYOURAI_LAUNCHAGENTS: join(dir, 'agents'), SEEYOURAI_SYSTEMD_USER: join(dir, 'units'),
      ...env,
    },
    stdout: 'pipe', stderr: 'pipe',
  })
  return { code: r.exitCode, out: r.stdout.toString(), err: r.stderr.toString() }
}
const calls = () => (existsSync(join(dir, 'calls')) ? readFileSync(join(dir, 'calls'), 'utf8') : '')
const service = () =>
  readFileSync(
    process.platform === 'darwin' ? join(dir, 'agents', 'ai.seeyour.daemon.plist') : join(dir, 'units', 'seeyourai-daemon.service'),
    'utf8',
  )

describe('install.sh', () => {
  test('a tool that is missing is named with how to get it, all in one run', () => {
    for (const t of ['bun', 'tmux', 'claude']) rmSync(join(stubs, t))
    const r = install()
    expect(r.code).toBe(1)
    expect(r.err).toContain('bun is required. Get it:  curl -fsSL https://bun.sh/install | bash')
    // A tmux the system installed (Linux puts it in /usr/bin) cannot be hidden from PATH.
    if (!['/usr/bin/tmux', '/bin/tmux'].some(t => existsSync(t))) expect(r.err).toContain("'tmux' was not found")
    expect(r.err).toContain('https://claude.ai/install.sh')
    expect(existsSync(join(home, '.seeyourai'))).toBe(false)
  })

  test("a tool where its installer put it counts, with the line for this shell's PATH", () => {
    for (const t of ['bun', 'claude']) rmSync(join(stubs, t))
    for (const [d, t] of [['.bun', 'bun'], ['.local', 'claude']] as const) {
      mkdirSync(join(home, d, 'bin'), { recursive: true })
      writeFileSync(join(home, d, 'bin', t), '#!/bin/bash\n:\n', { mode: 0o755 })
    }
    const r = install()
    expect(r.code).toBe(0)
    expect(r.err).toBe('')
    expect(r.out).toContain(`note: bun is in ${home}/.bun/bin, which is not on your PATH.`)
    expect(r.out).toContain(`export PATH="${home}/.local/bin:$PATH"`)
  })

  test('links the launcher and adds PATH to the shell rc once', () => {
    expect(install().code).toBe(0)
    expect(readlinkSync(join(home, '.seeyourai/bin/seeyourai'))).toBe(join(root, 'bin/seeyourai'))
    expect(readdirSync(join(home, '.seeyourai/bin'))).toEqual(['seeyourai']) // one command, no other name
    expect(install().code).toBe(0)
    const rc = readFileSync(join(home, '.zshrc'), 'utf8')
    expect(rc.split(`${home}/.seeyourai/bin`).length - 1).toBe(1)
    expect(calls()).not.toMatch(/launchctl|systemctl|crontab/) // off unless asked
  })

  test('from a checkout: a dev link, and no service or tick unless asked for', () => {
    const r = install()
    expect(r.code).toBe(0)
    expect(r.out).toContain('dev-linked:')
    expect(r.out).toContain('daemon: skipped (run with --with-daemon')
    expect(r.out).toContain('tick: skipped (run with --with-tick')
    expect(calls()).not.toContain('curl')
    expect(calls()).not.toContain('cli install-cron')
    for (const flag of ['--with-tick', '--with-cron']) {
      rmSync(join(dir, 'calls'), { force: true })
      expect(install([flag]).out).toContain('tick: seeyourai 0.0.0')
      expect(calls()).toContain('cli install-cron')
    }
  })

  test('SEEYOURAI_HOME moves the launcher too', () => {
    install([], { SEEYOURAI_HOME: join(dir, 'elsewhere'), SEEYOURAI_NO_PATH: '1' })
    expect(existsSync(join(dir, 'elsewhere/bin/seeyourai'))).toBe(true)
    expect(existsSync(join(home, '.seeyourai'))).toBe(false)
    expect(existsSync(join(home, '.zshrc'))).toBe(false)
  })

  test('installs from the lockfile every time, and stops if that fails', () => {
    mkdirSync(join(root, 'node_modules'))
    install()
    expect(calls()).toContain('bun install --frozen-lockfile')
    stub('bun', 'echo "lockfile is out of date" >&2; exit 1')
    const r = install()
    expect(r.code).not.toBe(0)
    expect(r.err).toContain('lockfile is out of date')
  })

  test('says what is missing without refusing to install', () => {
    rmSync(join(stubs, 'claude'))
    const r = install()
    expect(r.code).toBe(0)
    expect(r.err).toContain("'claude' was not found; an agent will not start without it")
  })

  test('a non-default install says what a per-bot service file needs', () => {
    expect(install().out).not.toContain('per-bot service file')
    const r = install(['--bindir', join(dir, 'b')], { SEEYOURAI_HOME: join(dir, 'h'), SEEYOURAI_NO_PATH: '1' })
    expect(r.out).toContain(`use the command ${join(dir, 'b')}/seeyourai and set SEEYOURAI_HOME=${join(dir, 'h')}`)
  })

  test('--help prints the header comment and nothing else', () => {
    const r = install(['--help'])
    expect(r.out).toContain('--with-daemon')
    expect(r.out).not.toContain('set -eu')
    expect(calls()).toBe('')
  })

  test('the daemon service runs the launcher that was installed, with the overrides used', () => {
    install(['--with-daemon', '--bindir', join(dir, 'my bin')], { SEEYOURAI_NO_LOAD: '1', SEEYOURAI_PORT: '4999', SEEYOURAI_HOME: join(dir, 'h') })
    expect(service()).toContain(join(dir, 'my bin', 'seeyourai'))
    expect(service()).not.toContain('.seeyourai/bin/seeyourai"')
    expect(service()).toMatch(/SEEYOURAI_PORT(=|<\/key><string>)4999/)
    expect(service()).toContain(join(dir, 'h'))
    expect(calls()).not.toMatch(/launchctl|systemctl/)
  })

  test('a plain install writes the template as it is', () => {
    install(['--with-daemon'], { SEEYOURAI_NO_LOAD: '1' })
    const tpl = process.platform === 'darwin' ? 'macos/ai.seeyour.daemon.plist.example' : 'linux/seeyourai-daemon.service.example'
    expect(service()).toBe(readFileSync(join(REPO, 'src', 'templates', 'services', tpl), 'utf8'))
  })

  test('the service is loaded before the first verb that would start its own daemon', () => {
    install(['--with-daemon', '--with-cron'])
    const c = calls()
    expect(c.search(/launchctl load|enable --now/)).toBeGreaterThan(-1)
    expect(c.search(/launchctl load|enable --now/)).toBeLessThan(c.indexOf('cli install-cron'))
  })

  test("another harness home's service is not rewritten unasked", () => {
    // install.sh asks src/service/daemon-unit.ts, which uses src/lib.
    for (const d of ['lib', 'service']) cpSync(join(REPO, 'src', d), join(root, 'src', d), { recursive: true })
    stub('bun', `echo "bun $*" >> "${dir}/calls"; case "$1" in */daemon-unit.ts) exec "${process.execPath}" "$1";; esac`)
    expect(install(['--with-daemon']).code).toBe(0)
    const first = service()
    const fresh = () => rmSync(join(dir, 'calls'), { force: true })
    const second = { SEEYOURAI_HOME: join(home, 'second') }

    fresh()
    const no = install(['--with-daemon'], second)
    expect(no.code).toBe(1)
    expect(no.err).toContain('is the dashboard of')
    expect(service()).toBe(first)
    expect(existsSync(join(home, 'second'))).toBe(false)
    expect(calls()).not.toMatch(/load |enable|restart|bun install/)
    // Looked for elsewhere, it is the same service of the account.
    cpSync(join(dir, process.platform === 'darwin' ? 'agents' : 'units'), join(home, ...(process.platform === 'darwin' ? ['Library', 'LaunchAgents'] : ['.config', 'systemd', 'user'])), { recursive: true })
    const elsewhere = { SEEYOURAI_LAUNCHAGENTS: join(dir, 'a2'), SEEYOURAI_SYSTEMD_USER: join(dir, 'a2') }
    expect(install(['--with-daemon'], { ...second, ...elsewhere }).code).toBe(1)
    expect(existsSync(join(dir, 'a2'))).toBe(false)

    for (const [args, env] of [[['--with-daemon'], { SEEYOURAI_NO_LOAD: '1' }], [['--with-daemon', '--switch'], {}]] as const) {
      expect(install([...args], { ...second, ...env }).code).toBe(1)
      expect(service()).toBe(first)
    }

    // The command alone, its own home again, and once that file is gone.
    expect(install([], second).code).toBe(0)
    expect(install(['--with-daemon']).code).toBe(0)
    for (const d of [join(dir, 'agents'), join(dir, 'units'), join(home, 'Library'), join(home, '.config')]) rmSync(d, { recursive: true, force: true })
    expect(install(['--with-daemon'], second).code).toBe(0)
    expect(service()).toContain(join(home, 'second'))
  })

  test('a dashboard that runs from another checkout is not switched unasked', () => {
    const other = join(dir, 'other')
    for (const d of [join(other, 'bin'), join(home, '.seeyourai', 'bin')]) mkdirSync(d, { recursive: true })
    writeFileSync(join(other, 'bin', 'seeyourai'), '')
    const link = join(home, '.seeyourai', 'bin', 'seeyourai')
    install(['--with-daemon'])
    const ours = readlinkSync(link)
    const point = (to: string) => { rmSync(link); symlinkSync(to, link) }
    const fresh = () => rmSync(join(dir, 'calls'), { force: true })

    point(join(other, 'bin', 'seeyourai'))
    fresh()
    const no = install(['--with-daemon'])
    expect(no.code).toBe(1)
    expect(no.err).toContain(`running here from another checkout: ${other}`)
    expect(no.err).toContain('--switch')
    expect(readlinkSync(link)).toBe(join(other, 'bin', 'seeyourai'))
    expect(calls()).not.toMatch(/load|enable|restart|bun install/)

    expect(install(['--with-daemon', '--switch']).code).toBe(0)
    expect(readlinkSync(link)).toBe(ours)
    expect(calls()).toMatch(/launchctl load|enable --now/)

    // Its own checkout, one that is gone, and a service that is not running.
    expect(install(['--with-daemon']).code).toBe(0)
    point(join(dir, 'gone', 'bin', 'seeyourai'))
    expect(install(['--with-daemon']).code).toBe(0)
    point(join(other, 'bin', 'seeyourai'))
    for (const t of ['launchctl', 'systemctl']) stub(t, `echo "${t} $*" >> "${dir}/calls"; case "$*" in "list "*|*is-active*) exit 1;; esac`)
    const down = install(['--with-daemon'])
    expect(down.err).not.toContain('another checkout')
    expect(readlinkSync(link)).toBe(ours)
  })

  test('names a daemon already holding the port', () => {
    stub('curl', `echo '{"service":"seeyourai"}'`)
    stub('lsof', 'echo 4242')
    expect(install(['--with-daemon']).out).toContain('kill 4242')
  })

  test('a service that cannot be loaded is reported, and the rest still happens', () => {
    for (const failing of [`[ "$1" != load ] || { echo "Load failed: 5" >&2; exit 5; }`, `[ "$1" != list ]`]) {
      rmSync(join(dir, 'agents'), { recursive: true, force: true })
      stub('uname', 'echo Darwin')
      stub('launchctl', failing)
      const r = install(['--with-daemon', '--with-cron'])
      expect(r.code).not.toBe(0)
      expect(r.err).toContain('NOT started')
      expect(r.out).toMatch(/installed seeyourai 0\.0\.0/)
      expect(r.out).toContain('next: open http://localhost:4300/setup')
      expect(r.out).not.toContain('launched')
      expect(calls()).toContain('cli install-cron')
    }
    stub('uname', 'echo Linux')
    stub('systemctl', `case "$*" in *enable*) echo "Failed to connect to bus" >&2; exit 1 ;; esac`)
    const r = install(['--with-daemon'])
    expect(r.code).not.toBe(0)
    expect(r.err).toContain('Failed to connect to bus')
  })

  test('no systemd --user (a container, WSL, a minimal VM): the dashboard runs in the background, the tick still goes in, and it ends with the next step', () => {
    stub('uname', 'echo Linux')
    stub('systemctl', `echo "systemctl $*" >> "${dir}/calls"; echo "Failed to connect to user scope bus via local transport: No such file or directory" >&2; exit 1`)
    stub('loginctl', `echo "loginctl $*" >> "${dir}/calls"; echo Linger=no`)
    const r = install(['--with-daemon', '--with-tick'])
    expect(r.err).toBe('')
    expect(r.code).toBe(0)
    expect(r.out).toContain('daemon: this machine has no working systemd --user')
    expect(r.out).toContain('daemon: seeyourai 0.0.0') // what `seeyourai daemon start` said
    expect(r.out).toContain('  dashboard: running as a background process')
    expect(r.out).toContain('  tick:      every minute')
    expect(r.out).toMatch(/^next: open http:\/\/localhost:4300\/setup \(or, in a new terminal: seeyourai setup\)$/m)
    expect(calls()).toContain('cli daemon start')
    expect(calls()).toContain('cli install-cron')
    expect(calls()).not.toMatch(/enable --now|loginctl/) // no service to start, no linger to ask about
    expect(existsSync(join(dir, 'units', 'seeyourai-daemon.service'))).toBe(false) // a file nothing can run is not written
  })

  test('a dashboard that does not start, or a tick that cannot go in, still ends with the summary and the next step', () => {
    stub('uname', 'echo Linux')
    stub('systemctl', `case "$*" in *enable*) echo "Failed to connect to bus" >&2; exit 1 ;; esac`)
    const failed = install(['--with-daemon'])
    expect(failed.code).toBe(1)
    expect(failed.out).toContain('  dashboard: NOT started (see above)')
    expect(failed.out).toContain('next: open http://localhost:4300/setup')
    expect(failed.err).toContain('Try: seeyourai daemon start')

    writeFileSync(join(root, 'bin', 'seeyourai'), `#!/bin/bash\necho "cli $*" >> "${dir}/calls"\ncase "$1" in install-cron) echo "seeyourai: could not read your crontab, so it was left alone: denied" >&2; exit 1 ;; esac\necho "seeyourai 0.0.0"\n`)
    const noTick = install(['--with-tick'])
    expect(noTick.code).toBe(0)
    expect(noTick.out).toContain('  tick:      NOT installed: could not read your crontab, so it was left alone: denied. Schedules and backup do not run until it is: seeyourai install-cron')
    expect(noTick.out).toContain('next: open http://localhost:4300/setup')
  })

  test('a new install says the first page asks for a PIN and which command sets it; an install with agents does not', () => {
    const out = install().out
    expect(out).toContain('The page asks for a PIN. Choose one first, in a new terminal:  seeyourai auth pin')
    expect(out.indexOf('next: open')).toBeLessThan(out.indexOf('The page asks'))
    expect(calls()).not.toContain('auth') // only named, never run
    mkdirSync(join(home, '.seeyourai', 'auth'), { recursive: true }) // installed again: a PIN may be set already
    expect(install().out).not.toContain('asks for a PIN')
  })

  test('what is still missing is said again at the end, with the command for this platform', () => {
    stub('uname', 'echo Linux')
    for (const t of ['tmux', 'claude']) rmSync(join(stubs, t))
    stub('apt-get', ':')
    // A tmux the system installed (Linux puts it in /usr/bin) cannot be hidden from PATH.
    const hostTmux = ['/usr/bin/tmux', '/bin/tmux'].some(t => existsSync(t))
    const r = install()
    expect(r.code).toBe(0)
    const summary = r.out.slice(r.out.indexOf('installed seeyourai'))
    expect(summary).toContain('Still needed before an agent can start:')
    expect(summary).toMatch(/ {2}claude +curl -fsSL https:\/\/claude\.ai\/install\.sh \| bash/)
    if (!hostTmux) expect(summary).toMatch(/ {2}tmux +sudo apt-get install -y tmux/)
    stub('brew', ':') // Homebrew (or Linuxbrew) there: no sudo needed
    if (!hostTmux) expect(install().out).toMatch(/ {2}tmux +brew install tmux/)
    expect(install().out).toMatch(/^next: open .*\n/m)
  })

  test('a Mac with no Homebrew: says what it is and its own command before brew install', () => {
    pretendMac()
    rmSync(join(stubs, 'tmux'))
    const summary = install().out.split('Still needed')[1]!
    expect(summary).toContain('Homebrew (the package manager for macOS, https://brew.sh) is not on this Mac. Install it first:  /bin/bash -c "$(curl -fsSL https://raw.githubusercontent.com/Homebrew/install/HEAD/install.sh)"')
    expect(summary).toContain('then:  /opt/homebrew/bin/brew install tmux')
    stub('brew', ':')
    const withBrew = install().out.split('Still needed')[1]!
    expect(withBrew).toMatch(/ {2}tmux +brew install tmux/)
    expect(withBrew).not.toContain('Homebrew')
  })

  test("macOS's placeholder git, with no developer tools, is missing; xcode-select is only asked, never run to install", () => {
    pretendMac()
    stub('git', `echo "git $*" >> "${dir}/calls"`)
    stub('xcode-select', `echo "xcode-select $*" >> "${dir}/calls"; exit 2`)
    const env = { SEEYOURAI_GIT_STUB: join(stubs, 'git') } // the only git there is
    const r = install([], env)
    expect(r.code).toBe(0)
    expect(r.err).toContain("git here is only Apple's placeholder")
    expect(r.out).toMatch(/ {2}git +xcode-select --install/)
    expect(calls()).toContain('xcode-select -p')
    expect(calls()).not.toMatch(/xcode-select --install|^git /m)
    stub('xcode-select', 'echo /some/developer/dir')
    expect(install([], env).err).not.toContain('placeholder')
  })

  describe('missing tools, offered with one yes', () => {
    const brewDir = () => join(dir, 'brewbin')
    // A Mac with no Homebrew, tmux or Claude Code. curl hands out stand-ins for the two official installers.
    const newMac = () => {
      pretendMac()
      for (const t of ['tmux', 'claude']) rmSync(join(stubs, t))
      stub('sudo', `echo "sudo $*" >> "${dir}/calls"`)
      stub('curl', `echo "curl $*" >> "${dir}/calls"
case "$*" in
  *Homebrew/install*) cat <<'BREW'
mkdir -p "${brewDir()}"
printf '#!/bin/bash\\ncat >/dev/null\\necho "brew $*" >> "${dir}/calls"\\nprintf "#!/bin/bash\\\\n" > "${brewDir()}/tmux"\\nchmod +x "${brewDir()}/tmux"\\n' > "${brewDir()}/brew"
chmod +x "${brewDir()}/brew"
BREW
  ;;
  *claude.ai*) cat <<'CLAUDE'
mkdir -p "$HOME/.local/bin"
printf '#!/bin/bash\\n' > "$HOME/.local/bin/claude"
chmod +x "$HOME/.local/bin/claude"
CLAUDE
  ;;
  *) exit 7 ;;
esac`)
    }
    const answered = (answer: string) => {
      writeFileSync(join(dir, 'tty'), answer)
      return install([], { SEEYOURAI_TTY: join(dir, 'tty'), SEEYOURAI_TOOL_DIRS: brewDir() })
    }

    test('yes: the listed commands, in order, and nothing still needed', () => {
      newMac()
      const r = answered('y\n')
      expect(r.code).toBe(0)
      const listed = r.out.split('in this order:\n')[1]!.split('\nThe first')[0]!.split('\n').map(l => l.trim())
      expect(listed).toEqual([
        '/bin/bash -c "$(curl -fsSL https://raw.githubusercontent.com/Homebrew/install/HEAD/install.sh)"',
        'brew install tmux',
        'curl -fsSL https://claude.ai/install.sh | bash',
      ])
      expect([...r.out.matchAll(/^running: (.*)$/gm)].map(m => m[1])).toEqual(listed)
      expect(r.out).toContain('asks for your Mac password itself')
      expect(calls()).toContain('brew install tmux')
      expect(calls()).not.toContain('sudo')
      expect(r.out).not.toContain('Still needed')
      expect(r.out).toContain(`note: claude is in ${home}/.local/bin, which is not on your PATH.`)
    })

    test('at a terminal the first warning gives no command to run by hand: the offer comes', () => {
      newMac()
      const r = answered('y\n')
      expect(r.err).toContain("'tmux' was not found")
      expect(r.err).not.toContain('Get it:')
    })

    test('automation with a terminal and nobody at it is asked nothing', () => {
      newMac()
      writeFileSync(join(dir, 'tty'), 'y\n')
      const r = install([], { SEEYOURAI_TTY: join(dir, 'tty'), SEEYOURAI_TOOL_DIRS: brewDir(), CI: 'true' })
      expect(r.out).not.toContain('Type y and')
      expect(r.out).not.toContain('running:')
      expect(r.err).toContain('Get it:')
    })

    test('anything but yes runs nothing and leaves the advice', () => {
      newMac()
      for (const answer of ['n\n', '\n', '']) {
        const r = answered(answer)
        expect(r.code).toBe(0)
        expect(r.out).toContain('Type y and press Return to run them')
        expect(r.out).toContain('Still needed before an agent can start:')
        expect(r.out).not.toContain('running:')
      }
      expect(calls()).not.toContain('curl -fsSL')
      expect(existsSync(brewDir())).toBe(false)
    })

    // Ctrl-C as a terminal sends it, to the whole process group, once `ready` says so. The answers come through a pipe that stays open.
    const interrupted = async (answer: string, ready: (out: string) => boolean) => {
      const tty = join(dir, 'tty-pipe')
      rmSync(tty, { force: true })
      expect(Bun.spawnSync(['mkfifo', tty]).exitCode).toBe(0)
      const fd = openSync(tty, 'r+')
      writeSync(fd, answer)
      const out = join(dir, 'out')
      const p = Bun.spawn(['/bin/bash', '-c', 'exec /bin/bash "$0" > "$1" 2>&1', join(root, 'install.sh'), out], {
        cwd: root, detached: true, stdin: 'ignore',
        env: {
          HOME: home, SHELL: '/bin/zsh', PATH: path, SEEYOURAI_TTY: tty,
          SEEYOURAI_TOOL_DIRS: brewDir(), SEEYOURAI_LAUNCHAGENTS: join(dir, 'agents'), SEEYOURAI_SYSTEMD_USER: join(dir, 'units'),
        },
      })
      try {
        const said = () => (existsSync(out) ? readFileSync(out, 'utf8') : '')
        for (let i = 0; i < 500 && !ready(said()); i++) await Bun.sleep(10)
        expect(ready(said())).toBe(true)
        await Bun.sleep(100) // for the command to be waiting
        process.kill(-p.pid, 'SIGINT')
        const code = await Promise.race([p.exited, Bun.sleep(3000).then(() => 'still running')])
        return { code, out: said() }
      } finally {
        try { process.kill(-p.pid, 'SIGKILL') } catch { /* gone */ }
        closeSync(fd)
      }
    }

    test('Ctrl-C at the question is a no, and the installer finishes', async () => {
      newMac()
      const r = await interrupted('', out => out.includes('Type y and press Return to run them'))
      expect(r.code).toBe(0)
      expect(r.out).toContain('Stopped: none of them was installed.')
      expect(r.out).not.toContain('running:')
      expect(r.out).toContain('Still needed before an agent can start:')
      expect(r.out).toContain('next: open')
    })

    test('Ctrl-C during an install skips the rest, and the installer finishes', async () => {
      newMac()
      const started = join(dir, 'started')
      stub('curl', `case "$*" in *Homebrew/install*) echo 'touch "${started}"; sleep 30' ;; *) exit 7 ;; esac`)
      const r = await interrupted('y\n', () => existsSync(started))
      expect(r.code).toBe(0)
      expect(r.out).toContain('Stopped: the rest was not installed.')
      expect([...r.out.matchAll(/^running: /gm)]).toHaveLength(1)
      expect(r.out).not.toContain('warn: that did not finish')
      expect(r.out).toContain('next: open')
    })

    test('no terminal: not asked, nothing run', () => {
      newMac()
      const r = install([], { SEEYOURAI_TOOL_DIRS: brewDir() })
      expect(r.out).not.toContain('Type y and')
      expect(r.out).toContain('Still needed')
      expect(calls()).not.toContain('curl -fsSL')
    })

    test('a command that fails is said, and the tool stays in the list', () => {
      newMac()
      stub('curl', 'exit 7')
      const r = answered('yes\n')
      expect(r.code).toBe(0)
      expect(r.err).toContain('warn: that did not finish:')
      expect(r.out.split('Still needed')[1]).toContain('tmux')
      expect(r.out.split('Still needed')[1]).toContain('claude')
    })

    test('the placeholder git alone: Apple\'s own installer, after the yes', () => {
      pretendMac()
      stub('git', ':')
      stub('xcode-select', `echo "xcode-select $*" >> "${dir}/calls"; [ "$1" != -p ]`)
      writeFileSync(join(dir, 'tty'), 'y\n')
      const r = install([], { SEEYOURAI_TTY: join(dir, 'tty'), SEEYOURAI_GIT_STUB: join(stubs, 'git') })
      expect(r.out).toContain('running: xcode-select --install')
      expect(calls()).toContain('xcode-select --install')
      expect(r.out).toContain("if Apple's window opened")
    })

    test('Linux without Homebrew: a package that needs sudo stays advice', () => {
      stub('uname', 'echo Linux')
      for (const t of ['tmux', 'claude']) rmSync(join(stubs, t))
      for (const t of ['apt-get', 'sudo']) stub(t, `echo "${t} $*" >> "${dir}/calls"`)
      writeFileSync(join(dir, 'tty'), 'y\n')
      const r = install([], { SEEYOURAI_TTY: join(dir, 'tty') })
      expect(r.code).toBe(0)
      expect(r.out).toContain('running: curl -fsSL https://claude.ai/install.sh | bash')
      expect(r.out).not.toContain('running: sudo')
      expect(calls()).not.toMatch(/^(sudo|apt-get) /m)
    })
  })

  test('tmux from Linuxbrew is found, as the command and doctor find it', () => {
    rmSync(join(stubs, 'tmux'))
    mkdirSync(join(home, '.linuxbrew', 'bin'), { recursive: true })
    writeFileSync(join(home, '.linuxbrew', 'bin', 'tmux'), '#!/bin/bash\n:\n', { mode: 0o755 })
    const r = install()
    expect(r.err).not.toContain("'tmux' was not found")
    expect(r.out).not.toContain('Still needed')
  })

  test('Linux with Linger=no: says user services stop at logout, and the line that fixes it; never runs it', () => {
    stub('uname', 'echo Linux')
    for (const [linger, note] of [['no', true], ['yes', false]] as const) {
      stub('loginctl', `echo "loginctl $*" >> "${dir}/calls"; echo Linger=${linger}`)
      const r = install(['--with-daemon'])
      expect(r.code).toBe(0)
      expect(r.out.includes('sudo loginctl enable-linger $USER')).toBe(note)
    }
    expect(calls()).toContain('loginctl show-user')
    expect(calls()).not.toContain('enable-linger')
  })

  test('paths in the service file are absolute, and & is legal XML', () => {
    stub('uname', 'echo Darwin')
    const env = { SEEYOURAI_NO_LOAD: '1', SEEYOURAI_NO_PATH: '1', SEEYOURAI_BINDIR: 'a & b/bin', SEEYOURAI_HOME: '~/h' }
    expect(install(['--with-daemon'], env).code).toBe(0)
    const plist = readFileSync(join(dir, 'agents', 'ai.seeyour.daemon.plist'), 'utf8')
    expect(plist).toContain(`<string>exec "${root}/a &amp; b/bin/seeyourai" internal daemon</string>`)
    expect(plist).toContain(`<key>SEEYOURAI_HOME</key><string>${home}/h</string>`)
    expect(existsSync(join(root, '~'))).toBe(false)
    if (process.platform === 'darwin') expect(Bun.spawnSync(['/usr/bin/plutil', '-lint', join(dir, 'agents', 'ai.seeyour.daemon.plist')]).exitCode).toBe(0)
  })
})

// The installed service file is where the daemon's access settings live.
// Losing one opens the dashboard, so a re-run never rewrites the file.
describe('an existing service file', () => {
  const file = () => join(dir, 'agents', 'ai.seeyour.daemon.plist')
  const unit = () => join(dir, 'units', 'seeyourai-daemon.service')
  const extraKeys = '<key>SEEYOURAI_LOGIN_ONLY_CIDRS</key>\n    <string>192.0.2.0/24</string>\n    <key>SEEYOURAI_TRUST_LOOPBACK</key><string>0</string>\n    <key>PATH</key>'
  const edit = (f: string, from: string, to: string) => writeFileSync(f, readFileSync(f, 'utf8').replace(from, to))

  test('keeps its settings on a re-run, and says so', () => {
    stub('uname', 'echo Darwin')
    install(['--with-daemon'])
    edit(file(), '<key>PATH</key>', extraKeys)
    const before = readFileSync(file(), 'utf8')
    const r = install(['--with-daemon'], { SEEYOURAI_PORT: '4999' })
    expect(r.code).toBe(0)
    expect(readFileSync(file(), 'utf8')).toBe(before)
    expect(r.out).toContain(`kept your ${file()}`)
    expect(r.out).toMatch(/environment kept: .*SEEYOURAI_LOGIN_ONLY_CIDRS.*SEEYOURAI_TRUST_LOOPBACK/)
    expect(r.out).toContain('SEEYOURAI_PORT=4999 is set here but not in that file')
    expect(r.out).not.toContain('192.0.2.0') // names, not values
  })

  test('the same on Linux', () => {
    stub('uname', 'echo Linux')
    install(['--with-daemon'])
    edit(unit(), '[Service]\n', '[Service]\nEnvironment="SEEYOURAI_LOGIN_ONLY_CIDRS=192.0.2.0/24"\n')
    const before = readFileSync(unit(), 'utf8')
    const r = install(['--with-daemon'])
    expect(readFileSync(unit(), 'utf8')).toBe(before)
    expect(r.out).toContain('environment kept: PATH SEEYOURAI_LOGIN_ONLY_CIDRS')
  })

  test('a launcher path an earlier install wrote is updated, and nothing else', () => {
    for (const [os, f, marker] of [['Darwin', file, '<key>PATH</key>'], ['Linux', unit, '[Service]']] as const) {
      stub('uname', `echo ${os}`)
      install(['--with-daemon', '--bindir', join(dir, 'old bin')])
      edit(f(), marker, os === 'Darwin' ? extraKeys : '[Service]\nEnvironment=SEEYOURAI_TRUST_LOOPBACK=0')
      const before = readFileSync(f(), 'utf8')
      const r = install(['--with-daemon', '--bindir', join(dir, 'new & bin')])
      const now = os === 'Darwin' ? 'new &amp; bin' : 'new & bin'
      expect(readFileSync(f(), 'utf8')).toBe(before.replace('old bin/seeyourai', `${now}/seeyourai`))
      expect(r.out).toContain('its launcher path is now')
    }
  })

  test('a launcher of the user\'s own is left alone', () => {
    stub('uname', 'echo Darwin')
    install(['--with-daemon'])
    mkdirSync(join(dir, 'wrap'))
    writeFileSync(join(dir, 'wrap', 'seeyourai'), '#!/bin/sh\n')
    edit(file(), '$HOME/.seeyourai/bin/seeyourai', join(dir, 'wrap', 'seeyourai'))
    const before = readFileSync(file(), 'utf8')
    const r = install(['--with-daemon'])
    expect(readFileSync(file(), 'utf8')).toBe(before)
    expect(r.out).toContain('not the')
  })

  test('one that is what this install would write is just current', () => {
    install(['--with-daemon'])
    const r = install(['--with-daemon'])
    expect(r.out).toContain('already current')
    expect(r.out).not.toContain('kept your')
  })
})

describe('--binary', () => {
  // A release folder with a stand-in binary: it answers what install.sh asks of it.
  const asset = process.platform === 'darwin' ? 'seeyourai-darwin-arm64' : 'seeyourai-linux-x64'
  const supported = (process.platform === 'darwin' && process.arch === 'arm64') || (process.platform === 'linux' && process.arch === 'x64')
  let rel: string, alone: string
  beforeEach(() => {
    rel = join(dir, 'release')
    alone = join(dir, 'alone') // install.sh with no checkout around it, as when piped from curl
    mkdirSync(rel)
    mkdirSync(alone)
    cpSync(join(REPO, 'install.sh'), join(alone, 'install.sh'))
    writeFileSync(join(rel, asset), [
      '#!/bin/bash',
      `echo "binary $*" >> "${dir}/calls"`,
      `case "$1 $2" in "internal asset") echo "${REPO}/$3" ;; "internal daemon-unit") ;; *) echo "seeyourai 2026.12.1" ;; esac`,
      '',
    ].join('\n'))
    writeFileSync(join(rel, 'SHA256SUMS'), `${new Bun.CryptoHasher('sha256').update(readFileSync(join(rel, asset))).digest('hex')}  ${asset}\n`)
    // curl that serves file:// and logs every other URL as unreachable.
    stub('curl', `out=""; url=""; while [ $# -gt 0 ]; do case "$1" in -o) out="$2"; shift 2 ;; -*) shift ;; *) url="$1"; shift ;; esac; done
echo "curl $url" >> "${dir}/calls"
case "$url" in file://*) cp "\${url#file://}" "$out" ;; *) exit 22 ;; esac`)
    rmSync(join(stubs, 'bun')) // a binary install needs none
  })
  const binstall = (args: string[] = [], env: Record<string, string> = {}) => bare(['--binary', ...args], env)
  // As a file outside a checkout, or (`piped`) on stdin, as `curl … | bash` runs it, from `cwd`.
  const bare = (args: string[] = [], env: Record<string, string> = {}, o: { piped?: boolean; cwd?: string } = {}) => {
    const cmd = o.piped ? ['/bin/bash', '-s', '--', ...args] : ['/bin/bash', join(alone, 'install.sh'), ...args]
    const r = Bun.spawnSync(cmd, {
      cwd: o.cwd ?? alone,
      stdin: o.piped ? readFileSync(join(alone, 'install.sh')) : 'ignore',
      env: {
        HOME: home, SHELL: '/bin/zsh', PATH: path, SEEYOURAI_NO_PATH: '1',
        SEEYOURAI_TOOL_DIRS: '', SEEYOURAI_LAUNCHAGENTS: join(dir, 'agents'), SEEYOURAI_SYSTEMD_USER: join(dir, 'units'),
        SEEYOURAI_RELEASE_URL: `file://${rel}`, SEEYOURAI_TTY: join(dir, 'no-tty'),
        ...env,
      },
      stdout: 'pipe', stderr: 'pipe',
    })
    return { code: r.exitCode, out: r.stdout.toString(), err: r.stderr.toString() }
  }

  test.if(supported)('downloads the release binary, checks it, and installs that file: no checkout, no bun', () => {
    const r = binstall()
    expect(r.err).toBe('')
    expect(r.code).toBe(0)
    expect(r.out).toContain('checksum: ok')
    const cmd = join(home, '.seeyourai/bin/seeyourai')
    expect(readFileSync(cmd, 'utf8')).toBe(readFileSync(join(rel, asset), 'utf8')) // the file, not a link
    expect(readdirSync(join(home, '.seeyourai/bin'))).toEqual(['seeyourai']) // the download is not left beside it
    expect(calls()).toContain(`curl file://${rel}/${asset}`)
    expect(calls()).not.toContain('bun ')
    // The same release's Android app, for the dashboard to offer (update-app.ts); its trouble is never the install's.
    expect(calls()).toContain('binary update --app')
  })

  test.if(supported && process.platform === 'darwin')("signs with this Mac's identity only when its owner turned that on, and claims nothing that did not happen", () => {
    // Stands in for sign-for-mac: like the real one, it says so only when it signed.
    const release = (signs: string) => {
      const file = join(rel, asset)
      writeFileSync(file, readFileSync(file, 'utf8').replace(/^case /m, `if [ "$2" = sign-for-mac ]; then ${signs}; fi\ncase `))
      writeFileSync(join(rel, 'SHA256SUMS'), `${new Bun.CryptoHasher('sha256').update(readFileSync(file)).digest('hex')}  ${asset}\n`)
    }
    const cmd = join(home, '.seeyourai/bin/seeyourai')
    const released = readFileSync(join(rel, asset), 'utf8')
    release('echo "# signed" >> "$3"; echo "signed: stand-in" >&2; exit 0')
    mkdirSync(join(home, '.seeyourai/signing'), { recursive: true })
    writeFileSync(join(home, '.seeyourai/signing/identity.p12'), 'demo')
    const settings = join(home, '.seeyourai/computer-settings.json')
    // An identity alone, and signing turned off: not asked, not a word.
    for (const choice of [null, false]) {
      if (choice !== null) writeFileSync(settings, JSON.stringify({ macSigning: choice }, null, 2))
      const r = binstall()
      expect([r.code, r.err]).toEqual([0, ''])
      expect(calls()).not.toContain('sign-for-mac')
    }
    writeFileSync(settings, JSON.stringify({ macSigning: true }, null, 2))
    expect(binstall().err).toBe('signed: stand-in\n')
    expect(readFileSync(cmd, 'utf8')).toEndWith('# signed\n')
    // It fails: a warning, and the download as it was.
    writeFileSync(join(rel, asset), released)
    release('echo "# half" >> "$3"; exit 1')
    const failed = binstall()
    expect(failed.code).toBe(0)
    expect(failed.err).toContain("could not sign it with this Mac's identity")
    expect(readFileSync(cmd, 'utf8')).toBe(readFileSync(join(rel, asset), 'utf8'))
    expect(readdirSync(join(home, '.seeyourai/bin'))).toEqual(['seeyourai'])
  })

  test.if(supported)('--worker with no terminal installs, then prints the exact join command instead of asking', () => {
    const r = binstall(['--worker'], { SEEYOURAI_TTY: join(dir, 'no-such-tty') })
    expect(r.code).toBe(0)
    expect(r.out).toContain('no terminal to ask on')
    expect(r.out).toContain('seeyourai worker join <primary> <code>')
    expect(calls()).not.toContain('binary worker join')
  })

  test.if(supported)('--worker with a terminal runs `worker join` reading from it, even when the script is piped', () => {
    const tty = join(dir, 'fake-tty')
    writeFileSync(tty, 'answers\n')
    const r = bare(['--binary', '--worker'], { SEEYOURAI_TTY: tty }, { piped: true })
    expect(r.code).toBe(0)
    expect(calls()).toContain('binary worker join')
  })

  test.if(supported)('--worker only goes with a binary install, and is in --help', () => {
    const r = install(['--compiled', '--worker'])
    expect(r.code).not.toBe(0)
    expect(r.err).toContain('--worker is for --binary')
    expect(install(['--help']).out).toContain('--worker')
  })

  test.if(supported)('a binary that does not match SHA256SUMS is not installed', () => {
    writeFileSync(join(rel, asset), '#!/bin/bash\necho tampered\n')
    const r = binstall()
    expect(r.code).toBe(1)
    expect(r.err).toContain(`${asset} does not match SHA256SUMS`)
    expect(existsSync(join(home, '.seeyourai/bin/seeyourai'))).toBe(false)
    expect(readdirSync(join(home, '.seeyourai/bin'))).toEqual([])
  })

  // SHA256SUMS comes first: it says whether the release has the binary's gzip copy.
  // The release's gzip copy of the binary (release.yml), and SHA256SUMS with a line for each.
  const sha = (b: Uint8Array | string) => new Bun.CryptoHasher('sha256').update(b).digest('hex')
  const withGz = (o: { gz?: Uint8Array; rawLine?: boolean } = {}) => {
    const raw = readFileSync(join(rel, asset))
    const gz = o.gz ?? Bun.gzipSync(raw)
    writeFileSync(join(rel, `${asset}.gz`), gz)
    writeFileSync(join(rel, 'SHA256SUMS'), `${o.rawLine === false ? '' : `${sha(raw)}  ${asset}\n`}${sha(gz)}  ${asset}.gz\n`)
    return raw
  }
  const installed = () => readFileSync(join(home, '.seeyourai/bin/seeyourai'))

  test.if(supported)('the gzip copy is downloaded instead of the binary, checked, unpacked, and the binary checked too', () => {
    const raw = withGz()
    rmSync(join(rel, asset)) // so the binary itself cannot have been what was installed
    const r = binstall()
    expect(r.err).toBe('')
    expect(r.code).toBe(0)
    expect(r.out).toContain(`downloading ${asset}.gz`)
    expect(r.out).toContain(`checksum: ok (${sha(raw)})`)
    expect(installed().equals(raw)).toBe(true)
    expect(statSync(join(home, '.seeyourai/bin/seeyourai')).mode & 0o777).toBe(0o755)
    expect(calls()).toContain(`curl file://${rel}/${asset}.gz`)
    expect(calls()).not.toContain(`curl file://${rel}/${asset}\n`)
    expect(readdirSync(join(home, '.seeyourai/bin'))).toEqual(['seeyourai'])
  })

  test.if(supported)('a gzip copy that does not match SHA256SUMS is not installed, and the binary is not tried instead', () => {
    withGz()
    writeFileSync(join(rel, `${asset}.gz`), Bun.gzipSync('#!/bin/bash\necho tampered\n'))
    const r = binstall()
    expect(r.code).toBe(1)
    expect(r.err).toContain(`${asset}.gz does not match SHA256SUMS`)
    expect(calls()).not.toContain(`curl file://${rel}/${asset}\n`)
    expect(readdirSync(join(home, '.seeyourai/bin'))).toEqual([])
  })

  test.if(supported)('a gzip copy whose binary does not match its own line is not installed', () => {
    withGz({ gz: Bun.gzipSync('#!/bin/bash\necho something else\n') })
    const r = binstall()
    expect(r.code).toBe(1)
    expect(r.err).toContain(`${asset} does not match SHA256SUMS`)
    expect(readdirSync(join(home, '.seeyourai/bin'))).toEqual([])
  })

  test.if(supported)('a gzip copy that is not gzip is not installed', () => {
    withGz({ gz: new TextEncoder().encode('not gzip at all') })
    const r = binstall()
    expect(r.code).toBe(1)
    expect(r.err).toContain(`could not decompress ${asset}.gz`)
    expect(readdirSync(join(home, '.seeyourai/bin'))).toEqual([])
  })

  test.if(supported)('SHA256SUMS names the copy but the folder lacks it: the binary instead', () => {
    const raw = withGz()
    rmSync(join(rel, `${asset}.gz`))
    const r = binstall()
    expect(r.code).toBe(0)
    expect(r.err).toContain(`could not download file://${rel}/${asset}.gz; downloading ${asset} instead`)
    expect(installed().equals(raw)).toBe(true)
  })

  test.if(supported)('no gzip on this machine: the binary itself', () => {
    const raw = withGz()
    // A PATH with every system tool but gzip.
    const sys = join(dir, 'sys')
    mkdirSync(sys)
    // A Set, not existsSync: a dangling link in /usr/bin (Ubuntu has some) reads as missing.
    const seen = new Set<string>()
    for (const d of ['/usr/bin', '/bin']) {
      for (const n of readdirSync(d)) {
        if (/^(gzip|gunzip|zcat)$/.test(n) || seen.has(n)) continue
        seen.add(n)
        symlinkSync(join(d, n), join(sys, n))
      }
    }
    const r = binstall([], { PATH: `${stubs}:${sys}:/usr/sbin:/sbin` })
    expect(r.code).toBe(0)
    expect(r.out).toContain(`downloading ${asset} `)
    expect(calls()).not.toContain(`${asset}.gz`)
    expect(installed().equals(raw)).toBe(true)
  })

  test.if(supported)('a release whose SHA256SUMS has the copy only: its checksum is the check', () => {
    const raw = withGz({ rawLine: false })
    const r = binstall()
    expect(r.code).toBe(0)
    expect(installed().equals(raw)).toBe(true)
  })

  test.if(supported)('--version downloads that release; without it, the latest', () => {
    expect(binstall(['--version', 'v2026.12.1'], { SEEYOURAI_RELEASE_URL: '' }).code).toBe(1)
    expect(calls()).toContain('curl https://github.com/seeyourai/seeyourai/releases/download/v2026.12.1/SHA256SUMS')
    expect(binstall([], { SEEYOURAI_RELEASE_URL: '' }).err).toContain('could not download')
    expect(calls()).toContain('curl https://github.com/seeyourai/seeyourai/releases/latest/download/SHA256SUMS')
  })

  test.if(supported)('--version without its v is the same release; one that is not a release is refused', () => {
    expect(binstall(['--version', '2026.12.1'], { SEEYOURAI_RELEASE_URL: '' }).code).toBe(1)
    expect(calls()).toContain('curl https://github.com/seeyourai/seeyourai/releases/download/v2026.12.1/SHA256SUMS')
    const bad = binstall(['--version', 'latest'], { SEEYOURAI_RELEASE_URL: '' })
    expect(bad.code).toBe(1)
    expect(bad.err).toContain('--version takes a release, like v2026.12.1 or 2026.12.1')
    expect(calls()).not.toContain('releases/download/vlatest')
  })

  test.if(supported)('--with-daemon writes the service from the template inside the binary', () => {
    const r = binstall(['--with-daemon'], { SEEYOURAI_NO_LOAD: '1' })
    expect(r.code).toBe(0)
    expect(service()).toContain('internal daemon')
    expect(calls()).toContain('binary internal daemon-unit')
    expect(calls()).toMatch(/binary internal asset src\/templates\/services\//)
  })

  test.if(supported)('with no flags, outside a checkout: the binary, the dashboard service and the tick', () => {
    const r = bare([], { SEEYOURAI_NO_LOAD: '1' })
    expect(r.err).toBe('')
    expect(r.code).toBe(0)
    expect(r.out).toContain('checksum: ok')
    expect(readFileSync(join(home, '.seeyourai/bin/seeyourai'), 'utf8')).toBe(readFileSync(join(rel, asset), 'utf8'))
    expect(service()).toContain('internal daemon')
    expect(calls()).toContain('binary install-cron')
    expect(r.out).toContain('tick: seeyourai 2026.12.1')
  })

  test.if(supported)('piped, it is the binary even from inside a checkout', () => {
    const r = bare([], { SEEYOURAI_NO_LOAD: '1' }, { piped: true, cwd: root })
    expect(r.code).toBe(0)
    expect(calls()).toContain(`curl file://${rel}/${asset}`)
    expect(readFileSync(join(home, '.seeyourai/bin/seeyourai'), 'utf8')).toBe(readFileSync(join(rel, asset), 'utf8'))
    expect(calls()).toContain('binary install-cron')
  })

  test.if(supported)('--no-daemon and --no-tick leave them out', () => {
    const r = bare(['--no-daemon', '--no-tick'])
    expect(r.code).toBe(0)
    expect(r.out).toContain('daemon: skipped (--no-daemon)')
    expect(r.out).toContain('tick: skipped (--no-tick')
    expect(existsSync(join(dir, 'agents'))).toBe(false)
    expect(existsSync(join(dir, 'units'))).toBe(false)
    expect(calls()).not.toMatch(/launchctl|systemctl|crontab|install-cron/)
    // Each one alone.
    expect(bare(['--no-tick'], { SEEYOURAI_NO_LOAD: '1' }).code).toBe(0)
    expect(service()).toContain('internal daemon')
    expect(calls()).not.toContain('install-cron')
    expect(bare(['--no-daemon']).out).toContain('daemon: skipped (--no-daemon)')
    expect(calls()).toContain('binary install-cron')
  })

  describe('the PIN, asked for on the terminal', () => {
    // The stand-in binary says when a PIN is wanted (first-pin --check) and whether it was set.
    const run = (o: { check?: number; ask?: number | string; tty?: boolean; args?: string[]; env?: Record<string, string> } = {}) => {
      writeFileSync(join(rel, asset), [
        '#!/bin/bash',
        `echo "binary $*" >> "${dir}/calls"`,
        `case "$1 $2 $3" in "internal first-pin --check") exit ${o.check ?? 0} ;; "internal first-pin ") read -r pin; echo asked; ${typeof o.ask === 'string' ? o.ask : `exit ${o.ask ?? 0}`} ;; esac`,
        `case "$1 $2" in "internal asset") echo "${REPO}/$3" ;; "internal daemon-unit") ;; *) echo "seeyourai 2026.12.1" ;; esac`,
        '',
      ].join('\n'))
      writeFileSync(join(rel, 'SHA256SUMS'), `${new Bun.CryptoHasher('sha256').update(readFileSync(join(rel, asset))).digest('hex')}  ${asset}\n`)
      stub('curl', `out=""; url=""; while [ $# -gt 0 ]; do case "$1" in -o) out="$2"; shift 2 ;; -m) shift 2 ;; -*) shift ;; *) url="$1"; shift ;; esac; done
case "$url" in file://*) cp "\${url#file://}" "$out" ;; */healthz) echo '{}' ;; *) exit 22 ;; esac`)
      rmSync(join(dir, 'calls'), { force: true })
      const tty = join(dir, o.tty === false ? 'no-tty' : 'fake-tty')
      if (o.tty !== false) writeFileSync(tty, '000000\n')
      return bare(o.args ?? [], { SEEYOURAI_TTY: tty, DISPLAY: ':0', ...o.env }, { piped: true })
    }
    const asked = () => /binary internal first-pin\n/.test(calls())
    const opened = () => /^(xdg-)?open http:\/\/localhost:4300\/setup$/m.test(calls())
    /** On Linux the page is opened in the background, so the install may end first. */
    const opens = () => { for (let i = 0; i < 100 && !opened(); i++) Bun.sleepSync(50); return opened() }

    test.if(supported)('asked there, even piped, then the page is opened', () => {
      const r = run()
      expect(r.code).toBe(0)
      expect(asked()).toBe(true)
      expect(readFileSync(join(dir, 'fake-tty'), 'utf8')).toBe('asked\n') // its words go to the terminal
      expect(opens()).toBe(true)
      expect(r.out).toContain('next: sign in with your PIN on the page that just opened')
      expect(r.out + r.err + calls()).not.toContain('000000')
      expect(r.out).not.toContain('Choose one first')
    })

    test.if(supported)('over SSH the page is named, not opened', () => {
      const r = run({ env: { SSH_CONNECTION: '192.0.2.1 1 192.0.2.2 22' } })
      expect(opened()).toBe(false)
      expect(r.out).toContain('next: open http://localhost:4300/setup and sign in with your PIN')
    })

    test.if(supported)('skipped: the command to set one later, and nothing is opened', () => {
      mkdirSync(join(home, '.seeyourai', 'auth'), { recursive: true }) // a re-run with still no PIN
      const r = run({ ask: 1 })
      expect(r.code).toBe(0)
      expect(opened()).toBe(false)
      expect(r.out).toContain('seeyourai auth pin')
    })

    test.if(supported)('Ctrl-C while it starts or saves is a skip: the last lines still come', () => {
      const r = run({ ask: 'kill -INT $PPID; trap - INT; kill -INT $$; sleep 5' }) // as a terminal does: to both
      expect(r.code).toBe(0)
      expect(r.out).toContain('Choose one first, in a new terminal:  seeyourai auth pin')
    })

    test.if(supported)('a browser that stays open and reads its input neither holds up the installer nor eats its last lines', () => {
      for (const t of ['open', 'xdg-open']) stub(t, `echo "${t} $*" >> "${dir}/calls"; cat > "${dir}/ate"; ${t === 'open' ? ':' : 'exec sleep 3 >/dev/null 2>&1'}`)
      const r = run()
      expect(r.code).toBe(0)
      expect(r.out).toContain('next: sign in with your PIN on the page that just opened')
      for (let i = 0; i < 50 && !existsSync(join(dir, 'ate')); i++) Bun.sleepSync(20)
      expect(readFileSync(join(dir, 'ate'), 'utf8')).toBe('')
    })

    test.if(supported)('one set elsewhere meanwhile: no advice to choose one', () => {
      const r = run({ ask: 2 })
      expect(r.code).toBe(0)
      expect(r.out).toMatch(/^next: open http:\/\/localhost:4300\/setup \(or/m)
      expect(r.out).not.toContain('Choose one first')
    })

    test.if(supported)('no terminal, a PIN already set, no dashboard service, or a worker: not asked', () => {
      const cases: NonNullable<Parameters<typeof run>[0]>[] = [{ tty: false }, { check: 1 }, { args: ['--no-daemon'] }, { args: ['--worker'] }, { env: { SEEYOURAI_NO_LOAD: '1' } }, { env: { CI: 'true' } }, { env: { NONINTERACTIVE: '1' } }]
      for (const o of cases) {
        const r = run(o)
        expect(r.code).toBe(0)
        expect(asked()).toBe(false)
        expect(opened()).toBe(false)
        expect(r.out).toMatch(/^next: open http:\/\/localhost:4300\/setup \(or/m)
      }
    })
  })

  test.if(supported)('piped, the offered commands read the terminal, never the script', () => {
    rmSync(join(stubs, 'claude'))
    // This curl also hands out a stand-in Claude Code installer.
    stub('curl', `out=""; url=""; while [ $# -gt 0 ]; do case "$1" in -o) out="$2"; shift 2 ;; -*) shift ;; *) url="$1"; shift ;; esac; done
case "$url" in file://*) cp "\${url#file://}" "$out" ;; *claude.ai*) echo 'cat >/dev/null' ;; *) exit 22 ;; esac`)
    writeFileSync(join(dir, 'tty'), 'y\n')
    const r = bare(['--no-daemon', '--no-tick'], { SEEYOURAI_TTY: join(dir, 'tty') }, { piped: true })
    expect(r.code).toBe(0)
    expect(r.out).toContain('running: curl -fsSL https://claude.ai/install.sh | bash')
    expect(r.out).toContain('next: open') // the script was still there to the end
  })

  test('--version is only for --binary', () => {
    const r = install(['--version', 'v1'])
    expect(r.code).toBe(1)
    expect(r.err).toContain('--version is for --binary')
  })
})

// In a real terminal made by `script`: Bun cannot wait for keys on /dev/tty on macOS (kqueue: EINVAL), so the installer names the terminal itself.
const inTerminal = (command: string) => process.platform === 'darwin'
  ? ['script', '-q', '/dev/null', '/bin/bash', '-c', command]
  : ['script', '-qec', command, '/dev/null']
// Some sandboxes have `script` but no pseudo-terminals: found out once, so the test shows as skipped there.
const canMakeTerminal = !!Bun.which('script') && Bun.spawnSync(inTerminal('[ -t 1 ] && echo IS_TTY'), { stdin: 'ignore' }).stdout.toString().includes('IS_TTY')
test.skipIf(!canMakeTerminal)('questions go to the terminal by its own name, never /dev/tty, with the script itself on stdin', async () => {
  const sh = readFileSync(join(REPO, 'install.sh'), 'utf8')
  const own = sh.slice(sh.indexOf('own_tty() {'), sh.indexOf('TTY_DEV="${SEEYOURAI_TTY:-'))
  expect(own).toContain('ps -o tty=')
  writeFileSync(join(dir, 'ask.sh'), `${own}\necho "ASKS=$(own_tty)"\n`)
  const run = `cat ${join(dir, 'ask.sh')} | /bin/bash`
  const p = Bun.spawn(inTerminal(run), { stdin: 'ignore', stdout: 'pipe', stderr: 'pipe' })
  const out = await new Response(p.stdout).text()
  await p.exited
  expect(out).toMatch(/ASKS=\/dev\/(ttys\d+|pts\/\d+)/)
})
