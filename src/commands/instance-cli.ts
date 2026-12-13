// `seeyourai instance <verb>`: copies of an agent you can talk to (lib/jobs/instance.ts).
//
//   start [AGENT] --task "…" [--title "short name"] [--tool claude|codex|grok|antigravity | --tier T] [--fork-session ID] [--on WORKER]   start one (AGENT is taken from the folder you are in when left out; --on runs it on a worker computer, Claude Code only)
//   list [--agent A] [--all]                        the running ones (--all: ended too)
//   end ID                                          stop its pane and mark it ended
//
// It works on this computer's own files and tmux, like `seeyourai board`: whoever can run it has the shell
// already. The dashboard's End button is the owner-gated route (commands/instance-routes.ts).

import { cloneTitle } from '../lib/jobs/instance-title.ts'
import { INSTANCE_TOOL_LABEL } from '../lib/jobs/instance-tool.ts'
import { instanceAge } from '../lib/jobs/instance.ts'
import { callerInstance, type InstanceCallerDeps } from '../lib/jobs/job-caller.ts'
import { boardBot } from './board-cli.ts'
import type { Instance } from '../lib/jobs/instance.ts'
import type { InstanceService } from './instances.ts'

export interface InstanceCliDeps {
  home: string
  env: Record<string, string | undefined>
  cwd: string
  write: (s: string) => void
  service: InstanceService
  instanceCaller?: InstanceCallerDeps
  /** Start one on a worker computer, as the owner signed in at the terminal: it goes through the dashboard service, which holds the jobs. */
  startRemoteAsOwner?: (body: { agent: string; task: string; title?: string; on: string; tool?: string }) => Promise<{ ok: true; instance: Instance } | { ok: false; error: string }>
  /** End its own copy on a worker, as the agent itself. */
  endRemoteAsAgent?: (id: string, bot: string) => Promise<{ ok: true } | { ok: false; error: string }>
  /** The same, as the agent itself starting a copy of ITSELF (no sign-in: the dashboard checks it is that agent calling from this computer). */
  startRemoteAsAgent?: (body: { agent: string; task: string; title?: string; on: string; tool?: string; bot: string }) => Promise<{ ok: true; instance: Instance } | { ok: false; error: string }>
  /** Where a copy would go when --on is left out: the router's pick, or null when it could not say (then it starts here, as before). */
  place?: () => Promise<{ computer: string; local: boolean; line: string } | null>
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
    // Advisory: the wall is the clone's sandbox (no tmux socket). This only gives a clear refusal.
    const caller = d.env.SEEYOURAI_INSTANCE ? 'clone' : await callerInstance(process.pid, d.home, d.instanceCaller)
    if (caller === 'unknown') { out('refused: a clone is running and this caller could not be traced (end it, or wait for the tick to notice it is gone)'); return 1 }
    if (caller !== 'no') { out('a clone cannot start a clone'); return 1 }
    const p = parse(rest, ['task', 'title', 'fork-session', 'tool', 'tier', 'on'], [])
    if (typeof p === 'string') { out(p); return 2 }
    let agent = p.pos[0]
    if (!agent) {
      try { agent = (await boardBot(undefined, { home: d.home, env: d.env, cwd: d.cwd })).name } catch { out('name the agent, or run this from the agent\'s own folder: seeyourai instance start AGENT --task "…"'); return 2 }
    }
    // --on left out: the router picks (a worker with a free slot first, this computer when none can). --tool, --tier and
    // --fork-session are things only a copy here can do, so they keep it here.
    let on = p.v.on
    let sent = ''
    if (on === undefined && !p.v['fork-session'] && !p.v.tier && !p.v.tool && d.place) {
      const pl = await d.place().catch(() => null)
      if (pl && !pl.local) { on = pl.computer; sent = `${pl.line}.` }
      else if (pl?.local && pl.line) out(`${pl.line}.`)
    }
    if (on !== undefined) {
      if (p.v['fork-session'] || p.v.tier) { out('an instance on another computer takes neither --tier nor --fork-session yet'); return 2 }
      // An agent starts a copy of itself with its own hand; anyone else is the owner, signed in at this terminal.
      const own = !!d.env.BOT_NAME && d.env.BOT_NAME === agent && !!d.startRemoteAsAgent
      if (!own && !d.startRemoteAsOwner) { out('this build cannot start an instance on another computer from here'); return 1 }
      const body = { agent, task: p.v.task ?? '', ...(p.v.title ? { title: p.v.title } : {}), on, ...(p.v.tool ? { tool: p.v.tool } : {}) }
      const rr = own ? await d.startRemoteAsAgent!({ ...body, bot: agent }) : await d.startRemoteAsOwner!(body)
      if (!rr.ok) { out(rr.error); return 1 }
      if (sent) out(sent)
      out(`Started instance ${rr.instance.id} of ${rr.instance.agent} on ${on}.`)
      out(`  title:   ${cloneTitle(rr.instance)}`)
      out(`  task:    ${rr.instance.task}`)
      out(`  mail:    ${rr.instance.address}`)
      out(`  thread:  ${rr.instance.thread} (the agent's chat in the dashboard)`)
      if (rr.instance.card) out(`  card:    ${rr.instance.card.id}`)
      out(`End it with: seeyourai instance end ${rr.instance.id} (it stops on ${on} within a poll). Steer it: seeyourai job say ${rr.instance.id} "..."`)
      return 0
    }
    const r = await d.service.start({ agent, task: p.v.task ?? '', ...(p.v.title ? { title: p.v.title } : {}), ...(p.v['fork-session'] ? { forkSession: p.v['fork-session'] } : {}), ...(p.v.tool ? { tool: p.v.tool } : {}), ...(p.v.tier ? { tier: p.v.tier } : {}) })
    if (!r.ok) { out(r.error); return 1 }
    const i = r.instance
    out(`Started instance ${i.id} of ${i.agent}.`)
    out(`  tool:    ${INSTANCE_TOOL_LABEL[i.tool ?? 'claude']}${i.tier ? ` (${i.tier} tier${i.model ? `, ${i.model}` : ''})` : ''}`)
    out(`  title:   ${cloneTitle(i)}`)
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
    if (inst?.remote && (d.endRemoteAsOwner || d.endRemoteAsAgent)) {
      const own = !!d.env.BOT_NAME && d.env.BOT_NAME === inst.agent && !!d.endRemoteAsAgent
      const rr = own ? await d.endRemoteAsAgent!(id, inst.agent) : await d.endRemoteAsOwner!(id)
      if (!rr.ok) { out(rr.error); return 1 }
      out(`Ended instance ${id}; it stops on ${inst.remote.worker} within a poll.`)
      return 0
    }
    const r = await d.service.end(id, { by: 'the CLI' })
    if (!r.ok) { out(r.error); return 1 }
    out(`Ended instance ${id}.`)
    return 0
  }
  out('usage: seeyourai instance start [AGENT] --task "…" [--title "short name"] [--tool T | --tier T] [--fork-session ID] [--on WORKER] | list [--agent A] [--all] | end ID')
  return verb ? 2 : 0
}
