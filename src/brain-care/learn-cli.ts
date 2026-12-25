// `seeyourai learn <rule>`: teach an agent (docs/design/teach-an-agent.md). The agent (or the owner) proposes one rule; the
// owner sees the before/after on a card in the dashboard and taps Accept. An agent never accepts its own change; a rule it took from its
// owner's own words (--said) is put in force by the daemon, when the daemon finds those words in the owner's own message.
//
//   learn <rule> [--agent X] [--said "..."] [--why "..."]   propose a rule for the agent's root instructions file (## Taught)
//   learn list [--agent X]                   the rules in force that came from learn, and the proposals that wait
//   learn undo <c-id> [--agent X]            propose the reverse of an accepted change, as a new card
//   learn show <c-id> [--agent X]            one change in the agent's queue: state, text, why, who proposed it, when
//   learn withdraw <c-id> [--agent X]        take back a proposal of the agent's own while it is still queued (kept as withdrawn)
//   learn replace <c-id> --file <path>|-     a new text for a proposal of the agent's own that still waits, on the same card (- or no --file: stdin)
//   learn generalize-result <agent> <c-id> --card <card> --nonce <n> --file <path>   the Steward's rewrite of a line the owner asked to make general; it waits on the owner as a before/after; for a revision the owner asked for (Change it…) it replaces the waiting rewrite on the same card
//   learn history [--agent X] [--since DATE] every proposal and decision, from the agent's own growth log

import { readFile } from 'node:fs/promises'
import { thisBot } from '../agents/index.ts'
import { client, flags, type JobCliDeps, Stop } from '../workers/index.ts'
import { proposalHref } from '../lib/core/proposal-link.ts'
import { botTabHref } from '../lib/core/bot-tabs.ts'
import { commandLike, growthLine, visible, type GrowthEntry, type LearnedList } from '../brain/teach.ts'
import type { ChangeRecord } from '../brain/brain-changes.ts'

export interface LearnCliDeps extends JobCliDeps { /** What is piped in; null at a terminal. Absent: this program's own. */ stdin?: () => Promise<string | null> }

const piped = async (): Promise<string | null> => (process.stdin.isTTY ? null : Bun.stdin.text())

export async function runLearnCli(args: string[], d: LearnCliDeps): Promise<number> {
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
  if (r.change.waits) d.write(`Why it waits, as your owner reads it: ${visible(r.change.waits)}\n`)
  // One accepted at once (BOT_LEARN_AUTO) has nothing left to open.
  if (r.change.state === 'queued') d.write(`Give your owner this link to it, as it is and not as code: ${proposalHref(r.change.agent, r.change.id)}\n`)
}

/** What an agent reads when its owner's words put a rule in force: what to say to them, with the page that has the Undo. */
const inForce = (agent: string, c: ChangeRecord): string =>
  `in force now (${c.id}): ${visible(c.content)}\nIt is what your owner said, so it did not wait for a yes. Tell them in one line what you will do from now on, with this link, where they can undo it: ${botTabHref(agent, 'memory')}\n`

export const LEARN_USAGE = [
  'usage: seeyourai learn <rule> [--said "..."] [--why "..."]   propose a rule; --said is your owner\'s own words, exactly as they wrote them',
  '       seeyourai learn list                    your rules in force from learn, and your proposals that wait',
  '       seeyourai learn show <c-id>             one change: state, text, why, who proposed it, when',
  '       seeyourai learn withdraw <c-id>         take back your own proposal while it is still queued',
  '       seeyourai learn replace <c-id> --file <path>   a new text for your own proposal while it waits (or pipe the text in)',
  '       seeyourai learn undo <c-id>             propose the reverse of an accepted change',
  '       seeyourai learn history [--since DATE]  every proposal and decision',
  '       (each takes --agent NAME)',
].join('\n')

const when = (t: number | undefined): string => t === undefined ? '' : new Date(t).toISOString().replace('T', ' ').slice(0, 16) + ' UTC'

/** What `learn show` prints: one field a line, control characters dropped. */
export function changeLines(c: ChangeRecord): string {
  const who = (s: string): string => s === 'owner' ? 'the owner' : s
  const rows: [string, string | undefined][] = [
    ['change', c.id], ['state', c.state],
    ['what', c.kind === 'instructions' ? `${c.op === 'add' ? 'add' : 'remove'} one rule ${c.op === 'add' ? 'under' : 'from'} ## Taught in ${c.file ?? 'the instructions'}` : `${c.op} ${c.kind} '${c.name}'`],
    ['text', c.state === 'quarantined' ? '(held outside input: the owner reads it in the dashboard)' : c.content],
    ['why', c.why], ['waits because', c.state === 'queued' ? c.waits : undefined], ['owner said', c.said?.rule === c.content ? c.said.text : undefined], ['proposed by', who(c.source)], ['proposed', when(c.createdAt)],
    ['version', c.revised ? String(c.revised.n) : undefined], ['owner asks', c.asked?.words],
    ['undoes', c.undoes],
    [c.state === 'withdrawn' ? 'withdrawn' : 'decided', when(c.decidedAt)],
    ['withdrawn by', c.withdrawnBy ? who(c.withdrawnBy) : undefined],
    ['reason', c.reason],
  ]
  return rows.filter(([, v]) => v).map(([k, v]) => `${(k + ':').padEnd(14)}${visible(v!)}`).join('\n') + '\n'
}

const changeId = (verb: string, id: string | undefined): string => {
  if (!id || !/^c-[0-9a-f]{8}$/.test(id)) throw new Stop(`which change? seeyourai learn ${verb} <c-id> (like c-1234abcd)`)
  return id
}

async function dispatch(args: string[], d: LearnCliDeps): Promise<number> {
  const f = flags(args, ['agent', 'said', 'why', 'since', 'card', 'file', 'nonce'], [])
  const [first, ...rest] = f.pos
  // The Steward names the agent whose line it is, so it needs no BOT_NAME of that agent.
  const agent = first === 'generalize-result' ? (rest[0] ?? '') : f.v.agent ?? d.env.BOT_NAME ?? (await thisBot(undefined, { home: d.home, env: d.env, cwd: d.cwd })).name
  const api = await client(d)
  if (first === 'generalize-result') {
    const id = rest[1]
    if (!agent || !id || !f.v.card || !f.v.nonce || !f.v.file) throw new Stop('usage: seeyourai learn generalize-result <agent> <c-id> --card <card id> --nonce <nonce on the card> --file <path to the new text>')
    const text = await readFile(f.v.file, 'utf8').catch(() => { throw new Stop(`cannot read ${f.v.file}`) })
    const r = await api('POST', `/api/brain-changes/${encodeURIComponent(id)}/generalize-result`, { bot: agent, card: f.v.card, nonce: f.v.nonce, text }) as { change: ChangeRecord; revised?: true }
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
  // Only the bare word: `learn list the risks first` is a rule, and with --said or --why it was meant as one (and is refused).
  if (first === 'list' && !rest.length && f.v.said === undefined && f.v.why === undefined) {
    const { list } = await api('GET', `/api/brain-changes/growth?bot=${encodeURIComponent(agent)}&list=1`) as { list?: LearnedList }
    if (!list) throw new Stop('the service on this computer is older than this command: restart it and try again')
    const lines = [
      ...list.rules.map(r => `${r.id}  in force  ${visible(r.rule)}`),
      ...list.waiting.map(r => `${r.id}  waiting   ${r.op === 'archive' ? 'remove: ' : ''}${visible(r.rule)}`),
    ]
    d.write(lines.length ? lines.join('\n') + '\n' : `${agent} has no rules from learn, and no proposals waiting\n`)
    return 0
  }
  if (first === 'show') {
    const id = changeId('show', rest[0])
    const r = await api('GET', `/api/brain-changes/${encodeURIComponent(id)}?bot=${encodeURIComponent(agent)}`) as { change: ChangeRecord }
    d.write(changeLines(r.change))
    return 0
  }
  if (first === 'withdraw') {
    const id = changeId('withdraw', rest[0])
    const r = await api('POST', `/api/brain-changes/${encodeURIComponent(id)}/withdraw`, { bot: agent }) as { change: ChangeRecord }
    d.write(`withdrew ${r.change.id}. It stays in ${agent}'s history as withdrawn; the owner no longer sees it as waiting.\n`)
    return 0
  }
  if (first === 'replace') {
    const id = changeId('replace', rest[0])
    if (rest.length > 1) throw new Stop('put the new text in a file, or pipe it in: seeyourai learn replace <c-id> --file <path>')
    // Said here, not only by the server: `--agent` is for looking and proposing, never for another agent's words.
    if (d.env.BOT_NAME && d.env.BOT_NAME !== agent) throw new Stop(`${id} is ${agent}'s: only ${agent} itself can send a new version of it`)
    const text = f.v.file && f.v.file !== '-' ? await readFile(f.v.file, 'utf8').catch(() => { throw new Stop(`cannot read ${f.v.file}`) }) : await (d.stdin ?? piped)()
    if (!text?.trim()) throw new Stop('there is no new text: seeyourai learn replace <c-id> --file <path>, or pipe the text in')
    const r = await api('POST', `/api/brain-changes/${encodeURIComponent(id)}/replace`, { bot: agent, text }) as { change: ChangeRecord }
    d.write(`${r.change.id} now holds version ${r.change.revised?.n ?? '?'} on the same card. Nothing is saved until your owner accepts it.\nGive your owner this link to it, as it is and not as code: ${proposalHref(r.change.agent, r.change.id)}\n`)
    return 0
  }
  if (first === 'undo') {
    const id = rest[0]
    if (!id) throw new Stop('which change? seeyourai learn undo <c-id>')
    show(await api('POST', `/api/brain-changes/learn`, { bot: agent, undo: id, trigger: 'undo' }) as never, d)
    return 0
  }
  const rule = f.pos.join(' ').trim()
  if (!rule) throw new Stop(LEARN_USAGE)
  // `learn shwo c-1234abcd` is a mistyped command: refuse it here, before it becomes a card the owner has to decline.
  const cmd = commandLike(rule)
  if (cmd !== null) throw new Stop(`"${visible(cmd)}" is not a learn command, and not a rule: nothing was proposed.\n${LEARN_USAGE}`)
  const r = await api('POST', '/api/brain-changes/learn', { bot: agent, rule, ...(f.v.said ? { said: f.v.said } : {}), ...(f.v.why ? { why: f.v.why } : {}) }) as { change: ChangeRecord; saved?: true }
  if (r.saved) d.write(inForce(agent, r.change))
  else show(r, d)
  return 0
}
