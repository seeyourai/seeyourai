// `seeyourai bot run|launch|attach|peek|answer|logs`: a bot's session and its terminal.

import { sleepStateOf } from '../lib/bot/sleep-state.ts'
import { wakeForAttach } from '../commands/idle-sleep.ts'
import { parseArgs } from '../lib/core/args.ts'
import { makeLogger } from '../lib/core/log.ts'
import { capturePane, hasSession } from '../lib/system/tmux.ts'
import { analyzePrompt } from '../lib/bot/prompt-detect.ts'
import { INSTANCE_ID_RE } from '../lib/jobs/instance.ts'
import { createInstanceService } from '../commands/instances.ts'
import { type BotContext } from '../lib/bot/config.ts'
import { attachOrStart } from '../commands/bot.ts'
import { interruptBot, interruptClone } from '../commands/interrupt.ts'
import { attachBot, inspectPrompt, sendPromptChoice, NotRunningError, NoPromptError } from '../commands/attach.ts'
import { launchService } from '../commands/launch.ts'
import { listBots } from '../commands/bots.ts'
import { BOTS_DIR, die, noteStrayBotFiles, resolveBot, SEEYOURAI_HOME, WATCHDOG_COMMAND } from './context.ts'
import type { Command } from './command.ts'

const runBot: Command = {
  name: 'run',
  botVerb: true,
  help: ['  seeyourai agent run <agent>          [this agent\'s config] attach/start the agent (clone if needed)'],
  run: cmdRun,
}

async function cmdRun(args: string[]): Promise<void> {
  const name = args[0] ?? die('usage: seeyourai agent run <agent>')
  const ctx = await resolveBot(name)
  await noteStrayBotFiles(ctx)
  const code = await attachOrStart(ctx, WATCHDOG_COMMAND, name.includes('/') ? undefined : () => resolveBot(name))
  process.exit(code)
}

const launch: Command = {
  name: 'launch',
  botVerb: true,
  unattended: true,
  help: ['  seeyourai agent launch <agent>       [this agent\'s config] service entry point (used by launchd/systemd)'],
  run: cmdLaunch,
}

async function cmdLaunch(args: string[]): Promise<void> {
  const name = args[0] ?? die('usage: seeyourai agent launch <agent>')
  const ctx = await resolveBot(name)
  await noteStrayBotFiles(ctx)
  const log = makeLogger(ctx.logFile, true)
  await launchService(ctx, WATCHDOG_COMMAND, log)
}

const attach: Command = {
  name: 'attach',
  aliases: ['tmux'],
  botVerb: true,
  startsDaemon: false,
  help: ["  seeyourai agent attach [agent]       [this agent's config] attach to an agent's live pane (no arg: list agents); detach with Ctrl-b d"],
  run: cmdAttach,
}

// Attach to a bot's live tmux pane. No arg lists bots and their state.
async function cmdAttach(args: string[]): Promise<void> {
  const name = args[0]
  if (!name) {
    const entries = await listBots(BOTS_DIR, SEEYOURAI_HOME, hasSession)
    if (!entries.length) {
      process.stdout.write('no agents yet. Make one:  seeyourai agent new\n')
      return
    }
    process.stdout.write('Attach to a live pane:  seeyourai agent attach <agent>   (read-only: seeyourai agent peek <agent>)\n\n')
    for (const e of entries) {
      process.stdout.write(`  ${e.name.padEnd(22)} ${e.status}\n`)
    }
    return
  }
  const ctx = await resolveBot(name)
  // Asleep (SLEEP_AFTER_MINUTES): its pane is the watchdog's, and keys typed there would sit in it.
  // Wake it, and attach once it is awake.
  if (sleepStateOf(ctx.botDir) !== 'awake') {
    process.stderr.write(`${name} is asleep (idle). Waking it; attaching once it is up…\n`)
    if (!(await wakeForAttach(ctx.botDir))) die(`${name} did not wake within 2 minutes. Its log: seeyourai agent logs ${name}`)
  }
  try {
    process.exit(await attachBot(ctx))
  } catch (err) {
    if (err instanceof NotRunningError) die(err.message)
    throw err
  }
}

const peek: Command = {
  name: 'peek',
  botVerb: true,
  startsDaemon: false,
  help: ["  seeyourai agent peek <agent|clone-id> [--answer N]  [this agent's config] print a snapshot of an agent's (or a clone's) terminal; if it's blocked on a prompt, show it (and optionally answer)"],
  run: cmdPeek,
}

// Show a bot's pane; when it is blocked on a prompt say so, and allow --answer <choice>.
// Never auto-answers.
async function cmdPeek(args: string[]): Promise<void> {
  const { positionals, values } = parseArgs(args, { valueFlags: ['answer'] })
  const name = positionals[0]
  if (!name) return cmdAttach([]) // no arg → the same bot+state listing
  if (INSTANCE_ID_RE.test(name)) return peekClone(name)
  const ctx = await resolveBot(name)
  try {
    const { pane, info } = await inspectPrompt(ctx)
    if (!info.blocked) {
      process.stdout.write(pane.replace(/\s+$/, '') + '\n')
      if (values.answer !== undefined) process.stdout.write(`\n(${name} isn't waiting on a prompt right now — nothing to answer.)\n`)
      return
    }
    process.stdout.write(`⚠️  ${name} is BLOCKED on a prompt.\n${info.summary}\n\n`)
    process.stdout.write(info.quote + '\n')
    if (values.answer !== undefined) {
      await answerAndReport(ctx, name, values.answer)
    } else {
      const eg = info.options[0]?.key ?? 'enter'
      process.stdout.write(
        `\nTo answer (you choose — the harness never auto-approves):\n` +
          `  seeyourai agent answer ${name} <choice>   e.g. ${eg}${info.options.length ? '' : ", or 'enter' for the default"}\n`,
      )
    }
  } catch (err) {
    if (err instanceof NotRunningError) die(err.message)
    throw err
  }
}

// A clone's pane, read only (a clone id like i-0123abcd). Nothing is typed into it; say to it with `seeyourai job say`.
async function peekClone(id: string): Promise<void> {
  const inst = await createInstanceService({ home: SEEYOURAI_HOME }).get(id)
  if (!inst) die(`no clone '${id}' on this computer`)
  if (inst.remote) die(`clone ${id} runs on ${inst.remote.worker}; its terminal is not viewable from here`)
  if (inst.state !== 'running' || !(await hasSession(inst.session))) die(`clone ${id} isn't running — no tmux session '${inst.session}'.`)
  const pane = (await capturePane(inst.session)) ?? ''
  const info = analyzePrompt(pane)
  process.stdout.write(pane.replace(/\s+$/, '') + '\n')
  if (info.blocked) process.stdout.write(`\n⚠️  clone ${id} is BLOCKED on a prompt: ${info.summary}\nIt fails by itself if nobody can answer it; attach to answer: tmux attach -t ${inst.session}\n`)
}

const answer: Command = {
  name: 'answer',
  botVerb: true,
  startsDaemon: false,
  help: ["  seeyourai agent answer <agent> <choice>  [this agent's config] answer an agent's blocked prompt (a number, or \"enter\" for the default)"],
  run: cmdAnswer,
}

// Shows what is being approved before sending, and whether the prompt cleared.
async function cmdAnswer(args: string[]): Promise<void> {
  const name = args[0] ?? die('usage: seeyourai agent answer <agent> <choice>   (a number, or "enter" for the default)')
  const choice = args[1]
  if (choice === undefined) die('usage: seeyourai agent answer <agent> <choice>   (a number, or "enter" for the default)')
  const ctx = await resolveBot(name)
  try {
    await answerAndReport(ctx, name, choice)
  } catch (err) {
    if (err instanceof NotRunningError || err instanceof NoPromptError) die(err.message)
    throw err
  }
}

async function answerAndReport(ctx: BotContext, name: string, choice: string): Promise<void> {
  const { info } = await inspectPrompt(ctx)
  if (!info.blocked) die(`${name} isn't waiting on a prompt right now — nothing to answer.`)
  const opt = info.options.find(o => o.key === choice.trim())
  const what = opt
    ? `option ${opt.key}: ${opt.label}`
    : ['enter', 'default', ''].includes(choice.trim().toLowerCase())
      ? 'the highlighted default (Enter)'
      : `"${choice}"`
  process.stdout.write(`\nAnswering ${name} — ${info.summary}\n  → ${what}\n`)
  const r = await sendPromptChoice(ctx, choice)
  process.stdout.write(
    r.cleared
      ? `✓ sent '${r.sentKeys}' — the prompt cleared.\n`
      : `sent '${r.sentKeys}', but a prompt is still on screen. Run 'seeyourai agent peek ${name}' to re-check; you may need a different choice or 'enter'.\n`,
  )
}

const logs: Command = {
  name: 'logs',
  botVerb: true,
  help: ["  seeyourai agent logs <agent>         [this agent's folder] tail the agent's harness log"],
  run: cmdLogs,
}

async function cmdLogs(args: string[]): Promise<void> {
  const name = args[0] ?? die('usage: seeyourai agent logs <agent>')
  const ctx = await resolveBot(name)
  const code = await Bun.spawn(['tail', '-n', '40', '-f', ctx.logFile], {
    stdout: 'inherit',
    stderr: 'inherit',
  }).exited
  process.exit(code)
}

const interrupt: Command = {
  name: 'interrupt',
  botVerb: true,
  help: ["  seeyourai agent interrupt <agent|clone-id>  stop its current turn right now (Esc), only while it is working"],
  run: cmdInterrupt,
}

async function cmdInterrupt(args: string[]): Promise<void> {
  const name = args[0] ?? die('usage: seeyourai agent interrupt <agent|clone-id>')
  const r = INSTANCE_ID_RE.test(name)
    ? await interruptClone(SEEYOURAI_HOME, createInstanceService({ home: SEEYOURAI_HOME }), name)
    : await interruptBot(SEEYOURAI_HOME, name)
  process.stdout.write(r.ok ? `✓ ${name}: ${r.detail}\n` : `${name}: ${r.state}${r.detail ? ` (${r.detail})` : ''}\n`)
  if (!r.ok && (r.state === 'unknown' || r.state === 'unreadable')) process.exitCode = 1
}

export const botSessionCommands: Command[] = [runBot, launch, attach, peek, answer, logs, interrupt]

