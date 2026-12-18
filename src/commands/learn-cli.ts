// `seeyourai learn <rule>`: teach an agent (docs/design/teach-an-agent.md). The agent (or the owner) proposes one rule; the
// owner sees the before/after on a card in the dashboard and taps Accept. Nothing here can accept: an agent never accepts its own change.
//
//   learn <rule> [--agent X] [--why "..."] [--title "..."]   propose a rule (--title: a one-line title for the feed) for the agent's root instructions file (## Taught)
//   learn undo <c-id> [--agent X]            propose the reverse of an accepted change, as a new card
//   learn generalize-result <agent> <c-id> --card <card> --nonce <n> --file <path>   the Host's rewrite of a line the owner asked to make general; it waits on the owner as a before/after; for a revision the owner asked for (Request changes) it replaces the waiting rewrite on the same card
//   learn history [--agent X] [--since DATE] every proposal and decision, from the agent's own growth log

import { readFile } from 'node:fs/promises'
import { boardBot } from './board-cli.ts'
import { client, flags, Stop, type JobCliDeps } from './job-cli.ts'
import { growthLine, type GrowthEntry } from '../lib/jobs/teach.ts'
import type { ChangeRecord } from '../lib/jobs/brain-changes.ts'

export async function runLearnCli(args: string[], d: JobCliDeps): Promise<number> {
  try {
    return await dispatch(args, d)
  } catch (e) {
    d.write(`seeyourai: ${e instanceof Error ? e.message : String(e)}\n`)
    return e instanceof Stop ? e.code : 1
  }
}

const show = (r: { change: ChangeRecord; diff?: { file: string; before: string; after: string } | null }, d: JobCliDeps) => {
  d.write(`proposed ${r.change.id}: ${r.change.op === 'add' ? 'add' : 'remove'} one rule ${r.change.op === 'add' ? 'under' : 'from'} ## Taught in ${r.diff?.file ?? 'the instructions'}\n`)
  if (r.diff) d.write(`--- before ---\n${r.diff.before || '(no ## Taught section yet)'}\n--- after ---\n${r.diff.after}\n---\n`)
  d.write('Nothing is written yet. The owner accepts it on the agent\'s card in the dashboard (signed in); you cannot accept your own change.\n')
}

async function dispatch(args: string[], d: JobCliDeps): Promise<number> {
  const f = flags(args, ['agent', 'why', 'title', 'since', 'card', 'file', 'nonce'], [])
  const [first, ...rest] = f.pos
  // The Host names the agent whose line it is, so it needs no BOT_NAME of that agent.
  const agent = first === 'generalize-result' ? (rest[0] ?? '') : f.v.agent ?? d.env.BOT_NAME ?? (await boardBot(undefined, { home: d.home, env: d.env, cwd: d.cwd })).name
  const api = await client(d)
  if (first === 'generalize-result') {
    const id = rest[1]
    if (!agent || !id || !f.v.card || !f.v.nonce || !f.v.file) throw new Stop('usage: seeyourai learn generalize-result <agent> <c-id> --card <card id> --nonce <nonce on the card> --file <path to the new text>')
    const text = await readFile(f.v.file, 'utf8').catch(() => { throw new Stop(`cannot read ${f.v.file}`) })
    const r = await api('POST', `/api/brain-changes/${encodeURIComponent(id)}/generalize-result`, { bot: agent, card: f.v.card, nonce: f.v.nonce, text, ...(f.v.title ? { title: f.v.title } : {}) }) as { change: ChangeRecord; revised?: true }
    d.write(r.revised ? `revised ${r.change.id} (revision ${r.change.generalizes?.rev ?? '?'}) in place of its last text. Nothing changes until the owner accepts it on ${agent}'s Memory & learning page; the card closes then.\n` : `proposed ${r.change.id} in place of ${id}. Nothing changes until the owner accepts it on ${agent}'s Memory & learning page; the card closes then.\n`)
    return 0
  }
  if (first === 'history') {
    const since = f.v.since ? Date.parse(f.v.since) : undefined
    if (since !== undefined && Number.isNaN(since)) throw new Stop(`--since: say a date like 2026-12-01, not ${JSON.stringify(f.v.since)}`)
    const all = (await api('GET', `/api/brain-changes/growth?bot=${encodeURIComponent(agent)}`)).growth as GrowthEntry[]
    const list = since === undefined ? all : all.filter(e => e.t >= since)
    d.write(list.length ? list.map(growthLine).join('\n') + '\n' : `no growth recorded for ${agent}\n`)
    return 0
  }
  if (first === 'undo') {
    const id = rest[0]
    if (!id) throw new Stop('which change? seeyourai learn undo <c-id>')
    show(await api('POST', `/api/brain-changes/learn`, { bot: agent, undo: id, trigger: 'undo' }) as never, d)
    return 0
  }
  const rule = f.pos.join(' ').trim()
  if (!rule) throw new Stop('usage: seeyourai learn <rule> [--why "..."] [--title "..."] | learn undo <c-id> | learn history [--since DATE]  [--agent NAME]')
  show(await api('POST', '/api/brain-changes/learn', { bot: agent, rule, ...(f.v.why ? { why: f.v.why } : {}), ...(f.v.title ? { title: f.v.title } : {}) }) as never, d)
  return 0
}
