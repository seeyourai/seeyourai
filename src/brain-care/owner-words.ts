// The proof that a rule is the OWNER's (docs/BRAIN.md "A rule the agent takes from your words"): finds the words an agent names in a
// message of its owner, in the agent's own stored chats. Who wrote a message is what the server or the channel kept with it
// (access/sender.ts ownerWord, Telegram's sender id), never what the agent says and never what the text says.
//
// Read: the web chat threads, and the owner's private Telegram chat from the three places it may be kept (the channel's log, the
// history in the repo, Claude Code's own record of a channel message). Not read: mail, jobs, clones' threads, groups, schedules.
// What cannot be told is not the owner's. The limit: these are files the agent's own user can write (docs/SECURITY.md).

import { readdirSync, readFileSync, statSync } from 'node:fs'
import { join } from 'node:path'
import { ownerWord, parseSender } from '../access/view.ts'
import { holdsWords, OWN_WORDS_MAX, OWNER_WORDS_DAYS, ownWords, ruleKey, saidWords, saysPlainly } from '../brain/owner-rule.ts'
import { chatOf } from '../chat/index.ts'
import { parseAbout } from '../lib/channels/task-about.ts'
import { listSegmentsSync, readSegmentMeta } from '../lib/core/segments.ts'
import { projectsRoot, readTail, transcriptDir } from '../lib/core/transcript.ts'
import { type TelegramLogLine, telegramLogPath } from '../telegram/index.ts'
import { telegramTurn } from './dream-session.ts'

const DAY = 24 * 60 * 60_000
/** Claude Code's records are long: the end of the newest few holds the last days' messages of nearly every agent, and an older one just waits. */
const TRANSCRIPT_TAIL = 16 * 1024 * 1024
const TRANSCRIPT_FILES = 4

export interface OwnerMessage {
  /** As a dream cites one: `web:main#a1 2026-12-01`, `telegram:#4 2026-12-01`. */
  source: string
  at: number
  /** All of its text (without the line that names the card it is about). */
  text: string
}
/** `no`: why this message proves nothing, in the owner's words. `whole`: nothing in it stands out as quoted, pasted or written by the app. */
interface Seen extends OwnerMessage { whole: boolean; no?: string }

const lines = (text: string): Record<string, any>[] => text.split('\n').flatMap(l => {
  if (!l.trim()) return []
  try { const r: unknown = JSON.parse(l); return r && typeof r === 'object' && !Array.isArray(r) ? [r as Record<string, any>] : [] } catch { return [] }
})
const fileLines = (path: string): Record<string, any>[] => { try { return lines(readFileSync(path, 'utf8')) } catch { return [] } }
const names = (dir: string): string[] => { try { return readdirSync(dir) } catch { return [] } }

function seen(source: string, id: unknown, at: number, raw: string, no?: string): Seen {
  const text = (parseAbout(raw)?.rest ?? raw).replace(/\r\n?/g, '\n').trim()
  return {
    source: `${source}#${String(id)} ${new Date(at).toISOString().slice(0, 10)}`, at, text, whole: ownWords(text) === text,
    ...(no ? { no } : text.length > OWN_WORDS_MAX ? { no: 'Your message with those words is so long that it may be pasted text.' } : {}),
  }
}

/** One thread. Its reactions, edits and deletes are lines of their own, after the message they are about. */
function webThread(live: string, thread: string, since: number): Seen[] {
  const recs = listSegmentsSync(live).flatMap(path => {
    const last = path === live ? null : readSegmentMeta(path)?.lastTs
    return last && Date.parse(last) < since ? [] : fileLines(path)
  })
  const touched = new Set(recs.filter(r => r.kind === 'edit' || r.kind === 'delete').map(r => r.target))
  return recs.flatMap(r => {
    const at = typeof r.ts === 'string' ? Date.parse(r.ts) : NaN
    if (r.direction !== 'in' || r.kind !== undefined || typeof r.text !== 'string' || !(at >= since)) return []
    const who = ownerWord(parseSender(r) ?? {}, r.source !== undefined)
    const no = r.side || r.undelivered || r.maintainerProposal ? 'Those words are not in a message you typed.'
      // The words on a choice are the agent's; a tap says yes to one question.
      : r.choice !== undefined ? 'Those words are on a choice you tapped, which the agent wrote.'
      : !who.owner ? 'Those words are in a message that cannot be shown to be yours.'
      // An edit does not say who made it.
      : touched.has(r.id) ? 'The message with those words was edited or deleted later.'
      : undefined
    return [seen(`web:${thread}`, r.id, at, r.text, no)]
  })
}

function web(home: string, agent: string, since: number): Seen[] {
  const dir = chatOf(home, agent).paths.threads
  const threads = [...new Set(names(dir).flatMap(f => /^(.+)\.(?:jsonl|archive)$/.exec(f)?.[1] ?? []))]
  // A clone's thread is typed at the clone, and other things write there too.
  return threads.filter(t => !/^i-[a-f0-9]{8}$/.test(t)).flatMap(t => webThread(join(dir, `${t}.jsonl`), t, since))
}

const NOT_TYPED = 'Those words are in a Telegram message that you forwarded, or that may hold a quote.'

/** `blind`: from before this time, a message may be missing that nothing read here shows. */
function telegram(o: OwnerChats, since: number): { seen: Seen[]; blind: number } {
  const owner = o.ownerChat
  // A private chat has the person's own number; a group's starts with a minus.
  if (!owner || !/^\d+$/.test(owner)) return { seen: [], blind: 0 }
  const out = new Map<string, Seen>()
  const add = (id: unknown, at: number, text: unknown, mark: unknown): void => {
    if (id === undefined || typeof text !== 'string' || !(at >= since) || out.has(String(id))) return
    out.set(String(id), seen('telegram:', id, at, text, mark === 'yes' ? undefined : NOT_TYPED))
  }
  for (const l of fileLines(telegramLogPath(o.telegramStateDir)) as Partial<TelegramLogLine>[]) {
    if (l.dir === 'in' && l.chat === owner) add(l.id, Date.parse(l.ts ?? ''), l.text, l.own_words)
  }
  for (const m of fileLines(join(o.agentDir, 'history', 'telegram', `${owner}.jsonl`))) {
    if (m.chat?.type === 'private' && String(m.chat.id) === owner && String(m.from?.id) === owner && m.from.is_bot !== true) add(m.message_id, Number(m.date) * 1000, m.text ?? m.caption, m.edit_date == null ? m.own_words : 'no')
  }
  const kept = channelRecords(o, since)
  for (const r of kept.records) {
    const t = telegramTurn(r.text)
    if (t && t.chat === owner && t.userId === owner) add(t.messageId, r.at, t.body, t.ownWords)
  }
  return { seen: [...out.values()], blind: kept.blind }
}

/** What Claude Code itself marked as come in over a channel: not a prompt somebody typed or started a run with. */
function channelRecords(o: OwnerChats, since: number): { records: { at: number; text: string }[]; blind: number } {
  const dir = transcriptDir(o.agentDir, o.projectsRoot ?? projectsRoot(), true)
  if (!dir) return { records: [], blind: 0 }
  const files = names(dir).filter(n => n.endsWith('.jsonl')).flatMap(n => { try { return [{ path: join(dir, n), at: statSync(join(dir, n)).mtimeMs }] } catch { return [] } })
  const recent = files.filter(f => f.at >= since).sort((a, b) => b.at - a.at)
  // What is not read: files older than the newest few, and the start of a very long one.
  let blind = recent[TRANSCRIPT_FILES]?.at ?? 0
  const found = recent.slice(0, TRANSCRIPT_FILES).flatMap(f => {
    const tail = readTail(f.path, TRANSCRIPT_TAIL)
    const all = (tail?.text ?? '').split('\n')
    if (tail?.truncated) blind = Math.max(blind, lines(all.slice(0, 50).join('\n')).map(r => Date.parse(r.timestamp)).find(t => t > 0) ?? f.at)
    return lines(all.filter(l => l.includes('telegram') && l.includes('<channel')).join('\n'))
  })
  const records = found.flatMap(r => {
    if (r.isSidechain === true) return []
    const late = r.type === 'attachment' && r.attachment?.type === 'queued_command' ? r.attachment : null
    const from = late ? late.origin : r.type === 'user' && r.isMeta === true ? r.origin : null
    if (from?.kind !== 'channel' || (from.server !== undefined && from.server !== 'telegram')) return []
    const content: unknown = late ? late.prompt : r.message?.content
    const texts = typeof content === 'string' ? [content] : Array.isArray(content) ? content.flatMap(b => (b?.type === 'text' && typeof b.text === 'string' ? [b.text as string] : [])) : []
    return texts.map(text => ({ at: Date.parse(r.timestamp), text }))
  })
  return { records, blind }
}

export interface OwnerChats {
  home: string
  agent: string
  agentDir: string
  /** The owner's private Telegram chat (TELEGRAM_CHAT_ID), when there is one. */
  ownerChat?: string
  telegramStateDir: string
  now: number
  /** For tests: where Claude Code keeps its records. */
  projectsRoot?: string
}

export type Found =
  /** `later`: everything that came in after it, oldest first, each one whole. */
  | { ok: true; said: string; message: OwnerMessage; later: OwnerMessage[] }
  | { ok: false; why: string }

/** More messages than this after the words, and it waits: the model is shown all of them or is not asked. */
const LATER_MAX = 20
const LATER = 'There is more after it in your chats than could be checked, or a message with a quote, an edit or no sure sender.'

/** The newest message of the owner with these words in it. */
export function findOwnerWords(o: OwnerChats, named: string): Found {
  const said = saidWords(named)
  if (!said) return { ok: false, why: 'The agent did not name enough of your own words to find the message.' }
  const since = o.now - OWNER_WORDS_DAYS * DAY
  const tg = telegram(o, since)
  const all = [...web(o.home, o.agent, since), ...tg.seen].sort((a, b) => a.at - b.at)
  // A clock that runs ahead is no proof either.
  const past = all.filter(m => m.at <= o.now + 60_000)
  const message = past.findLast(m => !m.no && m.whole && saysPlainly(m.text, said))
  if (message) {
    // A "forget that" may be in any of them, so one that is not whole, or not surely the owner's, stops it as well. The same moment counts as after.
    const later = all.filter(m => m !== message && m.at >= message.at && m.text)
    if (later.length > LATER_MAX || later.some(m => m.no || !m.whole) || message.at < tg.blind) return { ok: false, why: LATER }
    return { ok: true, said, message, later }
  }
  const holds = (m: Seen): boolean => holdsWords(ruleKey(m.text), ruleKey(said))
  const refused = past.findLast(m => m.no && holds(m))
  if (refused) return { ok: false, why: refused.no! }
  if (past.some(holds)) return { ok: false, why: 'Those words are in a message with quoted or pasted text, or something that looks like it.' }
  return { ok: false, why: `Your words for it were not found in your chats with this agent of the last ${OWNER_WORDS_DAYS} days.` }
}
