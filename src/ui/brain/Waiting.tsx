// Waiting for you: what agents want to remember, one card at a time. A yes, a change of the words, or a no, by tap or with A, E
// and R; the next card comes by itself, and a yes that can be taken back has an Undo. When a press counts: answering.ts.
// A link can name one card (`pick`): it is shown first, or what became of it, until the owner moves on or answers it.
// A proposal's text is drawn as text, never as markup: some of it came from outside.

import { useEffect, useLayoutEffect, useRef, useState } from 'react'
import { showHidden } from '../../brain/held-text.ts'
import type { Answered, Proposal, Proposals, Saves } from '../../brain-api/owner/types.ts'
import { api } from '../api.ts'
import { heldAge } from '../held-memory.ts'
import { usePoll } from '../hooks.ts'
import { ErrorBox } from '../components/basics.tsx'
import { BotPicture } from '../components/BotPicture.tsx'
import { noteParts } from '../components/LearningReview.tsx'
import { Badge } from '@/components/ui/badge'
import { Button } from '@/components/ui/button'
import { Card } from '@/components/ui/card'
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from '@/components/ui/dialog'
import { AppliedRules } from './AppliedRules.tsx'
import { AskBox, AskedNote, CopyLink, NewVersion } from './AskChanges.tsx'
import { actOn, cardId, draftState, KEYS_TAKEN, PAGE_COVERED, Settle, type Draft, type Stage } from './answering.ts'
import { Editor, KeptWords, Links } from './NotePage.tsx'
import { BeforeAfter, Done, Empty, Read, useAgentName, useDesk } from './parts.tsx'
import { answerKey, type AnswerKey } from './place.ts'
import { fromWords, kindWords, lineChanges, nameWords, pickedWords, proposalWords } from './words.ts'

export const keyOf = (p: Pick<Proposal, 'agent' | 'id'>): string => `${p.agent}/${p.id}`

/** The card shown: the one that was, while it is still there, else the one that took its place. */
export function cardAt(items: readonly Proposal[], at: { key: string; index: number }): number {
  const i = items.findIndex(p => keyOf(p) === at.key)
  return i >= 0 ? i : Math.max(0, Math.min(at.index, items.length - 1))
}

export function Waiting({ agent, pick = '', onLeavePick, onChanged, clock }: {
  agent: string; /** The id of the card a link names, or ''. */ pick?: string; /** Takes it out of the address. */ onLeavePick?: () => void
  onChanged: () => void; /** For tests, in ms. */ clock?: () => number
}) {
  const list = usePoll(async () => ({ agent, pick, ...(await api.brain.proposals(agent, pick)) }), 30_000, [agent, pick])
  // A list read before this link was opened cannot say that its card is not there: it may be newer than the list.
  const early = !!pick && list.data?.pick !== pick && !list.data?.items.some(p => p.id === pick)
  const mine = list.data?.agent === agent && !early ? list : { ...list, data: null }
  return <Read of={mine} what="Reading what waits for you">{d => <Cards key={agent} list={d} pick={pick} onLeavePick={onLeavePick} reload={list.reload} onChanged={onChanged} clock={clock} />}</Read>
}

const pageClock = (): number => performance.now()

function Cards({ list, pick, onLeavePick, reload, onChanged, clock = pageClock }: { list: Proposals; pick: string; onLeavePick?: () => void; reload: () => void; onChanged: () => void; clock?: () => number }) {
  // Answered here, and maybe still in the list read before that.
  const [gone, setGone] = useState<ReadonlySet<string>>(new Set())
  const items = list.items.filter(p => !gone.has(keyOf(p)))
  const [at, setAt] = useState({ key: '', index: 0 })
  const [begun, setDraft] = useState<Draft | null>(null)
  // Asked once more, about this card with these words (cardId) and no other.
  const [asked, setAsked] = useState<{ card: string; stage: 'sure' | 'reject' } | null>(null)
  const [busy, setBusy] = useState(false)
  const [failed, setFailed] = useState<string | null>(null)
  const [last, setLast] = useState<{ agent: string; message: string; undo: string | null } | null>(null)
  // The linked card holds until the owner moves on or answers. The address drops it after that is drawn, when typed words
  // that were just saved no longer hold the page (leave-guard.ts).
  const [spent, setSpent] = useState('')
  const want = pick === spent ? '' : pick
  const linked = want ? items.findIndex(x => x.id === want) : -1
  const index = linked >= 0 ? linked : cardAt(items, at)
  // Another card is never shown as if it were the linked one.
  const p = want && linked < 0 ? undefined : items[index]
  useEffect(() => {
    if (pick && pick === spent) onLeavePick?.()
    else if (!pick && spent) setSpent('')
  }, [pick, spent])
  // A link opened while the page is up: what was begun on another card does not come along.
  const [seen, setSeen] = useState(pick)
  if (pick !== seen) {
    setSeen(pick)
    if (pick) { setDraft(null); setAsked(null); setFailed(null) }
  }
  const move = (i: number): void => { const n = items[i]; if (n) { setSpent(pick); setAt({ key: keyOf(n), index: i }); setAsked(null); setFailed(null) } }
  const words = begun && draftState(begun, items)
  const draft = words ? begun : null
  const card = p && words !== 'gone' ? cardId(p) : ''
  const stage: Stage = draft ? (draft.ask ? 'ask' : 'words') : asked && asked.card === card ? asked.stage : 'answers'
  const [settle] = useState(() => new Settle(clock))
  const screen = card && `${stage} ${card}`
  useLayoutEffect(() => { settle.show(screen) }, [settle, screen])
  // The card shown is held on to by name: a new one that comes in before it does not take its place.
  const key = p ? keyOf(p) : ''
  useLayoutEffect(() => { if (key && words !== 'gone' && (key !== at.key || index !== at.index)) setAt({ key, index }) }, [key, at, index, words])

  const run = async <T,>(work: () => Promise<T>, then: (r: T) => void): Promise<void> => {
    setBusy(true); setFailed(null)
    try { then(await work()); onChanged() } catch (e) { setAsked(null); setFailed(e instanceof Error ? e.message : String(e)) } finally { setBusy(false); reload() }
  }
  const answer = (yes: boolean, text?: string): void => {
    if (!p || busy || !settle.ready(screen)) return
    void run(() => api.brain.answer(p, yes, text), (r: Answered) => {
      setSpent(pick); setAt({ key: '', index }); setDraft(null); setAsked(null)
      setGone(g => new Set(g).add(keyOf(p)))
      setLast({ agent: p.agent, message: r.message, undo: r.undo })
    })
  }
  const press = (what: AnswerKey): void => {
    if (!p || busy || !settle.ready(screen)) return
    switch (actOn(what, p, stage)) {
      case 'yes': return answer(true)
      case 'no': return answer(false)
      case 'ask-yes': return setAsked({ card, stage: 'sure' })
      case 'ask-no': return setAsked({ card, stage: 'reject' })
      case 'words': return setDraft({ key: keyOf(p), version: p.version, from: p.text, text: p.text })
    }
  }

  const ask = (text: string): void => {
    if (!p || busy) return
    // The card stays, still to be answered: only the words are let go of.
    void run(() => api.brain.ask(p, text), r => { setDraft(null); setLast({ agent: p.agent, message: r.message, undo: null }) })
  }

  const desk = useDesk()
  const pressNow = useRef(press)
  pressNow.current = press
  useEffect(() => {
    if (!desk) return
    const on = (e: KeyboardEvent): void => {
      const el = e.target instanceof Element ? e.target : null
      const what = answerKey({
        key: e.key, metaKey: e.metaKey, ctrlKey: e.ctrlKey, altKey: e.altKey, repeat: e.repeat,
        typing: !!el?.closest(KEYS_TAKEN), covered: !!document.querySelector(PAGE_COVERED),
      })
      if (!what) return
      // Or the letter is typed into the field that opens.
      e.preventDefault()
      pressNow.current(what)
    }
    addEventListener('keydown', on)
    return () => removeEventListener('keydown', on)
  }, [desk])

  return (
    <div className="mx-auto flex w-full max-w-3xl min-w-0 flex-col gap-3" data-testid="brain-waiting">
      {last && <Done message={last.message} busy={busy} onUndo={last.undo ? () => void run(() => api.brain.undo(last.agent, last.undo!), r => setLast({ agent: last.agent, message: r.message, undo: r.undo })) : undefined} />}
      {failed && <div role="alert"><ErrorBox error={failed} /></div>}
      {draft && words === 'gone' ? (
        <KeptWords line={`This is no longer waiting: it was answered or taken back somewhere else while you were writing. Your words were not ${draft.ask ? 'sent' : 'saved'}. Here they are.`} text={draft.text} onClose={() => setDraft(null)} />
      ) : want && !p ? (
        <div className="flex flex-col items-start gap-3" data-testid="proposal-gone">
          <p className="m-0 text-base" role="status">{pickedWords(list.picked?.id === want ? list.picked : { state: 'not-waiting', at: null })}</p>
          <Button variant="outline" onClick={() => { setSpent(pick); setAt({ key: '', index: 0 }) }}>{items.length ? `See what still waits (${items.length})` : 'See what still waits'}</Button>
        </div>
      ) : !p ? <Empty>Nothing waits for you. When an agent wants to remember something and needs your yes, it is here.</Empty> : (
        <>
          <div className="flex min-h-11 items-center justify-between gap-2">
            <span className="text-sm text-dim tabular-nums" role="status">{index + 1} of {items.length}</span>
            {items.length > 1 && <span className="flex gap-1"><Button variant="ghost" size="sm" disabled={busy || !!draft || index === 0} onClick={() => move(index - 1)}>Previous</Button><Button variant="ghost" size="sm" disabled={busy || !!draft || index === items.length - 1} onClick={() => move(index + 1)}>Skip</Button></span>}
          </div>
          {words === 'changed' && <p className="m-0 text-sm text-warn" role="status">The agent's text changed while you were writing. {draft?.ask ? 'The new text is on the card, and your words are still here.' : 'Your words are still here, and accepting saves yours. Cancel to read the new text first.'}</p>}
          <ProposalCard key={key} p={p} busy={busy} keys={desk} changing={stage === 'words'} asking={stage === 'ask'} sure={stage === 'sure'} onPress={press} onType={text => setDraft(d => d && { ...d, text })} onSave={text => answer(true, text)} onAsk={() => { if (!busy && stage === 'answers') setDraft({ ask: true, key: keyOf(p), version: p.version, from: '', text: '' }) }} onSend={ask} onCancel={() => { setDraft(null); setAsked(null) }} />
        </>
      )}
      <AppliedRules rules={list.applied ?? []} busy={busy} onUndo={r => void run(() => api.brain.undo(r.agent, r.id), done => setLast({ agent: r.agent, message: done.message, undo: null }))} />
      <Dialog open={stage === 'reject'} onOpenChange={on => { if (!on) setAsked(null) }}>
        <DialogContent data-testid="reject-ask">
          <DialogHeader>
            <DialogTitle>Reject this?</DialogTitle>
            <DialogDescription>It came from outside, so its text is deleted for good.</DialogDescription>
          </DialogHeader>
          <DialogFooter>
            <Button variant="outline" onClick={() => setAsked(null)}>Cancel</Button>
            <Button variant="destructive" disabled={busy} onClick={() => answer(false)}>Reject it</Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>
    </div>
  )
}

const Key = ({ children }: { children: string }) => <kbd aria-hidden className="rounded-sm border border-current/40 px-1 font-mono text-xs font-normal">{children}</kbd>

export function ProposalCard({ p, busy, keys = false, changing = false, asking = false, sure = false, now, onPress, onType, onSave, onAsk, onSend, onCancel }: {
  p: Proposal; busy?: boolean; /** Show the keys on the buttons. */ keys?: boolean; changing?: boolean; /** The box for what the agent should change is open. */ asking?: boolean; /** Accept was pressed on outside text: ask once more. */ sure?: boolean; now?: number
  onPress: (what: AnswerKey) => void; onType?: (text: string) => void; onSave: (text: string) => void; onAsk?: () => void; onSend?: (words: string) => void; /** Back to the three answers. */ onCancel: () => void
}) {
  const nameOf = useAgentName()
  // Outside text is shown whole, its own header too: nothing it says may go in unread.
  const { title, body } = p.held ? { title: null, body: p.text } : noteParts(p.text)
  const heading = p.kind === 'rule' ? null : title ?? (p.kind === 'note' ? nameWords(p.title) : p.title)
  const compare = p.before !== null && p.action === 'change' ? lineChanges(p.before, p.text) : null
  return (
    <Card className="min-w-0 gap-3 p-4" data-testid="proposal" onKeyDown={e => {
      // A button held down with Enter would press itself again and again.
      if (e.repeat && e.target instanceof Element && e.target.closest('button')) e.preventDefault()
    }}>
      <div className="flex min-w-0 items-center gap-2.5">
        <BotPicture bot={p.agent} size="sm" />
        <span className="min-w-0 flex-1 truncate text-sm"><span className="font-semibold">{nameOf(p.agent)}</span> <span className="text-dim">· {heldAge(Date.parse(p.made), now)}</span></span>
        <Badge variant="outline">{proposalWords(p)}</Badge>
      </div>
      {p.held && <p className="m-0 rounded-md border border-warn/45 bg-warn/8 p-2 text-sm text-warn" data-testid="proposal-outside">This came from outside your own chats. Read all of it before you accept.</p>}
      {p.hidden_characters > 0 && <p className="m-0 text-sm text-warn" role="alert">This text has {p.hidden_characters} characters you cannot see. They are spelled out as ⟨U+…⟩.</p>}
      {heading && <h2 className="m-0 text-lg font-semibold wrap-anywhere">{showHidden(heading)}</h2>}
      {p.revised && <NewVersion revised={p.revised} text={p.text} now={now} />}
      {changing ? <Editor text={p.text} label="Your own words" save="Accept this" busy={busy} onType={onType} onSave={onSave} onCancel={onCancel} />
        : compare ? <BeforeAfter {...compare} />
        : (body.trim() || !heading) && <div className="max-h-[50vh] min-w-0 overflow-y-auto text-base leading-relaxed whitespace-pre-wrap wrap-anywhere" tabIndex={0} aria-label="What it says" role="group" data-testid="proposal-text">{showHidden(body)}</div>}
      <dl className="m-0 grid grid-cols-[auto_minmax(0,1fr)] gap-x-3 gap-y-1 text-sm">
        {p.why && <><dt className="text-dim">Why</dt><dd className="m-0 wrap-anywhere">{showHidden(p.why)}</dd></>}
        {p.saves && <Beside p={p} saves={p.saves} agent={nameOf(p.agent)} />}
        {p.waits && <><dt className="text-dim">Waits because</dt><dd className="m-0 wrap-anywhere" data-testid="proposal-waits">{showHidden(p.waits)}</dd></>}
        <dt className="text-dim">From</dt><dd className="m-0 wrap-anywhere">{showHidden(fromWords(p))}</dd>
      </dl>
      {p.links.length > 0 && <Links title="It would link to" none="" agent={p.agent} links={p.links} />}
      {p.expired && <p className="m-0 text-sm text-warn">This is too old to accept. Reject it, and the agent can ask again.</p>}
      {p.asked && !changing && <AskedNote agent={p.agent} asked={p.asked} now={now} />}
      {asking ? <AskBox agent={p.agent} busy={busy} onType={onType} onSend={text => onSend?.(text)} onCancel={onCancel} /> : sure ? (
        <div className="flex flex-col gap-2 border-t border-line-soft pt-3" data-testid="accept-ask">
          <p className="m-0 text-sm font-semibold" role="status">Have you read all of it? {nameOf(p.agent)} will take it as true from now on.</p>
          <div className="flex flex-wrap gap-2">
            <Button className="flex-1" disabled={busy} onClick={() => onPress('accept')}>Yes, accept it{keys && <Key>A</Key>}</Button>
            <Button variant="outline" className="flex-1" autoFocus disabled={busy} onClick={onCancel}>Not yet</Button>
          </div>
        </div>
      ) : !changing && (
        <div className="flex flex-wrap gap-2 border-t border-line-soft pt-3">
          {/* On a phone Accept has a line of its own, and the rest share the next one. */}
          <Button className="flex-1 max-desk:basis-full" disabled={busy || p.expired} onClick={() => onPress('accept')}>Accept{keys && <Key>A</Key>}</Button>
          {p.can_change && <Button variant="outline" className="flex-1" disabled={busy || p.expired} onClick={() => onPress('change')}>Change{keys && <Key>E</Key>}</Button>}
          {p.can_ask && <Button variant="outline" className="flex-auto" disabled={busy} onClick={onAsk}>{p.asked ? 'Ask again' : 'Ask for changes'}</Button>}
          <Button variant="outline" className="flex-1" disabled={busy} onClick={() => onPress('reject')}>Reject{keys && <Key>R</Key>}</Button>
        </div>
      )}
      <CopyLink agent={p.agent} id={p.id} />
    </Card>
  )
}

/** What a yes saves beside the text above, each by its name. The name and kind only for outside text, and the computer only when it is another one: on the owner's own cards they say nothing. */
function Beside({ p, saves, agent }: { p: Proposal; saves: Saves; agent: string }) {
  const atStart = p.kind === 'note' && p.action === 'add' && saves.topic === null
  return (
    <>
      <dt className="text-dim">Summary</dt>
      <dd className="m-0 wrap-anywhere" data-testid="proposal-summary">{showHidden(saves.summary)}{atStart && <span className="block text-xs text-dim">{agent} reads this line every time it starts.</span>}</dd>
      {p.held && <><dt className="text-dim">Saved as</dt><dd className="m-0 wrap-anywhere">{showHidden(p.title)}</dd></>}
      {p.held && saves.type && <><dt className="text-dim">Kind</dt><dd className="m-0">{kindWords(saves.type)}</dd></>}
      {saves.topic && <><dt className="text-dim">Listed under</dt><dd className="m-0 wrap-anywhere">{nameWords(saves.topic)}</dd></>}
      {saves.private && <><dt className="text-dim">Private</dt><dd className="m-0">Yes, your other agents cannot find it.</dd></>}
      {saves.loses_private && <><dt className="text-dim">Private</dt><dd className="m-0 text-warn">Not any more: the note is private now, and this text would let your other agents find it.</dd></>}
      {saves.computer !== 'local' && <><dt className="text-dim">Made on</dt><dd className="m-0 wrap-anywhere">{showHidden(saves.computer)}</dd></>}
    </>
  )
}
