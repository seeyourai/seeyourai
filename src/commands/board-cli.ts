// `seeyourai board <verb>`: how a bot changes its own board. A thin layer over lib/bot/board.ts,
// the same code the dashboard's routes use, so a change is written as a valid Backlog.md card
// and then logged in the bot's feed (lib/bot/board-feed.ts) as made by the bot. Editing a card
// file by hand still works, and is logged too, by the compare that makes the feed.
//
//   list [--all] [--mine]                         the cards, grouped by status, furthest along first
//   show <id>                            one card in full
//   add "<title>" [--why W] [--status S] [--priority P] [--description D] [--assignee A] [--labels L] [--kind K]
//   (add, start, done and move may take --why "<reason>", for add: who asked, in their words; --reason is the same flag.
//    The reason is kept on the card and on its feed line.)
//   start <id> [--as WORKER]             move it to In Progress, and assign it to the bot (or WORKER)
//   note <id> "<text>"                   add a dated note to the card
//   done <id> [--force]                  move it to Done (a card with a pull request needs it merged or green; --force overrides, with a note)
//   move <id> "<status>"                 move it to another status
//   queue <id> --top | --after <otherId> | --position <n>   its place among the cards with its status
//   idea "<title>" [--description D]     note an idea (a Backlog.md draft), not in the queue yet
//   accept <id>                          accept an idea into the queue (it gets a task id)
//   link <id> <url> [--label L] [--remove]   attach a web link (a pull request, a doc) to the card, or take it off
//   add and done may take --link <url> (repeat for more)
//   summary [--json]                     what is going on across EVERY bot's board (all computers): in progress, done in the last 24h, waiting on the person
//   usage --rebuild-turns [--bot NAME]                                                     rewrite an agent's turn lines from its transcripts with the current card attribution (owner, or the agent itself)
//   usage [<id>] [--by agent|label|kind|model|where|session] [--since 7d] [--outliers] [--json]         what a card cost in LLM use: tokens and dollars, summed over its jobs
//   prefix [NEW] [--dry-run]             show the board's id prefix, or rename it (task-12 becomes sya-12; the old ids keep working)
//   edit <id> [--title T] [--description D] [--priority P] [--assignee A] [--labels L] [--kind K] [--dependencies D]
//   commit "<what>" --who you|agent --due <date> --from <message id>   a commitment from the owner's own message (board-commit-cli.ts)
//   snooze <id> --until <date> | drop <id> [--why W] | quiet <id>      a commitment's later date, drop, or stop asking
//
// Which bot: `--bot <name>`, else the BOT_NAME / BOT_DIR a bot's session has, else the bot whose
// folder the current directory is in. This file takes the clock, the environment and the
// directory as parameters and returns the text, so a test runs it without a process.

import type { PrCheckOpts } from '../lib/bot/board-pr-checks.ts'
import { realpath } from 'node:fs/promises'
import { sep } from 'node:path'
import { botRefs, resolveBotRef, type BotRef } from '../lib/bot/bot-roster.ts'
import { BoardError, HUMAN, HUMAN_NAMES, changeBoard, defaultPrefix, isDone, isStoppedByYou, loadBoard, resolveCardId, type Board, type BoardAction, type BoardTask } from '../lib/bot/board.ts'
import type { FeedLimits } from '../lib/bot/board-feed.ts'
import { gatherSummary, summaryJson, summaryText, type RemoteWork } from './board-summary.ts'
import { loadSpaces } from '../lib/bot/board-all.ts'
import { boardDir, boardFor, boardsRootOf, noteBot, setBoardsRoot } from '../lib/bot/board-spaces.ts'
import { renameBoardPrefix, type PrefixResult } from '../lib/bot/board-prefix.ts'
import { KINDS_HINT, kindOfLabels, parseKindFlag, withKind } from '../lib/bot/work-kind.ts'
import { cardUsage } from '../lib/bot/board-usage.ts'
import { rebuildTurnUsage } from '../lib/bot/board-usage-turns.ts'
import { rebuildText, reportText, usageJson, usageText } from './board-usage-text.ts'
import { runUsage, type UsageAsk } from './board-usage-run.ts'
import type { UsageReport } from '../lib/bot/board-usage-report.ts'
import { accessRefusal, mayUse } from '../lib/bot/board-access.ts'
import { COMMITMENT_FLAGS, COMMITMENT_VERBS, CommitRefusal, commitAgentRefusal, commitmentSessionRefusal, runCommitmentVerb, type CommitmentVerb } from './board-commit-cli.ts'
import type { PeopleHere } from '../lib/bot/commitment-owner.ts'
import { alertClock } from '../lib/claude/auth-health.ts'
import { loadGlobalConfig } from '../lib/channels/operator.ts'

export interface BoardCliDeps {
  /** The harness home: where bots are declared. */
  home: string
  env: Record<string, string | undefined>
  cwd: string
  now: () => Date
  /** The feed file's limits; a test passes small ones. */
  feed?: FeedLimits
  /** How a card's pull request is checked before Done (gh, clock, cache); a test passes its own. */
  prChecks?: PrCheckOpts
  /** The other computers' work, for `summary` (the dashboard's /api/board/work); absent = this computer only. */
  remote?: () => Promise<RemoteWork | null>
  /** Which agents may read every board's usage (the owner decides); absent = none, an agent reads its own board's. */
  steward?: (agent: string) => boolean
  /** Test seam for the agent's transcripts (`board usage` brings its turn slices up to date first). */
  turns?: UsageAsk['turns']
  /** Test seam: who has a person record on this computer (the default reads its sign-in file). */
  people?: () => Promise<PeopleHere>
}

export interface BoardCliResult { text: string; code: number }

export class CliError extends Error {}

const VERBS = ['list', 'show', 'add', 'start', 'note', 'done', 'move', 'edit', 'queue', 'idea', 'accept', 'link', 'prefix', 'summary', 'usage', ...COMMITMENT_VERBS]

// ---------------------------------------------------------------- arguments

interface Parsed { pos: string[]; vals: Record<string, string[]>; flags: Set<string> }

/** `--name value` and `--name=value` (a name may repeat), `--all`-style flags; anything else is a positional. */
function parseFlags(args: string[], values: string[], flags: string[]): Parsed {
  const out: Parsed = { pos: [], vals: {}, flags: new Set() }
  for (let i = 0; i < args.length; i++) {
    const a = args[i]!
    if (!a.startsWith('--') || a === '--') { out.pos.push(a); continue }
    const eq = a.indexOf('=')
    const name = a.slice(2, eq < 0 ? undefined : eq)
    if (flags.includes(name)) { out.flags.add(name); continue }
    if (!values.includes(name)) throw new CliError(`unknown flag --${name}`)
    const v = eq >= 0 ? a.slice(eq + 1) : args[++i]
    if (v === undefined) throw new CliError(`--${name} needs a value`)
    ;(out.vals[name] ??= []).push(v)
  }
  return out
}

const one = (p: Parsed, name: string): string | undefined => {
  const v = p.vals[name]
  if (v && v.length > 1) throw new CliError(`--${name} given more than once`)
  return v?.[0]
}

/** A list flag: repeated and/or comma-separated. `none` (or an empty value) on its own clears the list. undefined = not given. */
function listOf(p: Parsed, name: string): string[] | undefined {
  const raw = p.vals[name]
  if (!raw) return undefined
  const items = raw.flatMap(v => v.split(',')).map(x => x.trim()).filter(Boolean)
  return items.length === 1 && items[0]!.toLowerCase() === 'none' ? [] : items
}

/** `human` and `@human` are the person; any other name gets its @. */
const assignees = (xs: string[]): string[] => xs.map(x => {
  const bare = x.replace(/^@/, '')
  return HUMAN_NAMES.includes(bare.toLowerCase()) ? HUMAN : `@${bare}`
})

// ---------------------------------------------------------------- which bot

async function real(p: string): Promise<string> {
  return realpath(p).catch(() => p)
}

/** The bot a command is about: --bot, the session's own env, or the folder you are in. */
export async function boardBot(flag: string | undefined, d: Pick<BoardCliDeps, 'home' | 'env' | 'cwd'>): Promise<BotRef> {
  const roster = { seeyouraiHome: d.home, includeDeclared: true as const }
  if (flag) {
    return (await resolveBotRef(flag, roster)) ?? (() => { throw new CliError(`unknown agent '${flag}' (seeyourai agent list)`) })()
  }
  if (d.env.BOT_NAME && d.env.BOT_DIR) {
    // The roster is not read on this path, so tell the board lookup whose folder this is: a folder not named after its agent would miss the space it was given.
    noteBot(d.env.BOT_DIR, d.env.BOT_NAME)
    return { name: d.env.BOT_NAME, dir: d.env.BOT_DIR, session: d.env.BOT_NAME }
  }
  const here = await real(d.cwd)
  let best: BotRef | undefined
  let bestDir = ''
  for (const r of await botRefs(roster)) {
    const dir = await real(r.dir)
    if ((here === dir || here.startsWith(dir + sep)) && dir.length > bestDir.length) { best = r; bestDir = dir }
  }
  return best ?? (() => { throw new CliError('which agent? Run this from the agent\'s folder, or pass --bot <name>') })()
}

// ---------------------------------------------------------------- finding things

/** The card an id names (see resolveCardId): a task, or an idea for the verbs that take one. */
function cardIn(board: Board, input: string | undefined, o: { ideas?: boolean; verb?: string } = {}): BoardTask {
  if (!input) throw new CliError('which card? give its id (seeyourai board list)')
  const r = resolveCardId(board.tasks, board.ideas ?? [], input, board.prefix, board.prefixAliases)
  if ('error' in r) throw new CliError(r.error)
  if (r.idea && !o.ideas) throw new CliError(`${r.card.id} is an idea, not in the queue yet: accept it first (seeyourai board accept ${r.card.id})`)
  return r.card
}

/** An idea (a draft): by its DRAFT-n id, or by its number when no task has it too. */
function ideaIn(board: Board, input: string | undefined): BoardTask {
  if (!input) throw new CliError('which idea? give its id (seeyourai board list shows the ideas)')
  const r = resolveCardId(board.tasks, board.ideas ?? [], input, board.prefix, board.prefixAliases, 'ideas')
  if ('error' in r) throw new CliError(r.error)
  return r.card
}

function statusIn(board: Board, input: string): string {
  const hit = board.statuses.find(s => s.toLowerCase() === input.trim().toLowerCase())
  if (!hit) throw new CliError(`no status ${JSON.stringify(input.slice(0, 40))}; this board has: ${board.statuses.join(', ')}`)
  return hit
}

// ---------------------------------------------------------------- showing

const tags = (t: BoardTask): string => [t.priority && t.priority.toLowerCase() !== 'none' ? `[${t.priority.toLowerCase()}]` : '', isStoppedByYou(t) ? '[stopped by the owner: leave it]' : '', ...t.assignee].filter(Boolean).join(' ')

function listText(board: Board, all: boolean): string {
  // Furthest along first: what is being worked on, then what is next. Done cards only on request.
  const lanes = [...board.statuses].reverse().filter(s => all || !isDone(s, board.statuses))
  const out: string[] = []
  for (const s of lanes) {
    const cards = board.tasks.filter(t => t.status === s)
    if (!cards.length) continue
    out.push(`${s}:`, ...cards.map(t => `  ${t.id}  ${t.title}${tags(t) ? `  ${tags(t)}` : ''}`))
  }
  if (board.ideas?.length) out.push('Ideas:', ...board.ideas.map(t => `  ${t.id}  ${t.title}`))
  if (board.warnings?.length) out.push('', ...board.warnings.map(w => `warning: ${w}`))
  return out.length ? out.join('\n') : 'No cards.'
}

function showText(t: BoardTask): string {
  const out = [`${t.id}  ${t.title}`, `Status: ${t.status}`]
  if (t.priority && t.priority.toLowerCase() !== 'none') out.push(`Priority: ${t.priority.toLowerCase()}`)
  if (t.assignee.length) out.push(`Assignee: ${t.assignee.join(', ')}`)
  if (t.labels.length) out.push(`Labels: ${t.labels.join(', ')}`)
  if (t.dependencies.length) out.push(`Depends on: ${t.dependencies.join(', ')}`)
  if (t.created) out.push(`Created: ${t.created}`)
  if (t.updated) out.push(`Updated: ${t.updated}`)
  if (t.description) out.push('', 'Description:', t.description)
  if (t.links?.length) out.push('', 'Links:', ...t.links.map(l => `  ${l.url}${l.label ? `  (${l.label})` : ''}`))
  if (t.notes) out.push('', 'Notes:', t.notes)
  if (t.comments.length) out.push('', 'Comments:', ...t.comments.map(c => `  ${c.created}  ${c.author}: ${c.body.replace(/\s+/g, ' ')}`))
  return out.join('\n')
}

// ---------------------------------------------------------------- the verbs

export async function runBoard(args: string[], d: BoardCliDeps): Promise<BoardCliResult> {
  try {
    return { text: await dispatch(args, d), code: 0 }
  } catch (e) {
    if (e instanceof CliError || e instanceof BoardError || e instanceof CommitRefusal) return { text: `seeyourai board: ${e.message}`, code: 1 }
    throw e
  }
}

async function dispatch(args: string[], d: BoardCliDeps): Promise<string> {
  setBoardsRoot(boardsRootOf(d.home))
  const verb = args[0]
  if (!verb || !VERBS.includes(verb)) throw new CliError(`${verb ? `unknown verb '${verb}'. ` : ''}usage: seeyourai board ${VERBS.join('|')} (seeyourai board --help)`)
  const rest = args.slice(1)
  if (verb === 'summary') {
    const sp = parseFlags(rest, [], ['json'])
    if (sp.pos.length) throw new CliError("too many arguments for 'summary'")
    const s = await gatherSummary({ home: d.home, now: d.now, remote: d.remote, asAgent: d.env.BOT_NAME?.trim() || undefined })
    return sp.flags.has('json') ? JSON.stringify(summaryJson(s), null, 2) : summaryText(s)
  }
  const up = verb === 'usage' ? parseFlags(rest, ['bot', 'by', 'since'], ['json', 'outliers', 'rebuild-turns']) : null
  if (up?.flags.has('rebuild-turns')) {
    if (up.pos.length) throw new CliError("--rebuild-turns takes no card id")
    const caller = d.env.BOT_NAME?.trim() || undefined
    const name = one(up, 'bot') ?? caller
    const refs = await botRefs({ seeyouraiHome: d.home, includeDeclared: true })
    const ref = name ? refs.find(r => r.name.toLowerCase() === name.toLowerCase()) : undefined
    if (!name) throw new CliError('--rebuild-turns needs --bot NAME')
    if (!ref) throw new CliError(`no agent named '${name}'`)
    if (caller && caller.toLowerCase() !== ref.name.toLowerCase()) throw new CliError('an agent may rebuild only its own turn lines')
    const r = await rebuildTurnUsage(ref.dir, ref.name, { now: d.now(), home: d.home, ...d.turns })
    return rebuildText(r)
  }
  if (up && !up.pos.length) {
    // Grouped usage across boards: --by, --since, --outliers, --json. A card id (below) is one card's.
    const caller = d.env.BOT_NAME?.trim() || undefined
    const r = await runUsage({ home: d.home, now: d.now(), asAgent: caller, steward: caller ? d.steward?.(caller) === true : false, by: one(up, 'by'), since: one(up, 'since'), bot: one(up, 'bot'), turns: d.turns }).catch(e => { throw new CliError(e instanceof Error ? e.message : String(e)) })
    return up.flags.has('json') ? JSON.stringify(r, null, 2) : reportText(r as UsageReport, up.flags.has('outliers'))
  }
  const edits = verb === 'edit'
  const p = parseFlags(rest, ['bot', ...(COMMITMENT_FLAGS[verb as CommitmentVerb] ?? []), ...(verb === 'start' ? ['as'] : []), ...(['add', 'start', 'done', 'move'].includes(verb) ? ['why', 'reason'] : []), ...(verb === 'add' || edits ? ['description', 'priority', 'assignee', 'labels', 'kind'] : []), ...(verb === 'add' ? ['status'] : []), ...(verb === 'add' || verb === 'done' ? ['link'] : []), ...(verb === 'link' ? ['label'] : []),
    ...(edits ? ['title', 'dependencies'] : []), ...(verb === 'idea' ? ['description'] : []), ...(verb === 'queue' ? ['after', 'position'] : [])], verb === 'list' ? ['all', 'mine'] : verb === 'usage' ? ['json'] : verb === 'done' || verb === 'move' ? ['force'] : verb === 'prefix' ? ['dry-run'] : verb === 'link' ? ['remove'] : verb === 'queue' ? ['top'] : [])
  const bot = await boardBot(one(p, 'bot'), d)
  // A call from inside an agent's session (BOT_NAME) is that agent: it may only use a board it is listed on, or one with no list.
  // The owner's own CLI has no BOT_NAME and is never limited.
  const caller = d.env.BOT_NAME?.trim() || null
  if (caller) { const no = accessRefusal(boardDir(bot.dir), caller); if (no) throw new CliError(no) }
  const board = await loadBoard(bot.dir, bot.name)
  // Who may change a commitment from here (a job, a clone, another agent, a locked-down one, BOT_COMMITMENTS=off may not):
  // the writer refuses, on the card it found, any change but a note to a commitment from such a caller.
  const guard = commitmentSessionRefusal(d.env) ?? await commitAgentRefusal(d.home, bot.name, d.env)
  const act = async (a: BoardAction) => (await changeBoard(bot.dir, a, d.now(), `@${bot.name}`, { bot: bot.name, by: 'bot', feed: d.feed, ...(d.prChecks ? { prChecks: d.prChecks } : {}), ...(guard ? { commitmentGuard: guard } : {}), timeZone: alertClock(loadGlobalConfig(d.home)).timeZone }))
  const said = (one(p, 'why') ?? one(p, 'reason'))?.trim()
  const why = said ? { why: said } : {}
  const extra = (n: number) => { if (p.pos.length > n) throw new CliError(`too many arguments for '${verb}'`) }

  switch (verb) {
    case 'commit': case 'snooze': case 'drop': case 'quiet': {
      // A card id is found as every verb finds it (the full id, an earlier prefix, a bare number only when unique).
      const pos = verb === 'commit' || !p.pos[0] ? p.pos : [cardIn(board, p.pos[0]).id, ...p.pos.slice(1)]
      return runCommitmentVerb(verb, { home: d.home, env: d.env, now: d.now, bot, board, pos, one: n => one(p, n), act, ...(d.people ? { people: d.people } : {}) })
    }
    case 'list': {
      extra(0)
      if (!p.flags.has('mine')) return listText(board, p.flags.has('all'))
      // My work: this bot's cards in every space (its own board's, and any space's cards assigned to it).
      const refs = await botRefs({ seeyouraiHome: d.home, includeDeclared: true })
      // An agent's session sees only the spaces it may use; the owner sees every one.
      const spaces = (await loadSpaces(refs)).filter(sp => !caller || mayUse(sp.board.agents ?? [], caller))
      const mine = boardFor(bot.name, spaces, new Set(refs.map(r => r.name.toLowerCase())))
      return listText(mine, p.flags.has('all'))
    }
    case 'show':
      extra(1)
      return showText(cardIn(board, p.pos[0], { ideas: true }))
    case 'usage': {
      extra(1)
      const t = cardIn(board, p.pos[0])
      const u = await cardUsage(bot.dir, t.id, board)
      return p.flags.has('json') ? JSON.stringify(usageJson(t.id, u), null, 2) : usageText(t.id, u)
    }
    case 'add': {
      extra(1)
      const title = p.pos[0]
      if (!title?.trim()) throw new CliError('a card needs a title: seeyourai board add "<title>"')
      const status = one(p, 'status')
      const newLabels = withKindFlag(listOf(p, 'labels'), one(p, 'kind'))
      const r = await act({
        action: 'add', title,
        ...(status !== undefined ? { status: statusIn(board, status) } : {}),
        ...(one(p, 'priority') !== undefined ? { priority: one(p, 'priority')! } : {}),
        ...(one(p, 'description') !== undefined ? { description: one(p, 'description')! } : {}),
        ...(listOf(p, 'assignee') ? { assignee: assignees(listOf(p, 'assignee')!) } : {}),
        ...(newLabels ? { labels: newLabels } : {}),
        ...(p.vals.link ? { links: p.vals.link } : {}),
        ...why,
      })
      return capital(r.summary) + (said ? '' : '\nhint: add --why "<who asked, in their words>" so the card says why it exists.') + (kindOfLabels(newLabels) ? '' : `\n${KINDS_HINT}`)
    }
    case 'start': {
      extra(1)
      const t = cardIn(board, p.pos[0])
      const lane = board.statuses.find(s => /^in[ _-]?progress$/i.test(s))
      if (!lane) throw new CliError(`this board has no In Progress status (it has: ${board.statuses.join(', ')}); use: seeyourai board move ${t.id} "<status>"`)
      // Whoever starts it is on it: the bot, or the worker it names. Others already on the card stay.
      const asked = one(p, 'as')
      if (asked !== undefined && !asked.replace(/^@/, '').trim()) throw new CliError('--as needs a name')
      const me = assignees([asked ?? bot.name])[0]!
      const assignee = t.assignee.some(a => a.toLowerCase() === me.toLowerCase()) ? t.assignee : [...t.assignee, me]
      if (t.status === lane && assignee === t.assignee) return `${t.id} is already ${lane}.`
      const others = board.tasks.filter(x => x.status === lane && x.id !== t.id)
      const named = assignee === t.assignee ? '' : `, assignee now ${assignee.join(', ')}`
      if (assignee !== t.assignee) await act({ action: 'edit', id: t.id, assignee }) // first, so the status line says who
      const r = t.status === lane ? undefined : await act({ action: 'move', id: t.id, status: lane, ...why })
      if (!r && why.why) await act({ action: 'note', id: t.id, text: `Why: ${why.why}` })
      return (r ? capital(r.summary) : `${t.id} is already ${lane}`) + named + (others.length ? `\nnote: already ${lane}: ${others.map(x => x.id).join(', ')}. Only the card you are working on should be.` : '')
    }
    case 'done': {
      extra(1)
      const t = cardIn(board, p.pos[0])
      if (t.status === board.doneStatus) {
        // Already finished: a --link is still attached.
        const lines = []
        for (const url of p.vals.link ?? []) lines.push(capital((await act({ action: 'link', id: t.id, url })).summary || `${t.id} already has ${url}.`))
        return lines.length ? lines.join('\n') : `${t.id} is already ${board.doneStatus}.`
      }
      return capital((await act({ action: 'done', id: t.id, ...why, ...(p.flags.has('force') ? { force: true } : {}), ...(p.vals.link ? { links: p.vals.link } : {}) })).summary)
    }
    case 'move': {
      extra(2)
      const t = cardIn(board, p.pos[0])
      if (p.pos[1] === undefined) throw new CliError('move to which status? seeyourai board move <id> "<status>"')
      const to = statusIn(board, p.pos[1])
      if (t.status === to) return `${t.id} is already ${to}.`
      return capital((await act({ action: 'move', id: t.id, status: to, ...why, ...(p.flags.has('force') ? { force: true } : {}) })).summary)
    }
    case 'note': {
      const t = cardIn(board, p.pos[0], { ideas: true })
      const text = p.pos.slice(1).join(' ').trim()
      if (!text) throw new CliError('a note needs some text: seeyourai board note <id> "<text>"')
      return capital((await act({ action: 'note', id: t.id, text })).summary)
    }
    case 'queue': {
      extra(1)
      const t = cardIn(board, p.pos[0])
      const how = [p.flags.has('top'), one(p, 'after') !== undefined, one(p, 'position') !== undefined].filter(Boolean).length
      if (how !== 1) throw new CliError('queue <id> needs exactly one of --top, --after <otherId> or --position <n>')
      const lane = board.tasks.filter(x => x.status === t.status && x.id !== t.id) // the board's own order, without this card
      let index = 0
      if (one(p, 'after') !== undefined) {
        const other = cardIn(board, one(p, 'after'))
        const at = lane.findIndex(x => x.id === other.id)
        if (at < 0) throw new CliError(`${other.id} is not in ${t.status}, where ${t.id} is: queue puts a card among those with its status`)
        index = at + 1
      } else if (one(p, 'position') !== undefined) {
        const n = Number(one(p, 'position'))
        if (!Number.isInteger(n) || n < 1) throw new CliError('--position needs a number from 1 (1 is the top)')
        index = Math.min(n, lane.length + 1) - 1
      }
      const r = await act({ action: 'move', id: t.id, status: t.status, index })
      const now = r.board.tasks.filter(x => x.status === t.status)
      const place = now.findIndex(x => x.id === t.id) + 1
      const was = board.tasks.filter(x => x.status === t.status).findIndex(x => x.id === t.id) + 1
      return place === was ? `${t.id} is already number ${place} of ${now.length} in ${t.status}.` : `Moved ${t.id} to number ${place} of ${now.length} in ${t.status} (was ${was})`
    }
    case 'idea': {
      extra(1)
      const title = p.pos[0]
      if (!title?.trim()) throw new CliError('an idea needs a title: seeyourai board idea "<title>"')
      return capital((await act({ action: 'idea', title, ...(one(p, 'description') !== undefined ? { description: one(p, 'description')! } : {}) })).summary)
    }
    case 'link': {
      extra(2)
      const t = cardIn(board, p.pos[0], { ideas: true })
      if (!p.pos[1]) throw new CliError('link what? seeyourai board link <id> <url> [--label "text"] [--remove]')
      const remove = p.flags.has('remove')
      if (remove && one(p, 'label') !== undefined) throw new CliError('--remove takes no --label')
      const r = await act({ action: 'link', id: t.id, url: p.pos[1], ...(one(p, 'label') !== undefined ? { label: one(p, 'label')! } : {}), ...(remove ? { remove: true } : {}) })
      return r.summary ? capital(r.summary) : `${t.id} already has that link.`
    }
    case 'prefix': {
      extra(1)
      if (p.pos[0] === undefined) {
        if (p.flags.has('dry-run')) throw new CliError('--dry-run is for a rename: seeyourai board prefix <NEW> --dry-run')
        const now = board.prefix ?? 'TASK'
        const suggest = defaultPrefix(bot.name)
        return [`The prefix of ${bot.name}'s board is ${now} (cards are ${now}-1, ${now}-2 ...).`,
          ...(board.prefixAliases?.length ? [`Earlier prefixes that still find their cards: ${board.prefixAliases.join(', ')}.`] : []),
          suggest === now ? 'That is the prefix its name suggests.' : `Its name suggests ${suggest}. To rename the whole board: seeyourai board prefix ${suggest}   (add --dry-run to see what would change first)`].join('\n')
      }
      return prefixText(await renameBoardPrefix(bot.dir, p.pos[0]!, { dryRun: p.flags.has('dry-run') }))
    }
    case 'accept': {
      extra(1)
      const i = ideaIn(board, p.pos[0])
      return capital((await act({ action: 'accept', id: i.id })).summary)
    }
    case 'edit': {
      extra(1)
      const t = cardIn(board, p.pos[0], { ideas: true })
      const deps = listOf(p, 'dependencies')?.map(x => cardIn(board, x).id)
      const editLabels = withKindFlag(listOf(p, 'labels'), one(p, 'kind'), t.labels)
      const a: Extract<BoardAction, { action: 'edit' }> = {
        action: 'edit', id: t.id,
        ...(one(p, 'title') !== undefined ? { title: one(p, 'title')! } : {}),
        ...(one(p, 'description') !== undefined ? { description: one(p, 'description')! } : {}),
        ...(one(p, 'priority') !== undefined ? { priority: one(p, 'priority')! } : {}),
        ...(listOf(p, 'assignee') ? { assignee: assignees(listOf(p, 'assignee')!) } : {}),
        ...(editLabels ? { labels: editLabels } : {}),
        ...(deps ? { dependencies: deps } : {}),
      }
      if (Object.keys(a).length === 2) throw new CliError('nothing to change: give --title, --description, --priority, --assignee, --labels --kind or --dependencies')
      const r = await act(a)
      return r.summary ? capital(r.summary) : `${t.id} is already like that.`
    }
  }
  throw new CliError('unknown verb')
}

/** --kind K on top of the card's labels (--labels, else `current`): replaces any earlier kind and keeps every other label. */
function withKindFlag(labels: string[] | undefined, kind: string | undefined, current: readonly string[] = []): string[] | undefined {
  if (kind === undefined) return labels
  let k
  try { k = parseKindFlag(kind) } catch (e) { throw new CliError(e instanceof Error ? e.message : String(e)) }
  return withKind(labels ?? current, k)
}

function prefixText(r: PrefixResult): string {
  if (!r.changed) return `The prefix is already ${r.to}; nothing to rename.`
  const names = r.renamed.map(m => m.newFile === m.file ? `  ${m.folder}/${m.file}  (ids inside)` : `  ${m.folder}/${m.file} -> ${m.newFile}`)
  const where = Object.entries(r.perFolder).map(([f, n]) => `${n} in ${f}`).join(', ')
  const olds = r.aliases.map(a => a.toUpperCase()).join(', ')
  const lines = r.dryRun
    ? [`Would rename ${r.renamed.length} cards ${r.from} -> ${r.to}${where ? ` (${where})` : ''}; nothing was changed.`, ...names.slice(0, 20), ...(names.length > 20 ? [`  ... and ${names.length - 20} more`] : [])]
    : [`Renamed ${r.renamed.length} cards ${r.from} -> ${r.to}${where ? ` (${where})` : ''}.`]
  lines.push(`${r.dryRun ? 'Would also update' : 'Also updated'} ids named in ${r.edited} other cards or ideas (dependencies, references).`,
    `Card numbers are the same (${r.from}-12 is ${r.to}-12). ${olds ? `${olds} ids keep working: ${r.dryRun ? 'they would be' : 'they are'} kept as aliases in backlog/config.yml.` : ''}`,
    `Text inside descriptions, notes and comments that says ${r.from}-12 was not rewritten: it is history. The feed keeps its old lines and finds a card's under both prefixes.`)
  return lines.join('\n')
}

const capital = (s: string) => s.charAt(0).toUpperCase() + s.slice(1)
