// The fleet and helpers reads of a transcript are incremental: an unchanged file costs a stat, a
// grown one reads only the appended bytes, a shrunk or replaced one starts over. The file system is
// a counting fake, so "reads 0 bytes" is an assertion, not a hope.
import { describe, expect, test } from 'bun:test'
import { createStepReader, stepsOfTail, type StepIo } from '../src/lib/claude/helpers.ts'
import { createModelMemo, newestModelInTail, type ModelIo } from '../src/lib/claude/observed-model.ts'

class FakeFile {
  text = ''
  ino = 1
  mtimeMs = 1
  append(s: string) { this.text += s; this.mtimeMs++ }
  replace(s: string) { this.text = s; this.ino++; this.mtimeMs++ }
  get size() { return Buffer.byteLength(this.text) }
}
function fakeIo(f: FakeFile) {
  const c = { bytes: 0, reads: 0, fulls: 0 }
  const stat = () => ({ size: f.size, mtimeMs: f.mtimeMs, ino: f.ino })
  const read = (from: number, to: number) => {
    const b = Buffer.from(f.text).subarray(from, to)
    c.bytes += b.length
    c.reads++
    return b
  }
  return { c, stat, read }
}

const tool = (i: number, name = 'Read') => JSON.stringify({ type: 'assistant', timestamp: new Date(1_800_000_000_000 + i * 1000).toISOString(), message: { id: `m${i}`, model: 'claude-opus-5', content: [{ type: 'tool_use', id: `t${i}`, name, input: { file_path: `/x/f${i}.ts` } }] } }) + '\n'
const turn = (i: number, model: string) => JSON.stringify({ type: 'assistant', timestamp: new Date(1_800_000_000_000 + i * 1000).toISOString(), message: { id: `m${i}`, model, content: [{ type: 'text', text: 'hi' }] } }) + '\n'
const filler = (n: number) => JSON.stringify({ type: 'user', message: { content: 'y'.repeat(n) } }) + '\n'

function stepIo(f: FakeFile) {
  const { c, stat, read } = fakeIo(f)
  const io: StepIo = { stat: async () => stat(), read: async (_p, a, b) => read(a, b) }
  return { c, io }
}
function modelIo(f: FakeFile) {
  const { c, stat, read } = fakeIo(f)
  const io: ModelIo = {
    stat: () => stat(),
    read: (_p, a, b) => read(a, b),
    full: () => { c.fulls++; return newestModelInTail(f.text, false) },
  }
  return { c, io }
}

describe('step reader', () => {
  test('an appended file gives the same steps as a full read', async () => {
    const f = new FakeFile()
    for (let i = 0; i < 30; i++) f.append(tool(i) + filler(50))
    const { io } = stepIo(f)
    const r = createStepReader(io)
    await r.read('a')
    for (let i = 30; i < 45; i++) f.append(tool(i, i % 2 ? 'Edit' : 'Read'))
    const got = await r.read('a')
    expect(got).toEqual(stepsOfTail(f.text))
    expect(got.length).toBe(20)
  })
  test('a line still being written is read whole once it is finished', async () => {
    const f = new FakeFile()
    f.append(tool(1))
    const r = createStepReader(stepIo(f).io)
    await r.read('a')
    const next = tool(2)
    f.append(next.slice(0, 40))
    expect((await r.read('a')).length).toBe(1)
    f.append(next.slice(40))
    expect(await r.read('a')).toEqual(stepsOfTail(f.text))
    expect((await r.read('a')).length).toBe(2)
  })
  test('an unchanged repeat reads 0 bytes', async () => {
    const f = new FakeFile()
    for (let i = 0; i < 5; i++) f.append(tool(i))
    const { c, io } = stepIo(f)
    const r = createStepReader(io)
    await r.read('a')
    const before = c.bytes
    for (let i = 0; i < 5; i++) await r.read('a')
    expect(c.bytes).toBe(before)
  })
  test('an append reads only the appended bytes', async () => {
    const f = new FakeFile()
    for (let i = 0; i < 200; i++) f.append(tool(i) + filler(500))
    const { c, io } = stepIo(f)
    const r = createStepReader(io)
    await r.read('a')
    const before = c.bytes
    const add = tool(500)
    f.append(add)
    await r.read('a')
    expect(c.bytes - before).toBe(Buffer.byteLength(add))
  })
  test('a shrunk or replaced file starts over', async () => {
    const f = new FakeFile()
    for (let i = 0; i < 10; i++) f.append(tool(i))
    const r = createStepReader(stepIo(f).io)
    await r.read('a')
    f.replace(tool(100) + tool(101)) // shorter, new inode
    expect((await r.read('a')).map(s => s.text)).toEqual(['Read: f100.ts', 'Read: f101.ts'])
    f.replace(tool(7) + tool(8) + tool(9) + tool(10) + tool(11)) // new inode, longer than the old one
    expect(await r.read('a')).toEqual(stepsOfTail(f.text))
  })
  test('the cache holds at most max files', async () => {
    const f = new FakeFile()
    f.append(tool(1))
    const r = createStepReader(stepIo(f).io, 3)
    for (const n of ['a', 'b', 'c', 'd', 'e']) await r.read(n)
    expect(r.size).toBe(3)
  })
})

describe('model memo', () => {
  test('an appended file gives the same model as a full read', () => {
    const f = new FakeFile()
    f.append(turn(1, 'model-a') + filler(100))
    const { io } = modelIo(f)
    const m = createModelMemo(io)
    expect(m.get('a')?.model).toBe('model-a')
    f.append(filler(100) + turn(2, 'model-b') + filler(10))
    expect(m.get('a')).toEqual(newestModelInTail(f.text, false))
    f.append(filler(100)) // nothing new to learn: the old answer stands
    expect(m.get('a')?.model).toBe('model-b')
    f.append(turn(3, '<synthetic>')) // never a real model
    expect(m.get('a')?.model).toBe('model-b')
  })
  test('an unchanged repeat reads 0 bytes', () => {
    const f = new FakeFile()
    f.append(turn(1, 'model-a') + filler(100))
    const { c, io } = modelIo(f)
    const m = createModelMemo(io)
    m.get('a')
    const bytes = c.bytes, fulls = c.fulls
    for (let i = 0; i < 5; i++) m.get('a')
    expect(c.bytes).toBe(bytes)
    expect(c.fulls).toBe(fulls)
  })
  test('an append reads only the appended bytes, never the whole read', () => {
    const f = new FakeFile()
    f.append(turn(1, 'model-a') + filler(5000))
    const { c, io } = modelIo(f)
    const m = createModelMemo(io)
    m.get('a')
    const bytes = c.bytes, fulls = c.fulls
    const add = turn(2, 'model-b')
    f.append(add)
    expect(m.get('a')?.model).toBe('model-b')
    expect(c.bytes - bytes).toBe(Buffer.byteLength(add))
    expect(c.fulls).toBe(fulls)
  })
  test('a shrunk or replaced file starts over', () => {
    const f = new FakeFile()
    f.append(turn(1, 'model-a') + filler(100))
    const { c, io } = modelIo(f)
    const m = createModelMemo(io)
    m.get('a')
    f.replace(turn(9, 'model-z'))
    expect(m.get('a')?.model).toBe('model-z')
    expect(c.fulls).toBe(2)
    f.replace(turn(10, 'model-y') + filler(300) + turn(11, 'model-x')) // new inode, longer
    expect(m.get('a')?.model).toBe('model-x')
    expect(c.fulls).toBe(3)
  })
  test('a vanished file is null', () => {
    const io: ModelIo = { stat: () => null, read: () => Buffer.alloc(0), full: () => null }
    expect(createModelMemo(io).get('gone')).toBeNull()
  })
  test('the memo holds at most max files', () => {
    const f = new FakeFile()
    f.append(turn(1, 'model-a'))
    const m = createModelMemo(modelIo(f).io, 3)
    for (const n of ['a', 'b', 'c', 'd', 'e']) m.get(n)
    expect(m.size).toBe(3)
  })
})
