// Where a note with no topic is listed: memory/index-learned.md for an agent with topic indexes, never its core index; and an
// index line that reads as words, which taking the note back still finds.

import { describe, expect, test } from 'bun:test'
import { existsSync, mkdirSync, readFileSync, symlinkSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { acceptChange, listChanges, makeChange, newChangeId, saveChange } from '../src/brain/brain-changes.ts'
import { noteContent, noteName, topicsOf } from '../src/brain/dream-extract.ts'
import { flagChange, restoreChange } from '../src/brain/flag.ts'
import { cutAtWord, indexLineOf, indexLinks, isOnlyEntryOf, withoutNote } from '../src/brain/memory-index-links.ts'
import { mkdtempSync } from './tmp'

const NOW = Date.parse('2026-12-15T03:17:00Z')
const CORE = '# Memory\n- [Rules](index-rules.md): how we work\n'
function setup(files: Record<string, string>) {
  const home = mkdtempSync('learned-')
  const botDir = join(home, 'helperbot')
  mkdirSync(join(botDir, 'memory'), { recursive: true })
  const at = (f: string) => join(botDir, 'memory', f)
  for (const [f, text] of Object.entries(files)) writeFileSync(at(f), text)
  const accept = async (text: string, o: { topic?: string; name?: string; content?: string } = {}) => {
    const l = { kind: 'FACT' as const, text, ...(o.topic ? { topic: o.topic } : {}) }
    const rec = makeChange({ id: newChangeId(), agent: 'helperbot', kind: 'note', name: o.name ?? noteName(l), op: 'add', content: o.content ?? noteContent(l), job: { id: 'dream', worker: 'local' }, now: NOW })
    await saveChange(home, rec)
    const r = await acceptChange(rec, { home, agentDir: botDir, now: () => NOW })
    return { rec, r }
  }
  return { home, botDir, at, read: (f: string) => readFileSync(at(f), 'utf8'), accept }
}

describe('a note with no topic', () => {
  test('goes in index-learned.md, made once with one plain first line and one pointer line in MEMORY.md', async () => {
    const t = setup({ 'MEMORY.md': CORE, 'index-rules.md': '# Rules\n' })
    const a = await t.accept('the owner keeps the ladder outside')
    const b = await t.accept('the owner keeps the rake outside', { topic: 'no-such-topic' })
    expect([a.r.ok, b.r.ok]).toEqual([true, true])
    expect(t.read('index-learned.md')).toBe(`# Learned along the way: notes that fit no other topic\n\n- [the owner keeps the ladder outside](${a.rec.name}.md)\n- [the owner keeps the rake outside](${b.rec.name}.md)\n`)
    expect(t.read('MEMORY.md')).toBe(`${CORE}- [Learned along the way](index-learned.md): notes that fit no other topic\n`)
    expect(t.read('index-rules.md')).toBe('# Rules\n')
    // Taken out by hand, the pointer is not put back.
    writeFileSync(t.at('MEMORY.md'), CORE)
    await t.accept('the owner keeps the hose outside')
    expect(t.read('MEMORY.md')).toBe(CORE)
  })
  test('a topic that exists is still used, and "learned" is not offered as one', async () => {
    const t = setup({ 'MEMORY.md': CORE, 'index-rules.md': '# Rules\n' })
    await t.accept('ship on friday', { topic: 'rules' })
    expect(t.read('index-rules.md')).toContain('- [ship on friday](')
    expect(existsSync(t.at('index-learned.md'))).toBe(false)
    expect(topicsOf(['index-learned.md', 'index-rules.md'])).toEqual(['rules'])
  })
  test('an agent with only MEMORY.md: as before', async () => {
    const t = setup({ 'MEMORY.md': '# Memory\n' })
    const { rec } = await t.accept('the owner keeps the ladder outside')
    expect(t.read('MEMORY.md')).toBe(`# Memory\n- [the owner keeps the ladder outside](${rec.name}.md)\n`)
    expect(existsSync(t.at('index-learned.md'))).toBe(false)
  })
  test('a core index that is a link or still encrypted is not written to: the note is refused, and no file is left', async () => {
    for (const bad of ['link', 'locked'] as const) {
      const t = setup({ 'index-rules.md': '# Rules\n' })
      const bytes = Buffer.concat([Buffer.from('\0GITCRYPT\0'), Buffer.from([0xff, 0xfe, 0x80])])
      if (bad === 'link') { writeFileSync(join(t.home, 'other.md'), 'x\n'); symlinkSync(join(t.home, 'other.md'), t.at('MEMORY.md')) } else writeFileSync(t.at('MEMORY.md'), bytes)
      const { rec, r } = await t.accept('the owner keeps the ladder outside')
      expect([bad, r]).toMatchObject([bad, { ok: false, status: 409 }])
      expect([bad, existsSync(t.at(`${rec.name}.md`)), existsSync(t.at('index-learned.md'))]).toEqual([bad, false, false])
      expect(readFileSync(t.at('MEMORY.md'))).toEqual(bad === 'link' ? Buffer.from('x\n') : bytes)
    }
  })
})

describe('an index line reads as words', () => {
  const LONG = 'the owner decided that every release goes out on friday after lunch, once the notes are read by a second pair of eyes, and never on the day before a holiday, whatever the reason given for the hurry may be'
  const name = 'dream-decision-0123456789'
  test('the start of the sentence is the link, the rest follows, and nothing is cut inside a word', () => {
    const line = indexLineOf(name, LONG)
    expect(line).toBe('- [the owner decided that every release goes out on friday after lunch](dream-decision-0123456789.md) … once the notes are read by a second pair of eyes, and never on the day before a holiday…')
    expect(line.length).toBeLessThan(200)
    expect(indexLineOf(name, 'ship on friday')).toBe(`- [ship on friday](${name}.md)`)
    expect(cutAtWord('one two three', 9)).toBe('one two…')
    expect(cutAtWord('unbreakable', 5)).toBe('unbr…')
    expect(cutAtWord('one', 5)).toBe('one')
  })
  test('a name that says something stays the link; a private note says nothing', () => {
    expect(indexLineOf('deploy-port', 'Where it listens')).toBe('- [deploy-port](deploy-port.md) — Where it listens')
    expect(indexLineOf(name, 'the secret place', true)).toBe(`- [${name}](${name}.md) — private note`)
  })
  test('words that hold link signs cannot link elsewhere, and the line is the note\'s own', () => {
    const line = indexLineOf(name, 'see [this](other.md) and [[another]] `now`')
    expect(indexLinks(line).map(l => l.slug)).toEqual([name])
    expect(isOnlyEntryOf(line, name)).toBe(true)
    expect(withoutNote(line, name)).toBeNull()
  })
  test('taking the note back finds the new line and one written before; restoring puts it in again', async () => {
    const t = setup({ 'MEMORY.md': CORE, 'index-rules.md': '# Rules\n' })
    const { rec } = await t.accept(LONG)
    writeFileSync(t.at('index-rules.md'), `# Rules\n- [${rec.name}](${rec.name}.md) — ${LONG.slice(0, 90)}\n`)
    const o = { home: t.home, agent: 'helperbot', agentDir: t.botDir, id: rec.id, now: NOW }
    expect(await flagChange(o)).toMatchObject({ ok: true })
    expect([t.read('index-learned.md'), t.read('index-rules.md')]).toEqual(['# Learned along the way: notes that fit no other topic\n\n', '# Rules\n'])
    expect(await restoreChange(o)).toMatchObject({ ok: true })
    expect(t.read('index-learned.md')).toContain(`(${rec.name}.md) … once the notes`)
    expect((await listChanges(t.home, 'helperbot')).length).toBe(1)
  })
})
