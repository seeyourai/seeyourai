// BOT_PROVIDER_REPLY_FALLBACK (docs/OLLAMA.md): a small local model often forgets to call the
// `reply` tool. This Stop hook puts the turn's final text in the message's thread. It is also
// the UserPromptSubmit and StopFailure hook: together they say when a turn is running
// (src/screen/turn.ts), so that the next message waits for its end.
//
// `seeyourai internal reply-fallback` reads the hook JSON on stdin, prints nothing and always
// exits 0: output would go to the model, and a non-zero exit could keep it from stopping.
//
// What a turn may post, and where, is decided only by envelopes the harness typed
// (channels/web/inject.ts). A message cannot contain a raw `<` or `>`, so a prompt that is one
// whole envelope cannot have been written by its sender.

import { randomBytes } from 'node:crypto'
import { appendFileSync, statSync } from 'node:fs'
import { isAbsolute } from 'node:path'
import { BOT_NAME_RE } from '../agents/view.ts'
import { makeLogger } from '../lib/core/log.ts'
import { providerStateDir } from '../screen/session-notes.ts'
import { closeTurn, forgetDropped, giveUpTurn, openTurn, readDropped, readOpenTurn } from '../screen/turn.ts'
import { sleep } from '../lib/core/proc.ts'
import { chatDir, sanitizeId, threadHistory, threadPath, withThreadStore } from './store.ts'
import { blocks, type Envelope, FAILED, NO_ANSWER, UNMATCHED, answeredSince, endsInterrupted, parseEnvelope, postNotice, readLines, threadLines, threadsLocked, withLock } from './unanswered.ts'
import { sendToTelegramChat, telegramChatOf, telegramOut, telegramThread, telegramTold, toldKey } from '../telegram/index.ts'
import { brandName } from '../lib/core/brand.ts'

/** Longest text posted; the rest stays in the session. */
export const MAX_FALLBACK_CHARS = 8000
const cut = (): string => `\n\n[cut here by ${brandName()}; the rest is in the agent’s session]`

type Rec = Record<string, any>

/** Is the envelope of `m` somewhere in there? */
const holds = (text: string, m: { id: string; thread: string }) =>
  (text.match(/<channel source="web"[^<>\n]*>/g) ?? []).some(t => t.includes(` id="${m.id}"`) && t.includes(` thread="${m.thread}"`))

/** [, thread, id] of a reply's result (channels/web/server.ts). */
const sentTo = (b: Rec) =>
  b.type === 'tool_result' ? /^sent \(thread ([A-Za-z0-9_-]+), id (\w+)/.exec(typeof b.content === 'string' ? b.content : (b.content ?? []).map((c: Rec) => c.text ?? '').join('')) : null
const hasResult = (o: Rec) => blocks(o).some(b => b.type === 'tool_result')
// Local commands (/compact) leave user lines too, but with neither of the two marks.
const isPromptLine = (o: Rec) =>
  o.type === 'user' && !o.isSidechain && !o.isMeta && !o.isCompactSummary && !hasResult(o) &&
  !!(o.origin || o.promptSource || parseEnvelope(promptText(o)))
function promptText(o: Rec): string {
  const c = o.message?.content
  if (typeof c === 'string') return c
  const b = blocks(o)
  return b.length === 1 && b[0]!.type === 'text' ? String(b[0]!.text) : ''
}
/** The same for one that is more than a text (a picture, say). */
const wholeText = (content: unknown): string =>
  typeof content === 'string' ? content : Array.isArray(content) ? content.map(b => (b?.type === 'text' ? String(b.text) : '')).join('\n') : ''
/** Only what was typed at the prompt: not a task notification, whose text the model can influence. */
const typedEnvelope = (text: string, origin: Rec | undefined) => (origin && origin.kind !== 'human' ? null : parseEnvelope(text))

export interface Turn {
  /** Web messages the turn was given and did not answer in their own thread. */
  unanswered: Envelope[]
  /** Every web message it was given, answered or not. `earlier`: by a prompt before its own. */
  given: (Envelope & { earlier: boolean })[]
  /** What stands before it is a turn that has not come to an end there. */
  insideAnother: boolean
  /** Text of the turn's last assistant message, as far as the transcript goes. */
  text: string
  /** That text's last block. */
  tail: string
  /** Every prompt in it was a web message: none typed, scheduled or from a background task. */
  allWeb: boolean
  /** What was typed in it that is no web message, though it may contain one. */
  typed: string[]
  /** When its first prompt was written. */
  since: string
  /** Ids of every reply the transcript knows of. */
  replied: Set<string>
}

/** The turn of the prompt `promptId`, or null when the transcript doesn't hold it. */
export function readTurn(lines: readonly Rec[], promptId: string): Turn | null {
  // First, not last: compaction may repeat a line it keeps.
  const own = lines.findIndex(o => o.promptId === promptId && isPromptLine(o))
  if (own < 0) return null

  // Prompts queued behind a busy turn open the next one together.
  let start = own
  let insideAnother = false
  for (let i = own - 1; i >= 0; i--) {
    const o = lines[i]!
    if (o.isSidechain) continue
    if (o.type === 'assistant') {
      insideAnother = !blocks(o).some(b => b.type === 'text' && b.text) || blocks(o).some(b => b.type === 'tool_use')
      break
    }
    if (o.type === 'user' && blocks(o).some(b => /^\[Request interrupted/.test(b.text ?? ''))) break
    if (o.type === 'user' && hasResult(o)) {
      insideAnother = true
      break
    }
    if (isPromptLine(o)) start = i
  }

  const pending: Envelope[] = []
  const given: Turn['given'] = []
  let allWeb = true
  const typed: string[] = []
  const prompt = (text: unknown, content: unknown, origin: Rec | undefined, earlier = false) => {
    const e = typeof text === 'string' ? typedEnvelope(text, origin) : null
    if (e) {
      pending.push(e)
      given.push({ ...e, earlier })
    } else {
      allWeb = false
      if (!origin || origin.kind === 'human') typed.push(wholeText(content))
    }
  }
  const calls = new Set<string>()
  /** Telegram `reply` calls: tool use id -> the chat it was for. */
  const tgCalls = new Map<string, string>()
  let last: { id: unknown; text: string[]; tool: boolean } | null = null
  for (let i = start; i < lines.length; i++) {
    const o = lines[i]!
    if (o.isSidechain) continue
    if (o.type === 'assistant') {
      if (last === null || last.id !== o.message?.id) last = { id: o.message?.id, text: [], tool: false }
      for (const b of blocks(o)) {
        if (b.type === 'text' && !o.isApiErrorMessage) last.text.push(String(b.text))
        if (b.type === 'tool_use') {
          last.tool = true
          if (/^mcp__(?:plugin_\w+_)?web__reply$/.test(b.name)) calls.add(b.id)
          if (/^mcp__(?:plugin_\w+_)?telegram__reply$/.test(b.name) && b.input?.chat_id != null) tgCalls.set(b.id, String(b.input.chat_id))
        }
      }
    } else if (isPromptLine(o)) {
      if (i > own && last) break // the next turn
      prompt(promptText(o), o.message?.content, o.origin, i < own)
    } else if (o.type === 'attachment' && o.attachment?.type === 'queued_command') {
      // Typed while the turn was running.
      prompt(o.attachment.prompt, o.attachment.prompt, o.attachment.origin)
    } else if (o.type === 'user') {
      for (const b of blocks(o)) {
        if (b.type === 'tool_result' && !b.is_error && tgCalls.has(b.tool_use_id)) {
          // Answered in its own chat.
          const thread = telegramThread(tgCalls.get(b.tool_use_id)!)
          for (let k = pending.length - 1; k >= 0; k--) if (pending[k]!.thread === thread) pending.splice(k, 1)
          continue
        }
        if (b.type !== 'tool_result' || b.is_error || !calls.has(b.tool_use_id)) continue
        // Where it really went (channels/web/server.ts), not what the model asked for.
        const thread = sentTo(b)?.[1]
        for (let k = pending.length - 1; k >= 0; k--) if (sanitizeId(pending[k]!.thread) === thread) pending.splice(k, 1)
      }
    }
  }
  return {
    // A reaction is an acknowledgment; the channel tells the bot not to answer it.
    unanswered: pending.filter(e => !e.kind),
    given,
    insideAnother,
    text: last && !last.tool ? last.text.join('\n').trim() : '',
    tail: last && !last.tool ? (last.text.at(-1) ?? '').trim() : '',
    allWeb,
    typed,
    since: String(lines[start]!.timestamp ?? ''),
    replied: new Set(lines.flatMap(o => (o.type === 'user' ? blocks(o).map(b => sentTo(b)?.[2] ?? '') : []))),
  }
}

function cap(text: string): string {
  if (text.length <= MAX_FALLBACK_CHARS) return text
  return text.slice(0, MAX_FALLBACK_CHARS).replace(/[\ud800-\udbff]$/, '') + cut()
}

/** The hook of a turn that ended, in the session of `transcript_path`. Returns what that says about the notes of turn.ts. */
async function replyFallback(input: Rec, env: Record<string, string | undefined>, log: (m: string) => Promise<void>): Promise<Ended> {
  const failed = input.hook_event_name === 'StopFailure'
  const { prompt_id: promptId, transcript_path: transcript } = input
  if (typeof promptId !== 'string' || typeof transcript !== 'string' || !promptId) throw new Error('the hook input has no prompt_id or transcript_path')
  const home = env.SEEYOURAI_HOME
  const bot = env.BOT_NAME
  if (!home || !isAbsolute(home) || !bot || !BOT_NAME_RE.test(bot)) throw new Error('SEEYOURAI_HOME or BOT_NAME is not set')

  const opened = readOpenTurn(providerStateDir(home, bot))
  const dropped = readDropped(providerStateDir(home, bot))
  const same = opened?.transcript === transcript
  const said = !failed && typeof input.last_assistant_message === 'string' ? input.last_assistant_message.trim() : undefined
  // A turn that failed or was interrupted can leave nothing between its prompts and
  // the next turn's. One already told to send again is not this turn's to answer.
  const tgTold = new Set(telegramTold(providerStateDir(home, bot)))
  const wasTold = (e: Envelope) =>
    (telegramChatOf(e.thread) !== null && tgTold.has(toldKey(telegramChatOf(e.thread)!, e.id))) ||
    sanitizeId(e.thread) === e.thread && threadLines(threadPath(home, bot, e.thread), [e.id]).some(r => Array.isArray(r.unmatched) && r.unmatched.includes(e.id))
  const read = () => {
    const t = readTurn(readLines(transcript), promptId)
    return t && { ...t, unanswered: t.unanswered.filter(e => !wasTold(e)), told: t.unanswered.filter(e => !e.kind && wasTold(e)) }
  }
  let turn = read()
  const isIn = (list: readonly { id: string; thread: string }[]) => (e: { id: string; thread: string }) => list.some(x => x.id === e.id && x.thread === e.thread)
  // Submitted as part of a prompt that is not an envelope. Not one that is only queued behind this turn.
  const lost = () => (turn && (same || !opened?.transcript) ? (opened?.web ?? []).filter(e => !isIn(turn!.given)(e) && turn!.typed.some(t => holds(t, e))) : [])
  // Every session that runs these hooks counts as the bot's own only by what is in it
  // or by the note of its transcript: /clear changes that, a nested `claude` has another.
  const ended = (): Ended => {
    const given = turn ? [...turn.given, ...lost()] : []
    const own = same || given.some(isIn(opened?.web ?? []))
    // `own` is not enough: a nested one that came first has its transcript noted.
    const ours = [...(opened?.web ?? []), ...(dropped?.web ?? [])]
    return { own, given, dropped: !!dropped && (dropped.transcript ? dropped.transcript === transcript : own) || !!turn?.given.some(isIn(ours)) }
  }
  if (opened?.transcript && !ended().own) {
    // Esc ended the open turn, and the bot went on in a session of its own (/clear), in which a
    // prompt was submitted since. A nested `claude` runs inside a turn, which the interrupt ended.
    if (opened.next === transcript && endsInterrupted(opened.transcript)) {
      await postNotice({ home, bot, messages: opened.web, text: UNMATCHED, since: new Date(opened.since).toISOString() })
      giveUpTurn(providerStateDir(home, bot), opened)
      await log(`reply fallback: the open turn was interrupted; given up at the ${input.hook_event_name} of the next session`)
      return { own: false, given: [], dropped: false }
    }
    await log(`reply fallback: ignored the ${input.hook_event_name} of another session`)
    return { own: false, given: [], dropped: false }
  }
  if (turn ? !turn.unanswered.length && !lost().length && !turn.told.length : !same || !opened!.web.length) return ended()
  // Claude Code may still be writing the end of the turn. A reply is always on
  // disk before the text that follows it, so wait for that text. Claude Code gives
  // the hook 30s, and a long transcript takes a while to parse.
  let size = statSync(transcript).size
  const end = performance.now() + 5000
  for (let i = 0; i < 40 && performance.now() < end && said && !(turn?.tail && said.endsWith(turn.tail)); i++) {
    await sleep(50)
    const now = statSync(transcript).size
    if (now === size) continue
    size = now
    turn = read() ?? turn
  }
  const notice = async (why: string, text: string, mark?: 'unsure') => {
    const messages = turn ? [...turn.unanswered, ...lost()] : opened!.web
    const since = turn ? turn.since : new Date(opened!.since).toISOString()
    const told = await postNotice({ home, bot, messages: turn?.unanswered ?? messages, text, since, except: turn?.replied, mark })
    if (turn) told.push(...(await postNotice({ home, bot, messages: lost(), text, since })))
    await log(`reply fallback: nothing posted for ${JSON.stringify(messages.map(e => e.id))}: ${why}${told.length ? '; the thread was told' : ''}`)
    return ended()
  }
  // Any of them may be queued behind it, and be answered yet.
  if (!turn) return notice('the transcript does not have this turn', UNMATCHED, 'unsure')
  if (turn.told.length) await log(`reply fallback: nothing posted for ${JSON.stringify(turn.told.map(e => e.id))}: the thread was told before to send it again`)
  if (!turn.unanswered.length && !lost().length) return ended()
  if (failed) return notice(`the turn failed (${String(input.error ?? 'no reason given').slice(0, 80)})`, FAILED)
  const text = said ?? turn.text
  // With a reply tool, no text can be all there is to say (a reaction).
  if (!text) return env.BOT_WEB_REPLIES === 'text' ? notice('the turn ended without any text', NO_ANSWER) : ended()
  const not = (why: string) => notice(why, UNMATCHED)
  // The text answers all of it, and must not carry one prompt's answer to another's thread.
  if (!turn.allWeb) return not('the turn also had a prompt that is not a web message')
  // Answered or not: what the model says last may be about any of them. Not a turn
  // before it that a hook ended (and told), but one that was only given up counts.
  const gaveUp = (e: Envelope) => !!dropped && (dropped.unreadable || isIn(dropped.web)(e))
  const over = (e: Turn['given'][number]) => e.earlier && wasTold(e) && !gaveUp(e)
  if (new Set(turn.given.filter(e => !over(e)).map(e => e.thread)).size > 1) return not('it is not clear which thread or chat the text is for')
  if (dropped && turn.insideAnother) return not('the turn before it may not have been over')

  const byThread = new Map<string, string[]>()
  /** Telegram chats the turn was given a message from, and the last such message of each. */
  const chats = new Map<string, string>()
  for (const { id, thread } of turn.unanswered) {
    const chat = telegramChatOf(thread)
    if (chat) {
      chats.set(chat, id)
      continue
    }
    if (sanitizeId(thread) !== thread) {
      await log(`reply fallback: skipped message ${JSON.stringify(id)}: '${thread}' is not a thread id`)
      continue
    }
    const ids = byThread.get(thread) ?? []
    if (!ids.includes(id)) byThread.set(thread, [...ids, id])
  }
  const notes: string[] = []
  const kept = threadHistory(home, bot)
  await withThreadStore(home, bot, () => withLock(chatDir(home, bot), () => threadsLocked(home, bot, () => {
    for (const [thread, ids] of byThread) {
      const file = threadPath(home, bot, thread)
      const recs = threadLines(file, ids)
      const due = ids.filter(id => {
        if (!recs.some(r => r.direction === 'in' && r.id === id)) notes.push(`reply fallback: skipped message ${JSON.stringify(id)}: not in thread ${thread}`)
        else return !recs.some(r => Array.isArray(r.fallback_for) && r.fallback_for.includes(id))
        return false
      })
      if (!due.length) continue
      // A reply that is in the thread but not in the transcript yet.
      if (answeredSince(recs, turn!.since, turn!.replied)) {
        notes.push(`reply fallback: nothing posted to thread ${thread}: a reply is there already`)
        continue
      }
      const rec = { direction: 'out', text: cap(text), ts: new Date().toISOString(), id: randomBytes(4).toString('hex'), fallback_for: due }
      appendFileSync(file, `${JSON.stringify(kept ? kept.scan(rec) : rec)}\n`)
      notes.push(`reply fallback: posted the turn's final text to thread ${thread} for ${JSON.stringify(due)} (no reply call)`)
    }
  })))
  // At most one origin is left here (more than one was told to send again above); a chat only ever gets a text meant for it.
  for (const [chat, id] of chats) {
    let r = await sendToTelegramChat(env, chat, cap(text), id)
    if (!r.ok) r = await sendToTelegramChat(env, chat, cap(text), id) // once more: a network blip
    notes.push(r.ok ? `reply fallback: posted the turn's final text to Telegram chat ${chat} for ${JSON.stringify([id])} (no reply call)` : `reply fallback: could not post to Telegram chat ${chat}: ${r.reason}`)
  }
  for (const n of notes) await log(n)
  return ended()
}

interface Ended {
  /** The open turn's session is the one that ended a turn. */
  own: boolean
  /** The web messages that turn had in it. */
  given: readonly { id: string; thread: string }[]
  /** What was given up before is over as well. */
  dropped: boolean
}

async function turnHook(input: Rec, env: Record<string, string | undefined>, log: (m: string) => Promise<void>): Promise<void> {
  const { SEEYOURAI_HOME: home, BOT_NAME: bot } = env
  const dir = home && isAbsolute(home) && bot && BOT_NAME_RE.test(bot) ? providerStateDir(home, bot) : null
  if (input.hook_event_name === 'UserPromptSubmit') {
    if (!dir) throw new Error('SEEYOURAI_HOME or BOT_NAME is not set')
    if (input.agent_id) return
    const prompt = String(input.prompt ?? '')
    const e = parseEnvelope(prompt)
    const typed = /^\s*<pasted_content id="[^"<>]*">\n?([^]*?)\n?<\/pasted_content id="[^"<>]*">\s*$/.exec(prompt)?.[1] ?? prompt
    return openTurn(dir, { web: e && !e.kind ? e : null, typed, ...(typeof input.transcript_path === 'string' ? { transcript: input.transcript_path } : {}) })
  }
  // SubagentStop carries the main turn's prompt_id and a text of its own.
  if (!['Stop', 'StopFailure'].includes(input.hook_event_name) || input.agent_id) return
  try {
    const ended = await replyFallback(input, env, log)
    // Last, so that the next message is typed after this one's answer is posted.
    if (dir && ended.own) closeTurn(dir, ended.given)
    if (dir && ended.dropped) forgetDropped(dir)
  } catch (e) {
    // It is not known which messages were this turn's, so they are told, but one that
    // is queued behind it can still be answered. If it is none's turn to come, it is
    // given up like an interrupted one's (and told then, if that failed here).
    const t = dir ? readOpenTurn(dir) : null
    if (t?.transcript && t.transcript === input.transcript_path) {
      if (t.web.length) await postNotice({ home: home!, bot: bot!, messages: t.web, text: UNMATCHED, since: new Date(t.since).toISOString(), mark: 'unsure' })
      closeTurn(dir!, [])
    }
    throw e
  }
}

export async function cmdReplyFallback(env: Record<string, string | undefined> = process.env): Promise<void> {
  let log = async (_: string) => {}
  try {
    if (env.BOT_PROVIDER_REPLY_FALLBACK !== '1' || !env.BOT_PROVIDER) return
    if (env.BOT_LOG_FILE) log = makeLogger(env.BOT_LOG_FILE)
    const warnings: Promise<void>[] = []
    telegramOut.log = l => void warnings.push(log(`reply fallback: ${l}`).catch(() => {}))
    const input = JSON.parse(await new Response(Bun.stdin.stream()).text())
    try {
      await turnHook(input && typeof input === 'object' ? input : {}, env, log)
    } finally {
      await Promise.all(warnings)
    }
  } catch (e) {
    await log(`reply fallback FAILED: ${e instanceof Error ? e.message : String(e)}`).catch(() => {})
  }
}
