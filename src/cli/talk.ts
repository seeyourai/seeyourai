// `seeyourai chat|message|discover`: talking to bots, and finding other computers. `inbox` and `mail` are ./mail-cli.ts.

import { parseArgs } from '../lib/core/args.ts'
import { expandTilde } from '../lib/core/paths.ts'
import { hasSession } from '../lib/system/tmux.ts'
import { shortHostName } from '../lib/system/system-info.ts'
import { parseBotAddress } from '../mail/index.ts'
import { isRegisteredSender, routeMessage } from '../mail/app.ts'
import { discover, formatDiscoverText, withRemembered } from '../commands/discover.ts'
import { readKnownComputers } from '../lib/system/known-computers.ts'
import { declaredBot } from '../agents/index.ts'
import { chatSend, chatShow, chatThreads } from '../chat/app.ts'
import { sanitizeId } from '../chat/index.ts'
import { BOTS_DIR, DAEMON_PORT, die, SAY_IN, say, SEEYOURAI_HOME } from './context.ts'
import type { Command } from './command.ts'
import { createInstanceService } from '../instances/app.ts'
import { INSTANCE_ID_RE } from '../instances/index.ts'
import { hasWebServer } from '../channels/index.ts'

/** What `chat` does (its words and help: ./table/talk.ts). */
export const chat: Command['run'] = cmdChat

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

/** What `message` does (its words and help: ./table/talk.ts). */
export const message: Command['run'] = cmdMessage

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

/** What `discoverDaemons` does (its words and help: ./table/talk.ts). */
export const discoverDaemons: Command['run'] = cmdDiscover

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
