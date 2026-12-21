// Models for a bot, through a fake Ollama's API.

import { expect } from 'bun:test'
import { needs } from './helpers/capabilities.ts'
import { copyName, memoryNotes, modelNameError, ollamaNow, OllamaPull, prepareModel, type OllamaDeps } from '../src/ai-setup/ollama-setup.ts'
import { FakeOllama } from './fixtures/fake-ollama.ts'
// Skipped, with the reason, where this computer cannot do it (a job's sandbox): tests/helpers/capabilities.ts.
const { test, describe, afterEach, beforeEach } = needs('listen')

let o: FakeOllama
let d: OllamaDeps
beforeEach(() => {
  o = new FakeOllama()
  d = { url: o.url, freeDisk: async () => 100e9, freeMemory: async () => 80 }
})
afterEach(() => o.stop())

const until = async (p: OllamaPull, ...states: string[]) => {
  for (let i = 0; i < 300; i++) {
    if (states.includes(p.state().state)) return p.state()
    await Bun.sleep(10)
  }
  throw new Error(`still ${JSON.stringify(p.state())}`)
}

test('model names', () => {
  for (const ok of ['qwen3.5:2b', 'llama3', 'someone/model:tag', 'hf.co/org/repo:Q4', 'a_b-c.d']) expect([ok, modelNameError(ok)]).toEqual([ok, null])
  for (const bad of ['', ' ', 'a b', '-x', 'a\nb', 'http://evil/x', 'a/../b', '../x', 'x'.repeat(300), 'a;b', 'a"b', 'a:b:c', 'a?insecure=1', 5, null]) expect([bad, modelNameError(bad)]).not.toEqual([bad, null])
})

test('is it there, and what version', async () => {
  o.models = [{ name: 'a:latest', numCtx: 4096 }]
  expect(await ollamaNow(d)).toMatchObject({ running: true, version: '0.40.19', models: [{ name: 'a:latest', numCtx: 4096 }] })
  o.version = '<b>x</b>'
  expect((await ollamaNow(d)).version).toBeUndefined()
  o.stop()
  const now = await ollamaNow(d)
  expect(now).toMatchObject({ running: false, models: [] })
  expect(now.reason).toContain('not running')
})

describe('a pull', () => {
  test('to the end', async () => {
    const p = new OllamaPull(d)
    expect(await p.start('qwen3.5:2b')).toEqual({})
    expect(await until(p, 'done')).toEqual({ state: 'done', model: 'qwen3.5:2b', detail: 'Downloaded.', total: 2.7e9, done: 2.7e9 })
  })

  test('how far it is, then cancelled: Ollama is hung up on', async () => {
    o.pull = { lines: FakeOllama.good(0.4), hold: true }
    const p = new OllamaPull(d)
    await p.start('qwen3.5:2b')
    for (let i = 0; i < 200 && (p.state().done ?? 0) < 1.08e9; i++) await Bun.sleep(10)
    expect(p.state()).toEqual({ state: 'running', model: 'qwen3.5:2b', step: 'Downloading', done: 1.08e9, total: 2.7e9 })
    expect(await p.start('llama3')).toEqual({ refused: 'qwen3.5:2b is being downloaded right now.', status: 409 })
    p.cancel()
    expect(p.state()).toMatchObject({ state: 'cancelled', done: 1.08e9 })
    for (let i = 0; i < 200 && !o.aborted; i++) await Bun.sleep(10)
    expect(o.aborted).toBe(1)
  })

  test('several parts are one progress', async () => {
    o.pull = { lines: [{ status: 'pulling a', digest: 'a', total: 1e9, completed: 5e8 }, { status: 'pulling b', digest: 'b', total: 1e9, completed: 0 }, { status: 'pulling b', digest: 'b', total: 1e9, completed: 5e9 }], hold: true }
    const p = new OllamaPull(d)
    await p.start('x')
    for (let i = 0; i < 200 && p.state().done !== 1.5e9; i++) await Bun.sleep(10)
    expect(p.state()).toMatchObject({ done: 1.5e9, total: 2e9 })
    p.cancel()
  })

  test('the default does not go backwards when its next part is named', async () => {
    o.pull = { lines: [{ status: 'pulling a', digest: 'a', total: 7e8, completed: 7e8 }, { status: 'pulling b', digest: 'b', total: 2e9, completed: 1 }], hold: true }
    const p = new OllamaPull(d)
    await p.start('qwen3.5:2b')
    const shares: number[] = []
    for (let i = 0; i < 200 && p.state().done !== 7e8 + 1; i++) {
      const v = p.state()
      if (v.total) shares.push(v.done! / v.total)
      await Bun.sleep(1)
    }
    expect(p.state()).toMatchObject({ done: 7e8 + 1, total: 2.7e9 })
    expect(Math.max(0, ...shares)).toBeLessThan(0.3)
    p.cancel()
  })

  test('a second large part that does not fit stops it', async () => {
    o.pull = { lines: [{ status: 'pulling a', digest: 'a', total: 1e8, completed: 0 }, { status: 'pulling b', digest: 'b', total: 9e9, completed: 0 }], hold: true }
    const p = new OllamaPull({ ...d, freeDisk: async () => 5e9 })
    await p.start('x')
    for (let i = 0; i < 200 && p.state().state === 'running'; i++) await Bun.sleep(5)
    expect(p.state()).toMatchObject({ state: 'failed', detail: expect.stringContaining('Not enough room') })
  })

  test('what goes wrong is said in our words', async () => {
    for (const [pull, say] of [
      [{ lines: [{ error: 'pull model manifest: file does not exist' }] }, 'no model with that name'],
      [{ lines: [{ error: 'dial tcp: lookup registry.ollama.ai: no such host <script>' }] }, 'could not reach its servers'],
      [{ lines: [{ error: 'write /x: no space left on device' }] }, 'disk is full'],
      [{ lines: [{ error: 'something <b>odd</b>' }] }, 'could not get the model'],
      [{ status: 500 }, 'no model with that name'],
      [{ lines: [{ status: 'pulling manifest' }], then: 'nothing' }, 'stopped before it was finished'],
      [{ lines: [{ status: 'success' }], then: 'nothing' }, 'does not list the model'],
    ] as [FakeOllama['pull'], string][]) {
      o.pull = pull
      const p = new OllamaPull(d)
      await p.start('x')
      const v = await until(p, 'failed')
      expect(v.detail).toContain(say)
      expect(v.detail).not.toContain('<')
    }
  })

  test('silence ends it', async () => {
    o.pull = { lines: [{ status: 'pulling manifest' }], hold: true }
    const p = new OllamaPull({ ...d, quietMs: 100 })
    await p.start('x')
    expect((await until(p, 'failed')).detail).toContain('said nothing')
  })

  test('the disk: before, where the size is known; and as soon as it is said', async () => {
    const p = new OllamaPull({ ...d, freeDisk: async () => 4e9 })
    await p.start('qwen3.5:2b')
    expect(p.state()).toMatchObject({ state: 'failed' })
    expect(p.state().detail).toBe('Not enough room: it needs 2.7 GB and 2.0 GB to spare, and 4.0 GB are free.')
    expect(o.calls.some(c => c.startsWith('pull'))).toBe(false)
    o.pull = { lines: FakeOllama.good(0.1), hold: true }
    await p.start('other')
    expect((await until(p, 'failed')).detail).toContain('Not enough room')
    for (let i = 0; i < 200 && !o.aborted; i++) await Bun.sleep(10)
    expect(o.aborted).toBe(1)
    const unknown = new OllamaPull({ ...d, freeDisk: async () => null })
    o.pull = {}
    await unknown.start('qwen3.5:2b')
    await until(unknown, 'done')
  })

  test('nothing is pulled that is there, or that is no name, or without Ollama', async () => {
    o.models = [{ name: 'qwen3.5:2b' }]
    const p = new OllamaPull(d)
    await p.start('qwen3.5:2b')
    expect(p.state()).toMatchObject({ state: 'done', detail: 'It was already there.' })
    expect(await p.start('http://evil/x')).toMatchObject({ status: 400 })
    expect(o.calls.some(c => c.startsWith('pull'))).toBe(false)
    o.stop()
    await p.start('other')
    expect(p.state()).toMatchObject({ state: 'failed' })
  })

  test('only this machine\'s Ollama is asked', async () => {
    const asked: string[] = []
    const p = new OllamaPull({ ...d, url: undefined, models: async () => ({ ok: true, url: '', models: [] }), fetch: async u => { asked.push(u); throw new Error('no') } })
    await p.start('evil.example/a/b')
    await until(p, 'failed')
    expect(asked).toEqual(['http://127.0.0.1:11434/api/pull'])
  })
})

describe('a copy with room for Claude Code', () => {
  test('made from the one that was pulled, which stays as it was', async () => {
    o.models = [{ name: 'qwen3.5:2b' }]
    expect(await prepareModel('qwen3.5:2b', d)).toMatchObject({ model: 'qwen3.5-2b-32k', context: 32768 })
    expect(o.models).toEqual([{ name: 'qwen3.5:2b' }, { name: 'qwen3.5-2b-32k:latest', size: undefined, numCtx: 32768, parent: 'qwen3.5:2b', weights: 'qwen3.5:2b' }])
    expect(o.calls.some(c => /^(generate|chat|embed|copy|delete|push)/.test(c))).toBe(false)
  })

  test('asked again: the same copy, nothing new', async () => {
    o.models = [{ name: 'qwen3.5:2b' }]
    await prepareModel('qwen3.5:2b', d)
    expect((await prepareModel('qwen3.5:2b', d)).did).toContain('already there')
    o.models[1]!.parent = '' // an Ollama that does not say: the weights do
    expect((await prepareModel('qwen3.5:2b', d)).did).toContain('already there')
    expect(o.models.length).toBe(2)
  })

  test('a name that is taken is left alone', async () => {
    const mine = { name: 'qwen3.5-2b-32k:latest', numCtx: 8192, parent: 'qwen3.5:2b' }
    const other = { name: 'qwen3.5-2b-32k-2:latest', numCtx: 32768, parent: 'llama3' }
    o.models = [{ name: 'qwen3.5:2b' }, { ...mine }, { ...other }]
    expect((await prepareModel('qwen3.5:2b', d)).model).toBe('qwen3.5-2b-32k-3')
    expect(o.models).toContainEqual(mine)
    expect(o.models).toContainEqual(other)
  })

  test('one that Ollama knows but does not list, or will not talk about, is taken too', async () => {
    o.models = [{ name: 'a' }]
    for (const status of [200, 500]) {
      const made: string[] = []
      const f = async (u: string, init?: RequestInit) => {
        const b = init?.body ? JSON.parse(String(init.body)) : {}
        if (u.endsWith('/api/show') && b.model === 'a-32k') return Response.json({}, { status })
        if (u.endsWith('/api/create')) made.push(b.model)
        return fetch(u, init)
      }
      expect((await prepareModel('a', { ...d, fetch: f })).model).toBe('a-32k-2')
      expect(made).toEqual(status === 200 ? ['a-32k-2'] : [])
    }
  })

  test('one that cannot be told apart from someone\'s model is not taken for ours', async () => {
    o.models = [{ name: 'a' }, { name: 'a-32k:latest', numCtx: 32768 }]
    const f = async (u: string, init?: RequestInit) => {
      const r = await fetch(u, init)
      return u.endsWith('/api/show') && r.ok ? Response.json({ ...(await r.json() as object), modelfile: undefined }) : r
    }
    expect((await prepareModel('a', { ...d, fetch: f })).model).toBe('a-32k-2')
  })

  test('one with room is used as it is', async () => {
    o.models = [{ name: 'big', numCtx: 65536 }]
    expect(await prepareModel('big', d)).toMatchObject({ model: 'big', context: 65536 })
    expect(o.calls.some(c => c.startsWith('create'))).toBe(false)
  })

  test('refused, with nothing made', async () => {
    o.models = [{ name: 'small', maxContext: 8192 }, { name: 'dumb', tools: false }]
    await expect(prepareModel('small', d)).rejects.toThrow('takes at most 8192')
    await expect(prepareModel('dumb', d)).rejects.toThrow('cannot use tools')
    await expect(prepareModel('none', d)).rejects.toThrow('no model none')
    await expect(prepareModel('a b', d)).rejects.toThrow('not a model name')
    expect(o.calls.some(c => c.startsWith('create'))).toBe(false)
  })

  test('one at a time', async () => {
    o.models = [{ name: 'a' }, { name: 'b' }]
    const both = await Promise.allSettled([prepareModel('a', d), prepareModel('b', d)])
    expect(both.map(r => r.status)).toEqual(['fulfilled', 'rejected'])
  })

  test('the same one, asked for by two pages: one copy, the same answer', async () => {
    o.models = [{ name: 'a' }]
    const [one, two] = await Promise.all([prepareModel('a', d), prepareModel('a:latest', d)])
    expect(one).toMatchObject({ model: 'a-32k', made: true })
    expect(two).toEqual(one)
    expect(o.calls.filter(c => c.startsWith('create'))).toEqual(['create a-32k'])
    expect(await prepareModel('a', d)).toMatchObject({ model: 'a-32k', made: false })
    await expect(prepareModel('gone', d)).rejects.toThrow('no model')
    await expect(prepareModel('gone', d)).rejects.toThrow('no model') // a failure is not kept
  })

  test('not one that runs on Ollama\'s servers, by what is listed or by name', async () => {
    o.models = [{ name: 'far:8b', cloud: true, numCtx: 65536 }]
    await expect(prepareModel('far:8b', d)).rejects.toThrow('far:8b runs on Ollama\'s servers, not on this machine')
    for (const name of ['new:cloud', 'new:120b-cloud', 'org/new:1T-Cloud']) {
      await expect(prepareModel(name, d)).rejects.toThrow('servers')
      expect(await new OllamaPull(d).start(name)).toEqual({ refused: expect.stringContaining('servers'), status: 400 })
    }
    const p = new OllamaPull(d)
    await p.start('far:8b')
    expect(p.state()).toMatchObject({ state: 'failed', detail: expect.stringContaining('servers') })
    for (const name of ['cloud', 'my-cloud:4b', 'org/cloud:7b', 'a:cloudy']) await expect(prepareModel(name, d)).rejects.toThrow('no model')
    expect(o.calls.some(c => /^(pull|create)/.test(c))).toBe(false)
  })

  test('what Ollama shows decides, not what it answers', async () => {
    o.models = [{ name: 'a' }]
    const f = async (u: string, init?: RequestInit) => (u.endsWith('/api/create') ? Response.json({ status: 'success' }) : fetch(u, init))
    await expect(prepareModel('a', { ...d, fetch: f })).rejects.toThrow('does not show a context')
  })

  test('its name', () => {
    expect(copyName('qwen3.5:2b')).toBe('qwen3.5-2b-32k')
    expect(copyName('llama3:latest')).toBe('llama3-32k')
    expect(copyName('hf.co/org/Repo:Q4_K')).toBe('Repo-Q4_K-32k')
    expect(modelNameError(copyName('hf.co/org/Repo:Q4_K'))).toBeNull()
  })
})

test('memory: said when it is short, or shared', async () => {
  expect(await memoryNotes(0, d)).toEqual([])
  expect((await memoryNotes(2, { ...d, freeMemory: async () => 20 })).join()).toMatch(/Only 20%.*2 other agents run/s)
  expect((await memoryNotes(1, { ...d, freeMemory: async () => null })).join()).toContain('1 other agent runs on this machine and needs memory')
})
