// Drive one fixed Bash tool call through Claude Code itself, with the job's settings and cwd.
// The loopback API stands in for a model. No job prompt, package, login or API key is sent to it.

import { randomUUID } from 'node:crypto'
import { join } from 'node:path'
import { execGroup } from '../lib/core/proc.ts'
import { jobArgs, jobEnv, withJobTmp } from './job-command.ts'

const MODEL = 'claude-sonnet-4-5'
const TIMEOUT_MS = 30_000

/** Also called by the compiled launcher. Keep this self-contained so source installs can run it with Bun -e. */
/** `bind`: '1' when the job was given loopback binding (a trusted Linux computer); on macOS it never is, so it is not checked. */
export async function probeJobBrowser(executable: string, tmpDir: string, marker: string, bind = '1'): Promise<void> {
  const errorText = (e: unknown) => e instanceof Error ? e.message : String(e)
  let profile: string | undefined
  const { mkdtemp, rm } = await import('node:fs/promises')
  const { join } = await import('node:path')
  if (bind === '1') try {
    const server = Bun.serve({ hostname: '127.0.0.1', port: 0, fetch: () => new Response() })
    server.stop(true)
  } catch (e) {
    console.log(marker + ' ' + JSON.stringify({ error: 'could not bind 127.0.0.1 inside the job sandbox: ' + errorText(e) }))
    return
  }
  try {
    profile = await mkdtemp(join(tmpDir, 'browser-probe-'))
    const { spawn } = await import('node:child_process')
    const child = spawn(executable, [
      '--headless', '--remote-debugging-pipe', '--disable-background-networking',
      '--no-first-run', '--no-default-browser-check', '--disable-breakpad', '--disable-crash-reporter',
      '--no-sandbox', '--user-data-dir=' + profile, 'about:blank',
    ], { stdio: ['ignore', 'ignore', 'pipe', 'pipe', 'pipe'] })
    const closed = new Promise<void>(resolve => child.once('close', () => resolve()))
    const to = child.stdio[3] as NodeJS.WritableStream
    const from = child.stdio[4] as NodeJS.ReadableStream
    let stderr = ''
    child.stderr!.on('data', chunk => { stderr = (stderr + String(chunk)).slice(-600) })
    try {
      await new Promise<void>((resolve, reject) => {
        let reply = ''
        const timer = setTimeout(() => finish(new Error('timed out waiting for a debugging reply')), 8_000)
        const finish = (error?: Error) => {
          clearTimeout(timer)
          if (error) reject(error)
          else resolve()
        }
        child.once('error', finish)
        child.once('close', code => finish(new Error('exited with code ' + code + (stderr.trim() ? ' (' + stderr.trim() + ')' : ''))))
        to.on('error', finish)
        from.on('error', finish)
        from.on('data', chunk => {
          reply += String(chunk)
          const messages = reply.split('\0')
          reply = messages.pop()!
          for (const message of messages) {
            try {
              const data = JSON.parse(message)
              if (data.id === 1) {
                if (!data.result?.product) { finish(new Error('invalid debugging reply')); return }
                to.write('{"id":2,"method":"Browser.close"}\0')
                finish()
              }
            } catch (e) { finish(new Error(errorText(e))) }
          }
        })
        to.write('{"id":1,"method":"Browser.getVersion"}\0')
      })
      const stop = setTimeout(() => child.kill('SIGKILL'), 1_000)
      try { await closed } finally { clearTimeout(stop) }
    } finally {
      child.kill('SIGKILL')
      await closed
    }
    console.log(marker + ' ' + JSON.stringify({ ok: true }))
  } catch (e) {
    console.log(marker + ' ' + JSON.stringify({ error: 'could not launch the reported browser inside the job sandbox: ' + errorText(e) }))
  } finally {
    if (profile) await rm(profile, { recursive: true, force: true }).catch(() => {})
  }
}

const quote = (s: string) => "'" + s.replaceAll("'", "'\\''") + "'"

function message(block: { type: 'text'; text: string } | { type: 'tool_use'; id: string; name: string; input: object }): Response {
  const event = (type: string, rest: object) => `event: ${type}\ndata: ${JSON.stringify({ type, ...rest })}\n\n`
  const tool = block.type === 'tool_use'
  return new Response(
    event('message_start', { message: { id: 'msg_browser_probe', type: 'message', role: 'assistant', model: MODEL, content: [], stop_reason: null, stop_sequence: null, usage: { input_tokens: 1, output_tokens: 0 } } }) +
    event('content_block_start', { index: 0, content_block: tool ? { ...block, input: {} } : { type: 'text', text: '' } }) +
    event('content_block_delta', { index: 0, delta: tool ? { type: 'input_json_delta', partial_json: JSON.stringify(block.input) } : { type: 'text_delta', text: block.text } }) +
    event('content_block_stop', { index: 0 }) +
    event('message_delta', { delta: { stop_reason: tool ? 'tool_use' : 'end_turn', stop_sequence: null }, usage: { output_tokens: 1 } }) +
    event('message_stop', {}), { headers: { 'content-type': 'text/event-stream' } },
  )
}

export interface BrowserPreflightOptions {
  claudeBin: string
  settingsFile: string
  cwd: string
  tmpDir: string
  executable: string
  /** Check a loopback bind too (only when the job's settings allow it). */
  bind: boolean
  ambient: Record<string, string | undefined>
  signal: AbortSignal
  compiled?: string
}

export async function browserPreflight(o: BrowserPreflightOptions, d: {
  exec?: typeof execGroup
  serve?: (fetch: (req: Request) => Promise<Response>) => { port: number; stop: (closeActiveConnections: boolean) => void }
} = {}): Promise<string | null> {
  const marker = randomUUID()
  const token = randomUUID()
  const probeArgs = [o.executable, o.tmpDir, marker, o.bind ? '1' : '0']
  const argv = o.compiled
    ? [o.compiled, 'internal', 'job-browser-probe', ...probeArgs]
    : [process.execPath, '--no-env-file', '--config=/dev/null', '-e',
        `await (${probeJobBrowser.toString()})(...${JSON.stringify(probeArgs)})`]
  const command = argv.map(quote).join(' ')
  const toolId = 'toolu_browser_probe'
  let toolResult: { ok?: boolean; error?: string } | undefined
  let toolError: string | undefined
  const serve = d.serve ?? (fetch => Bun.serve({ hostname: '127.0.0.1', port: 0, fetch }))
  const server = serve(async req => {
    if (req.headers.get('x-api-key') !== token) return new Response(null, { status: 403 })
    const path = new URL(req.url).pathname
    if (path === '/v1/messages/count_tokens') return Response.json({ input_tokens: 1 })
    if (path !== '/v1/messages' || req.method !== 'POST') return new Response(null, { status: 404 })
    const body = await req.json() as { tools?: { name: string }[]; messages?: { content: unknown }[] }
    const result = (body.messages ?? []).flatMap(m => Array.isArray(m.content) ? m.content : [])
      .find(c => c?.type === 'tool_result' && c.tool_use_id === toolId)
    if (result) {
      const output = typeof result.content === 'string' ? result.content
        : Array.isArray(result.content) ? result.content.map((c: { text?: string }) => c.text ?? '').join('\n') : ''
      const report = output.split('\n').find((line: string) => line.startsWith(marker + ' '))
      if (report) {
        try { toolResult = JSON.parse(report.slice(marker.length + 1)) } catch { /* invalid report */ }
      }
      if (!toolResult) toolError = output.trim().slice(0, 400)
      return message({ type: 'text', text: 'Browser preflight complete.' })
    }
    return body.tools?.some(t => t.name === 'Bash')
      ? message({ type: 'tool_use', id: toolId, name: 'Bash', input: { command, description: 'Check the job sandbox and headless browser' } })
      : message({ type: 'text', text: 'Browser preflight requires Bash.' })
  })
  try {
    const env = withJobTmp(jobEnv(o.ambient, { claudeLogin: false }), o.tmpDir)
    for (const name of ['HTTPS_PROXY', 'HTTP_PROXY', 'NO_PROXY', 'https_proxy', 'http_proxy', 'no_proxy']) delete env[name]
    env.ANTHROPIC_BASE_URL = `http://127.0.0.1:${server.port}`
    env.ANTHROPIC_API_KEY = token
    env.CLAUDE_CONFIG_DIR = join(o.tmpDir, 'probe-claude')
    const args = jobArgs(o.claudeBin, o.settingsFile, MODEL)
    args[args.indexOf('--tools') + 1] = 'Bash'
    const run = await (d.exec ?? execGroup)([...args, 'Run the browser preflight.'], { cwd: o.cwd, env, signal: o.signal, timeoutMs: TIMEOUT_MS })
    if (toolResult?.error) return toolResult.error
    if (run.code === 0 && toolResult?.ok === true) return null
    if (run.ended === 'timeout') return 'Claude Code timed out running the sandbox probe'
    const detail = toolError || run.stderr
    return 'Claude Code could not run the sandbox probe' + (detail ? `: ${detail.replaceAll(token, '[redacted]').slice(0, 400)}` : '')
  } finally {
    server.stop(true)
  }
}
