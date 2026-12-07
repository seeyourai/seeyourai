// A stand-in for Google's Antigravity CLI (`agy`) that plays only its hook protocol: it reads the
// workspace plugin's hooks.json the way agy does, runs each turn's PreInvocation and Stop hooks
// with agy's JSON payload on stdin, and acts on their answers (injectSteps, decision continue).
// No model: each "turn" just records what reached it.
//
//   bun fake-agy.ts <workspace> <turns> <record.jsonl>
//
// Every line of the record is one thing the agent saw: {kind:'user'|'system', text}.

import { appendFileSync, readFileSync } from 'node:fs'
import { join } from 'node:path'

const [wsArg, turnsArg, recordArg] = process.argv.slice(2)
if (!wsArg || !recordArg) throw new Error('usage: fake-agy.ts <workspace> <turns> <record.jsonl>')
const ws: string = wsArg
const record: string = recordArg
const turns = Number(turnsArg || 1)

type Hooks = Record<string, Record<string, { command: string }[]>>
const hooks = JSON.parse(readFileSync(join(ws, '.agents/plugins/seeyourai/hooks.json'), 'utf8')) as Hooks
const commands = (event: string) => Object.values(hooks).flatMap(h => h[event] ?? []).map(h => h.command)

function run(event: string, payload: Record<string, unknown>): Record<string, unknown>[] {
  return commands(event).map(cmd => {
    const r = Bun.spawnSync(['sh', '-c', cmd], { stdin: Buffer.from(JSON.stringify({ hookEventName: event, ...payload })), cwd: join(ws, '.agents/plugins/seeyourai') })
    const text = r.stdout.toString().trim()
    return text ? (JSON.parse(text) as Record<string, unknown>) : {}
  })
}

const saw = (kind: string, text: string) => appendFileSync(record, `${JSON.stringify({ kind, text })}\n`)
const base = { conversationId: 'conv-1', cwd: ws, modelName: 'fake-model-low', transcriptPath: '/nowhere/transcript_full.jsonl' }

for (let t = 0; t < turns; t++) {
  for (const out of run('PreInvocation', { ...base, invocationNum: t })) {
    for (const step of (out.injectSteps as { userMessage?: string }[] | undefined) ?? []) if (step.userMessage) saw('user', step.userMessage)
  }
  // Keep going as long as a Stop hook asks to, as agy does.
  for (let guard = 0; guard < 5; guard++) {
    const outs = run('Stop', { ...base, fullyIdle: true, terminationReason: 'NO_TOOL_CALL' })
    const cont = outs.find(o => o.decision === 'continue')
    if (!cont) break
    saw('system', String(cont.reason ?? ''))
  }
}
