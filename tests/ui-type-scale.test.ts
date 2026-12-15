// The dashboard's type scale (tailwind.css: xs 12, sm 13, base 14, lg 16, xl 20, 2xl 24px) is the only one a page uses:
// an arbitrary `text-[13.5px]` drifts from it one element at a time. The screens left alone keep theirs: the chat bubbles,
// the call and the media viewer, an agent's own canvas, the picture's letters and the dense calendar grid.

import { expect, test } from 'bun:test'
import { readdirSync, readFileSync } from 'node:fs'
import { join } from 'node:path'

const LEFT_ALONE = new Set([
  'canvas/a2ui-catalog.tsx', 'components/BotPicture.tsx', 'components/ChatThread.tsx', 'components/ChatChannels.tsx',
  'components/ChatSharedSheet.tsx', 'components/DecisionCard.tsx', 'components/call-screen.tsx', 'components/CallFloat.tsx',
  'components/MediaViewer.tsx', 'components/CloneTerminal.tsx', 'views/GridView.tsx',
])

test('no arbitrary text-[Npx] outside the screens left alone: sizes come from the type scale', () => {
  const root = join(import.meta.dir, '..', 'src', 'ui')
  const bad: string[] = []
  for (const f of readdirSync(root, { recursive: true }) as string[]) {
    if (!/\.tsx?$/.test(f) || LEFT_ALONE.has(f.split('\\').join('/'))) continue
    readFileSync(join(root, f), 'utf8').split('\n').forEach((line, i) => { if (/\btext-\[\d+(?:\.\d+)?px\]/.test(line)) bad.push(`${f}:${i + 1}`) })
  }
  expect(bad).toEqual([])
})

test('no small capitals with tracking on a label: headings are sentence case', () => {
  const root = join(import.meta.dir, '..', 'src', 'ui')
  const bad: string[] = []
  for (const f of readdirSync(root, { recursive: true }) as string[]) {
    if (!/\.tsx$/.test(f) || f.startsWith('canvas')) continue
    readFileSync(join(root, f), 'utf8').split('\n').forEach((line, i) => { if (/\buppercase\b/.test(line) && /tracking-/.test(line)) bad.push(`${f}:${i + 1}`) })
  }
  expect(bad).toEqual([])
})
