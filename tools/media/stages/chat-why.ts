// A chat where the agent answered /why with a Sources block (scenes/chat-why.ts): helperbot, a made-up garden helper.
// The folder holds the note and the skill the answer names, so the real server finds them; the other two sources
// name a note that is not there and a guess.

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
  mkdirSync(join(dir, 'memory'), { recursive: true })
  mkdirSync(join(dir, '.agents', 'skills', 'report-helper'), { recursive: true })
  writeFileSync(join(dir, 'AGENTS.md'), `# ${BOT}\n`)
  writeFileSync(join(dir, 'memory', 'web-analytics-access.md'), '---\nname: web-analytics-access\ndescription: Where the site numbers live\nmetadata:\n  type: reference\n---\nThe site numbers are read from the web analytics dashboard, weekly view.\n')
  writeFileSync(join(dir, '.agents', 'skills', 'report-helper', 'SKILL.md'), '---\nname: report-helper\ndescription: Draft the Monday site report\n---\nDraft the report.\n')
  writeFileSync(join(botsDir, `${BOT}.env`), `BOT_DIR=${dir}\nBOT_CMD='claude'\n`)
  const threads = join(home, 'channels', BOT, 'web', 'threads')
  mkdirSync(threads, { recursive: true })
  const say = (id: string, direction: 'in' | 'out', text: string, ago: number) =>
    JSON.stringify({ id, direction, text, ts: new Date(now - ago * MIN).toISOString() })
  const reply = [
    'We read the site numbers from the web analytics dashboard, on the weekly view, and I draft the Monday report from them. I think the Tuesday refresh is the slow one, but that is my own reasoning.',
    '',
    'Sources:',
    '- memory: memory/web-analytics-access.md',
    '- skill: report-helper',
    '- memory: memory/old-dashboard-login.md',
    '- guess: (no source; my own reasoning)',
  ].join('\n')
  writeFileSync(join(threads, 'voice.jsonl'), [
    say('m0001', 'in', '/why how do we read the site numbers?', 3),
    say('m0002', 'out', reply, 2),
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
