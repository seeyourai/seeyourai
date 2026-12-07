// How fast a Live call was answered (src/lib/voice/call-speed-log.ts): helperbot's spoken chat
// with Alex about the weekend, and the times this computer kept for its last turns, on two
// versions. All made up: the figure under each answer comes from call-speed/helperbot.jsonl.

import { mkdirSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { hostStandIns, standIns, startExample, type StageCtx } from '../lib/serve-kit.ts'

const BOT = 'helperbot'
const MIN = 60_000

function exampleMachine(root: string, host: string, now: number): void {
  const home = join(root, '.seeyourai')
  const botsDir = join(home, 'bots')
  mkdirSync(botsDir, { recursive: true })
  const dir = join(root, 'bots', BOT)
  mkdirSync(dir, { recursive: true })
  writeFileSync(join(dir, 'AGENTS.md'), `# ${BOT}\n`)
  writeFileSync(join(dir, '.mcp.json'), JSON.stringify({ mcpServers: { web: { command: 'seeyourai', args: ['internal', 'channel', 'web'] } } }))
  writeFileSync(join(botsDir, `${BOT}.env`), `BOT_DIR=${dir}\nBOT_CMD='claude'\n`)
  const threads = join(home, 'channels', BOT, 'web', 'threads')
  mkdirSync(threads, { recursive: true })
  const at = (ago: number) => new Date(now - ago * MIN).toISOString()
  const say = (id: string, direction: 'in' | 'out', text: string, ago: number) => JSON.stringify({ id, direction, text, ts: at(ago) })
  writeFileSync(join(threads, 'voice.jsonl'), [
    say('v0001', 'in', 'Is the bike shop open on Saturday?', 6),
    say('v0002', 'out', 'Yes, from nine until four. They close for lunch at one.', 6),
    say('v0003', 'in', 'Can you remind me to take the bike in at ten?', 5),
    say('v0004', 'out', 'Done. I will remind you at 10:00 on Saturday.', 5),
    say('v0005', 'in', 'And what will the weather be like?', 4),
    say('v0006', 'out', 'Dry and mild, about 18 degrees, a light wind in the afternoon.', 4),
  ].join('\n') + '\n')
  // The turns kept on this computer: older ones on the last version, the call above on this one.
  const turn = (ago: number, v: string, replyId: string, s: [number, number, number, number, number, number]) => {
    const [endpoint, transcribe, queued, reply, voice, play] = s
    const totalMs = transcribe + queued + reply + voice + play
    return JSON.stringify({ ts: at(ago), v, totalMs, heardMs: totalMs + endpoint, stages: { endpoint, transcribe, queued, reply, voice, play }, replyId, surface: 'browser' })
  }
  const older = [2410, 2780, 2190, 3350, 2620, 2950, 2300, 4100, 2540, 2700]
  mkdirSync(join(home, 'call-speed'), { recursive: true })
  writeFileSync(join(home, 'call-speed', `${BOT}.jsonl`), [
    ...older.map((ms, i) => turn(3 * 24 * 60 - i * 30, '2026.12.20', `old-${i}`, [1100, 520, 0, ms - 520 - 480 - 60, 480, 60])),
    turn(6, '2026.12.22', 'v0002', [1080, 310, 0, 1120, 330, 40]),
    turn(5, '2026.12.22', 'v0004', [1240, 280, 0, 940, 290, 30]),
    turn(4, '2026.12.22', 'v0006', [1100, 300, 0, 1050, 360, 40]),
  ].join('\n') + '\n')
  const { sh } = standIns(root)
  sh('tmux', 'exit 1')
  sh('ps', 'exit 0')
  hostStandIns(sh, host)
}

export async function serve(ctx: StageCtx): Promise<void> {
  exampleMachine(ctx.root, ctx.host, ctx.now)
  await startExample({ ctx, hasSession: () => true })
}
