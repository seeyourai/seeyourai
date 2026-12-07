// The three documented examples (tools/media/lib/canvas-examples.ts) are what the docs and the skill print,
// and the canvas accepts them.
import { describe, expect, test } from 'bun:test'
import { readFileSync } from 'node:fs'
import { validateA2ui } from '../src/lib/channels/canvas-a2ui.ts'
import { applyShow, emptyCanvas } from '../src/lib/channels/canvas.ts'
import { decisionInput, throughputInput, workInput } from '../tools/media/lib/canvas-examples.ts'

const docs = readFileSync('docs/CANVAS.md', 'utf8')
const skill = readFileSync('.agents/skills/seeyourai/SKILL.md', 'utf8')

describe('canvas examples', () => {
  for (const [name, input] of [['decision', decisionInput()], ['work', workInput()], ['throughput', throughputInput()]] as const) {
    test(`${name}: valid, shown by the tool, and printed in the docs and the skill`, () => {
      expect(validateA2ui(input.a2ui).ok).toBe(true)
      expect(applyShow(emptyCanvas('helperbot'), input, new Date()).ok).toBe(true)
      expect(docs).toContain(JSON.stringify(input))
      expect(skill).toContain(JSON.stringify(input))
    })
  }
  test('throughput says the pace, with an empty week handled', () => {
    expect(JSON.stringify(throughputInput())).toContain('about 3 days')
    expect(JSON.stringify(throughputInput({ days: [{ label: 'Mon', done: 0 }], queued: 4 }))).toContain('no pace')
  })
  test('a bot with nothing in hand is shown as idle', () => {
    expect(JSON.stringify(workInput([{ bot: 'gardenbot', next: [], waiting: [] }]))).toContain('Nothing in hand')
  })
})
