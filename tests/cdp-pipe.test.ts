import { expect } from 'bun:test'
import { mkdtempSync } from './tmp.ts'
import { needs } from './helpers/capabilities.ts'
import { spawn } from 'node:child_process'
import { rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { CDP_MESSAGE_TOO_LARGE, createCdpPipe, launchOnPipe } from '../src/lib/browser/cdp-pipe.ts'
import { openCdpGate } from '../src/lib/browser/cdp-gate.ts'
import { OWNER_USING_BROWSER } from '../src/lib/browser/controls.ts'
// Skipped, with the reason, where this computer cannot do it (a job's sandbox): tests/helpers/capabilities.ts.
const { test, describe, afterEach } = needs('listen')

const stops: Array<() => void> = []

afterEach(() => {
  while (stops.length) stops.pop()?.()
})

function openSocket(url: string): Promise<WebSocket> {
  const ws = new WebSocket(url)
  return new Promise((resolve, reject) => {
    ws.addEventListener('open', () => resolve(ws), { once: true })
    ws.addEventListener('error', () => reject(new Error('socket failed')), { once: true })
  })
}

function collect(ws: WebSocket): unknown[] {
  const got: unknown[] = []
  ws.addEventListener('message', ev => {
    try { got.push(JSON.parse(String(ev.data))) } catch { got.push(String(ev.data)) }
  })
  return got
}

type ChromeMsg = Record<string, unknown>

function parsed(writes: string[]): ChromeMsg[] {
  return writes.map(w => JSON.parse(w.replace(/\0$/, '')) as ChromeMsg)
}

function pipePair(maxMessageBytes?: number) {
  const writes: string[] = []
  const waiters: Array<() => void> = []
  const pipe = createCdpPipe({
    writeToChrome: payload => {
      writes.push(payload)
      for (const wake of [...waiters]) wake()
    },
    ...(maxMessageBytes ? { maxMessageBytes } : {}),
  })
  const listening = pipe.listen()
  stops.push(listening.stop)

  const untilWrite = (pred: (msg: ChromeMsg) => boolean): Promise<ChromeMsg> => {
    const hit = () => parsed(writes).find(pred)
    const existing = hit()
    if (existing) return Promise.resolve(existing)
    return new Promise(resolve => {
      const check = () => {
        const found = hit()
        if (!found) return
        const i = waiters.indexOf(check)
        if (i >= 0) waiters.splice(i, 1)
        resolve(found)
      }
      waiters.push(check)
    })
  }

  return { pipe, writes, wsEndpoint: listening.wsEndpoint, untilWrite }
}

function untilMessage(ws: WebSocket, got: unknown[], pred: (msg: ChromeMsg) => boolean): Promise<ChromeMsg> {
  const hit = () => got.find((msg): msg is ChromeMsg => !!msg && typeof msg === 'object' && pred(msg as ChromeMsg))
  const existing = hit()
  if (existing) return Promise.resolve(existing)
  return new Promise(resolve => {
    const onMsg = () => {
      const found = hit()
      if (!found) return
      ws.removeEventListener('message', onMsg)
      resolve(found)
    }
    ws.addEventListener('message', onMsg)
  })
}

describe('cdp pipe', () => {
  test('refuses a socket on any path but the unguessable one', async () => {
    const { wsEndpoint } = pipePair()
    const ok = await openSocket(wsEndpoint)
    stops.push(() => ok.close())
    expect(ok.readyState).toBe(WebSocket.OPEN)

    for (const url of [
      wsEndpoint.replace(/\/devtools\/browser\/[^/]+$/, '/devtools/browser'),
      wsEndpoint.replace(/\/devtools\/browser\/[^/]+$/, '/devtools/browser/00000000-0000-4000-8000-000000000000'),
    ]) {
      const refused = new WebSocket(url)
      const result = await new Promise<'open' | 'fail'>(resolve => {
        refused.addEventListener('open', () => resolve('open'), { once: true })
        refused.addEventListener('error', () => resolve('fail'), { once: true })
      })
      refused.close()
      expect(result).toBe('fail')
    }
  })

  test('a gate client does not see a screencast frame from the owner session', async () => {
    const { pipe, wsEndpoint, untilWrite } = pipePair()
    const gate = openCdpGate({ upstream: wsEndpoint, blocked: () => false })
    stops.push(() => gate.close())
    const agent = await openSocket(gate.url)
    const owner = await openSocket(wsEndpoint)
    stops.push(() => agent.close(), () => owner.close())
    const agentMsgs = collect(agent)
    const ownerMsgs = collect(owner)

    agent.send(JSON.stringify({ id: 3, method: 'Browser.getVersion' }))
    const hello = await untilWrite(m => m.method === 'Browser.getVersion')
    pipe.pushFromChrome(JSON.stringify({ id: hello.id, result: { product: 'chrome' } }) + '\0')
    expect(await untilMessage(agent, agentMsgs, m => m.id === 3)).toEqual({ id: 3, result: { product: 'chrome' } })

    owner.send(JSON.stringify({ id: 1, method: 'Target.attachToTarget', params: { targetId: 'page-1', flatten: true } }))
    const attach = await untilWrite(m => m.method === 'Target.attachToTarget')
    const ownerReply = untilMessage(owner, ownerMsgs, m => m.id === 1)
    pipe.pushFromChrome(JSON.stringify({ id: attach.id, result: { sessionId: 'owner-sess' } }) + '\0')
    expect(await ownerReply).toEqual({ id: 1, result: { sessionId: 'owner-sess' } })

    const ownerFrame = untilMessage(owner, ownerMsgs, m => m.method === 'Page.screencastFrame')
    pipe.pushFromChrome(JSON.stringify({
      method: 'Target.targetCreated',
      params: { targetInfo: { targetId: 'page-1', type: 'page', title: 'Orders', url: 'https://example.com/orders' } },
    }) + '\0')
    pipe.pushFromChrome(JSON.stringify({
      method: 'Page.screencastFrame',
      sessionId: 'owner-sess',
      params: { data: 'abc', sessionId: 1 },
    }) + '\0')
    expect(await ownerFrame).toMatchObject({ method: 'Page.screencastFrame', sessionId: 'owner-sess' })

    // A later reply on the gate proves the frame was not sitting on that socket.
    agent.send(JSON.stringify({ id: 8, method: 'Browser.getVersion' }))
    const helloAgain = await untilWrite(m => m.method === 'Browser.getVersion' && m.id !== hello.id)
    pipe.pushFromChrome(JSON.stringify({ id: helloAgain.id, result: { product: 'chrome' } }) + '\0')
    await untilMessage(agent, agentMsgs, m => m.id === 8)
    expect(agentMsgs.some(m => (m as { method?: string }).method === 'Page.screencastFrame')).toBe(false)
    expect(agentMsgs.some(m => (m as { method?: string }).method === 'Target.targetCreated')).toBe(true)

    agent.send(JSON.stringify({ id: 4, method: 'Target.attachToTarget', params: { targetId: 'page-1', flatten: true } }))
    const agentAttach = await untilWrite(m => m.method === 'Target.attachToTarget' && m.id !== attach.id)
    pipe.pushFromChrome(JSON.stringify({ id: agentAttach.id, result: { sessionId: 'agent-sess' } }) + '\0')
    expect(await untilMessage(agent, agentMsgs, m => m.id === 4)).toEqual({ id: 4, result: { sessionId: 'agent-sess' } })

    const agentFrame = untilMessage(agent, agentMsgs, m => m.method === 'Page.screencastFrame')
    pipe.pushFromChrome(JSON.stringify({
      method: 'Page.screencastFrame',
      sessionId: 'agent-sess',
      params: { data: 'def', sessionId: 2 },
    }) + '\0')
    expect(await agentFrame).toMatchObject({ method: 'Page.screencastFrame', sessionId: 'agent-sess' })
    expect(ownerMsgs.some(m => (m as { sessionId?: string }).sessionId === 'agent-sess')).toBe(false)
  })

  test('while the owner has control, the gate drops events and continues a paused fetch', async () => {
    const { pipe, writes, wsEndpoint, untilWrite } = pipePair()
    let blocked = false
    const gate = openCdpGate({ upstream: wsEndpoint, blocked: () => blocked })
    stops.push(() => gate.close())
    const agent = await openSocket(gate.url)
    stops.push(() => agent.close())
    const agentMsgs = collect(agent)

    agent.send(JSON.stringify({ id: 1, method: 'Target.attachToTarget', params: { targetId: 'page-1', flatten: true } }))
    const attach = await untilWrite(m => m.method === 'Target.attachToTarget')
    pipe.pushFromChrome(JSON.stringify({ id: attach.id, result: { sessionId: 'agent-sess' } }) + '\0')
    expect(await untilMessage(agent, agentMsgs, m => m.id === 1)).toEqual({ id: 1, result: { sessionId: 'agent-sess' } })

    blocked = true
    const before = agentMsgs.length
    pipe.pushFromChrome(JSON.stringify({
      method: 'Network.requestWillBeSent',
      sessionId: 'agent-sess',
      params: { request: { url: 'https://example.com/login', postData: 'user=alex&secret=example' } },
    }) + '\0')
    pipe.pushFromChrome(JSON.stringify({
      method: 'Fetch.requestPaused',
      sessionId: 'agent-sess',
      params: { requestId: 'req-1', request: { url: 'https://example.com/login' } },
    }) + '\0')
    const cont = await untilWrite(m => m.method === 'Fetch.continueRequest')
    expect(cont.params).toEqual({ requestId: 'req-1' })
    expect(cont.sessionId).toBe('agent-sess')

    pipe.pushFromChrome(JSON.stringify({ id: cont.id, result: {} }) + '\0')
    agent.send(JSON.stringify({ id: 9, method: 'Input.dispatchMouseEvent', params: { type: 'mousePressed', x: 1, y: 1 } }))
    expect(await untilMessage(agent, agentMsgs, m => m.id === 9)).toEqual({
      id: 9,
      error: { code: -32000, message: OWNER_USING_BROWSER },
    })
    expect(agentMsgs).toHaveLength(before + 1)
    expect(JSON.stringify(agentMsgs)).not.toContain('secret')
    expect(JSON.stringify(agentMsgs)).not.toContain('requestWillBeSent')
    expect(parsed(writes).some(m => m.method === 'Input.dispatchMouseEvent')).toBe(false)
  })

  test('a client cannot reach another client\'s session through Target.sendMessageToTarget', async () => {
    const { pipe, writes, wsEndpoint, untilWrite } = pipePair()
    const owner = await openSocket(wsEndpoint)
    const other = await openSocket(wsEndpoint)
    stops.push(() => owner.close(), () => other.close())
    const otherMsgs = collect(other)
    owner.send(JSON.stringify({ id: 1, method: 'Target.attachToTarget', params: { targetId: 'page-1', flatten: true } }))
    const attach = await untilWrite(m => m.method === 'Target.attachToTarget')
    pipe.pushFromChrome(JSON.stringify({ id: attach.id, result: { sessionId: 'owner-sess' } }) + '\0')

    other.send(JSON.stringify({
      id: 4,
      method: 'Target.sendMessageToTarget',
      params: { sessionId: 'owner-sess', message: JSON.stringify({ id: 1, method: 'Page.stopScreencast' }) },
    }))
    const reply = await untilMessage(other, otherMsgs, m => m.id === 4)
    expect(reply.error).toBeDefined()
    expect(parsed(writes).some(m => m.method === 'Target.sendMessageToTarget')).toBe(false)
  })

  test('closing a client detaches its sessions and turns auto-attach off', async () => {
    const { pipe, writes, wsEndpoint, untilWrite } = pipePair()
    const client = await openSocket(wsEndpoint)
    const msgs = collect(client)
    client.send(JSON.stringify({
      id: 1,
      method: 'Target.setAutoAttach',
      params: { autoAttach: true, waitForDebuggerOnStart: true, flatten: true },
    }))
    const arm = await untilWrite(m => m.method === 'Target.setAutoAttach')
    const armed = untilMessage(client, msgs, m => m.id === 1)
    pipe.pushFromChrome(JSON.stringify({ id: arm.id, result: {} }) + '\0')
    await armed
    const attached = untilMessage(client, msgs, m => m.method === 'Target.attachedToTarget')
    pipe.pushFromChrome(JSON.stringify({
      method: 'Target.attachedToTarget',
      params: {
        sessionId: 'play-sess',
        waitingForDebugger: true,
        targetInfo: { targetId: 'page-1', type: 'page', title: 'Orders', url: 'https://example.com/orders' },
      },
    }) + '\0')
    expect(await attached).toMatchObject({
      method: 'Target.attachedToTarget',
      params: expect.objectContaining({ sessionId: 'play-sess' }),
    })

    const detached = untilWrite(m => m.method === 'Target.detachFromTarget')
    client.close()
    const detach = await detached
    expect(detach.params).toEqual({ sessionId: 'play-sess' })
    expect(parsed(writes)).toContainEqual(expect.objectContaining({
      method: 'Target.setAutoAttach',
      params: { autoAttach: false },
    }))
  })

  test('dropAgents closes the agent connection so Chrome detaches its sessions', async () => {
    const { pipe, wsEndpoint, untilWrite } = pipePair()
    const gate = openCdpGate({ upstream: wsEndpoint, blocked: () => false })
    stops.push(() => gate.close())
    const agent = await openSocket(gate.url)
    const msgs = collect(agent)
    agent.send(JSON.stringify({ id: 1, method: 'Target.attachToTarget', params: { targetId: 'page-1', flatten: true } }))
    const attach = await untilWrite(m => m.method === 'Target.attachToTarget')
    pipe.pushFromChrome(JSON.stringify({ id: attach.id, result: { sessionId: 'agent-sess' } }) + '\0')
    await untilMessage(agent, msgs, m => m.id === 1)

    const closed = new Promise<void>(resolve => agent.addEventListener('close', () => resolve(), { once: true }))
    const detached = untilWrite(m => m.method === 'Target.detachFromTarget')
    gate.dropAgents()
    await closed
    expect((await detached).params).toEqual({ sessionId: 'agent-sess' })
  })

  test('detachFromTarget by targetId alone is refused', async () => {
    const { wsEndpoint, writes } = pipePair()
    const client = await openSocket(wsEndpoint)
    const msgs = collect(client)
    client.send(JSON.stringify({ id: 4, method: 'Target.detachFromTarget', params: { targetId: 'page-1' } }))
    const reply = await untilMessage(client, msgs, m => m.id === 4) as { error?: unknown }
    expect(reply.error).toBeDefined()
    expect(parsed(writes).some(m => m.method === 'Target.detachFromTarget')).toBe(false)
  })

  test('a reply over the size limit closes that client with an error instead of dropping the bytes', async () => {
    const { pipe, wsEndpoint, untilWrite } = pipePair(64)
    const client = await openSocket(wsEndpoint)
    const msgs = collect(client)
    client.send(JSON.stringify({ id: 7, method: 'Page.captureScreenshot', params: { format: 'png' } }))
    const shot = await untilWrite(m => m.method === 'Page.captureScreenshot')
    const huge = JSON.stringify({ id: shot.id, result: { data: 'x'.repeat(200) } })
    const closed = new Promise<void>(resolve => client.addEventListener('close', () => resolve(), { once: true }))
    const failed = untilMessage(client, msgs, m => m.id === 7)
    pipe.pushFromChrome(huge + '\0' + JSON.stringify({ method: 'Target.targetCreated', params: { targetInfo: { targetId: 'later' } } }) + '\0')
    expect(await failed).toEqual({ id: 7, error: { code: -32000, message: CDP_MESSAGE_TOO_LARGE } })
    await closed
    expect(JSON.stringify(msgs)).not.toContain('x'.repeat(20))

    const next = await openSocket(wsEndpoint)
    stops.push(() => next.close())
    const nextMsgs = collect(next)
    next.send(JSON.stringify({ id: 1, method: 'Browser.getVersion' }))
    const hello = await untilWrite(m => m.method === 'Browser.getVersion')
    pipe.pushFromChrome(JSON.stringify({ id: hello.id, result: { product: 'chrome' } }) + '\0')
    expect(await untilMessage(next, nextMsgs, m => m.id === 1)).toEqual({ id: 1, result: { product: 'chrome' } })
  })
})

describe('cdp pipe framing across chunks', () => {
  test('a message split over many tiny chunks is joined once, and several in one chunk are all read', async () => {
    const { pipe, wsEndpoint, untilWrite } = pipePair()
    const client = await openSocket(wsEndpoint)
    stops.push(() => client.close())
    const msgs = collect(client)
    client.send(JSON.stringify({ id: 1, method: 'Browser.getVersion' }))
    const hello = await untilWrite(m => m.method === 'Browser.getVersion')
    const body = Buffer.from(JSON.stringify({ id: hello.id, result: { blob: 'é'.repeat(5_000) } }) + '\0')
    for (let i = 0; i < body.length; i += 7) pipe.pushFromChrome(body.subarray(i, i + 7))
    const got = await untilMessage(client, msgs, m => m.id === 1)
    expect((got.result as { blob: string }).blob).toBe('é'.repeat(5_000))

    pipe.pushFromChrome('{"method":"A.one"}\0{"method":"A.two"}\0{"met')
    pipe.pushFromChrome('hod":"A.three"}\0')
    await untilMessage(client, msgs, m => m.method === 'A.three')
    expect(msgs.filter(m => typeof (m as ChromeMsg).method === 'string').map(m => (m as ChromeMsg).method)).toEqual(['A.one', 'A.two', 'A.three'])
  })

  test('a reply that crosses the limit over several chunks fails that client, and the next message still reads', async () => {
    const { pipe, wsEndpoint, untilWrite } = pipePair(64)
    const client = await openSocket(wsEndpoint)
    const msgs = collect(client)
    client.send(JSON.stringify({ id: 7, method: 'Page.captureScreenshot', params: {} }))
    const shot = await untilWrite(m => m.method === 'Page.captureScreenshot')
    const failed = untilMessage(client, msgs, m => m.id === 7)
    const huge = Buffer.from(JSON.stringify({ id: shot.id, result: { data: 'x'.repeat(300) } }) + '\0')
    for (let i = 0; i < huge.length; i += 16) pipe.pushFromChrome(huge.subarray(i, i + 16))
    expect(await failed).toEqual({ id: 7, error: { code: -32000, message: CDP_MESSAGE_TOO_LARGE } })

    const next = await openSocket(wsEndpoint)
    stops.push(() => next.close())
    const nextMsgs = collect(next)
    next.send(JSON.stringify({ id: 1, method: 'Browser.getVersion' }))
    const hello = await untilWrite(m => m.method === 'Browser.getVersion')
    pipe.pushFromChrome(JSON.stringify({ id: hello.id, result: { ok: 1 } }) + '\0')
    expect(await untilMessage(next, nextMsgs, m => m.id === 1)).toEqual({ id: 1, result: { ok: 1 } })
  })
})

describe('launchOnPipe when the browser dies', () => {
  test('a write that fails after Chrome is gone does not raise an uncaught error', async () => {
    const dir = mkdtempSync(join(tmpdir(), 'seeyourai-pipe-test-'))
    const uncaught: unknown[] = []
    const onUncaught = (err: unknown) => { uncaught.push(err) }
    process.on('uncaughtException', onUncaught)
    try {
      // A stand-in for chrome-headless-shell: answers Browser.getVersion, exits on Test.die.
      const script = join(dir, 'fake-chrome.js')
      writeFileSync(script, [
        "const fs = require('node:fs')",
        "const input = fs.createReadStream('', { fd: 3 })",
        "let buf = ''",
        "input.on('data', c => {",
        "  buf += c",
        "  let i",
        "  while ((i = buf.indexOf('\\0')) >= 0) {",
        "    const m = JSON.parse(buf.slice(0, i))",
        "    buf = buf.slice(i + 1)",
        "    if (m.method === 'Browser.getVersion') fs.writeSync(4, JSON.stringify({ id: m.id, result: { product: 'fake' } }) + '\\0')",
        "    if (m.method === 'Test.die') process.exit(0)",
        "  }",
        "})",
      ].join('\n'))
      const browser = await launchOnPipe({ binary: process.execPath, args: [script], timeoutMs: 20_000 })
      const client = await openSocket(browser.wsEndpoint)
      const filler = 'x'.repeat(100_000)
      client.send(JSON.stringify({ id: 1, method: 'Test.die', params: {} }))
      for (let i = 2; i < 60; i++) client.send(JSON.stringify({ id: i, method: 'Test.fill', params: { filler } }))
      await browser.exited
      for (let i = 0; i < 20; i++) await new Promise(r => setImmediate(r))
      client.close()
      expect(uncaught).toEqual([])
    } finally {
      process.off('uncaughtException', onUncaught)
      rmSync(dir, { recursive: true, force: true })
    }
  })
})

describe('launchOnPipe stream errors', () => {
  test('an EPIPE on either pipe is absorbed, and later writes are dropped quietly', async () => {
    const dir = mkdtempSync(join(tmpdir(), 'seeyourai-pipe-test-'))
    try {
      const script = join(dir, 'fake-chrome.js')
      writeFileSync(script, [
        "const fs = require('node:fs')",
        "const input = fs.createReadStream('', { fd: 3 })",
        "let buf = ''",
        "input.on('data', c => {",
        "  buf += c",
        "  let i",
        "  while ((i = buf.indexOf('\\0')) >= 0) {",
        "    const m = JSON.parse(buf.slice(0, i))",
        "    buf = buf.slice(i + 1)",
        "    if (m.method === 'Browser.getVersion') fs.writeSync(4, JSON.stringify({ id: m.id, result: { product: 'fake' } }) + '\\0')",
        "  }",
        "})",
      ].join('\n'))
      let child: ReturnType<typeof spawn> | undefined
      const browser = await launchOnPipe({
        binary: process.execPath,
        args: [script],
        timeoutMs: 20_000,
        spawnProc: ((...a: Parameters<typeof spawn>) => { child = spawn(...a); return child }) as typeof spawn,
      })
      stops.push(() => browser.kill('SIGKILL'))
      const epipe = () => Object.assign(new Error('write EPIPE'), { code: 'EPIPE' })
      // An 'error' event with no listener throws from emit(), which is the daemon dying.
      expect(() => child!.stdio[3]!.emit('error', epipe())).not.toThrow()
      expect(() => child!.stdio[4]!.emit('error', epipe())).not.toThrow()

      const client = await openSocket(browser.wsEndpoint)
      stops.push(() => client.close())
      client.send(JSON.stringify({ id: 1, method: 'Browser.getVersion' }))
      for (let i = 0; i < 10; i++) await new Promise(r => setImmediate(r))
      browser.kill('SIGKILL')
      await browser.exited
    } finally {
      rmSync(dir, { recursive: true, force: true })
    }
  })
})

describe('cdp gate', () => {
  test('refuses a path that is not the one it handed out', async () => {
    const { wsEndpoint } = pipePair()
    const gate = openCdpGate({ upstream: wsEndpoint, blocked: () => false })
    stops.push(() => gate.close())
    expect(new URL(gate.url).pathname).toMatch(/^\/devtools\/browser\/[0-9a-f-]{36}$/)
    const res = await fetch(gate.url.replace('ws://', 'http://').replace(/\/devtools\/browser\/.*$/, '/devtools/browser'))
    expect(res.status).toBe(404)
  })

  test('a tab held for a debugger is released during a takeover, and the agent reconnects after hand back', async () => {
    const { pipe, writes, wsEndpoint, untilWrite } = pipePair()
    let blocked = false
    const gate = openCdpGate({ upstream: wsEndpoint, blocked: () => blocked })
    stops.push(() => gate.close())
    const agent = await openSocket(gate.url)
    const agentMsgs = collect(agent)
    const closed = new Promise<void>(resolve => agent.addEventListener('close', () => resolve(), { once: true }))

    agent.send(JSON.stringify({ id: 1, method: 'Target.attachToTarget', params: { targetId: 'page-1', flatten: true } }))
    const attach = await untilWrite(m => m.method === 'Target.attachToTarget')
    pipe.pushFromChrome(JSON.stringify({ id: attach.id, result: { sessionId: 'agent-sess' } }) + '\0')
    await untilMessage(agent, agentMsgs, m => m.id === 1)

    blocked = true
    pipe.pushFromChrome(JSON.stringify({
      method: 'Target.attachedToTarget',
      sessionId: 'agent-sess',
      params: { sessionId: 'child-sess', waitingForDebugger: true, targetInfo: { targetId: 'frame-1', type: 'iframe' } },
    }) + '\0')
    const run = await untilWrite(m => m.method === 'Runtime.runIfWaitingForDebugger')
    expect(run.sessionId).toBe('child-sess')
    expect(parsed(writes).filter(m => m.method === 'Runtime.runIfWaitingForDebugger')).toHaveLength(1)
    expect(JSON.stringify(agentMsgs)).not.toContain('child-sess')

    blocked = false
    agent.send(JSON.stringify({ id: 2, method: 'Browser.getVersion' }))
    await closed
    expect(parsed(writes).some(m => m.method === 'Browser.getVersion')).toBe(false)
  })

  test('a reply to a command sent before the takeover is not passed on during it', async () => {
    const { pipe, wsEndpoint, untilWrite } = pipePair()
    let blocked = false
    const gate = openCdpGate({ upstream: wsEndpoint, blocked: () => blocked })
    stops.push(() => gate.close())
    const agent = await openSocket(gate.url)
    stops.push(() => agent.close())
    const agentMsgs = collect(agent)

    agent.send(JSON.stringify({ id: 5, method: 'Runtime.evaluate', params: { expression: 'read()', awaitPromise: true } }))
    const evalCmd = await untilWrite(m => m.method === 'Runtime.evaluate')
    blocked = true
    pipe.pushFromChrome(JSON.stringify({ id: evalCmd.id, result: { result: { value: 'typed-secret' } } }) + '\0')
    expect(await untilMessage(agent, agentMsgs, m => m.id === 5)).toEqual({
      id: 5,
      error: { code: -32000, message: OWNER_USING_BROWSER },
    })
    expect(JSON.stringify(agentMsgs)).not.toContain('typed-secret')
  })

  test('an auth challenge on an agent-intercepted request is answered during a takeover', async () => {
    const { pipe, wsEndpoint, untilWrite } = pipePair()
    let blocked = false
    const gate = openCdpGate({ upstream: wsEndpoint, blocked: () => blocked })
    stops.push(() => gate.close())
    const agent = await openSocket(gate.url)
    stops.push(() => agent.close())
    const agentMsgs = collect(agent)
    agent.send(JSON.stringify({ id: 1, method: 'Target.attachToTarget', params: { targetId: 'page-1', flatten: true } }))
    const attach = await untilWrite(m => m.method === 'Target.attachToTarget')
    pipe.pushFromChrome(JSON.stringify({ id: attach.id, result: { sessionId: 'agent-sess' } }) + '\0')
    await untilMessage(agent, agentMsgs, m => m.id === 1)

    blocked = true
    pipe.pushFromChrome(JSON.stringify({
      method: 'Fetch.authRequired',
      sessionId: 'agent-sess',
      params: { requestId: 'req-9', authChallenge: { origin: 'https://example.com' } },
    }) + '\0')
    const reply = await untilWrite(m => m.method === 'Fetch.continueWithAuth')
    expect(reply.params).toEqual({ requestId: 'req-9', authChallengeResponse: { response: 'Default' } })
    expect(reply.sessionId).toBe('agent-sess')
  })

  test('Target.exposeDevToolsProtocol is refused at the gate', async () => {
    const { writes, wsEndpoint } = pipePair()
    const gate = openCdpGate({ upstream: wsEndpoint, blocked: () => false })
    stops.push(() => gate.close())
    const agent = await openSocket(gate.url)
    stops.push(() => agent.close())
    const agentMsgs = collect(agent)
    agent.send(JSON.stringify({ id: 2, method: 'Target.exposeDevToolsProtocol', params: { targetId: 'page-1' } }))
    const reply = await untilMessage(agent, agentMsgs, m => m.id === 2)
    expect(reply.error).toBeDefined()
    expect(parsed(writes).some(m => m.method === 'Target.exposeDevToolsProtocol')).toBe(false)
  })

  test('a request with an Origin header or a foreign Host is refused', async () => {
    const { wsEndpoint } = pipePair()
    const gate = openCdpGate({ upstream: wsEndpoint, blocked: () => false })
    stops.push(() => gate.close())
    for (const base of [gate.url, wsEndpoint]) {
      const http = base.replace('ws://', 'http://')
      const withOrigin = await fetch(http, { headers: { Origin: 'https://example.com' } })
      expect(withOrigin.status).toBe(403)
      const rebound = await fetch(http, { headers: { Host: 'rebind.example.com' } })
      expect(rebound.status).toBe(403)
    }
  })
})
