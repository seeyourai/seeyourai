// `seeyourai chat|message|inbox|mail|discover`: talking to bots, and the mail between them.

import { parseArgs } from '../lib/core/args.ts'
import { expandTilde } from '../lib/core/paths.ts'
import { hasSession } from '../lib/system/tmux.ts'
import { parseBotAddress } from '../lib/channels/mail-address.ts'
import { shortHostName } from '../lib/system/system-info.ts'
import { routeMessage, mailLog, readInbox, mailParticipantExists, isRegisteredSender, bodyOf, subjectOf } from '../commands/mail.ts'
import { mailDoctor, formatDoctor } from '../commands/mail-doctor.ts'
import { mailSetup, formatMailSetup } from '../commands/mail-setup.ts'
import { discover, formatDiscoverText, withRemembered } from '../commands/discover.ts'
import { readKnownComputers } from '../lib/system/known-computers.ts'
import { declaredBot } from '../commands/bot-lifecycle.ts'
import { hasWebServer } from '../lib/channels/channel-status.ts'
import { sanitizeId } from '../commands/chat.ts'
import { BOTS_DIR, DAEMON_PORT, die, SAY_IN, say, SEEYOURAI_HOME, SELF_HARNESS } from './context.ts'
import type { Command } from './command.ts'
import { createInstanceService } from '../commands/instances.ts'
import { INSTANCE_ID_RE } from '../lib/jobs/instance.ts'
import { chatSend, chatShow, chatThreads } from './chat-cli.ts'

const chat: Command = {
  name: 'chat',
  help: [
    "  seeyourai chat <agent> [\"text\"] [--thread ID] [--wait SECONDS] [--limit N]   [this agent's config] talk to it as in the dashboard's Talk tab and print its answer (exit 2 = none yet); without text: the last messages",
    '                                       --file PATH sends a picture or file with it',
    "  seeyourai chat <agent> --threads     [this agent's config] its conversations",
  ],
  run: cmdChat,
}

async function cmdChat(args: string[]): Promise<void> {
  const { positionals, values, bools } = parseArgs(args, { valueFlags: ['thread', 'wait', 'limit', 'file'], boolFlags: ['threads'] })
  const name = positionals[0] ?? die('usage: seeyourai chat <agent> ["text"] [--file PATH] [--thread ID] [--wait SECONDS] [--limit N] | <agent> --threads')
  const bot = (await declaredBot(SEEYOURAI_HOME, name)) ?? die(`no such agent here: ${name} (seeyourai agent list). For an agent on another machine use its dashboard, or seeyourai message`)
  const d = { seeyouraiHome: SEEYOURAI_HOME, say: (l: string) => say([l]) }
  const thread = values.thread ?? SAY_IN
  const text = positionals.slice(1).join(' ').trim()
  const count = (v: string | undefined, flag: string, usual: number) => v === undefined ? usual : /^\d{1,5}$/.test(v) ? Number(v) : die(`--${flag} takes a whole number`)
  const limit = Math.max(1, count(values.limit, 'limit', 20))
  const wait = count(values.wait, 'wait', 300)
  if (bools.threads) return chatThreads(d, name)
  if (!text && values.file === undefined) return chatShow(d, name, thread, limit)
  const clone = INSTANCE_ID_RE.test(sanitizeId(thread))
  if (!clone && !hasWebServer(bot.dir)) die(`${name} has no web chat channel (.mcp.json in ${bot.dir}), so it would not get this`)
  if (!clone && !(await hasSession(bot.session))) die(`${name} is not running: seeyourai agent start ${name}`)
  let answered: boolean
  try { answered = await chatSend(clone ? { ...d, instances: createInstanceService({ home: SEEYOURAI_HOME }) } : d, name, thread, text, wait * 1000, values.file === undefined ? undefined : expandTilde(values.file)) } catch (e) { return die(e instanceof Error ? e.message : String(e)) }
  if (answered) return
  say([`Sent. No answer ${wait ? `in ${wait} seconds` : 'waited for'}; it may still come: seeyourai chat ${name}${values.thread ? ` --thread ${sanitizeId(thread)}` : ''}`])
  if (wait) process.exitCode = 2
}

const message: Command = {
  name: 'message',
  help: ['  seeyourai message <agent>[@computer] "<body>"   [this agent\'s config] send mail to an agent [--subject S]; @computer or --host NAME delivers to a peer daemon [whole computer] [--from REGISTERED] [--conversation ID] [--port N]'],
  run: cmdMessage,
}

async function cmdMessage(args: string[]): Promise<void> {
  const { positionals, values } = parseArgs(args, { valueFlags: ['from', 'conversation', 'host', 'port', 'subject'] })
  if (positionals.length < 2) {
    die('usage: seeyourai message <agent>[@computer] "<body>" [--subject S] [--host HOST] [--from NAME] [--conversation ID] [--port N]')
  }
  const [to, text] = positionals as [string, string]

  // A sender must be a registered identity (declared bot, mail participant or "dashboard"),
  // so a typo'd --from cannot mint one.
  const from = (values.from ?? 'dashboard').trim() || 'dashboard'
  if (!isRegisteredSender(SEEYOURAI_HOME, BOTS_DIR, from)) {
    die(
      `refusing to send as unregistered sender "${from}" — the mail sender must be a declared agent, ` +
        `an existing mail participant, or "dashboard". A mail identity is not free-text.`,
    )
  }

  // `bot@host` is shorthand for `bot --host host`; an explicit --host wins.
  const parsed = parseBotAddress(to)
  const addr = { bot: parsed.bot, host: values.host ?? parsed.host }

  // Stamped into a cross-host `from` as <bot>@<host> so the recipient can reply.
  const originHost = addr.host ? await shortHostName() : undefined

  const r = await routeMessage(SEEYOURAI_HOME, BOTS_DIR, addr, text, {
    from,
    conversationId: values.conversation,
    port: values.port ? Number(values.port) : undefined,
    originHost,
    subject: values.subject,
  })
  const subj = values.subject ? ` subject:"${values.subject}"` : ''
  if (r.remote) {
    process.stdout.write(
      `sent to ${addr.bot}@${r.host} (${r.ip}, id ${r.id}, conversation ${r.conversationId})${subj} via mail over HTTP\n`,
    )
  } else {
    const note = r.deliveredTo ? ` — delivered to ${r.deliveredTo}` : ''
    process.stdout.write(`sent to ${addr.bot}${note} (id ${r.id}, conversation ${r.conversationId})${subj} via mail\n`)
    if (r.disabled) process.stdout.write(`${addr.bot} is disabled: the message is kept in its inbox, and it reads it once it is enabled (seeyourai agent enable ${addr.bot}).\n`)
  }
}

const inbox: Command = {
  name: 'inbox',
  startsDaemon: false,
  help: ['  seeyourai inbox <name> [--register] [--drain] [--json]   [this agent\'s config] read a mailbox; --register creates it (e.g. myscript), --drain marks seen'],
  run: cmdInbox,
}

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

const mail: Command = {
  name: 'mail',
  startsDaemon: false,
  help: [
    '  seeyourai mail doctor [agent]        [whole computer] self-test real-time mail delivery per agent (probe → transcript, with real latency)',
    '  seeyourai mail setup <agent>         [this agent\'s config] give an agent the mail channel (.mcp.json in its folder + BOT_CMD in <agent>.env outside its folder), idempotent; needs a restart',
    '  seeyourai mail log [--bot NAME] [--conversation ID] [--limit N]   [whole computer] audit mail traffic',
  ],
  run: cmdMail,
}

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

const discoverDaemons: Command = {
  name: 'discover',
  help: ['  seeyourai discover [--port N] [--all] [--json]  [whole computer] find other seeyourai computers on the tailnet, and the ones seen before that are offline'],
  run: cmdDiscover,
}

async function cmdDiscover(args: string[]): Promise<void> {
  const { values, bools } = parseArgs(args, { valueFlags: ['port'], boolFlags: ['all', 'json'] })
  const port = values.port ? Number(values.port) : DAEMON_PORT
  // Computers seen before that did not answer are listed as offline, never left out;
  // hidden ones are not contacted, only named.
  const results = withRemembered(await discover({ port, includeUnreachable: bools.all, seeyouraiHome: SEEYOURAI_HOME }), SEEYOURAI_HOME)
  const hidden = readKnownComputers(SEEYOURAI_HOME).filter(c => c.hidden).map(c => c.name)
  process.stdout.write(
    bools.json ? JSON.stringify(results, null, 2) + '\n' : formatDiscoverText(results, port, Date.now(), hidden),
  )
}

export const talkCommands: Command[] = [chat, message, inbox, mail, discoverDaemons]
