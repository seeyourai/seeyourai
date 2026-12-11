// `seeyourai bot list|new|add|remove|start|stop|restart|alias`: making bots, starting and
// stopping them.

import { existsSync } from 'node:fs'
import { parseArgs } from '../lib/core/args.ts'
import { expandTilde } from '../lib/core/paths.ts'
import { withBotLock } from '../lib/bot/bot-lock.ts'
import { makeLogger } from '../lib/core/log.ts'
import { hasSession } from '../lib/system/tmux.ts'
import { daemonOwner, otherDaemon } from '../lib/access/daemon-proof.ts'
import { freshly, restartService, restartFleet, formatFleetResults } from '../commands/restart.ts'
import { daemonServiceAction } from '../commands/daemon-service.ts'
import { addOllamaBot } from '../commands/bot-create.ts'
import { botServices, startHeld, stopHeld, bringUp, declaredBot, removeDeclaration, retireServices, setBotService, startBot, startFleet, stayedStopped, STAYS_MS, stopAndRemove, stopBot, wakeBot, type DeclaredBot } from '../commands/bot-lifecycle.ts'
import { cloneQuietly, createBot, NOT_SIGNED_IN_YET, type NewBotDeps } from '../commands/bot-new.ts'
import { loginCheck, type MachineCheck } from '../commands/machine-check.ts'
import { daemonMachine } from '../commands/ask-daemon.ts'
import { SIGN_IN_LINE } from '../lib/claude/sign-in.ts'
import { waitUntilReady } from '../commands/bot-ready.ts'
import { addBot, configGet, listBots } from '../commands/bots.ts'
import { aliasBot, noteShortcut } from '../commands/bot-shortcut.ts'
import { ALIAS_RUN, BOTS_DIR, DAEMON_PORT, defaultBindir, die, lifecycle, managedHere, noteStrayBotFiles, resolveBot, say, SEEYOURAI_HOME, SELF_HARNESS, WATCHDOG_COMMAND, type DaemonStart } from './context.ts'
import { atTerminal, openPrompt } from './prompt.ts'
import type { Command } from './command.ts'
import { readRetired } from '../lib/bot/retired-bots.ts'
import { newBotRequest } from './bot-new-cli.ts'
import { templateList } from '../lib/bot/bot-templates.ts'
import { cliOwnerRefusal, inAgentSession } from '../lib/bot/lead-bot.ts'
import { homedir } from 'node:os'
import { declaredProjectsRoot } from '../lib/bot/provider.ts'
import { harnessOf } from '../lib/harness/harness.ts'
import { ownerAtTerminal } from '../commands/auth.ts'
import { cliOwnerTerminal } from './owner-terminal.ts'
import { brainRoot } from '../lib/core/brain-root.ts'
import { moveAgentTo, MoveError } from '../lib/bot/agent-move.ts'
import { agentAbove } from '../lib/system/touch-id.ts'

const list: Command = {
  name: 'list',
  botVerb: true,
  help: ['  seeyourai agent list                 [whole computer] list declared agents (+ running?)'],
  run: cmdList,
}

async function cmdList(): Promise<void> {
  process.stdout.write(`agents dir: ${BOTS_DIR}\n`)
  const entries = await listBots(BOTS_DIR, SEEYOURAI_HOME, hasSession)
  if (!entries.length) {
    process.stdout.write('  (no agents yet. Make one:  seeyourai agent new)\n')
    return
  }
  for (const e of entries) {
    process.stdout.write(`  ${e.name.padEnd(20)} ${e.status.padEnd(8)} ${expandTilde(e.dir)}\n`)
  }
}

const newBot: Command = {
  name: 'new',
  botVerb: true,
  help: [
    '  seeyourai agent new [name]           [whole computer] make an agent and start it; asks for what is left out (at a terminal)',
    '                   [--dir PATH] [--template NAME|list] [--purpose TEXT | --purpose-file PATH|-] [--yes] [--git-sync on|off] [--no-service] [--no-alias] [--no-remote-control]',
    '                   [--provider claude|antigravity|grok|codex|ollama [--model NAME] [--context N] [--ollama-url URL] [--replies tool|fallback|text] [--no-thinking]]',
    '                   [--reuse-retired-id]   take the name of an agent you removed (its leftovers come back with it)',
    '                                       exit 0 = it can be reached, 1 = nothing was made, 2 = made, but not up (and why)',
  ],
  run: async (args, daemon) => {
    const at = args.indexOf('--template')
    if (at >= 0 && args[at + 1] === 'list') return printTemplates()
    await makeBot(args, daemon)
  },
}

function printTemplates(): void {
  say(['templates for `agent new --template NAME` (none given = assistant):', ...templateList()])
}

/** null = it was made but not started. */
export async function makeBot(args: string[], daemon: DaemonStart): Promise<{ name: string; ready: boolean } | null> {
  const prompt = atTerminal() ? openPrompt(() => die('stopped; nothing was created')) : null
  try {
    const deps: NewBotDeps = {
      seeyouraiHome: SEEYOURAI_HOME, harnessDir: SELF_HARNESS,
      reuseRetired: args.includes('--reuse-retired-id'),
      trustAgy: !!prompt && !inAgentSession(process.env) && !agentAbove(),
      shortcut: args.includes('--no-alias') ? null : { bindir: defaultBindir(), runner: ALIAS_RUN },
      say: l => say([l]),
      // Asked once, however often the plan is made. Over SSH on a Mac, the dashboard is asked.
      signedIn: () => (signedIn ??= loginCheck({ seeyouraiHome: SEEYOURAI_HOME, askDaemon: () => daemonMachine(DAEMON_PORT, SEEYOURAI_HOME) })),
    }
    let signedIn: Promise<MachineCheck> | undefined
    const r = await newBotRequest(args, deps, { ask: prompt?.ask, say: l => say([l]) })
    prompt?.close()
    if (deps.reuseRetired && readRetired(SEEYOURAI_HOME)[r.name.toLowerCase()]) say([`warning: ${r.name} belonged to an agent you removed. Its mail, cards, history and settings are still on this machine and will show up under the new ${r.name}.`])
    const made = await createBot(r, { ...deps, clone: async (repo, dir) => {
      const stop = new AbortController()
      const quit = () => stop.abort()
      process.on('SIGINT', quit) // Ctrl-C: git is ended, and what it wrote removed
      try {
        return await cloneQuietly(repo, dir, undefined, stop.signal)
      } finally {
        process.off('SIGINT', quit)
      }
    } })
    say([`created ${made.envPath}`, 'link' in made.shortcut ? `alias: ${made.shortcut.link}  →  seeyourai agent run ${made.name}` : `no \`${made.name}\` shortcut: ${made.shortcut.why}`])
    const up = await bringUp(made.name, r.service, lifecycle(daemon), made.notSignedIn ? { notNow: NOT_SIGNED_IN_YET } : {})
    say(up.did)
    if (made.notSignedIn) {
      say([`${made.name} is made, but not started: ${made.notSignedIn.detail}`, `To sign in, ${SIGN_IN_LINE}.`, `Then start it:  seeyourai agent start ${made.name}`])
      process.exitCode = 2
      return null
    }
    if (up.notStarted) {
      say([`${made.name} is made, but could not be started: ${up.notStarted}`, `Try again with:  seeyourai agent start ${made.name}`])
      process.exitCode = 2
      return null
    }
    return { name: made.name, ready: await reportReady((await declaredBot(SEEYOURAI_HOME, made.name))!) }
  } finally {
    prompt?.close()
  }
}

const add: Command = {
  name: 'add',
  botVerb: true,
  help: [
    '  seeyourai agent add <name> [--repo URL] [--dir PATH] [--harness PATH] [--no-alias]',
    '                   [--provider ollama [--model NAME] [--context N] [--ollama-url URL] [--replies tool|fallback|text]]',
    "                                       declare an agent without starting it, and on Claude without channels ('new' does it all). On a local Ollama model it asks for what is left out (docs/OLLAMA.md)",
  ],
  run: cmdAdd,
}

async function cmdAdd(args: string[]): Promise<void> {
  const { positionals, values, bools } = parseArgs(args, {
    valueFlags: ['repo', 'dir', 'harness', 'provider', 'model', 'context', 'ollama-url', 'replies'],
    boolFlags: ['no-alias'],
  })
  const name = positionals[0] ?? die('usage: seeyourai agent add <name> [--repo URL] [--dir PATH] [--harness PATH] [--provider claude|ollama]')
  const { provider = 'claude' } = values
  if (provider !== 'claude' && provider !== 'ollama') die(`unknown --provider '${provider}' (claude or ollama)`)
  const ollama = provider === 'ollama'
  if (!ollama) {
    const only = ['model', 'context', 'ollama-url', 'replies'].find(k => values[k] !== undefined)
    if (only) die(`--${only} is for --provider ollama`)
  }
  const f = ollama ? await addOnOllama(name, values) : await addBot(BOTS_DIR, name, { repo: values.repo, dir: values.dir, harness: values.harness })
  process.stdout.write(`created ${f}\n`)
  if (!ollama && values.dir && !values.repo && !existsSync(expandTilde(values.dir))) {
    process.stdout.write(`note: ${values.dir} does not exist yet; make it before starting the agent:  mkdir -p ${values.dir}\n`)
  }
  let alias = false
  if (!bools['no-alias']) {
    try {
      const link = await aliasBot(ALIAS_RUN, defaultBindir(), name)
      process.stdout.write(`alias: ${link}  →  seeyourai agent run ${name}\n`)
      await noteShortcut(SEEYOURAI_HOME, name, link).catch(() => {})
      alias = true
    } catch (err) {
      process.stdout.write(`no \`${name}\` shortcut: ${err instanceof Error ? err.message : String(err)}\n`)
    }
  }
  if (!ollama) {
    // The declaration only: its folder is not touched, so nothing can message it yet.
    process.stdout.write(`note: ${name} has no channels, so neither Agent Mail nor Talk reaches it. Agent Mail:  seeyourai mail setup ${name}${values.repo ? '  (once it is cloned)' : ''}   Talk: docs/USING.md#the-talk-tab\n`)
    if (!values.repo) process.stdout.write(`      Both at once, for a folder you have:  seeyourai agent remove ${name} && seeyourai agent new ${name} --dir ${values.dir ?? '<folder>'}\n`)
  }
  if (ollama) {
    process.stdout.write(`start it:  seeyourai agent run ${name}   then talk to it in the dashboard's Talk tab\n`)
    process.stdout.write(`on Ollama there is no Remote Control or pushed mail, Telegram is typed in (docs/TELEGRAM.md), and permission prompts stay on (docs/OLLAMA.md)\n`)
  } else if (values.repo) process.stdout.write(`run 'seeyourai agent run ${name}' to clone + start it.\n`)
  else if (!alias) process.stdout.write(`start it with:  seeyourai agent run ${name}\n`)
  else process.stdout.write(`join it any time with:  ${name}\n`)
}

async function addOnOllama(name: string, values: Record<string, string>): Promise<string> {
  const prompt = atTerminal() ? openPrompt(() => die('stopped; nothing was created')) : null
  try {
    const r = await addOllamaBot(name, {
      repo: values.repo, dir: values.dir, harness: values.harness,
      model: values.model, context: values.context, url: values['ollama-url'],
      replies: values.replies,
    }, {
      botsDir: BOTS_DIR,
      seeyouraiHome: SEEYOURAI_HOME,
      harnessDir: SELF_HARNESS,
      ask: prompt?.ask,
      say: line => process.stdout.write(line + '\n'),
      clone: async (repo, dir) => {
        prompt?.close() // no more questions; give git the terminal
        const stay = () => {} // Ctrl-C ends git, and we clean up after it
        process.on('SIGINT', stay)
        const code = await Bun.spawn(['git', 'clone', '--', repo, dir], { stdin: 'inherit', stdout: 'inherit', stderr: 'inherit' }).exited
        process.off('SIGINT', stay)
        return code === 0
      },
    })
    return r.envPath
  } finally {
    prompt?.close()
  }
}

const remove: Command = {
  name: 'remove',
  botVerb: true,
  help: ['  seeyourai agent remove <name> [--stop]  [whole computer] remove the declaration (and stop the agent); its folder stays'],
  run: cmdRemove,
}

async function cmdRemove(args: string[], daemon: DaemonStart): Promise<void> {
  const { positionals, bools } = parseArgs(args, { boolFlags: ['stop'] })
  const name = positionals[0] ?? die('usage: seeyourai agent remove <name> [--stop]')
  if (bools.stop) {
    await managedHere(name)
    say((await stopAndRemove(name, { ...lifecycle(daemon), bindir: defaultBindir() })).did)
    return
  }
  const session = (await configGet(BOTS_DIR, name, 'TMUX_SESSION').catch(() => '')) || name
  // Or it would launch a bot that is not there, over and over.
  const bot = await declaredBot(SEEYOURAI_HOME, name)
  const remove = () => removeDeclaration(BOTS_DIR, name, defaultBindir())
  const { envPath, alias } = !bot || bot.provisioned ? await remove() : await withBotLock(SEEYOURAI_HOME, name, 'remove', async () => {
    say(await retireServices(name, lifecycle(daemon)))
    return remove()
  })
  process.stdout.write(`removed ${envPath} (the agent's folder is left in place)\n`)
  if (alias) process.stdout.write(`removed ${alias}\n`)
  if (await hasSession(session).catch(() => false)) {
    process.stdout.write(`warning: ${name} is still running. Stop it:  tmux kill-session -t '=${session}'\n`)
  }
}

const start: Command = {
  name: 'start',
  botVerb: true,
  help: [
    '  seeyourai agent start <agent>|--all  [this agent\'s config] start it in the background and wait until it can be reached (exit 2 = not up, and why); --all = [whole computer] each stopped local agent in turn (exit 1 if any fails)',
  ],
  run: cmdStart,
}

async function cmdStart(args: string[], daemon: DaemonStart): Promise<void> {
  const { positionals, bools } = parseArgs(args, { boolFlags: ['all'] })
  if (bools.all && !positionals.length) {
    process.exitCode = await startFleet(lifecycle(daemon), line => say([line]))
    return
  }
  const name = positionals[0]
  if (bools.all || !name || positionals.length !== 1) die('usage: seeyourai agent start <agent> | --all')
  const bot = (await declaredBot(SEEYOURAI_HOME, name)) ?? die(`no such agent: ${name} (seeyourai agent list)`)
  say((await startBot(name, lifecycle(daemon))).did)
  await reportReady(bot)
}

const wake: Command = {
  name: 'wake',
  botVerb: true,
  startsDaemon: false,
  help: ['  seeyourai agent wake <agent>         [this agent\'s config] wake an agent that is asleep (SLEEP_AFTER_MINUTES)'],
  run: async (args, daemon) => say(await wakeBot(args[0] ?? die('usage: seeyourai agent wake <agent>'), lifecycle(daemon))),
}

const stop: Command = {
  name: 'stop',
  botVerb: true,
  startsDaemon: false,
  help: ['  seeyourai agent stop <agent>         [this agent\'s config] stop it, and its OS service when it has one'],
  run: cmdStop,
}

const service: Command = {
  name: 'service',
  botVerb: true,
  startsDaemon: false,
  help: ['  seeyourai agent service <agent> on|off  [this agent\'s config] set whether it starts at login'],
  run: async (args, daemon) => {
    const [name, mode] = args
    if (!name || (mode !== 'on' && mode !== 'off') || args.length !== 2) die('usage: seeyourai agent service <agent> on|off')
    await managedHere(name)
    const { did, enabled } = await setBotService(name, mode === 'on', lifecycle(daemon))
    say([...did, `Start at login for ${name}: ${enabled ? 'on' : 'off'}.`])
  },
}

async function cmdStop(args: string[], daemon: DaemonStart): Promise<void> {
  const name = args[0] ?? die('usage: seeyourai agent stop <agent>')
  await managedHere(name)
  say((await stopBot(name, lifecycle(daemon))).did)
  // Something that was not found may start it again.
  // SEEYOURAI_STOP_WATCH_MS: shorter, where a test has nothing to bring it back.
  const watch = Number(process.env.SEEYOURAI_STOP_WATCH_MS) || STAYS_MS
  say([`Watching for ${Math.round(watch / 1000)} seconds that it stays stopped (Ctrl-C does no harm).`])
  if (await stayedStopped(name, lifecycle(daemon), watch)) return
  say([`${name} is running again. If nobody started it (the dashboard, another terminal), something that is not one of its services in the usual place did: look for what runs  seeyourai agent launch ${name}`])
  process.exitCode = 2
}

const restart: Command = {
  name: 'restart',
  botVerb: true,
  help: ['  seeyourai agent restart <agent>      [this agent\'s config] restart the agent (through its OS service when it has one); --all or daemon = [whole computer]'],
  run: cmdRestart,
}

// Scopes: one bot (its tmux session is killed to reload), the daemon (no session), or
// --all (every bot and the daemon).
async function cmdRestart(args: string[]): Promise<void> {
  const { positionals, bools } = parseArgs(args, { boolFlags: ['all', 'bots-only', 'daemon'] })
  const target = positionals[0]

  if (target === 'daemon' || (bools.daemon && !bools.all)) {
    process.stdout.write((await daemonServiceAction('restart')) + '\n')
    return
  }

  if (bools.all) {
    const entries = await listBots(BOTS_DIR, SEEYOURAI_HOME, hasSession)
    if (entries.length === 0) die('no agents declared')
    const names = entries.map(e => e.name)
    const contexts = []
    for (const n of names) contexts.push(await resolveBot(n))
    for (const ctx of contexts) await noteStrayBotFiles(ctx)
    // Every declared bot, so ones that are down come up too.
    process.stdout.write(
      `restarting the whole harness — ${contexts.length} agent(s): ` +
        entries.map(e => `${e.name}(${e.status})`).join(', ') +
        `${bools['bots-only'] ? '' : ' + daemon'}\n\n`,
    )
    // Console only: a fleet restart spans bots, so it fits no one bot's log.
    const log = async (m: string) => {
      process.stdout.write(`${m}\n`)
    }
    const results = await restartFleet(contexts, log, { watchdogCommand: WATCHDOG_COMMAND, context: resolveBot })

    let daemonLine: string | undefined
    if (!bools['bots-only']) {
      try {
        daemonLine = '✅ ' + (await daemonServiceAction('restart'))
      } catch (e) {
        daemonLine = `❌ daemon — ${e instanceof Error ? e.message : String(e)}`
      }
    }
    process.stdout.write('\n' + formatFleetResults(results, daemonLine) + '\n')
    if (results.some(r => r.status === 'failed')) process.exitCode = 1
    return
  }

  await restartOneBot(target ?? die('usage: seeyourai agent restart <agent> | daemon | --all [--bots-only]'))
}

/** Restart one bot, through its OS service when it has one: `seeyourai bot restart <bot>` (and `seeyourai fleet`). */
export async function restartOneBot(name: string): Promise<void> {
  const ctx = await resolveBot(name)
  await noteStrayBotFiles(ctx)
  const log = makeLogger(ctx.logFile, true)
  // The service label/unit is not derivable from the name, so discover it.
  await restartService(ctx, { fresh: freshly(ctx, name.includes('/') ? undefined : resolveBot), watchdogCommand: WATCHDOG_COMMAND }, log)
}

const alias: Command = {
  name: 'alias',
  botVerb: true,
  help: ['  seeyourai agent alias <name> [--bindir DIR]  [whole computer] make a `<name>` shortcut on PATH'],
  run: cmdAlias,
}

async function cmdAlias(args: string[]): Promise<void> {
  const { positionals, values } = parseArgs(args, { valueFlags: ['bindir'] })
  const name = positionals[0] ?? die('usage: seeyourai agent alias <name> [--bindir DIR]')
  const link = await aliasBot(ALIAS_RUN, values.bindir || defaultBindir(), name)
  process.stdout.write(`alias: ${link}  →  seeyourai agent run ${name}\n`)
  await noteShortcut(SEEYOURAI_HOME, name, link).catch(() => {})
}

/** Waits until it can be reached, and says what it is stuck on. Exit 2 = it is not up. */
export async function reportReady(bot: DeclaredBot): Promise<boolean> {
  const now = await waitUntilReady(bot, { onChange: n => { if (n.state === 'starting') process.stdout.write(`${n.detail}\n`) } })
  if (now.state === 'ready') {
    const other = (await daemonOwner(DAEMON_PORT, SEEYOURAI_HOME)) === 'other'
    say([`${bot.name} is up. Talk to it in the dashboard (http://localhost:${DAEMON_PORT}/bot/${bot.name}), or here:  seeyourai agent attach ${bot.name}`, ...(other ? [otherDaemon(DAEMON_PORT)] : [])])
    return true
  }
  say([`${bot.name} is not up yet: ${now.detail}`, ...(now.fix ? [now.fix.text, ...(now.fix.command ? [`  ${now.fix.command}`] : [])] : [`Look again with:  seeyourai agent status ${bot.name}`])])
  process.exitCode = 2
  return false
}

const move: Command = {
  name: 'move',
  botVerb: true,
  startsDaemon: false,
  help: [
    '  seeyourai agent move <agent> [--to DIR] [--dry-run] [--gitignore] [--trust-repo-root]   [whole computer] stop it, move its folder (default: <brain folder>/<agent>), update BOT_DIR and its Claude Code session history, start it again (owner at terminal)',
  ],
  run: cmdMove,
}

async function cmdMove(args: string[], daemon: DaemonStart): Promise<void> {
  const { positionals, bools, values } = parseArgs(args, { boolFlags: ['dry-run', 'trust-repo-root', 'gitignore'], valueFlags: ['to'] })
  const name = positionals[0]
  if (!name || positionals.length !== 1) die('usage: seeyourai agent move <agent> [--to DIR] [--dry-run] [--gitignore] [--trust-repo-root]')
  const bot = (await declaredBot(SEEYOURAI_HOME, name)) ?? die(`no such agent: ${name} (seeyourai agent list)`)
  const dry = !!bools['dry-run']
  if (!dry) {
    const terminal = cliOwnerTerminal()
    const refusal = cliOwnerRefusal(process.env, terminal.isTTY, "move an agent's folder")
    if (refusal) die(refusal)
    const why = await ownerAtTerminal({ seeyouraiHome: SEEYOURAI_HOME }, terminal, `move the agent ${name}'s folder`)
    if (why) die(why.trim())
  }
  const deps = lifecycle(daemon)
  try {
    say(await moveAgentTo({
      envPath: bot.envPath, name, to: values.to, brain: brainRoot(SEEYOURAI_HOME), dry,
      userHome: homedir(),
      projectsRoot: declaredProjectsRoot(bot.raw, SEEYOURAI_HOME, name),
      harness: harnessOf(bot.raw).harness.kind,
      trustRepoRoot: !!bools['trust-repo-root'], gitignore: !!bools.gitignore,
      hasSession: () => hasSession(bot.session),
      lock: fn => withBotLock(SEEYOURAI_HOME, name, 'restart', fn, 5000),
      stop: async () => { await stopHeld(name, deps) },
      stayedStopped: () => stayedStopped(name, deps),
      start: () => startHeld(name, deps),
      serviceFiles: async () => (await botServices(name, deps)).map(s => s.file),
    }))
  } catch (e) {
    if (e instanceof MoveError) die(e.message)
    throw e
  }
}

export const botManageCommands: Command[] = [list, newBot, add, remove, start, wake, stop, service, restart, move, alias]
