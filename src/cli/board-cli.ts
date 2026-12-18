// `seeyourai board`: a bot changes its own board, and every change is logged in its feed.
// The verbs and the rules are in commands/board-cli.ts.

import { runBoard } from '../commands/board-cli.ts'
import { daemonOwner } from '../lib/access/daemon-proof.ts'
import type { RemoteWork } from '../commands/board-summary.ts'
import { SEEYOURAI_HOME } from './context.ts'
import { DEFAULT_PORT } from '../lib/system/daemon-unit.ts'
import type { Command } from './command.ts'

/** The other computers' work, asked of this computer's own dashboard; null when it cannot be asked. */
async function remoteWork(): Promise<RemoteWork | null> {
  // Optional: a dashboard too busy to answer at once is left out, not waited for.
  if ((await daemonOwner(DEFAULT_PORT, SEEYOURAI_HOME, 700, 0)) !== 'ours') return null
  try {
    const res = await fetch(`http://localhost:${DEFAULT_PORT}/api/board/work`, { redirect: 'manual', signal: AbortSignal.timeout(15_000) })
    const b = (await res.json()) as { remote?: RemoteWork['bots']; hosts?: RemoteWork['hosts'] }
    return res.status === 200 ? { bots: b.remote ?? [], hosts: b.hosts ?? [] } : null
  } catch {
    return null
  }
}

const board: Command = {
  name: 'board',
  startsDaemon: false,
  help: [
    '  seeyourai board list [--all] [--mine] [--bot NAME]   [this agent\'s folder] the cards by status, furthest along first (--all: with the done ones; --mine: this agent\'s cards in every space)',
    '  seeyourai board summary [--json]            [whole computer] what is going on across every agent and computer: in progress, done in the last 24 hours, waiting on you',
    '  seeyourai board usage <id> [--json]         [this agent\'s folder] what a card cost in LLM use: tokens and dollars over its jobs and own turns (equivalent API cost at list prices)',
    '  seeyourai board usage --rebuild-turns [--bot NAME]   rewrite an agent\'s own-turn usage lines from its transcripts with the current card attribution (jobs untouched; the owner, or the agent itself)',
    '  seeyourai board usage [--by agent|label|model|where] [--since 7d] [--outliers] [--json]   averages (mean, median, p90, total) and outliers; --by where: each agent\'s own session, clones and workers, with host and cost; an agent reads its own board, the owner every board',
    '  seeyourai board show <id>                   [this agent\'s folder] one card in full',
    '  seeyourai board add "<title>" [--why W] [--status S] [--priority P] [--description D] [--assignee A] [--labels L] [--link URL]   [this agent\'s folder] a new card (--link repeats)',
    '  seeyourai board start <id> [--as WORKER]    [this agent\'s folder] move a card to In Progress and assign it to you (or WORKER): only the one you are working on',
    '  seeyourai board note <id> "<text>"          [this agent\'s folder] add a dated note to a card as the work goes',
    '  seeyourai board done <id> [--link URL] [--force]   [this agent\'s folder] move a card to Done (a card with a pull request needs it merged or its checks green; --force overrides and says so on the card)',
    '  seeyourai board link <id> <url> [--label "text"] [--remove]   [this agent\'s folder] attach a web link (the pull request, a doc) to a card, or take it off; http(s) only',
    '  seeyourai board move <id> "<status>"        [this agent\'s folder] move a card to another status',
    '  seeyourai board queue <id> --top | --after <otherId> | --position <n>   [this agent\'s folder] change its place among the cards with its status',
    '  seeyourai board idea "<title>" [--description D]   [this agent\'s folder] note an idea: not in the queue until you accept it',
    '  seeyourai board accept <id>                 [this agent\'s folder] accept an idea into the queue (it gets a task id)',
    '  seeyourai board prefix [NEW] [--dry-run]    [this agent\'s folder] show the prefix of the card ids (HELP in HELP-12), or rename it: every card, dependency and the config; old ids keep working',
    '  seeyourai board edit <id> [--title T] [--description D] [--priority P] [--assignee A] [--labels L] [--dependencies D]',
    '     [this agent\'s folder] replace those fields; a list takes commas or repeats, and none clears it (--assignee human is the person)',
    '     add, start, done and move may take --why "<reason>" (--reason is the same); for add, who asked, in their words. Kept on the card and in the feed.',
    '  seeyourai board commit "<what>" --who you|agent --due <date> --from <message id>   [this agent\'s folder] track what the owner said they would do (you) or you promised (agent); only from the owner\'s own dashboard chat message of the last 7 days',
    '  seeyourai board snooze <id> --until <date> | drop <id> [--why W] | quiet <id>   [this agent\'s folder] a commitment: move its date later, close it as dropped, or stop asking (it stays open)',
    '     The agent is --bot NAME, else the one whose session this is, else the one whose folder you are in.',
  ],
  run: async args => {
    const r = await runBoard(args, { home: SEEYOURAI_HOME, env: process.env, cwd: process.cwd(), now: () => new Date(), remote: remoteWork })
    process.stdout.write(`${r.text}\n`)
    if (r.code) process.exitCode = r.code
  },
}

export const boardCommands: readonly Command[] = [board]
