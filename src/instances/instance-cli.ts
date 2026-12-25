// `seeyourai instance <verb>`: copies of an agent you can talk to (workers/instance.ts).
//
//   start [AGENT] (--task "…" | --task-file FILE) [--context-from web:THREAD [--context-messages N] [--context-minutes M]] [--state "5-15 lines: what we are doing, decisions, what is open"] [--title "short name"] [--kind K] [--tool claude|codex|grok|antigravity | --tier T] [--fork-session ID] [--on WORKER | --here] [--repo URL [--ref REF]]   start one (AGENT is taken from the folder you are in when left out; --on runs it on a worker computer, Claude Code only, in the job sandbox where it cannot read the seeyourai home's folders; --here (or --on this-computer) runs it on this computer, whatever the router would pick)
//   list [--agent A] [--all] [--last]                        the running ones (--all: ended too)
//   show ID [--messages N]                          the last N messages of a clone's thread with the owner (its own agent, or the owner, only)
//   end ID                                          stop its pane and mark it ended
//   rename ID "title"                               give a running clone a new title (one line, at most 80 characters); only the title changes. Its agent or the owner; a clone renames itself with its rename tool
//   continue ID                                     an ENDED clone: start a NEW clone on the same computer that has read its chat, card and repo (not its session, which is gone)
//
// It works on this computer's own files and tmux, like `seeyourai board`: whoever can run it has the shell
// already. The dashboard's End button is the owner-gated route (instances/instance-routes.ts).

import type { InstanceService } from './instance-types.ts'
import { readFile } from 'node:fs/promises'
import { homedir } from 'node:os'
import { resolve } from 'node:path'
import { localOnlyPaths, localPathLine } from './local-paths.ts'
import { callerInstance, countFlag, type Instance, INSTANCE_TOOL_LABEL, type InstanceCallerDeps, loadLocalJobs, parseContextFrom, TASK_MAX } from '../workers/index.ts'
import { cloneTitle } from '../workers/view.ts'
import { RECENT_CHAT } from '../link/package-names.ts'
import { loadRecentChat, type ContextSpec } from './recent-chat-read.ts'
import { instanceAge } from './instance-age.ts'
import { cloneLastLine, cloneLog, LOG_DEFAULT, LOG_MAX } from './clone-log.ts'
import { chatOf } from '../chat/index.ts'
import { boardSpaces } from '../board/index.ts'
import { thisBot } from '../agents/index.ts'
import { normalizeKind, WORK_KINDS } from '../lib/bot/work-kind.ts'
import { limitWords } from './clone-limit-words.ts'
import type { CloneActivity } from './clone-activity.ts'

const KEPT_OUT = 'This computer is kept for jobs that name it, so the clone was not started here: run it with --here to start it here anyway.'

export interface InstanceCliDeps {
  home: string
  env: Record<string, string | undefined>
  cwd: string
  /** The time zone times are shown in (default: this computer's). */
  tz?: string
  write: (s: string) => void
  service: InstanceService
  instanceCaller?: InstanceCallerDeps
  /** Start one on a worker computer, as the owner signed in at the terminal: it goes through the dashboard service, which holds the jobs. */
  startRemoteAsOwner?: (body: { agent: string; task: string; title?: string; on: string; repo?: string; ref?: string; tool?: string; kind?: string; context?: ContextSpec }) => Promise<{ ok: true; instance: Instance } | { ok: false; error: string }>
  /** End its own copy on a worker, as the agent itself. */
  endRemoteAsAgent?: (id: string, bot: string) => Promise<{ ok: true } | { ok: false; error: string }>
  /** The same, as the agent itself starting a copy of ITSELF (no sign-in: the dashboard checks it is that agent calling from this computer). */
  startRemoteAsAgent?: (body: { agent: string; task: string; title?: string; on: string; repo?: string; ref?: string; tool?: string; kind?: string; bot: string; context?: ContextSpec }) => Promise<{ ok: true; instance: Instance } | { ok: false; error: string }>
  /** Where a copy would go when --on is left out: the router's pick, or null when it could not say (then it starts here, as before). */
  place?: () => Promise<{ computer: string; local: boolean; line: string } | { refused: string } | null>
  /** End one that runs on a worker, as the owner signed in at the terminal (through the dashboard service, which holds its job). */
  endRemoteAsOwner?: (id: string) => Promise<{ ok: true } | { ok: false; error: string }>
  now?: () => number
  /** The person's home folder and what exists on this computer, for the placement check (default: the real ones). */
  homeDir?: string
  exists?: (path: string) => boolean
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

/** Only the clone's own original agent (BOT_NAME) or the owner at a shell (no agent name) may read its thread; never a clone, never another agent. */
export function canReadThread(env: Record<string, string | undefined>, inst: Pick<Instance, 'agent'>): boolean {
  if (env.SEEYOURAI_INSTANCE) return false
  return !env.BOT_NAME || env.BOT_NAME === inst.agent
}

export async function runInstanceCli(args: string[], d: InstanceCliDeps): Promise<number> {
  const out = (s: string) => d.write(`${s}\n`)
  // The clone's card goes on the agent's own board in its space, not a new backlog/ in its folder (the daemon and `board` set this too).
  boardSpaces.useHome(d.home)
  const [verb, ...rest] = args
  const now = d.now ?? Date.now
  if (verb === 'start') {
    // Advisory: the wall is the clone's sandbox (no tmux socket). This only gives a clear refusal.
    const caller = d.env.SEEYOURAI_INSTANCE ? 'clone' : await callerInstance(process.pid, d.home, d.instanceCaller)
    if (caller === 'unknown') { out('refused: a clone is running and this caller could not be traced (end it, or wait for the tick to notice it is gone)'); return 1 }
    if (caller !== 'no') { out('a clone cannot start a clone'); return 1 }
    const p = parse(rest, ['task', 'task-file', 'title', 'fork-session', 'tool', 'tier', 'on', 'kind', 'repo', 'ref', 'context-from', 'context-messages', 'context-minutes', 'state'], ['here'])
    if (typeof p === 'string') { out(p); return 2 }
    if (p.v.task !== undefined && p.v['task-file'] !== undefined) { out('give --task or --task-file, not both'); return 2 }
    let task = p.v.task ?? ''
    if (p.v['task-file'] !== undefined) {
      try { task = await readFile(resolve(d.cwd, p.v['task-file']), 'utf8') } catch { out(`cannot read --task-file ${p.v['task-file']}`); return 2 }
      if (!task.trim()) { out(`--task-file ${p.v['task-file']} is empty`); return 2 }
    }
    if (task.replace(/\s+/g, ' ').trim().length > TASK_MAX) { out(`the task is over ${TASK_MAX} characters: shorten it`); return 2 }
    let context: ContextSpec | undefined
    if (p.v['context-from'] !== undefined) {
      const cf = parseContextFrom(p.v['context-from'])
      if (typeof cf === 'string') { out(cf); return 2 }
      const m = p.v['context-messages'] === undefined ? undefined : countFlag('--context-messages', p.v['context-messages'], 200)
      const mi = p.v['context-minutes'] === undefined ? undefined : countFlag('--context-minutes', p.v['context-minutes'], 7 * 24 * 60)
      if (typeof m === 'string') { out(m); return 2 }
      if (typeof mi === 'string') { out(mi); return 2 }
      context = { from: p.v['context-from'], ...(m ? { messages: m } : {}), ...(mi ? { minutes: mi } : {}) }
    } else if (p.v['context-messages'] !== undefined || p.v['context-minutes'] !== undefined) { out('--context-messages and --context-minutes go with --context-from web:<thread>'); return 2 }
    if (!task.trim() && !context) { out('say what it is for: --task "…" (or --task-file FILE), or start from a chat with --context-from web:<thread>'); return 2 }
    const kind = p.v.kind === undefined ? undefined : normalizeKind(p.v.kind)
    if (p.v.kind !== undefined && !kind) { out(`'${p.v.kind}' is not a kind of work: use ${WORK_KINDS.join(', ')}`); return 2 }
    // Without --title the service names it: say which name, and how to change it.
    const titleLine = (i: Instance) => `  title:   ${cloneTitle(i)}${p.v.title?.trim() ? '' : ` (named for you; change it with: seeyourai instance rename ${i.id} "short name")`}`
    let agent = p.pos[0]
    if (!agent) {
      try { agent = (await thisBot(undefined, { home: d.home, env: d.env, cwd: d.cwd })).name } catch { out('name the agent, or run this from the agent\'s own folder: seeyourai instance start AGENT --task "…"'); return 2 }
    }
    // --on left out: the router picks (a worker with a free slot first, this computer when none can). --tool, --tier and
    // --fork-session are things only a copy here can do, so they keep it here.
    let on = p.v.on
    // --here (or --on this-computer) = run it on this computer: the router is not asked.
    const forcedHere = p.b.has('here') || on?.trim().toLowerCase() === 'this-computer' || on?.trim().toLowerCase() === 'here'
    if (forcedHere) {
      if (p.b.has('here') && on !== undefined && !['this-computer', 'here'].includes(on.trim().toLowerCase())) { out('--here and --on WORKER contradict each other: use one'); return 2 }
      if (p.v.repo !== undefined) { out('--repo needs a worker computer (its commits are packed there and sent back): use --on WORKER, not --here'); return 2 }
      on = undefined
    }
    if (p.v.ref !== undefined && p.v.repo === undefined) { out('--ref requires --repo <url>'); return 2 }
    // A checkout lives on a worker (its commits are packed there and sent back), so the router is always asked, and a copy here is refused.
    const wantsRepo = p.v.repo !== undefined
    let sent = ''
    let contextCount = 0
    let contextText = ''
    if (context) {
      // Read it here too: to say what goes in, to refuse early (a secret, no such thread) and for the placement check below.
      const r = await loadRecentChat(d.home, agent, context, now())
      if (!r.ok) { out(r.error); return 1 }
      if (r.chat) { contextCount = r.chat.count; contextText = r.chat.text }
      else if (!task.trim()) { out(`nothing in ${context.from} is recent enough to start from (the last ${context.messages ?? RECENT_CHAT.messages} messages within ${context.minutes ?? RECENT_CHAT.minutes} minutes): give --task, or widen --context-minutes`); return 1 }
    }
    // A clone that is to read a file that exists only here stays here (the router would otherwise put it on a worker).
    const here = on === undefined && !wantsRepo && !forcedHere ? localOnlyPaths(`${task}\n${contextText}`, d.homeDir ?? homedir(), d.exists) : []
    if (wantsRepo && (p.v['fork-session'] || p.v.tier || (p.v.tool && p.v.tool !== 'claude'))) { out('--repo is for an instance on a worker (Claude Code): it takes neither --tier, --fork-session nor another --tool'); return 2 }
    // These never ask the router, so they would start here. An agent may not do that on a computer the owner keeps for jobs that name it.
    const unrouted = !!(p.v['fork-session'] || p.v.tier || (p.v.tool && !wantsRepo) || here.length)
    if (d.env.BOT_NAME && on === undefined && !forcedHere && unrouted && (await loadLocalJobs(d.home)).autoRoute === false) { out(KEPT_OUT); return 1 }
    if (on === undefined && !forcedHere && here.length && !p.v['fork-session'] && !p.v.tier && !p.v.tool) out(`${localPathLine(here)}.`)
    if (on === undefined && !forcedHere && !here.length && !p.v['fork-session'] && !p.v.tier && (!p.v.tool || wantsRepo) && d.place) {
      const pl = await d.place().catch(() => null)
      const picked = pl && !('refused' in pl) ? pl : null
      // No pick normally means "here". Not on a computer the owner keeps for jobs that name it: only --here does that.
      if (!picked && (await loadLocalJobs(d.home)).autoRoute === false) {
        out(`${pl && 'refused' in pl ? pl.refused : 'The dashboard service did not say where this clone can run'}. ${KEPT_OUT}`)
        return 1
      }
      if (picked && !picked.local) { on = picked.computer; sent = `${picked.line}.` }
      else if (picked?.line) out(`${picked.line}.`)
    }
    if (wantsRepo && on === undefined) { out('--repo needs a worker computer: no worker could take it. Name one with --on (seeyourai worker list).'); return 1 }
    if (on !== undefined) {
      if (p.v['fork-session'] || p.v.tier) { out('an instance on another computer takes neither --tier nor --fork-session yet'); return 2 }
      // An agent starts a copy of itself with its own hand; anyone else is the owner, signed in at this terminal.
      const own = !!d.env.BOT_NAME && d.env.BOT_NAME === agent && !!d.startRemoteAsAgent
      if (!own && !d.startRemoteAsOwner) { out('this build cannot start an instance on another computer from here'); return 1 }
      const body = { agent, task, ...(context ? { context } : {}), ...(p.v.title ? { title: p.v.title } : {}), on, ...(p.v.state ? { state: p.v.state } : {}), ...(p.v.repo ? { repo: p.v.repo } : {}), ...(p.v.ref ? { ref: p.v.ref } : {}), ...(p.v.tool ? { tool: p.v.tool } : {}), ...(kind ? { kind } : {}) }
      const rr = own ? await d.startRemoteAsAgent!({ ...body, bot: agent }) : await d.startRemoteAsOwner!(body)
      if (!rr.ok) { out(rr.error); return 1 }
      if (sent) out(sent)
      out(`Queued instance ${rr.instance.id} of ${rr.instance.agent} for ${on}${sent ? '' : ' (you named it with --on)'}. It starts when ${on} takes it: its chat and \`instance list\` say what it waits for until then.`)
      out('  where:   a worker computer, in the job sandbox: it cannot read this computer\'s seeyourai home folders (the agent\'s logs, data, mail, other bots), only the agent package it was sent. Run it here with --here if it must read those.')
      out('  browser: it cannot use your owner\'s own Chrome (Claude in Chrome), not even the one on that computer. A copy started with --here can use any Chrome connected to your owner\'s account, if your session has those tools.')
      out(titleLine(rr.instance))
      out(`  task:    ${rr.instance.task || '(none: it picks up the conversation)'}`)
      if (contextCount) out(`  context: the last ${contextCount} message${contextCount === 1 ? '' : 's'} of ${context!.from} (context/recent-chat.md)`)
      out(`  mail:    ${rr.instance.address}`)
      out(`  thread:  ${rr.instance.thread} (the agent's chat in the dashboard)`)
      if (rr.instance.card) out(`  card:    ${rr.instance.card.id}`)
      if (rr.instance.repo) out(`  repo:    ${rr.instance.repo}${rr.instance.ref ? ` @ ${rr.instance.ref}` : ''} (its commits come back when it ends: seeyourai job fetch ${rr.instance.job || rr.instance.remote?.job || '<job>'})`)
      out(`When your owner decides something in your chat that touches its task, pass it on: seeyourai job say ${rr.instance.id} "Decision: ..."${rr.instance.card ? ` and seeyourai board note ${rr.instance.card.id} "Decision: ..."` : ''}`)
      out(`End it with: seeyourai instance end ${rr.instance.id} (it stops on ${on} within a poll). Steer it: seeyourai job say ${rr.instance.id} "..."`)
      return 0
    }
    const r = await d.service.start({ agent, task, ...(context ? { context } : {}), ...(p.v.title ? { title: p.v.title } : {}), ...(p.v['fork-session'] ? { forkSession: p.v['fork-session'] } : {}), ...(p.v.tool ? { tool: p.v.tool } : {}), ...(p.v.tier ? { tier: p.v.tier } : {}), ...(kind ? { kind } : {}) })
    if (!r.ok) { out(r.error); return 1 }
    const i = r.instance
    out(`Started instance ${i.id} of ${i.agent} on this computer${forcedHere ? ' (you asked for --here)' : ''}.`)
    out(`  tool:    ${INSTANCE_TOOL_LABEL[i.tool ?? 'claude']}${i.tier ? ` (${i.tier} tier${i.model ? `, ${i.model}` : ''})` : ''}`)
    out(titleLine(i))
    out(`  task:    ${i.task || '(none: it picks up the conversation)'}`)
    if (contextCount) out(`  context: the last ${contextCount} message${contextCount === 1 ? '' : 's'} of ${context!.from}`)
    out(`  base:    ${i.base}`)
    out(`  mail:    ${i.address}`)
    out(`  thread:  ${i.thread} (the agent's chat in the dashboard)`)
    if (i.card) out(`  card:    ${i.card.id}`)
    out(`  pane:    tmux attach -t ${i.session}`)
    out(`When your owner decides something in your chat that touches its task, pass it on: seeyourai job say ${i.id} "Decision: ..."${i.card ? ` and seeyourai board note ${i.card.id} "Decision: ..."` : ''}`)
    out('Its tools (ask, propose, note, link, done) are answered by the dashboard service: keep it running.')
    return 0
  }
  if (verb === 'list') {
    const p = parse(rest, ['agent'], ['all', 'last'])
    if (typeof p === 'string') { out(p); return 2 }
    const list = await d.service.list({ ...(p.v.agent ? { agent: p.v.agent } : {}), all: p.b.has('all') })
    if (!list.length) { out('no instances running'); return 0 }
    for (const i of list) {
      const live = i.state === 'running' ? await d.service.activity(i).catch(() => ({}) as CloneActivity) : {} as CloneActivity
      const lim = live.planLimit
      out(`${i.id}  ${i.agent}  ${live.waiting ? `waiting (${live.waiting})` : i.state}${lim ? ` (${limitWords(lim, now())})` : ''}  ${instanceAge(i, now())}  ${i.card?.id ?? '-'}  ${i.task}`)
      if (p.b.has('last') && canReadThread(d.env, i)) {
        const last = cloneLastLine(await chatOf(d.home, i.agent).read(i.thread, 20).catch(() => []), i.id, i.agent, d.tz)
        out(`    last: ${last || '(no messages yet)'}`)
      }
    }
    return 0
  }
  if (verb === 'show') {
    const p = parse(rest, ['messages'], [])
    if (typeof p === 'string') { out(p); return 2 }
    const id = p.pos[0]
    if (!id) { out('usage: seeyourai instance show <i-id> [--messages N]'); return 2 }
    const n = p.v.messages === undefined ? LOG_DEFAULT : countFlag('--messages', p.v.messages, LOG_MAX)
    if (typeof n === 'string') { out(n); return 2 }
    const inst = await d.service.get(id)
    if (!inst) { out(`no instance ${id}`); return 1 }
    if (!canReadThread(d.env, inst)) { out(`refused: instance ${id} is a clone of ${inst.agent}; only ${inst.agent} and the owner may read its thread`); return 1 }
    // The thread is on this computer even for a clone that runs on a worker (its words come back to the primary).
    const lines = cloneLog(await chatOf(d.home, inst.agent).read(inst.thread, n).catch(() => []), inst.id, inst.agent, n, d.tz)
    out(`Instance ${inst.id} of ${inst.agent} (${inst.state}${inst.remote ? `, on ${inst.remote.worker}` : ''}): ${inst.task || '(no task)'}`)
    out(lines.length ? `Its thread with the owner, last ${lines.length}:` : 'Its thread is empty so far.')
    for (const l of lines) out(`  ${l}`)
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
    const r = await d.service.end(id, { by: 'the owner', owner: true, reason: 'ended from the command line' })
    if (!r.ok) { out(r.error); return 1 }
    out(`Ended instance ${id}.`)
    return 0
  }
  if (verb === 'rename') {
    const id = rest[0]
    if (!id || rest.length !== 2) { out('usage: seeyourai instance rename <i-id> "<title>"'); return 2 }
    const inst = await d.service.get(id)
    if (!inst) { out(`no instance ${id}`); return 1 }
    if (!canReadThread(d.env, inst)) { out(`refused: instance ${id} is a clone of ${inst.agent}; only ${inst.agent} and the owner rename it (a clone uses its rename tool)`); return 1 }
    const r = await d.service.rename(id, rest[1], { by: 'the CLI' })
    if (!r.ok) { out(r.error); return 1 }
    out(`Renamed instance ${id}: ${cloneTitle(r.instance)}`)
    return 0
  }
  if (verb === 'continue') {
    const id = rest[0]
    if (!id) { out('usage: seeyourai instance continue <i-id>'); return 2 }
    // It starts a clone, so the same refusal as start.
    const caller = d.env.SEEYOURAI_INSTANCE ? 'clone' : await callerInstance(process.pid, d.home, d.instanceCaller)
    if (caller !== 'no') { out(caller === 'unknown' ? 'refused: a clone is running and this caller could not be traced' : 'a clone cannot start a clone'); return 1 }
    if ((await d.service.get(id))?.remote) { out(`${id} ran on another computer: continue it from its chat in the dashboard`); return 1 }
    const r = await d.service.continue(id, { by: 'the CLI' })
    if (!r.ok) { out(r.error); return 1 }
    out(`Continued ${id} as a NEW clone, ${r.instance.id}${r.instance.remote ? ` on ${r.instance.remote.worker}` : ''}: it is given the old chat to read; the old session is gone.`)
    out(`  thread:  ${r.instance.thread} (the agent's chat in the dashboard)`)
    if (r.instance.card) out(`  card:    ${r.instance.card.id}`)
    return 0
  }
  out('usage: seeyourai instance start [AGENT] (--task "…" | --task-file FILE) [--context-from web:THREAD] [--title "short name"] [--kind K] [--tool T | --tier T] [--fork-session ID] [--on WORKER | --here] | list [--agent A] [--all] [--last] | show ID [--messages N] | end ID | rename ID "title" | continue ID')
  return verb ? 2 : 0
}
