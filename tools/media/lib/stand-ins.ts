// What the dashboard's process finds on its PATH, which holds nothing else: small scripts that
// answer for a made-up machine. tmux and ps report the running bots and their channel servers
// (so the pages show them as running and reachable), tailscale, hostname and ifconfig name the
// made-up host. Anything that could touch the real machine (launchd, cron, the keychain, Claude)
// answers "no". Every call is logged to <run>/calls.log.

import { chmodSync, mkdirSync, symlinkSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'

/** The made-up host and its made-up tailnet address. */
export const HOST = 'demo-mac'
export const IP = '100.64.0.1'

export interface StandInOpts {
  dir: string
  /** Where calls are logged. */
  run: string
  /** Fake harness checkout: the channel servers' paths show up in the process table. */
  harnessDir: string
  /** The bots that are running, in order. */
  running: string[]
  /** When their sessions started (ms). */
  startedAt: number
  /** The dashboard's port, for the host's own entry. */
  port: number
}

/** What a running bot's screen shows: Claude Code waiting at its empty input box. */
export const IDLE_PANE = ['', '⏺ Done.', '', '─'.repeat(60), '❯ ', '─'.repeat(60), '  ⏵⏵ bypass permissions on (shift+tab to cycle)', ''].join('\n')

/** The pane's process of the i-th running bot; its channel servers are the next two pids. */
export const panePid = (i: number): number => 4101 + i * 10

export function writeStandIns(o: StandInOpts): void {
  mkdirSync(o.dir, { recursive: true })
  writeFileSync(join(o.dir, 'pane.txt'), IDLE_PANE)
  const log = join(o.run, 'calls.log')
  const sh = (name: string, body: string) => {
    writeFileSync(join(o.dir, name), `#!/bin/sh\necho "${name} $*" >> '${log}'\n${body}\n`)
    chmodSync(join(o.dir, name), 0o755)
  }
  const created = Math.floor(o.startedAt / 1000)
  const pids = o.running.map((b, i) => `  ${b}) echo ${panePid(i)} ;;`).join('\n')

  sh('tmux', `t=""; prev=""
for a in "$@"; do [ "$prev" = -t ] && t="$a"; prev="$a"; done
s=$(printf '%s' "$t" | sed 's/^=//; s/:.*$//')
pid() { case "$1" in
${pids}
  *) return 1 ;;
esac; }
case "$1" in
  has-session) pid "$s" > /dev/null ;;
  list-panes) pid "$s" ;;
  display-message) pid "$s" > /dev/null || exit 1
    case "$*" in *session_created*) echo ${created} ;; *pane_in_mode*) echo 0 ;; *) exit 1 ;; esac ;;
  list-sessions) ${o.running.map(b => `echo "${created} ${b}"`).join('; ') || 'true'} ;;
  capture-pane) pid "$s" > /dev/null && cat '${join(o.dir, 'pane.txt')}' ;;
  *) exit 1 ;;
esac`)

  // ps in the shape proc.ts reads: pid ppid pgid stat lstart(5 words) command.
  const lstart = new Date(o.startedAt).toUTCString().replace(/^(\w+), (\d+) (\w+) (\d+) ([\d:]+) GMT$/, '$1 $3 $2 $5 $4')
  const rows = o.running.flatMap((_, i) => {
    const p = panePid(i)
    return [
      `${p} 1 ${p} Ss ${lstart} claude --dangerously-skip-permissions --dangerously-load-development-channels server:web server:mail`,
      `${p + 1} ${p} ${p} S ${lstart} bun ${join(o.harnessDir, 'channels/web/server.ts')}`,
      `${p + 2} ${p} ${p} S ${lstart} bun ${join(o.harnessDir, 'channels/mail/server.ts')}`,
    ]
  })
  sh('ps', `case "$*" in *lstart=*) cat <<'EOF'
${rows.join('\n')}
EOF
;; *) exit 1 ;; esac`)

  sh('tailscale', `[ "$1" = status ] || exit 1
echo '{"Self":{"HostName":"${HOST}","DNSName":"${HOST}.example.ts.net.","TailscaleIPs":["${IP}"],"OS":"macOS","Online":true},"Peer":{}}'`)
  sh('hostname', `echo ${HOST}`)
  sh('ifconfig', `echo "inet 127.0.0.1"; echo "inet ${IP}"`)
  sh('uname', `case "$1" in -r) echo 25.0.0 ;; -m) echo arm64 ;; *) echo Darwin ;; esac`)
  sh('sysctl', `case "$*" in *brand*) echo "Apple M2" ;; *memsize*) echo 17179869184 ;; *) exit 1 ;; esac`)
  for (const n of ['launchctl', 'systemctl', 'crontab', 'security', 'osascript', 'claude', 'git', 'brew', 'ollama', 'open', 'whisper-cli', 'ffmpeg', 'lsof']) sh(n, 'exit 1')
  for (const [n, p] of [['bun', process.execPath], ['sh', '/bin/sh'], ['sed', '/usr/bin/sed'], ['cat', '/bin/cat']] as const) symlinkSync(p, join(o.dir, n))
}
