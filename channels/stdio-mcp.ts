/**
 * The part of MCP a channel server speaks, over stdio, with no packages. Shared by the
 * web, mail, scheduler, telegram and buzz channel servers.
 *
 * Why not the MCP SDK: its Server builds every schema of the whole protocol with zod
 * when it is loaded, about 8 MB in each process, and a bot runs two or three of these
 * servers for its whole life. A channel server needs five messages: `initialize`,
 * `notifications/initialized`, `ping`, `tools/list` and `tools/call`, plus the
 * notifications it sends (Telegram also takes one: `onNotification`). That is newline-delimited JSON-RPC 2.0, as the SDK's own
 * stdio transport frames it (tests/stdio-mcp.test.ts checks it against the SDK's client).
 *
 * The answers match the SDK's Server: the protocol version is the client's when it is
 * one of SUPPORTED_PROTOCOL_VERSIONS, else the newest; an unknown method is -32601; a
 * handler that throws is an error response with its message (-32603 unless it carries a
 * numeric `code`). A line that is not JSON-RPC is reported on stderr and skipped.
 */

/** As the MCP SDK (1.29) lists them, newest first. */
export const SUPPORTED_PROTOCOL_VERSIONS = ['2025-11-25', '2025-06-18', '2025-03-26', '2024-11-05', '2024-10-07']

export interface McpRequest {
  method: string
  params: { name?: string; arguments?: Record<string, unknown>; [key: string]: unknown }
}

type Handler = (req: McpRequest) => unknown

interface Readable {
  on(event: 'data', fn: (chunk: Buffer | string) => void): unknown
}
interface Writable {
  write(s: string): boolean
  once(event: 'drain', fn: () => void): unknown
}

type Id = string | number

export class StdioMcpServer {
  /** Set by the server (channels/delivery-gate.ts): the client has finished connecting. */
  oninitialized?: () => void
  /** The client's own name from `initialize` (clientInfo.name), once it has connected. */
  clientName?: string
  private readonly handlers = new Map<string, Handler>()
  private readonly notificationHandlers = new Map<string, (params: McpRequest['params']) => unknown>()
  private out?: Writable
  private buffered = ''
  // A chunk can end inside a multi-byte character; the decoder keeps the part for the next one.
  private readonly decoder = new TextDecoder()

  constructor(
    private readonly info: { name: string; version: string },
    private readonly options: { capabilities: Record<string, unknown>; instructions?: string },
  ) {
    this.handlers.set('ping', () => ({}))
    this.handlers.set('initialize', req => {
      const client = req.params.clientInfo as { name?: unknown } | undefined
      if (typeof client?.name === 'string') this.clientName = client.name
      const asked = req.params.protocolVersion
      return {
        protocolVersion: typeof asked === 'string' && SUPPORTED_PROTOCOL_VERSIONS.includes(asked) ? asked : SUPPORTED_PROTOCOL_VERSIONS[0],
        capabilities: this.options.capabilities,
        serverInfo: this.info,
        ...(this.options.instructions ? { instructions: this.options.instructions } : {}),
      }
    })
  }

  /** What answers `method` (e.g. 'tools/list'); the handler gets the request and returns its result. */
  onRequest(method: string, handler: Handler): void {
    this.handlers.set(method, handler)
  }

  /** What handles a notification from the client (e.g. Telegram's permission requests); errors are logged. */
  onNotification(method: string, handler: (params: McpRequest['params']) => unknown): void {
    this.notificationHandlers.set(method, handler)
  }

  /** Sends a notification; resolves once it is written. */
  notification(n: { method: string; params?: unknown }): Promise<void> {
    return this.send({ jsonrpc: '2.0', method: n.method, ...(n.params === undefined ? {} : { params: n.params }) })
  }

  /** Starts reading requests from `input` and answering on `output` (default: this process's stdio). */
  async connect(input: Readable = process.stdin, output: Writable = process.stdout): Promise<void> {
    this.out = output
    input.on('data', chunk => this.read(typeof chunk === 'string' ? chunk : this.decoder.decode(chunk, { stream: true })))
  }

  private read(chunk: string): void {
    this.buffered += chunk
    for (let nl = this.buffered.indexOf('\n'); nl !== -1; nl = this.buffered.indexOf('\n')) {
      const line = this.buffered.slice(0, nl).replace(/\r$/, '')
      this.buffered = this.buffered.slice(nl + 1)
      if (line.trim()) void this.receive(line)
    }
  }

  /** One line from the client: a request is answered, a notification is noted, anything else is skipped. */
  async receive(line: string): Promise<void> {
    let msg: { jsonrpc?: unknown; id?: unknown; method?: unknown; params?: unknown }
    try {
      msg = JSON.parse(line)
    } catch (e) {
      process.stderr.write(`${this.info.name}: skipping a line that is not JSON: ${e}\n`)
      return
    }
    if (msg?.jsonrpc !== '2.0' || typeof msg.method !== 'string') return // a response to us (we ask nothing) or junk
    const req: McpRequest = { method: msg.method, params: msg.params && typeof msg.params === 'object' ? (msg.params as McpRequest['params']) : {} }
    if (msg.id === undefined || msg.id === null) {
      if (req.method === 'notifications/initialized') this.oninitialized?.()
      const handler = this.notificationHandlers.get(req.method)
      if (handler) {
        try {
          await handler(req.params)
        } catch (e) {
          process.stderr.write(`${this.info.name}: ${req.method} failed: ${e}\n`)
        }
      }
      return
    }
    const id = msg.id as Id
    const handler = this.handlers.get(req.method)
    if (!handler) return this.send({ jsonrpc: '2.0', id, error: { code: -32601, message: 'Method not found' } })
    try {
      const result = await handler(req)
      await this.send({ jsonrpc: '2.0', id, result })
    } catch (e) {
      const code = Number.isSafeInteger((e as { code?: unknown })?.code) ? (e as { code: number }).code : -32603
      await this.send({ jsonrpc: '2.0', id, error: { code, message: e instanceof Error ? e.message : String(e) } })
    }
  }

  private send(msg: object): Promise<void> {
    const out = this.out
    if (!out) return Promise.reject(new Error('Not connected'))
    return new Promise(done => {
      if (out.write(JSON.stringify(msg) + '\n')) done()
      else out.once('drain', done)
    })
  }
}
