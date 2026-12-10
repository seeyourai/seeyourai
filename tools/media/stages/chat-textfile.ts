// A chat whose agent sent a Markdown file and a code file: the previews in the chat (scenes/text-preview.ts).
// arg 'canvas': helperbot's canvas holds a Markdown part instead. Made-up garden notes throughout.

import { mkdirSync, statSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { applyShow, CANVAS_FILE, emptyCanvas } from '../../../src/lib/channels/canvas.ts'
import { markerLine } from '../../../src/lib/channels/chat-markers.ts'
import { hostStandIns, MIN, standIns, startExample, type StageCtx } from '../lib/serve-kit.ts'

const BOT = 'helperbot'

const NOTES = [
  '# Garden notes: May',
  '',
  'A short plan, **in this order**:',
  '',
  '1. Sow the *peas* and radishes first.',
  '2. Water the beds, then check the [frost forecast](https://example.com/frost).',
  '3. Plant the tomatoes only after the last frost.',
  '',
  '| Crop | Sow by | Row gap |',
  '| --- | --- | --- |',
  '| Peas | Apr 10 | 20 cm |',
  '| Radish | Apr 15 | 10 cm |',
  '',
  '> Rain is due on Friday, so skip the watering that day.',
  '',
  '## Later',
  '',
  '- Order seed potatoes',
  '- Mend the cold frame',
].join('\n')

const SCRIPT = [
  'from datetime import date',
  '',
  'BEDS = {"peas": 20, "radish": 10, "tomato": 60}',
  '',
  'def row_gap(crop: str) -> int:',
  '    """Centimetres between rows for a crop."""',
  '    return BEDS[crop]',
  '',
  'def log(crop: str, note: str) -> str:',
  '    return f"{date.today()}: {crop} ({row_gap(crop)} cm) {note}"',
  '',
  'print(log("peas", "sowed"))',
].join('\n')

const CANVAS_DOC = [
  '## Garden jobs',
  '',
  'Three jobs, **in this order**:',
  '',
  '1. Sow the *peas* and radishes.',
  '2. Check the [frost forecast](https://example.com/frost).',
  '3. Plant the tomatoes after the last frost.',
  '',
  '| Crop | Sow by |',
  '| --- | --- |',
  '| Peas | Apr 10 |',
  '| Radish | Apr 15 |',
  '',
  '> Rain is due on Friday, so skip the watering that day.',
  '',
  '```sh',
  'garden log --bed 2 --note "sowed peas"',
  '```',
].join('\n')

function exampleMachine(root: string, host: string, now: number, arg: string | undefined): void {
  const home = join(root, '.seeyourai')
  const botsDir = join(home, 'bots')
  mkdirSync(botsDir, { recursive: true })
  const dir = join(root, 'bots', BOT)
  mkdirSync(dir, { recursive: true })
  writeFileSync(join(dir, 'AGENTS.md'), `# ${BOT}\n`)
  writeFileSync(join(botsDir, `${BOT}.env`), `BOT_DIR=${dir}\nBOT_CMD='claude'\n`)
  const web = join(home, 'channels', BOT, 'web')
  const att = join(web, 'attachments')
  const threads = join(web, 'threads')
  mkdirSync(att, { recursive: true })
  mkdirSync(threads, { recursive: true })
  writeFileSync(join(att, 'voice-00000001.md'), NOTES)
  writeFileSync(join(att, 'voice-00000002.py'), SCRIPT)
  const marker = (id: string, name: string) => markerLine('file', join(att, id), name, statSync(join(att, id)).size)
  const line = (id: string, direction: 'in' | 'out', text: string, ago: number) => JSON.stringify({ id, direction, text, ts: new Date(now - ago * MIN).toISOString() })
  writeFileSync(join(threads, 'voice.jsonl'), [
    line('m1', 'in', 'Can you write up the May plan, and a small script to log the beds?', 6),
    line('m2', 'out', `Here are both.\n${marker('voice-00000001.md', 'garden-notes.md')}\n${marker('voice-00000002.py', 'log_beds.py')}`, 5),
  ].join('\n') + '\n')
  if (arg === 'canvas') {
    const set = applyShow(emptyCanvas(BOT), {
      title: 'Weekend plan',
      a2ui: [
        { version: '1.0', createSurface: { surfaceId: 'plan' } },
        { version: '1.0', updateComponents: { surfaceId: 'plan', components: [
          { id: 'root', component: 'Markdown', text: CANVAS_DOC },
        ] } },
      ],
    }, new Date(now - 4 * MIN))
    if (!set.ok) throw new Error(set.error)
    writeFileSync(join(web, CANVAS_FILE), JSON.stringify(set.state))
  }
  const { sh } = standIns(root)
  sh('tmux', 'exit 1')
  sh('ps', 'exit 0')
  hostStandIns(sh, host)
}

export async function serve(ctx: StageCtx): Promise<void> {
  exampleMachine(ctx.root, ctx.host, ctx.now, ctx.arg)
  await startExample({ ctx, hasSession: () => true })
}
