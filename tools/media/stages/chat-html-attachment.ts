// A chat whose agent sent a self-contained page (scenes/chat-html-attachment.ts).

import { mkdirSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { markerLine } from '../../../src/lib/channels/chat-markers.ts'
import { hostStandIns, MIN, standIns, startExample, type StageCtx } from '../lib/serve-kit.ts'

const BOT = 'helperbot'
const PAGE = `<!doctype html>
<html lang="en">
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<title>Seedling tracker</title>
<style>
  body { margin: 0; padding: 28px 20px; background: #f1f4e9; color: #253929; font: 16px/1.5 system-ui, sans-serif; }
  main { max-width: 460px; margin: auto; }
  h1 { margin: 4px 0 12px; font: bold 42px/1.05 Georgia, serif; }
  small { color: #455b49; }
  ul { padding: 0; list-style: none; }
  li { display: flex; justify-content: space-between; gap: 12px; margin: 8px 0; padding: 14px; background: #fff; border-radius: 12px; }
  button { font: inherit; padding: 10px 14px; border: 0; border-radius: 8px; background: #325942; color: #fff; }
</style>
<main>
  <small>North garden · May 8</small>
  <h1>Seedling tracker</h1>
  <p>Three trays started this week.</p>
  <ul>
    <li><b>Sweet peas</b> <span>12 sprouts</span></li>
    <li><b>Cherry tomatoes</b> <span>8 sprouts</span></li>
    <li><b>Lemon basil</b> <span>Still waiting</span></li>
  </ul>
  <button type="button">Mark trays checked</button>
  <p role="status"></p>
</main>
<script>
  document.querySelector('button').addEventListener('click', () => {
    document.querySelector('[role=status]').textContent = 'Trays checked for today.';
  });
</script>
</html>`

export async function serve(ctx: StageCtx): Promise<void> {
  const home = join(ctx.root, '.seeyourai')
  const bots = join(home, 'bots')
  const bot = join(ctx.root, 'bots', BOT)
  const web = join(home, 'channels', BOT, 'web')
  const attachments = join(web, 'attachments')
  const threads = join(web, 'threads')
  for (const dir of [bots, bot, attachments, threads]) mkdirSync(dir, { recursive: true })
  writeFileSync(join(bot, 'AGENTS.md'), `# ${BOT}\n`)
  writeFileSync(join(bots, `${BOT}.env`), `BOT_DIR=${bot}\nBOT_CMD='claude'\n`)
  const path = join(attachments, 'voice-seedlings.html')
  writeFileSync(path, PAGE)
  const line = (id: string, direction: 'in' | 'out', text: string, ago: number) =>
    JSON.stringify({ id, direction, text, ts: new Date(ctx.now - ago * MIN).toISOString() })
  writeFileSync(join(threads, 'voice.jsonl'), [
    line('m1', 'in', 'Can you make a page for the seedling count?', 6),
    line('m2', 'out', `Here’s the tracker for this week.\n${markerLine('file', path, 'Seedling tracker.html', Buffer.byteLength(PAGE))}`, 5),
  ].join('\n') + '\n')
  const { sh } = standIns(ctx.root)
  sh('tmux', 'exit 1')
  sh('ps', 'exit 0')
  hostStandIns(sh, ctx.host)
  await startExample({ ctx, hasSession: () => true })
}
