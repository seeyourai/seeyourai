// A chat whose reply holds `inline code`, a highlighted TypeScript block and a double-backtick
// span: helperbot and Alex, a made-up snippet (scenes/chat-code.ts).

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
  writeFileSync(join(botsDir, `${BOT}.env`), `BOT_DIR=${dir}\nBOT_CMD='claude'\n`)
  const threads = join(home, 'channels', BOT, 'web', 'threads')
  mkdirSync(threads, { recursive: true })
  const say = (id: string, direction: 'in' | 'out', text: string, ago: number, replyTo?: string) =>
    JSON.stringify({ id, direction, text, ts: new Date(now - ago * MIN).toISOString(), ...(replyTo ? { replyTo } : {}) })
  const reply = [
    'Here is the fix. The check was too strict, so `retries` came out as `undefined` when the setting was missing. Call it with `loadConfig("demo-host")`:',
    '',
    '```ts',
    'interface Config { host: string; retries?: number }',
    '',
    '// Fall back to 3 when the setting is missing.',
    'export function loadConfig(host: string): Config {',
    '  const raw = JSON.parse(readFileSync(`${host}.json`, "utf8"))',
    '  const retries = Number(raw.retries ?? 3)',
    '  return { host, retries }',
    '}',
    '```',
    '',
    'Run `bun test` after. A flag that holds backticks is written with two: `` `--retries 5` ``.',
  ].join('\n')
  writeFileSync(join(threads, 'voice.jsonl'), [
    say('m0001', 'in', 'The config loader fails when retries is not set. Can you fix it?', 6),
    say('m0002', 'out', reply, 5),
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
