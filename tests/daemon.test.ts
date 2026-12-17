// Integration test for the all-in-one daemon: one server hosting the web
// dashboard, the JSON API, /healthz, and the MCP endpoint. Bound to loopback on
// an OS-assigned port; hasSession is stubbed so no tmux is needed.

import { expect } from 'bun:test'
import { needs } from './helpers/capabilities.ts'
import { mkdir, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { startDaemon, type DaemonServer } from '../src/commands/daemon.ts'
import { daemonRunning } from '../src/commands/daemon-service.ts'
import { mkdtemp } from './tmp'
// Skipped, with the reason, where this computer cannot do it (a job's sandbox): tests/helpers/capabilities.ts.
const { test, describe, afterEach, beforeEach } = needs('listen')

let base: string
let server: DaemonServer

beforeEach(async () => {
  base = await mkdtemp(join(tmpdir(), 'syai-daemon-'))
  const bot = join(base, 'bots', 'weatherbot', 'schedules')
  await mkdir(bot, { recursive: true })
  await writeFile(join(base, 'bots', 'weatherbot', 'CLAUDE.md'), '# weatherbot\n')
  await writeFile(join(bot, 'morning.md'), '---\ncron: "0 7 * * *"\n---\nforecast')
  server = await startDaemon({
    port: 0,
    hostname: '127.0.0.1',
    botsDir: join(base, 'bots'),
    hasSession: async () => false,
    version: 'test-1.2.3',
  })
})
afterEach(async () => {
  server.stop()
  await rm(base, { recursive: true, force: true })
})

const mcp = (port: number, body: object) =>
  fetch(`http://127.0.0.1:${port}/mcp`, {
    method: 'POST',
    headers: { 'content-type': 'application/json', accept: 'application/json, text/event-stream' },
    body: JSON.stringify(body),
  }).then(r => r.json() as Promise<any>)

describe('all-in-one daemon', () => {
  test('/healthz identifies the service', async () => {
    const j = await fetch(`http://127.0.0.1:${server.port}/healthz`).then(r => r.json())
    expect(j).toMatchObject({ ok: true, service: 'seeyourai', version: 'test-1.2.3' })
  })

  test('HTML pages refuse to be framed by another origin; JSON is untouched', async () => {
    for (const path of ['/', '/login']) {
      const r = await fetch(`http://127.0.0.1:${server.port}${path}`, { redirect: 'manual' })
      if (!(r.headers.get('content-type') ?? '').startsWith('text/html')) continue
      expect(r.headers.get('x-frame-options')).toMatch(/^(DENY|SAMEORIGIN)$/)
      expect(r.headers.get('content-security-policy')).toMatch(/frame-ancestors '(self|none)'/)
    }
    const home = await fetch(`http://127.0.0.1:${server.port}/`)
    expect(home.headers.get('content-type')).toContain('text/html')
    expect(home.headers.get('x-frame-options')).toBe('SAMEORIGIN')
    expect(home.headers.get('content-security-policy')).toContain("frame-ancestors 'self'")
    const api = await fetch(`http://127.0.0.1:${server.port}/api/schedules`)
    expect(api.headers.get('x-frame-options')).toBeNull()
  })

  test('serves the React dashboard (See Your AI) at /', async () => {
    const html = await fetch(`http://127.0.0.1:${server.port}/`).then(r => r.text())
    expect(html).toContain('<title>See Your AI')
    expect(html).toContain('id="root"')
  })

  test('serves the JSON API at /api/schedules', async () => {
    const data = (await fetch(`http://127.0.0.1:${server.port}/api/schedules`).then(r => r.json())) as { bot: string }[]
    expect(data.map((b: any) => b.bot)).toContain('weatherbot')
  })

  test('daemonRunning() detects it', async () => {
    expect(await daemonRunning(server.port)).toBe(true)
  })

  test('MCP: initialize + tools/list', async () => {
    const init = await mcp(server.port, {
      jsonrpc: '2.0', id: 1, method: 'initialize',
      params: { protocolVersion: '2025-06-18', capabilities: {}, clientInfo: { name: 't', version: '0' } },
    })
    expect(init.result.serverInfo.name).toBe('seeyourai')

    const list = await mcp(server.port, { jsonrpc: '2.0', id: 2, method: 'tools/list', params: {} })
    expect(list.result.tools.map((t: any) => t.name).sort()).toEqual(['board_usage', 'list_bots', 'list_schedules', 'plan_limits'])
  })

  test('MCP: tools/call list_bots returns the fleet', async () => {
    const res = await mcp(server.port, {
      jsonrpc: '2.0', id: 3, method: 'tools/call', params: { name: 'list_bots', arguments: {} },
    })
    const bots = JSON.parse(res.result.content[0].text)
    expect(bots.map((b: any) => b.bot)).toContain('weatherbot')
    expect(bots[0]).toHaveProperty('running')
  })
})
