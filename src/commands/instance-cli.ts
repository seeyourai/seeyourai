// `seeyourai instance <verb>`: copies of an agent you can talk to (lib/jobs/instance.ts).
//
//   start [AGENT] --task "…" [--tool claude|codex|grok|antigravity | --tier T] [--fork-session ID] [--on WORKER]   start one (AGENT is taken from the folder you are in when left out; --on runs it on a worker computer, Claude Code only)
//   list [--agent A] [--all]                        the running ones (--all: ended too)
//   end ID                                          stop its pane and mark it ended
//
// It works on this computer's own files and tmux, like `seeyourai board`: whoever can run it has the shell
// already. The dashboard's End button is the owner-gated route (commands/instance-routes.ts).

import { INSTANCE_TOOL_LABEL } from '../lib/jobs/instance-tool.ts'
import { instanceAge } from '../lib/jobs/instance.ts'
import { boardBot } from './board-cli.ts'
import type { Instance } from '../lib/jobs/instance.ts'
import type { InstanceService } from './instances.ts'

export interface InstanceCliDeps {
  home: string
  env: Record<string, string | undefined>
  cwd: string
  write: (s: string) => void
  service: InstanceService
  /** Start one on a worker computer, as the owner signed in at the terminal: it goes through the dashboard service, which holds the jobs. */
  startRemoteAsOwner?: (body: { agent: string; task: string; on: string; tool?: string }) => Promise<{ ok: true; instance: Instance } | { ok: false; error: string }>
  /** End one that runs on a worker, as the owner signed in at the terminal (through the dashboard service, which holds its job). */
  endRemoteAsOwner?: (id: string) => Promise<{ ok: true } | { ok: false; error: string }>
  now?: () => number
}

function parse(args: string[], values: string[], bools: string[]): { pos: string[]; v: Record<string, string>; b: Set<string> } | string {
  const out = { pos: [] as string[], v: {} as Record<string, string>, b: new Set<string>() }
  for (let i = 0; i < args.length; i++) {
    const a = args[i]!
    if (!a.startsWith('--')) { out.pos.push(a); continue }
    const name = a.slice(2)
    if (bools.includes(name)) { out.b.add(name); continue }
    if (!values.includes(name)) return `unknown arg '${a}'`
    const val = args[++i]
    if (val === undefined) return `${a} needs a value`
    out.v[name] = val
  }
  return out
}

export async function runInstanceCli(args: string[], d: InstanceCliDeps): Promise<number> {
  const out = (s: string) => d.write(`${s}\n`)
  const [verb, ...rest] = args
  const now = d.now ?? Date.now
  if (verb === 'start') {
    const p = parse(rest, ['task', 'fork-session', 'tool', 'tier', 'on'], [])
    if (typeof p === 'string') { out(p); return 2 }
    let agent = p.pos[0]
    if (!agent) {
      try { agent = (await boardBot(undefined, { home: d.home, env: d.env, cwd: d.cwd })).name } catch { out('name the agent, or run this from the agent\'s own folder: seeyourai instance start AGENT --task "…"'); return 2 }
    }
    if (p.v.on !== undefined) {
      if (p.v['fork-session'] || p.v.tier) { out('an instance on another computer takes neither --tier nor --fork-session yet'); return 2 }
      if (!d.startRemoteAsOwner) { out('this build cannot start an instance on another computer from here'); return 1 }
      const rr = await d.startRemoteAsOwner({ agent, task: p.v.task ?? '', on: p.v.on, ...(p.v.tool ? { tool: p.v.tool } : {}) })
      if (!rr.ok) { out(rr.error); return 1 }
      out(`Started instance ${rr.instance.id} of ${rr.instance.agent} on ${p.v.on}.`)
      out(`  task:    ${rr.instance.task}`)
      out(`  mail:    ${rr.instance.address}`)
      out(`  thread:  ${rr.instance.thread} (the agent's chat in the dashboard)`)
      if (rr.instance.card) out(`  card:    ${rr.instance.card.id}`)
      out(`End it with: seeyourai instance end ${rr.instance.id} (it stops on ${p.v.on} within a poll).`)
      return 0
    }
    const r = await d.service.start({ agent, task: p.v.task ?? '', ...(p.v['fork-session'] ? { forkSession: p.v['fork-session'] } : {}), ...(p.v.tool ? { tool: p.v.tool } : {}), ...(p.v.tier ? { tier: p.v.tier } : {}) })
    if (!r.ok) { out(r.error); return 1 }
    const i = r.instance
    out(`Started instance ${i.id} of ${i.agent}.`)
    out(`  tool:    ${INSTANCE_TOOL_LABEL[i.tool ?? 'claude']}${i.tier ? ` (${i.tier} tier${i.model ? `, ${i.model}` : ''})` : ''}`)
    out(`  task:    ${i.task}`)
    out(`  base:    ${i.base}`)
    out(`  mail:    ${i.address}`)
    out(`  thread:  ${i.thread} (the agent's chat in the dashboard)`)
    if (i.card) out(`  card:    ${i.card.id}`)
    out(`  pane:    tmux attach -t ${i.session}`)
    out('Its tools (ask, propose, note, link, done) are answered by the dashboard service: keep it running.')
    return 0
  }
  if (verb === 'list') {
    const p = parse(rest, ['agent'], ['all'])
    if (typeof p === 'string') { out(p); return 2 }
    const list = await d.service.list({ ...(p.v.agent ? { agent: p.v.agent } : {}), all: p.b.has('all') })
    if (!list.length) { out('no instances running'); return 0 }
    for (const i of list) out(`${i.id}  ${i.agent}  ${i.state}  ${instanceAge(i, now())}  ${i.card?.id ?? '-'}  ${i.task}`)
    return 0
  }
  if (verb === 'end') {
    const id = rest[0]
    if (!id) { out('usage: seeyourai instance end <i-id>'); return 2 }
    const inst = await d.service.get(id)
    if (inst?.remote && d.endRemoteAsOwner) {
      const rr = await d.endRemoteAsOwner(id)
      if (!rr.ok) { out(rr.error); return 1 }
      out(`Ended instance ${id}; it stops on ${inst.remote.worker} within a poll.`)
      return 0
    }
    const r = await d.service.end(id, { by: 'the CLI' })
    if (!r.ok) { out(r.error); return 1 }
    out(`Ended instance ${id}.`)
    return 0
  }
  out('usage: seeyourai instance start [AGENT] --task "…" [--tool T | --tier T] [--fork-session ID] [--on WORKER] | list [--agent A] [--all] | end ID')
  return verb ? 2 : 0
}
