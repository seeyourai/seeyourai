// What waits for the owner's yes, in one list with one shape: the change queue's notes, skills and rules, those held because they
// came from outside input, and rewrites. A yes or a no goes through the change queue's own route (`decide`): nothing is
// decided here, and nothing written but the owner's own wording into the proposal before a yes.

import { CHANGE_ID_RE, SLUG_RE, CHANGE_LIMITS, ChangeError, fileText, headOf, heldFile, inTurn, listChanges, readChange, saveChange, targetOf, teachExpired, type ChangeRecord } from '../../brain/brain-changes.ts'
import { ASK_MAX_CHARS, askForChanges, proposalVersion, whyNoNewVersion, withPast } from '../../brain/new-version.ts'
import { currentText, readPending } from '../../brain/generalize.ts'
import { hiddenCount } from '../../brain/held-text.ts'
import { isNotePrivate } from '../../brain/note-rules.ts'
import { textOf, triggerOf, waitsOf, whyOf } from '../../brain/learning-review.ts'
import { sourceWords as chatWords } from '../../brain/source-words.ts'
import { checkRule, hasRule, rootInstructions, sectionSlice, settleTaught, withRule } from '../../brain/teach.ts'
import { secretKinds } from '../../lib/core/mask-secrets.ts'
import { Fail } from '../types.ts'
import { heldMarks, OWN_DAY_OUTSIDE } from '../../brain/own-held.ts'
import { forget } from './changes.ts'
import { readPlainText } from './files.ts'
import { lostWords } from './own-words.ts'
import { linkedLine, type AgentNotes, linksIn, oneLine, readRaw, memoryDir, sha, type ViewAgent } from './notes.ts'
import { agentsFor, bad, noPaths, openNote, type ReadCtx, sourceWords } from './common.ts'
import { proposalHref } from '../../lib/core/proposal-link.ts'
import type { Answered, Applied, Asked, Changed, Picked, Proposal, Proposals, Saves } from './types.ts'

const open = (r: ChangeRecord): boolean => r.state === 'queued' || r.state === 'quarantined'

/** Held notes of the nightly read that ask nothing of the owner: the agent sorts them, or they go by themselves. The Memory tab still lists them. */
const nightlyOnly = (r: ChangeRecord): boolean => { const m = heldMarks(r); return !!m.lapses || (!!m.sorts && r.outside === OWN_DAY_OUTSIDE) }

/** The changes of an agent that wait for the owner, newest first. */
export const waitingFor = async (c: ReadCtx, a: ViewAgent): Promise<ChangeRecord[]> =>
  (await listChanges(c.home, a.name, c.now)).filter(r => open(r) && !nightlyOnly(r)).sort((x, y) => y.createdAt - x.createdAt)

/** Outside text is kept as it came or not at all; a removal has no text; a rewrite is changed by the Steward. */
const canChange = (r: ChangeRecord): boolean => r.state === 'queued' && r.op !== 'archive' && !r.generalizes

/** Over this a held file is not one we wrote: its text has a limit of its own, the header is short. */
const HELD_BYTES = 2 * CHANGE_LIMITS.contentBytes

/** The text a yes writes: for held text the file that is kept apart, which is what promote reads. Null: that file is gone, or not a plain one. */
const textToSave = async (c: ReadCtx, r: ChangeRecord): Promise<string | null> =>
  (r.state === 'quarantined' && !r.generalizes ? readPlainText(heldFile(c.home, r.agent, r.id), HELD_BYTES) : r.content)

function savesOf(r: ChangeRecord, text: string, before: string | null, read: AgentNotes): Saves | null {
  if (r.kind === 'instructions' || r.op === 'archive') return null
  const h = headOf({ ...r, content: text })
  const note = r.kind === 'note'
  return {
    summary: h.description, type: note ? h.type : null, topic: note && h.topic && read.indexes.includes(`index-${h.topic}`) ? h.topic : null, computer: oneLine(r.worker),
    private: h.private, loses_private: note && !h.private && before !== null && isNotePrivate(before),
  }
}

async function beforeOf(c: ReadCtx, a: ViewAgent, r: ChangeRecord): Promise<string | null> {
  if (r.generalizes) { const was = await readChange(c.home, a.name, r.generalizes.of); return was ? currentText(was, a.dir) : null }
  if (r.kind !== 'note' || r.op !== 'replace') return null
  const dir = await memoryDir(a.dir)
  try { return (dir ? await readRaw(dir, targetOf(r).parts.at(-1)!) : null)?.text ?? null } catch { return null }
}

const FROM: Record<string, string> = { 'owner:/learn': 'you', agent: 'the agent', undo: 'an undo you asked for', job: 'a job', dream: 'dreaming', 'dream-owner': 'dreaming, from your own words', 'dream-outside': 'dreaming, from outside input', 'dream-own': "dreaming, from the agent's own day" }

/** What became of a proposal that is not in the list, looked for in the agents asked about and no other. */
async function pickedOf(c: ReadCtx, agents: readonly ViewAgent[], id: string): Promise<Picked> {
  for (const a of agents) {
    const r = await readChange(c.home, a.name, id)
    if (!r) continue
    const decided = r.state === 'accepted' || r.state === 'declined' || r.state === 'withdrawn'
    return { id, state: decided ? r.state as Picked['state'] : r.state === 'stale' ? 'out-of-date' : 'not-waiting', at: decided && r.decidedAt !== undefined ? new Date(r.decidedAt).toISOString() : null }
  }
  return { id, state: 'unknown', at: null }
}

export async function proposals(c: ReadCtx, q: { agent?: string; pick?: string }): Promise<Proposals> {
  const lists = await Promise.all(agentsFor(c, q.agent).map(async a => {
    await settleTaught(c.home, a.name, a.dir)
    const [waiting, read, rewriting] = await Promise.all([waitingFor(c, a), c.cache.notes.read(a), readPending(c.home, a.name)])
    return Promise.all(waiting.map(async (r): Promise<{ at: number; p: Proposal }> => {
      const [kept, before] = await Promise.all([textToSave(c, r), beforeOf(c, a, r)])
      const text = kept ?? r.content
      return { at: r.createdAt, p: {
        id: r.id, agent: a.name, kind: r.kind === 'instructions' ? 'rule' : r.kind, action: r.op === 'archive' ? 'remove' : r.op === 'replace' || r.generalizes ? 'change' : 'add',
        title: r.kind === 'instructions' ? textOf(r) : oneLine(r.name), text, saves: savesOf(r, text, before, read), before, why: oneLine(whyOf(r)), waits: noPaths(oneLine(waitsOf(r))),
        from: r.outside ? oneLine(r.outside) : FROM[triggerOf(r)] ?? sourceWords(r.source), chat: chatWords(r.source) || null,
        links: r.kind === 'note' ? linksIn(text, r.name).map(id => linkedLine(read, id)) : [], can_change: canChange(r), held: r.state === 'quarantined', made: new Date(r.createdAt).toISOString(),
        hidden_characters: hiddenCount(text), expired: teachExpired(r, c.now), version: proposalVersion(r, kept),
        can_ask: !rewriting[r.id] && whyNoNewVersion(r, c.now) === null, asked: r.asked ? { words: r.asked.words, at: new Date(r.asked.at).toISOString() } : null,
        revised: r.revised ? { number: r.revised.n, at: new Date(r.revised.at).toISOString(), before: r.revised.before, asked: r.revised.asked ?? null } : null,
      } }
    }))
  }))
  const items = lists.flat().sort((x, y) => y.at - x.at).map(x => x.p)
  const out = { items, applied: await applied(c, q.agent) }
  return q.pick && !items.some(p => p.id === q.pick) ? { ...out, picked: await pickedOf(c, agentsFor(c, q.agent), q.pick) } : out
}

/** Rules in force that an agent took from the owner's own words by itself (brain-care/learn-owner.ts), each still in the file. */
async function applied(c: ReadCtx, agent?: string): Promise<Applied[]> {
  const lists = await Promise.all(agentsFor(c, agent).map(async a => {
    const recs = await listChanges(c.home, a.name, c.now)
    const undone = new Set(recs.flatMap(r => (r.undoes && r.state === 'accepted' ? [r.undoes] : [])))
    const mine = recs.filter(r => r.kind === 'instructions' && r.state === 'accepted' && r.auto && r.said && !r.flagged && !r.replacedBy && !undone.has(r.id))
    if (!mine.length) return []
    const text = await rootInstructions(a.dir).then(f => f.text, () => '')
    return mine.filter(r => hasRule(text, r.content)).map((r): Applied => ({ agent: a.name, id: r.id, text: r.content, said: r.said!.text, chat: chatWords(r.said!.source), at: new Date(r.decidedAt ?? r.createdAt).toISOString() }))
  }))
  return lists.flat().sort((x, y) => y.at.localeCompare(x.at))
}

export type Verb = 'accept' | 'decline' | 'promote' | 'drop' | 'flag'
/** The change queue's own yes and no (brain-care changes-routes): who may, the write, the mail to a job, all stay there. */
export type Decide = (agent: string, id: string, verb: Verb, body: Record<string, unknown>) => Promise<{ ok: boolean; status: number; error?: string; /** A line the owner is told with a yes. */ say?: string }>

/** The proposal with the owner's own words in place of the agent's, by the same rules a proposal is made with. */
async function withText(c: ReadCtx, a: ViewAgent, r: ChangeRecord, text: string): Promise<ChangeRecord> {
  if (!canChange(r)) throw new Fail('rejected', 'the text of this one cannot be changed here', r.state === 'quarantined' ? 'accept it, then edit the note' : 'accept it or reject it as it is')
  if (!text.trim() || text.includes('\0')) throw bad('the text is empty, or holds a character a note cannot have', 'to turn it down, reject it')
  if (Buffer.byteLength(text) > CHANGE_LIMITS.contentBytes) throw bad(`at most ${CHANGE_LIMITS.contentBytes / 1024} KB`, 'say it shorter')
  if (secretKinds(text).length) throw new Fail('rejected', 'the text looks like it holds a secret (a token, key or password): a brain never holds one', 'take it out and try again')
  if (r.kind !== 'instructions') {
    const next = { ...r, content: text }
    const lost = lostWords(next, r.content, (await c.cache.notes.read(a)).indexes)
    if (lost) throw new Fail('rejected', lost, 'change the text and try again')
    return next
  }
  try {
    const rule = checkRule(text)
    // The section it would leave goes with the words, so the record says one thing. Accepting works it out again from the file.
    return { ...withPast(r), content: rule, taughtAfter: sectionSlice(withRule((await rootInstructions(a.dir)).text, rule)) }
  } catch (e) {
    if (e instanceof ChangeError) throw new Fail('rejected', e.message, 'change the text and try again')
    throw e
  }
}

export async function answer(c: ReadCtx, q: { agent: string; id: string; yes: boolean; version?: string; reason?: string; text?: string }, decide: Decide): Promise<Answered> {
  if (!q.agent) throw bad('say which agent', 'pass agent, as the proposal names it')
  const a = agentsFor(c, q.agent)[0]!
  await settleTaught(c.home, a.name, a.dir)
  const asked = await readChange(c.home, a.name, q.id)
  if (!asked) throw new Fail('not_found', 'no proposal with that id', 'read the list again')
  if (!open(asked)) throw new Fail('conflict', `this proposal is already ${asked.state}`, 'read the list again')
  // A yes is to the words the owner saw, not to whatever the proposal says by now.
  const shown = await textToSave(c, asked)
  if (q.yes && q.version !== proposalVersion(asked, shown)) throw new Fail('conflict', 'this proposal changed since you read it', 'read it again, then answer')
  const r = q.yes && q.text !== undefined ? await withText(c, a, asked, q.text) : asked
  if (q.yes && shown === null) throw new Fail('not_found', 'the text of this one is not there any more, so it cannot be accepted: reject it', 'reject it')
  // The owner's words go into the record in the agent's turn, and only while it is still the one that was read: a decision made meanwhile stands.
  if (r !== asked) await inTurn(c.home, a.name, async () => {
    const live = await readChange(c.home, a.name, q.id)
    if (!live || !open(live)) throw new Fail('conflict', live ? `this proposal is already ${live.state}` : 'this proposal is gone', 'read the list again')
    if (proposalVersion(live, await textToSave(c, live)) !== q.version) throw new Fail('conflict', 'this proposal changed since you read it', 'read it again, then answer')
    await saveChange(c.home, r)
  })
  const held = r.state === 'quarantined'
  const verb: Verb = q.yes ? (held ? 'promote' : 'accept') : held ? 'drop' : 'decline'
  const body = verb === 'decline' ? { reason: q.reason?.trim() || 'The owner said no.' } : verb === 'accept' && r.kind === 'instructions' ? { contentHash: sha(r.content), fileHash: r.fileHash ?? '' }
    // Checked again in the agent's turn: a new version may have come since.
    : verb === 'accept' && !r.generalizes ? { contentHash: sha(r.content) }
    // Checked again where the text is read to be saved.
    : verb === 'promote' && !r.generalizes ? { shownHash: shown === null ? '' : sha(shown) } : {}
  const done = await decide(a.name, r.id, verb, body)
  if (!done.ok) {
    // Refused: it waits again in the agent's own words.
    if (r !== asked) await inTurn(c.home, a.name, async () => {
      const now = await readChange(c.home, a.name, r.id)
      if (now && now.state !== 'accepted' && now.content === r.content) await saveChange(c.home, { ...now, content: asked.content, ...(asked.taughtAfter === undefined ? {} : { taughtAfter: asked.taughtAfter }) })
    })
    throw new Fail(done.status === 404 ? 'not_found' : done.status === 409 ? 'conflict' : 'rejected', noPaths(done.error ?? 'it was refused'), 'read the list again')
  }
  // What takeBack can take back: a new note or rule, not outside text, a replacement or a rewrite, nor a rule that was there already.
  const undo = q.yes && !held && !(r.kind === 'instructions' && (await readChange(c.home, a.name, r.id))?.already) && r.op === 'add' && r.kind !== 'skill' && !r.generalizes && !r.undoes ? r.id : null
  return { agent: a.name, id: r.id, answer: q.yes ? 'yes' : 'no', message: q.yes ? `${a.label} knows this now.${done.say ? ` ${done.say}` : ''}` : 'Nothing was saved.', undo }
}

/** Puts the owner's words in the agent's web chat, as the dashboard's own chat page does (chat/routes.ts). */
export type Tell = (agent: string, text: string) => Promise<{ ok: boolean; error?: string }>

const KIND = { instructions: 'rule', note: 'note', skill: 'skill' } as const
/** The owner's own message. What the agent wrote is not repeated in it, but for a plain name: these are the owner's words. */
const askMessage = (r: ChangeRecord, words: string): string => [
  `Please change the ${KIND[r.kind]} you proposed${r.kind !== 'instructions' && SLUG_RE.test(r.name) ? `, ${r.name}` : ''} (${r.id}):`, '', words, '',
  `The card: ${proposalHref(r.agent, r.id)}`,
  `[Read it with: seeyourai brain changes show ${r.id}. Send the whole new text with: seeyourai learn replace ${r.id} --file <path>. It takes the place of the old text on the same card, so do not propose it a second time. Then tell me it is there, with the card's link.]`,
].join('\n')

/** Asks the agent for a new version. The proposal's text is not touched, so the owner can still answer it as it is. */
export async function askChanges(c: ReadCtx, q: { agent: string; id: string; version: string; words: string }, tell: Tell): Promise<Asked> {
  if (!q.agent) throw bad('say which agent', 'pass agent, as the proposal names it')
  const a = agentsFor(c, q.agent)[0]!
  const words = q.words.replace(/\r\n?/g, '\n').replace(/[\u0000-\u0008\u000b-\u001f\u007f]/g, '').trim()
  if (!words) throw bad('say what should change', 'write a few words')
  if (words.length > ASK_MAX_CHARS) throw bad(`at most ${ASK_MAX_CHARS.toLocaleString('en-US')} characters`, 'say it shorter')
  await settleTaught(c.home, a.name, a.dir)
  // One turn, so a new version sent at the same moment is neither lost nor taken for the one these words are about.
  return inTurn(c.home, a.name, async () => {
    const r = await readChange(c.home, a.name, q.id)
    if (!r) throw new Fail('not_found', 'no proposal with that id', 'read the list again')
    const why = (await readPending(c.home, a.name))[r.id] ? 'is being rewritten by the Steward' : whyNoNewVersion(r, c.now)
    if (why) throw new Fail('conflict', `this one ${why}`, 'accept it or reject it as it is')
    if (q.version !== proposalVersion(r, await textToSave(c, r))) throw new Fail('conflict', 'this proposal changed since you read it', 'read it again, then ask')
    const sent = await tell(a.name, askMessage(r, words))
    if (!sent.ok) throw new Fail('failed', `Your message could not be sent: ${noPaths(sent.error ?? 'the chat did not take it')}`, 'try again')
    await askForChanges(c.home, r, words, c.now)
    return { agent: a.name, id: r.id, message: `Sent to ${a.label}. The new version comes back to this card.` }
  })
}

export const isAnswerUndo = (undo: string): boolean => CHANGE_ID_RE.test(undo)

/**
 * Takes a yes back. A note goes the way `forget` takes one: kept in the agent's data folder, its line out of the indexes, and an
 * undo of its own. Not through the change queue's Flag, which keeps it in memory/.flagged, where git may treat it with less care
 * (files.ts). A rule has no file of its own: Flag takes its line out.
 */
export async function takeBack(c: ReadCtx, q: { agent: string; undo: string }, decide: Decide): Promise<Changed> {
  if (!q.agent) throw bad('say which agent', 'pass agent, as the answer named it')
  const a = agentsFor(c, q.agent)[0]!
  const no = (message: string): Fail => new Fail('conflict', message, 'open the note and change it there')
  await settleTaught(c.home, a.name, a.dir)
  const r = await readChange(c.home, a.name, q.undo)
  if (!r) throw new Fail('not_found', 'no such answer', 'open the note and change it there')
  const message = `Taken back: ${a.label} no longer has it.`
  if (r.kind === 'note') {
    if (r.state !== 'accepted' || r.op !== 'add' || r.flagged || r.outside) throw no('this one cannot be taken back')
    const now = await openNote(c, { agent: a.name, id: r.name }).catch(e => { throw e instanceof Fail && e.code === 'not_found' ? no('the note is not there any more') : e })
    if (now.raw.text !== fileText(r)) throw no('the note changed since you accepted it')
    return { ...await forget(c, { agent: a.name, id: r.name, version: now.raw.version }), message }
  }
  const done = await decide(a.name, r.id, 'flag', {})
  if (!done.ok) throw done.status === 404 ? new Fail('not_found', 'no such answer', 'read the list again') : no(noPaths(done.error ?? 'it was refused'))
  return { agent: a.name, id: r.name, message, undo: null, committed: false, version: null }
}
