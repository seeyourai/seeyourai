// The channel servers speak MCP with channels/stdio-mcp.ts instead of the MCP SDK's Server
// (about 8 MB less in each of a bot's two or three channel processes). These check it
// answers as the SDK's Server did, and that the SDK's own client works with a real
// channel server through it.
import { afterEach, describe, expect, test } from 'bun:test'
import { readFileSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { Client } from '@modelcontextprotocol/sdk/client/index.js'
import { StdioClientTransport } from '@modelcontextprotocol/sdk/client/stdio.js'
import { StdioMcpServer, SUPPORTED_PROTOCOL_VERSIONS } from '../channels/stdio-mcp.ts'
import { mkdtempSync } from './tmp'

/** A server on fake stdio: `feed` writes to its stdin, `sent` is what it wrote back, and
 *  `written(n)` resolves once it has written n messages (no waiting on a clock). */
function fake(opts: { instructions?: string } = {}) {
  const server = new StdioMcpServer({ name: 'demo', version: '1.0.0' }, { capabilities: { tools: {}, experimental: { 'claude/channel': {} } }, ...opts })
  let onData: (chunk: Buffer | string) => void = () => {}
  const sent: any[] = []
  const waiters: (() => void)[] = []
  void server.connect(
    { on: (_event, fn) => (onData = fn) },
    { write: s => (sent.push(JSON.parse(s)), waiters.splice(0).forEach(w => w()), true), once: () => {} },
  )
  const feed = (chunk: Buffer | string) => onData(chunk)
  const written = async (n: number) => {
    while (sent.length < n) await new Promise<void>(r => waiters.push(r))
  }
  return { server, sent, feed, written }
}

describe('StdioMcpServer', () => {
  test('initialize: echoes a supported protocol version, with capabilities, server info and instructions', async () => {
    const { server, sent } = fake({ instructions: 'be nice' })
    await server.receive(JSON.stringify({ jsonrpc: '2.0', id: 1, method: 'initialize', params: { protocolVersion: '2024-11-05', capabilities: {}, clientInfo: { name: 't', version: '0' } } }))
    expect(sent).toEqual([{
      jsonrpc: '2.0', id: 1,
      result: { protocolVersion: '2024-11-05', capabilities: { tools: {}, experimental: { 'claude/channel': {} } }, serverInfo: { name: 'demo', version: '1.0.0' }, instructions: 'be nice' },
    }])
  })

  test('initialize: an unknown protocol version gets the newest supported one', async () => {
    const { server, sent } = fake()
    await server.receive('{"jsonrpc":"2.0","id":"a","method":"initialize","params":{"protocolVersion":"2099-01-01"}}')
    expect(sent[0].result.protocolVersion).toBe(SUPPORTED_PROTOCOL_VERSIONS[0])
    expect('instructions' in sent[0].result).toBe(false)
  })

  test('notifications/initialized calls oninitialized and gets no answer', async () => {
    const { server, sent } = fake()
    let called = 0
    server.oninitialized = () => called++
    await server.receive('{"jsonrpc":"2.0","method":"notifications/initialized"}')
    expect([called, sent.length]).toEqual([1, 0])
  })

  test('onNotification: a notification from the client reaches its handler, gets no answer, and a throwing handler is only logged', async () => {
    const { server, sent } = fake()
    const got: unknown[] = []
    server.onNotification('notifications/claude/channel/permission_request', params => void got.push(params))
    server.onNotification('notifications/other', () => { throw new Error('boom') })
    await server.receive('{"jsonrpc":"2.0","method":"notifications/claude/channel/permission_request","params":{"request_id":"abcde","tool_name":"Bash"}}')
    await server.receive('{"jsonrpc":"2.0","method":"notifications/other"}')
    await server.receive('{"jsonrpc":"2.0","method":"notifications/unhandled"}')
    expect([got, sent]).toEqual([[{ request_id: 'abcde', tool_name: 'Bash' }], []])
  })

  test('tools/list and tools/call go to their handlers; ping is answered', async () => {
    const { server, sent, feed, written } = fake()
    server.onRequest('tools/list', async () => ({ tools: [{ name: 'reply', inputSchema: { type: 'object' } }] }))
    server.onRequest('tools/call', async req => ({ content: [{ type: 'text', text: `${req.params.name}:${req.params.arguments?.x}` }] }))
    feed('{"jsonrpc":"2.0","id":1,"method":"tools/list","params":{}}\n{"jsonrpc":"2.0","id":2,"method":"tools/call","params":{"name":"reply","arguments":{"x":7}}}\n{"jsonrpc":"2.0","id":3,"method":"ping"}\n')
    await written(3)
    expect(sent.sort((a, b) => a.id - b.id)).toEqual([
      { jsonrpc: '2.0', id: 1, result: { tools: [{ name: 'reply', inputSchema: { type: 'object' } }] } },
      { jsonrpc: '2.0', id: 2, result: { content: [{ type: 'text', text: 'reply:7' }] } },
      { jsonrpc: '2.0', id: 3, result: {} },
    ])
  })

  test('an unknown method is -32601; a handler that throws is an error with its message', async () => {
    const { server, sent, feed, written } = fake()
    server.onRequest('tools/call', async () => { throw new Error('unknown tool: nope') })
    feed('{"jsonrpc":"2.0","id":1,"method":"resources/list"}\n{"jsonrpc":"2.0","id":2,"method":"tools/call","params":{"name":"nope"}}\n')
    await written(2)
    expect(sent.sort((a, b) => a.id - b.id)).toEqual([
      { jsonrpc: '2.0', id: 1, error: { code: -32601, message: 'Method not found' } },
      { jsonrpc: '2.0', id: 2, error: { code: -32603, message: 'unknown tool: nope' } },
    ])
  })

  test('a message split across chunks, even inside a character, is read whole; junk lines are skipped', async () => {
    const { server, sent, feed, written } = fake()
    server.onRequest('tools/call', async req => ({ content: [{ type: 'text', text: String(req.params.arguments?.t) }] }))
    const bytes = Buffer.from('not json\n{"jsonrpc":"2.0","id":9,"method":"tools/call","params":{"name":"x","arguments":{"t":"héllo 👋"}}}\r\n')
    const cut = bytes.indexOf(Buffer.from('👋')) + 2 // inside the emoji
    feed(bytes.subarray(0, cut))
    feed(bytes.subarray(cut))
    await written(1)
    expect(sent).toEqual([{ jsonrpc: '2.0', id: 9, result: { content: [{ type: 'text', text: 'héllo 👋' }] } }])
  })

  test('notification() writes a JSON-RPC notification; before connect it rejects', async () => {
    const { server, sent } = fake()
    await server.notification({ method: 'notifications/claude/channel', params: { content: 'hi', meta: { id: '1' } } })
    expect(sent).toEqual([{ jsonrpc: '2.0', method: 'notifications/claude/channel', params: { content: 'hi', meta: { id: '1' } } }])
    const unconnected = new StdioMcpServer({ name: 'x', version: '0' }, { capabilities: {} })
    expect(unconnected.notification({ method: 'm' })).rejects.toThrow('Not connected')
  })
})

describe("the MCP SDK's client against a real channel server", () => {
  let home = ''
  let client: Client | undefined
  afterEach(async () => {
    await client?.close().catch(() => {})
    client = undefined
    if (home) rmSync(home, { recursive: true, force: true })
  })

  test('web: only the agent\'s own reply is marked as its own; a clone\'s is not', async () => {
    for (const [extra, mark] of [[{}, true], [{ SEEYOURAI_INSTANCE: 'i-0a1b2c3d' }, undefined]] as const) {
      home = mkdtempSync(join(tmpdir(), 'syai-stdio-mcp-'))
      client = new Client({ name: 'test', version: '0' })
      await client.connect(new StdioClientTransport({
        command: 'bun', args: [join(import.meta.dir, '..', 'channels', 'web', 'server.ts')], stderr: 'ignore',
        env: { PATH: process.env.PATH!, HOME: home, SEEYOURAI_HOME: home, BOT_NAME: 'pip', SEEYOURAI_AGENT_SESSION: 'pip', CHANNEL_READY_SETTLE_MS: '1', ...extra },
      }))
      const r = await client.callTool({ name: 'reply', arguments: { text: 'hello', thread: 'i-0a1b2c3d' } })
      expect((r.content as { text: string }[])[0]!.text).toStartWith('sent')
      const line = JSON.parse(readFileSync(join(home, 'channels', 'pip', 'web', 'threads', 'i-0a1b2c3d.jsonl'), 'utf8').trim())
      expect([line.text, line.agent_reply]).toEqual(['hello', mark])
      await client.close()
      rmSync(home, { recursive: true, force: true })
    }
  })

  test('web: connects, lists reply and react, and a reply lands in the thread', async () => {
    home = mkdtempSync(join(tmpdir(), 'syai-stdio-mcp-'))
    const transport = new StdioClientTransport({
      command: 'bun',
      args: [join(import.meta.dir, '..', 'channels', 'web', 'server.ts')],
      env: { PATH: process.env.PATH!, HOME: home, SEEYOURAI_HOME: home, BOT_NAME: 'pip', SEEYOURAI_AGENT_SESSION: 'pip', CHANNEL_READY_SETTLE_MS: '1' },
      stderr: 'ignore',
    })
    client = new Client({ name: 'test', version: '0' })
    await client.connect(transport)
    expect(client.getServerVersion()).toEqual({ name: 'web', version: '0.2.0' })
    expect(client.getServerCapabilities()?.experimental).toEqual({ 'claude/channel': {} })
    expect(client.getInstructions()).toContain('You are the agent "pip"')
    expect((await client.listTools()).tools.map(t => t.name)).toEqual(['reply', 'react', 'ask', 'canvas', 'who_sent'])
    const r = await client.callTool({ name: 'reply', arguments: { text: 'hello', thread: 'main' } })
    expect((r.content as { text: string }[])[0]!.text).toStartWith('sent (thread main, id ')
    const line = JSON.parse(readFileSync(join(home, 'channels', 'pip', 'web', 'threads', 'main.jsonl'), 'utf8').trim())
    expect([line.direction, line.text]).toEqual(['out', 'hello'])
    await expect(client.callTool({ name: 'nope', arguments: {} })).rejects.toThrow('unknown tool: nope')
  })
})
