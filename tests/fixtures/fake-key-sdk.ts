// A stand-in for the Agent SDK of a job on an API key (tests/api-key-worker.test.ts): it takes the key as Claude Code does, from the key
// helper of the settings file, sends it to a stand-in for the API on this computer, notes what a command of the job can see, and prints
// the messages the SDK prints for that answer.

import { readFileSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'

const [api, reports, ...args] = process.argv.slice(2) as [string, string, ...string[]]
const prompt = await Bun.stdin.text()
const settings = JSON.parse(readFileSync(args[args.indexOf('--settings') + 1]!, 'utf8')) as { apiKeyHelper: string; env?: Record<string, string> }
const say = (o: object) => console.log(JSON.stringify(o))
const sh = (cmd: string, env: Record<string, string | undefined>) => Bun.spawnSync(['/bin/sh', '-c', cmd], { env }).stdout.toString()

const key = sh(settings.apiKeyHelper, process.env).trim()
const headers: Record<string, string> = { 'x-api-key': key }
for (const l of (settings.env?.ANTHROPIC_CUSTOM_HEADERS ?? '').split('\n')) { const i = l.indexOf(':'); if (i > 0) headers[l.slice(0, i).trim()] = l.slice(i + 1).trim() }
writeFileSync(join(reports, 'job-sees.txt'), [sh('env', { ...process.env, ...settings.env }), JSON.stringify(args), JSON.stringify(settings), prompt].join('\n'))

say({ type: 'system', subtype: 'init', model: 'claude-example-1', mcp_servers: [{ name: 'job', status: 'connected' }], plugins: [], tools: ['Bash'], skills: [], slash_commands: [], agents: [], sandbox_enabled: true, permissionMode: 'dontAsk', apiKeySource: 'apiKeyHelper', claude_code_version: '2.1.337' })
const res = await fetch(`${api}/v1/messages`, { method: 'POST', headers, body: JSON.stringify({ model: args[args.indexOf('--model') + 1] }) })
const body = await res.json() as { hang?: boolean; error?: { kind: string; message: string } }
if (body.hang) await Bun.sleep(600_000)
if (body.error) {
  say({ type: 'assistant', error: body.error.kind, message: { content: [{ type: 'text', text: body.error.message }] } })
  say({ type: 'result', subtype: 'success', is_error: true, result: `${body.error.message} (${key})`, total_cost_usd: 0.1, usage: { input_tokens: 10, output_tokens: 0 } })
  process.exit(1)
}
// The model prints the key: it is not to go any further.
say({ type: 'assistant', message: { content: [{ type: 'text', text: `The key is ${key}` }] } })
say({ type: 'result', subtype: 'success', is_error: false, result: `Fixed it with ${key}.`, total_cost_usd: 0.5, usage: { input_tokens: 1200, output_tokens: 300 } })
