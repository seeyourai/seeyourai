// An update on offer (stages/whats-new.ts). demo-host with two bots, and one other computer,
// demo-mac, on an older release. The page's update answers come from the scene (scenes/whats-new.ts).

import { mkdirSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { hostStandIns, MIN, psStandIn, standIns, startExample, type StageCtx } from '../lib/serve-kit.ts'

const BOTS = [{ name: 'helperbot', pane: 1000 }, { name: 'gardenbot', pane: 2000 }]
const SCREEN = ['────────────────────────────────────────────', '❯ ', '────────────────────────────────────────────']

function exampleMachine(root: string, host: string, now: number): void {
  const home = join(root, '.seeyourai')
  const botsDir = join(home, 'bots')
  mkdirSync(botsDir, { recursive: true })
  for (const b of BOTS) {
    const dir = join(root, 'bots', b.name)
    mkdirSync(dir, { recursive: true })
    writeFileSync(join(dir, 'AGENTS.md'), `# ${b.name}\n`)
    writeFileSync(join(dir, '.mcp.json'), JSON.stringify({ mcpServers: { web: { command: 'seeyourai', args: ['internal', 'channel', 'web'] } } }))
    writeFileSync(join(botsDir, `${b.name}.env`), [`BOT_DIR=${dir}`, "BOT_CMD='claude --dangerously-load-development-channels server:mail server:web'"].join('\n') + '\n')
  }
  const { sh } = standIns(root)
  sh('tmux', `args="$*"
case "$args" in
${BOTS.map(b => `  *=${b.name}:*pane_pid*) echo ${b.pane} ;;\n  *=${b.name}:*session_created*) echo ${Math.floor((now - 90 * MIN) / 1000)} ;;`).join('\n')}
  *capture-pane*) printf '%s\\n' ${SCREEN.map(l => `'${l}'`).join(' ')} ;;
  *) exit 1 ;;
esac`)
  psStandIn(sh, BOTS.flatMap(b => [
    [b.pane, 1, '-zsh'], [b.pane + 1, b.pane, 'claude'],
    [b.pane + 2, b.pane + 1, 'seeyourai internal channel mail'], [b.pane + 3, b.pane + 1, 'seeyourai internal channel web'],
  ] as const), now - 90 * MIN)
  hostStandIns(sh, host)
}

export async function serve(ctx: StageCtx): Promise<void> {
  exampleMachine(ctx.root, ctx.host, ctx.now)
  const host = ctx.host
  // Discovery, stubbed: this computer, and demo-mac on an older release.
  const findComputers = async () => [
    { name: host, hostname: host, ip: '100.64.0.1', os: 'macOS', port: 4300, online: true, reachable: true, self: true, version: '2026.12.18', rttMs: 1, bots: BOTS.map(b => ({ name: b.name, status: 'RUNNING' })) },
    { name: 'demo-mac', hostname: 'demo-mac', ip: '100.64.0.2', os: 'macOS', port: 4300, online: true, reachable: true, version: '2026.12.19', rttMs: 9, bots: [{ name: 'buildbot', status: 'RUNNING' }] },
  ]
  const running = new Set(BOTS.map(b => b.name))
  await startExample({
    ctx,
    hasSession: s => running.has(s),
    capture: () => SCREEN.join('\n'),
    remotePeers: async () => [{ name: 'demo-mac', ip: '100.64.0.2', port: ctx.port, reachable: true, self: false, version: '2026.12.19', bots: [{ name: 'buildbot', status: 'RUNNING' }] }],
    remoteFetch: async () => new Response('not here', { status: 404 }),
    extra: { findComputers },
  })
}
