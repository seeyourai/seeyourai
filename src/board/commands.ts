// `seeyourai board`: a bot changes its own board, and every change is logged in its feed.
// `seeyourai boards move`: the boards of this computer's bots into one boards folder. See board/move.ts.
// What the commands are: their words, help and checks. What they do is loaded when one runs.

import type { Command } from '../cli/command.ts'

const boardCode = () => import('./cli-commands.ts')
const spacesCode = () => import('./spaces-cli-commands.ts')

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
    '     The agent is --bot NAME, else the one whose session this is, else the one whose folder you are in.',
  ],
  run: (args, daemon) => boardCode().then(m => m.board(args, daemon)),
}

const boards: Command = {
  name: 'boards',
  startsDaemon: false,
  help: [
    '  seeyourai boards move [--dry-run] [--bot NAME]   [whole computer] copy each agent\'s backlog/ into the install\'s boards folder (a space per agent), check every file, and leave the old folder as it was',
    '  seeyourai boards list                    [whole computer] every board: prefix, cards, and the agents that work on it',
    '  seeyourai boards mine [--bot NAME]        [this agent] the boards this agent may use, its home board marked [home]',
    '  seeyourai boards agents <board> <a,b|open>  [owner only, refused in an agent session] restrict a board to some agents, or open it to every agent (the default)',
    '  seeyourai boards new <name> [--prefix P]  [whole computer] make a board (its prefix is checked against every other board)',
    '  seeyourai boards use <agent> <board|default>  [this agent\'s config] rewrites <agent>.env outside its folder; which board an agent works on (default = the shared one); nothing is moved or deleted',
    '     The folder is <brain root>/boards; the brain root is SEEYOURAI_BRAIN_ROOT or BRAIN_ROOT in ~/.seeyourai/config, else ~/.seeyourai/brain.',
  ],
  run: (args, daemon) => spacesCode().then(m => m.boards(args, daemon)),
}

export const boardCommands: readonly Command[] = [board]

export const boardsCommands: readonly Command[] = [boards]
