// The demo's isolation lives here, so no caller has to remember it: an own HOME,
// SEEYOURAI_HOME, port, tmux socket and PATH, and refusals when any of them
// would touch a real install.
import { chmodSync, existsSync, mkdirSync, readFileSync, readdirSync, realpathSync, rmSync, symlinkSync, writeFileSync } from 'node:fs'
import { dirname, join, resolve } from 'node:path'

export const REPO = resolve(import.meta.dir, '../../..')
// Short and neutral on purpose: this path is visible in the pictures.
export const ROOT = process.env.SEEYOURAI_DEMO_DIR ?? '/tmp/demo'
export const PORT = Number(process.env.SEEYOURAI_DEMO_PORT ?? 4390)
export const HOME = join(ROOT, '.seeyourai')
export const COPY = join(ROOT, 'seeyourai')
export const STUB = join(ROOT, 'stub')
export const RUN = join(ROOT, 'run')
export const SOCKET = 'seeyourai-demo'
export const HOST = 'demo-mac'
export const IP = '100.64.0.1' // the made-up tailnet address of the made-up host
export const URL_BASE = `http://localhost:${PORT}`
/** What the sandbox is: the made-up bots (speech: without speech to text), an installed harness
 *  with no bots and nobody signed in (fresh), or a checkout that is not installed yet (bare). */
export type Mode = 'seeded' | 'speech' | 'fresh' | 'bare'
export const mode = (): Mode => { try { return readFileSync(join(RUN, 'mode'), 'utf8') as Mode } catch { return 'seeded' } }
export const hasBots = (m: Mode): boolean => m === 'seeded' || m === 'speech'
const MARKER = join(ROOT, '.seeyourai-demo')
// Not $HOME, and not userInfo().homedir (Bun reads $HOME for it): a caller can change that.
export const realHome = Bun.spawnSync(['/bin/sh', '-c', 'eval echo ~$(id -un)']).stdout.toString().trim()

export function die(msg: string): never {
  console.error(`demo: ${msg}`)
  process.exit(1)
}
const real = (p: string): string => {
  try { return realpathSync(p) } catch { return dirname(p) === p ? p : join(real(dirname(p)), p.slice(dirname(p).length).replace(/^\//, '')) }
}
export const ours = (): boolean => existsSync(MARKER)

export function guard(): void {
  if (!ROOT.startsWith('/')) die(`SEEYOURAI_DEMO_DIR must be an absolute path (got ${ROOT})`)
  if (!realHome.startsWith('/')) die('cannot tell where your home directory is')
  const root = real(ROOT), home = real(realHome), live = real(join(realHome, '.seeyourai'))
  if (root === '/' || root === home || home.startsWith(root + '/')) die(`refusing: ${ROOT} contains your home directory`)
  for (const p of [root, real(HOME)]) if (p === live || p.startsWith(live + '/')) die(`refusing: ${p} is inside the real ${live}`)
  if (!Number.isInteger(PORT) || PORT < 1024 || PORT > 65535) die(`bad port ${process.env.SEEYOURAI_DEMO_PORT}`)
  // 4299 too: the TLS port is one higher.
  if ((PORT >= 4299 && PORT <= 4302) || PORT === 4310) die(`refusing: port ${PORT} belongs to a real dashboard`)
  if (existsSync(ROOT) && !ours() && readdirSync(ROOT).length) die(`refusing: ${ROOT} exists and was not made by examples/demo/up`)
}

export async function portTaken(): Promise<boolean> {
  try { Bun.serve({ port: PORT, hostname: '127.0.0.1', fetch: () => new Response() }).stop(true) } catch { return true }
  return false
}

const which = (name: string): string => Bun.which(name) ?? die(`needs ${name} on PATH`)

export function makeRoot(m: Mode): void {
  mkdirSync(ROOT, { recursive: true, mode: 0o700 }); chmodSync(ROOT, 0o700)
  writeFileSync(MARKER, 'made by seeyourai examples/demo/up\n')
  for (const d of ['stub', 'run', 'tmux', 'bots', 'remotes', '.seeyourai/bots', '.claude/projects', '.local', 'homebrew/bin']) mkdirSync(join(ROOT, d), { recursive: true })
  writeFileSync(join(RUN, 'mode'), m)
  // The harness looks there before any PATH: the stand-ins come before a real tmux or claude.
  symlinkSync(STUB, join(ROOT, '.local/bin'))
  if (hasBots(m)) writeFileSync(join(RUN, 'signed-in'), '')
  const sh = (name: string, body: string) => { writeFileSync(join(STUB, name), `#!/bin/sh\n${body}\n`); chmodSync(join(STUB, name), 0o755) }
  // Anything that could reach the real machine answers "no" and is logged.
  for (const n of ['systemctl', 'crontab', 'security', 'osascript', 'whisper-cli', 'ffmpeg']) sh(n, `echo "${n} $*" >> ${RUN}/stub-calls.log; exit 1`)
  // launchd, when a shot installs the dashboard: it runs that one service and knows no other.
  sh('launchctl', `echo "launchctl $*" >> ${RUN}/stub-calls.log
[ "$(cat ${RUN}/mode)" = bare ] || exit 1
alive() { kill -0 "$(cat ${RUN}/daemon.pid)" 2>/dev/null; }
case "$1" in
  load|bootstrap|kickstart) case "$*" in *daemon*) ;; *) exit 1 ;; esac; alive && exit 0; cd ${ROOT} && { ${STUB}/bun ${COPY}/demo/kit/serve.ts > ${RUN}/daemon.log 2>&1 < /dev/null & } && echo $! > ${RUN}/daemon.pid ;;
  list) [ "$2" = ai.seeyour.daemon ] && alive ;;
  print) case "$2" in */ai.seeyour.daemon) alive ;; *) exit 1 ;; esac ;;
  *) exit 1 ;;
esac`)
  // Homebrew, for the speech shot: it "installs" two programs that only act their part.
  const brew = join(ROOT, 'homebrew/bin')
  const actor = (name: string, body: string) => { writeFileSync(join(RUN, name), `#!/bin/sh\n${body}\n`); chmodSync(join(RUN, name), 0o755) }
  actor('act-ffmpeg', 'case "$*" in *volumedetect*) echo "max_volume: -12.0 dB" >&2; exit 0 ;; esac\nwhile [ $# -gt 1 ]; do [ "$1" = -i ] && in=$2; shift; done\ncp "$in" "$1"')
  actor('act-whisper-cli', 'sleep 1.4')
  writeFileSync(join(brew, 'brew'), `#!/bin/sh
echo "brew $*" >> ${RUN}/stub-calls.log
[ "$1" = install ] || exit 1
for f in ffmpeg whisper-cpp; do
  echo "==> Fetching $f"; sleep 1.2
  echo "==> Pouring $f (demo stand-in)"; sleep 1.2
done
cp ${RUN}/act-ffmpeg ${brew}/ffmpeg && cp ${RUN}/act-whisper-cli ${brew}/whisper-cli
`); chmodSync(join(brew, 'brew'), 0o755)
  sh('tailscale', `[ "$1" = status ] || exit 1\necho '{"Self":{"HostName":"${HOST}","DNSName":"${HOST}.example.ts.net.","TailscaleIPs":["${IP}"],"OS":"macOS","Online":true},"Peer":{}}'`)
  sh('hostname', `echo ${HOST}`)
  sh('ifconfig', `echo "inet 127.0.0.1"; echo "inet ${IP}"`)
  sh('tmux', `exec env -u TMUX -u TMUX_PANE TMUX_TMPDIR=${ROOT}/tmux ${which('tmux')} -L ${SOCKET} -f ${ROOT}/tmux.conf "$@"`)
  writeFileSync(join(ROOT, 'tmux.conf'), 'set -g default-terminal "screen-256color"\nset -g status off\nset -g escape-time 0\n')
  for (const n of ['bun', 'git']) { rmSync(join(STUB, n), { force: true }); symlinkSync(which(n), join(STUB, n)) }
  writeFileSync(join(RUN, 'whisper-model'), '')
  writeFileSync(join(ROOT, '.gitconfig'), '[user]\n\tname = demo\n\temail = demo@example.com\n[init]\n\tdefaultBranch = main\n[core]\n\tpager = cat\n')
}

/** The zone in which it is 2 pm right now, so the pictures always show an afternoon. */
function afternoon(): string {
  const f = join(RUN, 'tz')
  if (existsSync(f)) return readFileSync(f, 'utf8')
  const off = 14 - new Date().getUTCHours()
  const tz = off === 0 ? 'Etc/GMT' : `Etc/GMT${off > 0 ? '-' : '+'}${Math.abs(off)}`
  writeFileSync(f, tz)
  return tz
}

export function demoEnv(extra: Record<string, string> = {}): Record<string, string> {
  const m = mode()
  const bin = { bare: [], fresh: [join(HOME, 'bin')], seeded: [join(COPY, 'bin')], speech: [join(COPY, 'bin')] }[m]
  return {
    HOME: ROOT, USER: 'demo', LOGNAME: 'demo', SHELL: '/bin/sh', TERM: 'xterm-256color', LANG: 'en_US.UTF-8', TZ: afternoon(),
    // The launcher only prepends dirs that are missing, so all of them are listed, stubs first.
    PATH: [STUB, ...bin, '/opt/homebrew/bin', '/usr/local/bin', '/usr/bin', '/bin', '/usr/sbin', '/sbin'].join(':'),
    SEEYOURAI_HOME: HOME, SEEYOURAI_PORT: String(PORT), SEEYOURAI_PEER_PORT: String(PORT), SEEYOURAI_APP_PORT: 'off',
    SEEYOURAI_TLS_PORT: String(PORT + 1), BOT_MAIL_HOST: HOST, SEEYOURAI_OWNER_NAME: 'Alex', SEEYOURAI_KOKORO: 'off',
    TMUX_TMPDIR: join(ROOT, 'tmux'), // whatever tmux is run in here, it is not the real server it finds
    // The installer makes its own choice: below HOME, which is the sandbox.
    ...(m === 'bare' ? {} : { SEEYOURAI_LAUNCHAGENTS: join(ROOT, 'launchagents'), SEEYOURAI_SYSTEMD_USER: join(ROOT, 'systemd') }),
    // Talk shows its button; nothing is ever transcribed (both programs are stubs).
    ...(m === 'speech' ? {} : { SEEYOURAI_FFMPEG: join(STUB, 'ffmpeg'), SEEYOURAI_WHISPER: join(STUB, 'whisper-cli'), SEEYOURAI_WHISPER_MODEL: join(RUN, 'whisper-model') }),
    SEEYOURAI_DEMO_DIR: ROOT, SEEYOURAI_DEMO_PORT: String(PORT), ...extra,
  }
}

export async function sh(cmd: string[], opts: { cwd?: string; env?: Record<string, string>; quiet?: boolean } = {}): Promise<string> {
  const p = Bun.spawn(cmd, { cwd: opts.cwd ?? ROOT, env: opts.env ?? demoEnv(), stdout: 'pipe', stderr: 'pipe', stdin: 'ignore' })
  const [out, err, code] = await Promise.all([new Response(p.stdout).text(), new Response(p.stderr).text(), p.exited])
  if (code !== 0 && !opts.quiet) die(`${cmd.join(' ')} failed (${code})\n${out}${err}`)
  return out
}
export const tmux = (...args: string[]): Promise<string> => sh([join(STUB, 'tmux'), ...args])
export const rememberPid = (name: string, pid: number): void => writeFileSync(join(RUN, `${name}.pid`), String(pid))

/** Kill a process we started: by its recorded pid, and only if it still is ours. */
export async function killOurs(name: string): Promise<void> {
  const f = join(RUN, `${name}.pid`)
  if (!existsSync(f)) return
  const pid = Number(readFileSync(f, 'utf8')); rmSync(f)
  const cmd = await sh(['/bin/ps', '-o', 'command=', '-p', String(pid)], { env: { PATH: '/usr/bin:/bin' }, quiet: true })
  if (!cmd.includes(ROOT + '/')) return
  try { process.kill(pid) } catch { return }
  for (let i = 0; i < 40; i++) { try { process.kill(pid, 0) } catch { return } await Bun.sleep(100) }
  try { process.kill(pid, 'SIGKILL') } catch { /* gone */ }
}

export async function down(): Promise<void> {
  if (!ours()) return
  await killOurs('chrome'); await killOurs('daemon')
  if (existsSync(join(STUB, 'tmux'))) await sh([join(STUB, 'tmux'), 'kill-server'], { quiet: true })
  await Bun.sleep(500)
  rmSync(ROOT, { recursive: true, force: true })
}
