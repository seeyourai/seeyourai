// What waits for the owner's yes, in one list with one shape: the change queue's notes, skills and rules, those held because they
// came from outside input, and rewrites. A yes or a no goes through the change queue's own route (`decide`): nothing is
// decided or written here.

import { listChanges, readChange, targetOf, teachExpired, type ChangeRecord } from '../../brain/brain-changes.ts'
import { currentText } from '../../brain/generalize.ts'
import { hiddenCount } from '../../brain/held-text.ts'
import { textOf, triggerOf, whyOf } from '../../brain/learning-review.ts'
import { Fail } from '../types.ts'
import { oneLine, readRaw, memoryDir, sha, type ViewAgent } from './notes.ts'
import { agentsFor, bad, type ReadCtx, sourceWords } from './common.ts'
import type { Proposal, Proposals } from './types.ts'

const open = (r: ChangeRecord): boolean => r.state === 'queued' || r.state === 'quarantined'

/** The changes of an agent that wait for the owner, newest first. */
export const waitingFor = async (c: ReadCtx, a: ViewAgent): Promise<ChangeRecord[]> =>
  (await listChanges(c.home, a.name, c.now)).filter(open).sort((x, y) => y.createdAt - x.createdAt)

/** What the owner is shown, by its content: for a rule also the instructions file it was made against. */
const versionOf = (r: ChangeRecord): string => (r.kind === 'instructions' ? `${sha(r.content)}.${r.fileHash ?? ''}` : sha(r.content))

async function beforeOf(c: ReadCtx, a: ViewAgent, r: ChangeRecord): Promise<string | null> {
  if (r.generalizes) { const was = await readChange(c.home, a.name, r.generalizes.of); return was ? currentText(was, a.dir) : null }
  if (r.kind !== 'note' || r.op !== 'replace') return null
  const dir = await memoryDir(a.dir)
  try { return (dir ? await readRaw(dir, targetOf(r).parts.at(-1)!) : null)?.text ?? null } catch { return null }
}

const FROM: Record<string, string> = { 'owner:/learn': 'you', agent: 'the agent', undo: 'an undo you asked for', job: 'a job', dream: 'dreaming', 'dream-owner': 'dreaming, from your own words', 'dream-outside': 'dreaming, from outside input' }

export async function proposals(c: ReadCtx, q: { agent?: string }): Promise<Proposals> {
  const lists = await Promise.all(agentsFor(c, q.agent).map(async a => Promise.all((await waitingFor(c, a)).map(async (r): Promise<{ at: number; p: Proposal }> => ({
    at: r.createdAt,
    p: {
      id: r.id, agent: a.name, kind: r.kind === 'instructions' ? 'rule' : r.kind, action: r.op === 'archive' ? 'remove' : r.op === 'replace' || r.generalizes ? 'change' : 'add',
      title: r.kind === 'instructions' ? textOf(r) : oneLine(r.name), text: r.content, before: await beforeOf(c, a, r), why: oneLine(whyOf(r)),
      from: r.outside ? oneLine(r.outside) : FROM[triggerOf(r)] ?? sourceWords(r.source), held: r.state === 'quarantined', made: new Date(r.createdAt).toISOString(),
      hidden_characters: hiddenCount(r.content), expired: teachExpired(r, c.now), version: versionOf(r),
    },
  })))))
  return { items: lists.flat().sort((x, y) => y.at - x.at).map(x => x.p) }
}

export type Verb = 'accept' | 'decline' | 'promote' | 'drop'
/** The change queue's own yes and no (brain-care changes-routes): who may, the write, the mail to a job, all stay there. */
export type Decide = (agent: string, id: string, verb: Verb, body: Record<string, unknown>) => Promise<{ ok: boolean; status: number; error?: string }>

export async function answer(c: ReadCtx, q: { agent: string; id: string; yes: boolean; version?: string; reason?: string }, decide: Decide): Promise<{ agent: string; id: string; answer: 'yes' | 'no'; message: string }> {
  if (!q.agent) throw bad('say which agent', 'pass agent, as the proposal names it')
  const a = agentsFor(c, q.agent)[0]!
  const r = await readChange(c.home, a.name, q.id)
  if (!r) throw new Fail('not_found', 'no proposal with that id', 'read the list again')
  if (!open(r)) throw new Fail('conflict', `this proposal is already ${r.state}`, 'read the list again')
  // A yes is to the words the owner saw, not to whatever the proposal says by now.
  if (q.yes && q.version !== versionOf(r)) throw new Fail('conflict', 'this proposal changed since you read it', 'read it again, then answer')
  const held = r.state === 'quarantined'
  const verb: Verb = q.yes ? (held ? 'promote' : 'accept') : held ? 'drop' : 'decline'
  const body = verb === 'decline' ? { reason: q.reason?.trim() || 'The owner said no.' } : verb === 'accept' && r.kind === 'instructions' ? { contentHash: sha(r.content), fileHash: r.fileHash ?? '' } : {}
  const done = await decide(a.name, r.id, verb, body)
  if (!done.ok) throw new Fail(done.status === 404 ? 'not_found' : done.status === 409 ? 'conflict' : 'rejected', done.error ?? 'it was refused', 'read the list again')
  return { agent: a.name, id: r.id, answer: q.yes ? 'yes' : 'no', message: q.yes ? `${a.name} knows this now.` : 'Nothing was saved.' }
}
