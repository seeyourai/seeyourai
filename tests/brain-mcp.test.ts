// The brain's MCP server (src/brain-api/mcp-server.ts), which Codex starts outside its sandbox: the rights are the socket's and
// the commands', no more. The reads go to the real socket handler, without a listener. Names are invented.

import { beforeEach, describe, expect, test } from 'bun:test'
import { mkdirSync, readdirSync, readFileSync, realpathSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { brainSocketHandler, createBrainMcpServer } from '../src/brain-api/index.ts'
import { mkdtempSync } from './tmp'

const ID = (n: string) => `agent_${n.repeat(32)}`
let home = '', dir = ''
const note = (at: string, name: string, extra = '') => writeFileSync(join(at, 'memory', `${name}.md`), `---\nname: ${name}\ndescription: about ${name}\n${extra}---\nthe text of ${name}\n`)

beforeEach(() => {
  const root = realpathSync(mkdtempSync(join(tmpdir(), 'bm-')))
  home = join(root, 'h'); dir = join(root, 'b', 'helperbot')
  const other = join(root, 'b', 'otherbot')
  for (const d of [join(home, 'bots'), join(dir, 'memory'), join(other, 'memory')]) mkdirSync(d, { recursive: true })
  writeFileSync(join(home, 'bots', 'helperbot.env'), `BOT_DIR=${dir}\nBOT_CMD=codex\nBOT_ID=${ID('1')}\n`)
  writeFileSync(join(home, 'bots', 'otherbot.env'), `BOT_DIR=${other}\nBOT_CMD=claude\nBOT_ID=${ID('2')}\n`)
  writeFileSync(join(dir, 'AGENTS.md'), '# helperbot\n\n## Taught\n- Say it short.\n')
  note(dir, 'deploy-steps'); note(dir, 'family-plans', 'private: true\n'); note(other, 'secret-sauce')
})
const linked = () => writeFileSync(join(home, 'brain-links.json'), JSON.stringify({ folders: [{ agent: 'helperbot', agentId: ID('1'), agentDir: dir, tool: 'codex', dir: join(home, 'p'), changed: [], at: 1 }] }))

function client(env: Record<string, string>, agent?: string) {
  const handle = brainSocketHandler(home)
  const server = createBrainMcpServer({
    home, env, ...(agent ? { agent } : {}), ensure: async () => { throw new Error('ensure must not be called') },
    post: async (_p, body) => { const r = await handle(new Request('http://localhost/brain', { method: 'POST', headers: { host: 'localhost' }, body })); return { status: r.status, text: await r.text() } },
  })
  let got: any
  void server.connect({ on: () => {} }, { write: s => { got = JSON.parse(s); return true }, once: () => {} })
  const ask = async (method: string, params: object = {}) => { await server.receive(JSON.stringify({ jsonrpc: '2.0', id: 1, method, params })); return got }
  const call = async (name: string, args: object = {}) => { const r = await ask('tools/call', { name, arguments: args }); return { bad: !!r.error || !!r.result?.isError, text: String(r.error?.message ?? r.result.content[0].text) } }
  return { ask, call, tools: async () => (await ask('tools/list')).result.tools as { name: string; annotations: object }[] }
}

describe('an agent in its own session', () => {
  const me = { BOT_NAME: 'helperbot' }
  test('all six tools; the reads say they only read, and no tool says it could do harm', async () => {
    const tools = await client(me).tools()
    expect(tools.map(t => t.name)).toEqual(['find', 'read', 'remember', 'learn', 'list_agents', 'get_agent'])
    for (const t of tools) expect(t.annotations).toEqual({ readOnlyHint: !['remember', 'learn'].includes(t.name), destructiveHint: false, openWorldHint: false })
  })
  test('reads its own brain with no link, private notes hidden; another agent\'s is refused', async () => {
    const c = client(me)
    const found = await c.call('find', { kind: 'note' })
    expect(found.text).toContain('deploy-steps')
    expect(found.text).not.toContain('family-plans')
    expect((await c.call('read', { kind: 'note', id: 'deploy-steps' })).text).toContain('the text of deploy-steps')
    expect(await c.call('read', { kind: 'note', id: 'family-plans' })).toMatchObject({ bad: true, text: expect.stringContaining('no note with that id') })
    expect((await c.call('get_agent')).text).toContain('Say it short.')
    expect(await c.call('find', { kind: 'note', agent: 'otherbot' })).toMatchObject({ bad: true, text: expect.stringContaining('refused') })
  })
  test('remember and learn propose: the brain itself does not change', async () => {
    const c = client(me)
    const before = readFileSync(join(dir, 'AGENTS.md'), 'utf8')
    expect((await c.call('remember', { name: 'port-change', text: 'The port is 4321.', why: 'asked' })).text).toContain('held')
    expect((await c.call('learn', { rule: 'Always say the port.', why: 'asked' })).text).toContain('proposed')
    expect(readFileSync(join(dir, 'AGENTS.md'), 'utf8')).toBe(before)
    expect(readdirSync(join(dir, 'memory')).sort()).toEqual(['deploy-steps.md', 'family-plans.md'])
  })
  test('a job, a clone and a locked-down agent are refused every tool', async () => {
    for (const claim of ['SEEYOURAI_JOB', 'SEEYOURAI_INSTANCE', 'BOT_RESTRICTED']) {
      const c = client({ ...me, [claim]: '1' })
      for (const [name, args] of [['find', { kind: 'note' }], ['read', { kind: 'note', id: 'deploy-steps' }], ['list_agents', {}], ['get_agent', {}], ['remember', { name: 'x-y', text: 'x', why: 'x' }], ['learn', { rule: 'Always x.', why: 'x' }]] as const) {
        expect(await c.call(name, args), `${claim} ${name}`).toMatchObject({ bad: true, text: expect.stringContaining('refused') })
      }
    }
  })
})

describe('a linked folder', () => {
  test('reads and suggests for the linked agent only while it is linked; learn is not offered', async () => {
    const c = client({}, 'helperbot')
    expect((await c.call('find', { kind: 'note' })).text).toContain('not linked')
    linked()
    expect((await c.tools()).map(t => t.name)).toEqual(['find', 'read', 'remember', 'list_agents', 'get_agent'])
    expect((await c.call('find', { kind: 'note' })).text).toContain('deploy-steps')
    expect((await c.call('get_agent')).bad).toBe(false)
    expect((await c.call('remember', { name: 'port-change', text: 'The port is 4321.', why: 'asked' })).text).toContain('held')
    expect(await c.call('learn', { rule: 'Always x.', why: 'x' })).toMatchObject({ bad: true, text: expect.stringContaining('unknown tool') })
    expect((await c.call('find', { kind: 'note', agent: 'otherbot' })).bad).toBe(true)
  })
})

test('the command itself: `internal brain-mcp` speaks MCP on stdio and ends with its input', async () => {
  const p = Bun.spawn([process.execPath, 'src/cli.ts', 'internal', 'brain-mcp', '--agent', 'helperbot'], { cwd: join(import.meta.dir, '..'), env: { ...process.env, SEEYOURAI_HOME: home }, stdin: 'pipe', stdout: 'pipe', stderr: 'pipe' })
  p.stdin.write(`${JSON.stringify({ jsonrpc: '2.0', id: 1, method: 'initialize', params: { protocolVersion: '2025-06-18' } })}\n${JSON.stringify({ jsonrpc: '2.0', id: 2, method: 'tools/list' })}\n`)
  await p.stdin.end()
  const out = (await new Response(p.stdout).text()).trim().split('\n').map(l => JSON.parse(l))
  expect(await p.exited).toBe(0)
  expect(out[0].result.serverInfo.name).toBe('seeyourai-brain')
  expect(out[0].result.instructions).toContain("helperbot's brain")
  expect(out[1].result.tools).toHaveLength(5)
})
