// A computer that has gone offline. Three computers: demo-host (this one, helperbot and
// notesbot), demo-mac (online) and demo-linux, seen 3h 5m ago and not answering now, and a
// fourth, demo-lab, hidden. Discovery is a stub (findComputers) that answers with demo-host and
// demo-mac; demo-linux and the hidden demo-lab are in the home's computers.json from earlier.

import { mkdirSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { hostStandIns, MIN, psStandIn, standIns, startExample, TAILNET_IP, type StageCtx } from '../lib/serve-kit.ts'

/** Example addresses in the tailnet range; nothing is ever sent to them. */
const IP = { host: TAILNET_IP, m1: '100.64.0.2', linux: '100.64.0.3', lab: '100.64.0.4' }
// What each bot's pane shows: Claude Code waiting at its prompt, so both read as healthy.
const SCREEN = ['────────────────────────────────────────────', '❯ ', '────────────────────────────────────────────']
const LINUX_SEEN = (3 * 60 + 5) * MIN

function exampleMachine(root: string, host: string, now: number): void {
  const home = join(root, '.seeyourai')
  const botsDir = join(home, 'bots')
  mkdirSync(botsDir, { recursive: true })
  const { sh } = standIns(root)
  const bot = (name: string) => {
    const dir = join(root, 'bots', name)
    mkdirSync(dir, { recursive: true })
    writeFileSync(join(dir, 'AGENTS.md'), `# ${name}\n`)
    writeFileSync(join(dir, '.mcp.json'), JSON.stringify({ mcpServers: { web: { command: 'seeyourai', args: ['internal', 'channel', 'web'] } } }))
    writeFileSync(join(botsDir, `${name}.env`), [`BOT_DIR=${dir}`, "BOT_CMD='claude --dangerously-load-development-channels server:mail server:web'"].join('\n') + '\n')
  }
  bot('helperbot')
  bot('notesbot')

  // Seen before: demo-mac a minute ago (it still answers), demo-linux 3h 5m ago (it does not),
  // and demo-lab, hidden two days ago.
  const seen = (ago: number) => new Date(now - ago).toISOString()
  writeFileSync(join(home, 'computers.json'), JSON.stringify({
    computers: [
      { name: 'demo-linux', hostname: 'demo-linux', ip: IP.linux, port: 4300, os: 'linux', version: '2026.12.1', lastSeen: seen(LINUX_SEEN),
        bots: [{ name: 'buildbot', status: 'RUNNING' }, { name: 'testbot', status: 'stopped' }] },
      { name: 'demo-mac', hostname: 'demo-mac', ip: IP.m1, port: 4300, os: 'macOS', version: '2026.12.1', lastSeen: seen(MIN),
        bots: [{ name: 'researchbot', status: 'RUNNING' }] },
      { name: 'demo-lab', hostname: 'demo-lab', ip: IP.lab, port: 4300, os: 'linux', version: '2026.12.1', lastSeen: seen(2 * 24 * 60 * MIN),
        bots: [{ name: 'labbot', status: 'RUNNING' }], hidden: true },
    ],
  }, null, 2))

  const epoch = (ago: number) => Math.floor((now - ago) / 1000)
  // tmux: the pane of each bot, and when its session started. Anything else: no server.
  sh('tmux', `args="$*"
case "$args" in
  *=helperbot:*pane_pid*) echo 1000 ;;
  *=notesbot:*pane_pid*) echo 2000 ;;
  *=helperbot:*session_created*) echo ${epoch(5 * 60 * MIN)} ;;
  *=notesbot:*session_created*) echo ${epoch(42 * MIN)} ;;
  *capture-pane*) printf '%s\\n' ${SCREEN.map(l => `'${l}'`).join(' ')} ;;
  *) exit 1 ;;
esac`)
  // ps: under each pane, claude and its channels.
  psStandIn(sh, [
    [1000, 1, '-zsh'], [1001, 1000, 'claude'], [1003, 1001, 'seeyourai internal channel mail'], [1004, 1001, 'seeyourai internal channel web'],
    [2000, 1, '-zsh'], [2001, 2000, 'claude'], [2003, 2001, 'seeyourai internal channel mail'], [2004, 2001, 'seeyourai internal channel web'],
  ], now - 7 * 60 * MIN)
  hostStandIns(sh, host)
}

export async function serve(ctx: StageCtx): Promise<void> {
  exampleMachine(ctx.root, ctx.host, ctx.now)
  const host = ctx.host
  // Discovery, stubbed: this computer and demo-mac answer; demo-linux does not.
  const findComputers = async () => [
    { name: host, hostname: host, ip: IP.host, os: 'macOS', port: 4300, online: true, reachable: true, self: true, version: 'example', rttMs: 1,
      bots: [{ name: 'helperbot', status: 'RUNNING' }, { name: 'notesbot', status: 'RUNNING' }] },
    { name: 'demo-mac', hostname: 'demo-mac', ip: IP.m1, os: 'macOS', port: 4300, online: true, reachable: true, version: '2026.12.1', rttMs: 9,
      bots: [{ name: 'researchbot', status: 'RUNNING' }] },
  ]
  // The harness this page reports on: a folder of the example machine, not this checkout.
  const harnessDir = join(ctx.root, 'seeyourai')
  mkdirSync(harnessDir, { recursive: true })
  await startExample({
    ctx,
    harnessDir,
    hasSession: () => true,
    capture: () => SCREEN.join('\n'),
    extra: { findComputers },
  })
}
