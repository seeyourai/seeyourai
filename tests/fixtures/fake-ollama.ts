// An Ollama that holds nothing: the API the setup page uses, with a pull that can be
// paced, refused or cut off. `bun fake-ollama.ts <port>` runs one to look at.

export interface FakeModel { name: string; size?: number; numCtx?: number | null; parent?: string; weights?: string; tools?: boolean; maxContext?: number; cloud?: boolean }

export class FakeOllama {
  models: FakeModel[] = []
  calls: string[] = []
  version = '0.40.19'
  /** How a pull goes: lines to send, each after `pauseMs`; `hold` = stay there. */
  pull: { lines?: object[]; pauseMs?: number; hold?: boolean; then?: 'add' | 'nothing'; status?: number } = {}
  aborted = 0
  server: ReturnType<typeof Bun.serve>

  constructor(port = 0) {
    this.server = Bun.serve({ port, hostname: '127.0.0.1', idleTimeout: 0, fetch: req => this.handle(req) })
  }

  get url(): string {
    return `http://127.0.0.1:${this.server.port}`
  }

  stop(): void {
    this.server.stop(true)
  }

  private async handle(req: Request): Promise<Response> {
    const path = new URL(req.url).pathname
    const body = req.method === 'POST' ? await req.json() as Record<string, any> : {}
    this.calls.push(`${path.slice(5)}${body.model ? ` ${body.model}` : ''}`)
    const find = (n: string) => this.models.find(m => m.name.replace(/:latest$/, '') === n.replace(/:latest$/, ''))
    if (path === '/api/version') return Response.json({ version: this.version })
    if (path === '/api/tags') return Response.json({ models: this.models.map(m => ({ name: m.name, size: m.size ?? 2.7e9, ...(m.cloud ? { remote_host: 'https://ollama.com' } : {}), capabilities: m.tools === false ? ['completion'] : ['completion', 'tools'] })) })
    if (path === '/api/show') {
      const m = find(String(body.model))
      if (!m) return Response.json({ error: 'not found' }, { status: 404 })
      return Response.json({
        parameters: m.numCtx ? `num_ctx                        ${m.numCtx}` : '', modelfile: `# FROM x\nFROM /models/blobs/sha256-${m.weights ?? m.name}\n`,
        details: { parent_model: m.parent ?? '' }, model_info: { 'qwen.context_length': m.maxContext ?? 262144 }, capabilities: m.tools === false ? ['completion'] : ['completion', 'tools'],
      })
    }
    if (path === '/api/create') {
      const from = find(String(body.from))
      if (!from) return Response.json({ error: 'no such model' }, { status: 400 })
      this.models = this.models.filter(m => m.name !== `${body.model}:latest`)
      this.models.push({ name: `${body.model}:latest`, size: from.size, numCtx: body.parameters?.num_ctx, parent: from.name, weights: from.weights ?? from.name })
      return Response.json({ status: 'success' })
    }
    if (path === '/api/pull') {
      const p = this.pull
      if (p.status) return Response.json({ error: 'pull model manifest: file does not exist' }, { status: p.status })
      const lines = p.lines ?? FakeOllama.good()
      const self = this
      return new Response(new ReadableStream({
        async start(c) {
          for (const l of lines) {
            if (self.gone(req)) return
            try { c.enqueue(new TextEncoder().encode(JSON.stringify(l) + '\n')) } catch { return }
            await Bun.sleep(p.pauseMs ?? 1)
          }
          if (p.hold) {
            while (!self.gone(req)) await Bun.sleep(10)
            return
          }
          if ((p.then ?? (lines.some(l => 'error' in l) ? 'nothing' : 'add')) === 'add') self.models.push({ name: String(body.model) })
          try { c.close() } catch { /* gone */ }
        },
        cancel() { self.aborted++ },
      }), { headers: { 'content-type': 'application/x-ndjson' } })
    }
    return Response.json({ error: `unexpected ${path}` }, { status: 500 })
  }

  private gone(req: Request): boolean {
    return req.signal.aborted
  }

  static good(upTo = 1, steps = 5): object[] {
    const total = 2.7e9
    const out: object[] = [{ status: 'pulling manifest' }]
    for (let i = 1; i <= steps; i++) out.push({ status: 'pulling 0123456789ab', digest: 'sha256:a', total, completed: Math.round((total * upTo * i) / steps) })
    if (upTo === 1) out.push({ status: 'verifying sha256 digest' }, { status: 'writing manifest' }, { status: 'success' })
    return out
  }
}

if (import.meta.main) {
  const f = new FakeOllama(Number(process.argv[2] ?? 0))
  console.log(`fake ollama on ${f.url}`)
}
