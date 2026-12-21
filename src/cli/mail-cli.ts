// `seeyourai inbox|mail`: read a mailbox, and test, set up and audit the mail between agents.

import { parseArgs } from '../lib/core/args.ts'
import { bodyOf, subjectOf } from '../mail/index.ts'
import { formatDoctor, formatMailSetup, mailDoctor, mailLog, mailParticipantExists, mailSetup, readInbox } from '../mail/app.ts'
import { BOTS_DIR, die, SEEYOURAI_HOME, SELF_HARNESS } from './home.ts'
import type { Command } from './command.ts'

/** What `inbox` does (its words and help: ./table/talk.ts). */
export const inbox: Command['run'] = cmdInbox

// Read (and with --drain, acknowledge) a participant's inbox. A turn-based participant
// with no session (claude_dispatch) drains its mail this way.
async function cmdInbox(args: string[]): Promise<void> {
  const { positionals, values, bools } = parseArgs(args, { valueFlags: ['limit'], boolFlags: ['drain', 'json', 'register'] })
  const name = positionals[0]
  if (!name) die('usage: seeyourai inbox <name> [--register] [--drain] [--json] [--limit N]')

  // Only --register creates a mailbox: a typo'd name must not mint one that shadows a real participant.
  if (!bools.register && !mailParticipantExists(SEEYOURAI_HOME, name)) {
    die(
      `no mail participant '${name}'. If you meant to create its (turn-based) mailbox, ` +
        `run: seeyourai inbox ${name} --register`,
    )
  }
  const msgs = await readInbox(SEEYOURAI_HOME, name, { drain: bools.drain, register: bools.register })
  const limited = values.limit ? msgs.slice(-Number(values.limit)) : msgs

  if (bools.json) {
    process.stdout.write(JSON.stringify(limited, null, 2) + '\n')
    return
  }
  if (!limited.length) {
    process.stdout.write(`no pending messages for ${name}\n`)
    return
  }
  for (const m of limited) {
    const subject = subjectOf(m)
    const subj = subject ? `[${subject}] ` : ''
    process.stdout.write(`[${m.ts}] ${m.from} (conv:${m.conversation_id} hops:${m.hops} id:${m.id}): ${subj}${bodyOf(m)}\n`)
  }
  if (bools.drain) process.stdout.write(`\n${limited.length} message(s) marked seen.\n`)
}

/** What `mail` does (its words and help: ./table/talk.ts). */
export const mail: Command['run'] = cmdMail

// `seeyourai mail doctor|setup|log`: self-test delivery, give a bot the channel, audit traffic.
async function cmdMail(args: string[]): Promise<void> {
  const sub = args[0]
  if (sub === 'doctor') {
    const { positionals } = parseArgs(args.slice(1), {})
    process.stdout.write('probing real-time mail delivery (injects one inert MAIL-PROBE per live session, confirmed from the session transcript)…\n\n')
    const results = await mailDoctor(SEEYOURAI_HOME, BOTS_DIR, { bot: positionals[0] })
    process.stdout.write((results.length ? formatDoctor(results) : 'no agents declared') + '\n')
    // Exit nonzero if any bot genuinely can't receive, so it's scriptable.
    const broken = results.some(
      r => r.verdict === 'not-draining' || r.verdict === 'no-reader' || r.verdict === 'swallowed' || r.verdict === 'foreign-reader',
    )
    if (broken) process.exitCode = 1
    return
  }
  if (sub === 'setup') {
    const { positionals } = parseArgs(args.slice(1), {})
    const bot = positionals[0]
    if (!bot) die('mail setup: needs an agent name (seeyourai mail setup <agent>)')
    const report = await mailSetup(BOTS_DIR, bot!, SELF_HARNESS)
    process.stdout.write(formatMailSetup(report) + '\n')
    return
  }
  if (sub === 'log') return cmdMailLog(args.slice(1))
  die(`mail: unknown subcommand '${sub ?? ''}' (doctor [agent] | setup <bot> | log)`)
}

async function cmdMailLog(args: string[]): Promise<void> {
  const { values } = parseArgs(args, { valueFlags: ['bot', 'conversation', 'limit'] })
  const lines = await mailLog(SEEYOURAI_HOME, {
    bot: values.bot,
    conversationId: values.conversation,
    limit: values.limit ? Number(values.limit) : undefined,
  })
  process.stdout.write((lines.length ? lines.join('\n') : 'no matching mail messages') + '\n')
}
