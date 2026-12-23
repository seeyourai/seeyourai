// `seeyourai worker` and `seeyourai job`: worker computers and the one-off jobs they run
// What the commands are: their words, help and checks. What they do is loaded when one runs.

import type { Command } from '../command.ts'

const code = () => import('../workers.ts')

const worker: Command = {
  name: 'worker',
  startsDaemon: false,
  help: [
    '  seeyourai worker VERB   workers run one-off jobs for this computer',
    '     A worker is another of your computers that runs jobs for this one.',
    '     "(owner)" = only you, signed in at this computer\'s terminal; an agent',
    '     is refused. Reading (list, status, local) is open to everyone here.',
    '   Enrol (run on this computer, then on the worker)',
    '  seeyourai worker invite NAME [--address HOST]   (owner) a one-time join code',
    '     for another computer, good for 1 hour; needs: seeyourai auth require on',
    '  seeyourai worker join   on the worker: asks for the primary and the code,',
    '     joins it and starts taking jobs',
    '  seeyourai worker join PRIMARY CODE   the same in one line (from Add worker)',
    "  seeyourai worker join 'LINK'   the same from a link (pinned https; quote it)",
    '  seeyourai worker slots NAME [N]   (owner) how many jobs a worker runs at once,',
    '     1-10 (default: Auto, by memory, CPU and free disk, up to 10)',
    '  seeyourai worker auto-route NAME|--this-computer [yes|no]   (owner) use it for',
    '     jobs nobody placed (default yes); with no, only a job --on it goes there',
    '  seeyourai worker approve NAME   (owner) let in the computer on another',
    "     person's Tailscale account that asked to join as NAME (that one machine)",
    '  seeyourai worker revoke NAME   (owner) stop a worker, or an unused invite',
    '   Manage (run on this computer)',
    '  seeyourai worker list   each worker: connected or last seen, its job,',
    '     version and harnesses. "last seen" is when the worker last reported in',
    '     to this computer (status report or job heartbeat); connected = within',
    '     the last minute.',
    "  seeyourai worker info NAME   (owner) a worker's version, OS, hardware,",
    '     harnesses and agents',
    '  seeyourai worker inspect NAME   (owner) a worker\'s health, read-only:',
    '     version and self-check, free disk, whether a job runs, uptime, agents',
    '     and the last lines of its manage log (secrets redacted)',
    '  seeyourai worker update NAME   (owner) update a worker to the newest release',
    '  seeyourai worker auto-update [on|off]   workers follow this computer\'s',
    '     release once idle (on by default; changing it is for the owner)',
    "  seeyourai worker restart NAME   (owner) restart a worker's dashboard service",
    '  seeyourai worker agent NAME stop|start AGENT   (owner) stop or start an',
    '     agent on a worker',
    '   This computer (no second computer needed)',
    '  seeyourai worker local [status | on [--max N] [--memory PCT] [--cpu PCT] |',
    '     off]   let this computer run jobs itself (off by default; on and off are',
    '     for the owner; --max: at most N at once, 1-16). Then:',
    '     seeyourai job run --on this-computer "PROMPT"',
    '  seeyourai worker claude [add | login | use | remove NAME]   (owner) the',
    '     Claude accounts of this computer, and which one new jobs and clones use',
    '   On a worker',
    '  seeyourai worker status | start | stop | leave   check, resume, pause, or',
    '     leave the primary',
    "  seeyourai worker terminal on | off | status   may the primary's owner open a",
    '     terminal here (default: only while the primary marks it trusted)',
    '  seeyourai worker sandbox install | uninstall   Linux, Ubuntu with',
    "     AppArmor: let jobs run Claude Code's Bash sandbox (prints the root",
    '     script; at a terminal runs it with sudo, asks for your password)',
    '  seeyourai worker run   run the worker loop in the foreground (debugging)',
  ],
  run: (args, daemon) => code().then(m => m.worker(args, daemon)),
}

const job: Command = {
  name: 'job',
  startsDaemon: false,
  help: [
    '  seeyourai job VERB   hand a one-off job to a worker, or to this computer',
    '     Exit codes of run and logs --follow: done 0, failed 1, cancelled 130.',
    '   Start',
    '  seeyourai job run [--on WORKER] [--repo URL [--ref REF [--with-main]]]',
    '    [--card ID]',
    '    [--bot NAME] [--harness claude|antigravity|grok|codex|ollama]',
    '    [--model M | --tier frontier|flagship|workhorse|small|local]',
    '    [--runner claude-code|agent-sdk] [--memory a,b|none]',
    '    [--not this-computer|WORKER]',
    '    [--timeout 30m] [--queue-timeout 3h] [--detach] ["PROMPT"]',
    '     Everything is optional. Leave out --on and the router picks a connected',
    '     worker (least busy, has the tool), else this computer, and says why.',
    '     --repo takes a hosted repo you can read (https or ssh), never file:// or',
    '     a local path. --timeout is 90s, 30m or 2h; the most is 2h. --detach',
    '     --with-main (with --repo and --ref) starts the job with the default',
    '     branch merged into REF; on a conflict it starts from REF and says so.',
    '     prints the job id and returns; without it run follows the job (Ctrl-C',
    '     detaches, exit 130, the job keeps running). A job no worker takes in',
    '     --queue-timeout (default 3h, most 24h) ends failed.',
    '     `job status ID` shows what you gave and what defaulted.',
    '     --not COMPUTER (repeatable, or a,b): never on it, also when the job',
    '     moves while it waits. this-computer, or a worker\'s name.',
    '     --web (yours only) gives the job web search.',
    '     --needs a,b runs it only on a computer that reports all of them:',
    '       browser      a usable headless browser',
    '       mac, linux   that operating system',
    '       gpu          a real graphics device (every Apple-silicon Mac)',
    '       local-model  Ollama with at least one model',
    '  seeyourai job package AGENT [--card ID] [--memory a,b]   list what a job',
    '     would be sent of the agent (instructions, skills, card, notes), no send',
    '   Follow',
    '  seeyourai job list [--card ID]   recent jobs, newest first',
    '  seeyourai job key workspace <id> | --clear',
    '     the workspace id sent with the jobs key (an organization key needs it)',
    '  seeyourai job repos list|allow URL|remove URL',
    '     repos trusted to install (anyone lists; only you change it)',
    '  seeyourai job landing list | allow URL --agent NAME --into DIR',
    '     | remove URL --agent NAME   let an agent\'s jobs land their reviewed',
    '     changes in a repo, through your checkout DIR (only you change it)',
    '  seeyourai job status ID   state, who it runs on, open questions, commits',
    '  seeyourai job logs ID [--follow]   its commands, words and result;',
    '     --follow waits. --full prints each command\'s output too',
    '   Steer',
    '  seeyourai job say ID "TEXT"   steer a running job; it lands at the job\'s',
    '     next turn (only the agent that started it, or the owner)',
    '  seeyourai job answer ID "TEXT" [--question q1]   answer a blocked job\'s',
    '     question; the job carries on',
    '  seeyourai job cancel ID   stop a job',
    '   Results',
    '  seeyourai job fetch ID [--into DIR]   bring a --repo job\'s commits back as',
    '     branch job/ID in your own checkout (hooks off; main and your current',
    '     branch untouched); review and push with your own login',
    '  seeyourai job fetch ID --files DIR   copy the files a job brought back',
    '     (a video, screenshots, a zip) into DIR; nothing there is overwritten',
  ],
  run: (args, daemon) => code().then(m => m.job(args, daemon)),
}

const brain: Command = {
  name: 'brain',
  startsDaemon: false,
  help: [
    '  seeyourai brain changes list|show <c-id>|accept <c-id>|decline <c-id> --reason "..."|quarantine|sort|keep <c-id> (the agent, its own jobs\' notes)|promote <c-id> (owner only, from the dashboard)|drop <c-id>  [--agent NAME]   what jobs proposed for the agent\'s brain: only the agent (or you) accepts; never from a job',
    '  seeyourai brain link <agent> --to claude|openclaw|hermes|<skills folder> | unlink <agent> [--to ...] | links   use an agent\'s brain from another tool on this computer: one generated skill, no copy; off by default (docs/BRAIN.md)',
    '  seeyourai brain find note|rule [--words "..."] [--since DATE] [--limit N] [--cursor C] | read note|rule <id> | find chat --words "..." | read chat <thread/id> [--around N] (the agent\'s own past chats, in its own session) | remember <name> --text "..." --why "..." | learn <rule> --why "..." | list-agents | get-agent <agent>   [--agent NAME] [--json]   the brain\'s functions (docs/BRAIN.md#the-brain-functions); each says what to do next when it refuses',
    '  seeyourai brain link <agent> [--dir <folder>] | unlink --dir <folder>   make a plain `claude` started in that folder (the current one) the agent: its soul and rules every turn, a brief at the start, a notice for new mail; unlink puts the folder back. Owner only, at a terminal',
    '  seeyourai brain brief|mail-notice [--agent NAME]   what that folder\'s Claude Code hooks run (the agent comes from the folder\'s link)',
    '  seeyourai brain search <agent> "<words>" [--json] | notes <agent> | read <agent> <note> | suggest <agent> --title NAME --text "..." [--why "..."]   what that skill runs: only for a linked agent; a suggestion is held for you to keep or drop',
  ],
  run: (args, daemon) => code().then(m => m.brain(args, daemon)),
}

const learn: Command = {
  name: 'learn',
  startsDaemon: false,
  help: [
    '  seeyourai learn <rule> [--why "..."] | undo <c-id> | history [--since DATE]  [--agent NAME]   teach an agent one rule: it becomes a card the owner accepts in the dashboard (a bullet under ## Taught in CLAUDE.md); history lists every proposal and decision',
    '  seeyourai learn show <c-id> [--agent NAME]       one change: its state, text, why, who proposed it and when',
    '  seeyourai learn withdraw <c-id> [--agent NAME]   take back your own proposal while it is still queued; it stays in the history as withdrawn',
    '  seeyourai learn generalize-result <agent> <c-id> --card <card> --nonce <n> --file <path>   the Steward\'s rewrite of a learned line (run by the Steward, from its card)',
  ],
  run: (args, daemon) => code().then(m => m.learn(args, daemon)),
}

const queue: Command = {
  name: 'queue',
  startsDaemon: false,
  help: [
    '  seeyourai queue work [--bot NAME] [--slots 2] [--window now|overnight|always|HH:MM-HH:MM] [--max-jobs 10] [--max-hours H] [--max-usd 10] [--stop-at-plan 90]   work the ready cards overnight, within a budget; one summary in the morning; with --window always it stays on until you stop it, and the limits are per day  [whole computer]',
    '  seeyourai queue status | stop   what the queue is doing / stop taking cards (running jobs finish)',
  ],
  run: (args, daemon) => code().then(m => m.queue(args, daemon)),
}

const instance: Command = {
  name: 'instance',
  startsDaemon: false,
  help: [
    '  seeyourai instance start [AGENT] (--task "TEXT" | --task-file FILE) [--context-from web:THREAD [--context-messages N] [--context-minutes M]] [--tool claude|codex|grok|antigravity | --tier TIER] [--fork-session ID] [--on WORKER | --here]   start a copy of an agent you can talk to, in its own tmux session (own folder when AGENT is left out; its own tool unless told); --context-from gives it the last messages of that chat thread (default 20 messages within 30 minutes) as context/recent-chat.md, and with no task it picks up that conversation; --on runs it on a worker computer (Claude Code, a snapshot of the agent, the worker\'s own sign-in); left out, a worker with a free slot is picked, and the start output says where it went and why; --here (or --on this-computer) keeps it on this computer, with the folders of the seeyourai home a worker copy cannot read. An agent may start a copy of itself that way; steer it with `job say`',
    '  seeyourai instance list [--agent A] [--all] [--last] | show ID [--messages N] | end ID   the running copies (--last: each one\'s latest message) / a copy\'s thread / stop one',
  ],
  run: (args, daemon) => code().then(m => m.instance(args, daemon)),
}

const tier: Command = {
  name: 'tier',
  startsDaemon: false,
  help: [
    '  seeyourai tier pick frontier|flagship|workhorse|small|local   the tool and model a job of that tier would run on now, and why (starts nothing)',
  ],
  run: (args, daemon) => code().then(m => m.tier(args, daemon)),
}

export const workerCommands: readonly Command[] = [worker, job, brain, learn, queue, instance, tier]
