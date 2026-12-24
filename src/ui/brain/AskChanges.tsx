// Not quite right yet: the owner tells the agent what to change on a waiting card, and the agent's new text comes back to the
// same card. Also the card's own address, to copy. Whatever somebody typed is drawn as text, never as markup.

import { useEffect, useId, useState } from 'react'
import { LinkIcon } from 'lucide-react'
import { showHidden } from '../../brain/held-text.ts'
import type { Proposal } from '../../brain-api/owner/types.ts'
import { proposalHref } from '../../lib/core/proposal-link.ts'
import { api } from '../api.ts'
import { statusOfState } from '../bot-status.ts'
import { copyText } from '../copy-text.ts'
import { heldAge } from '../held-memory.ts'
import { usePoll } from '../hooks.ts'
import { useUnsavedWords } from '../leave-guard.ts'
import { Button } from '@/components/ui/button'
import { ErrorBox } from '../components/basics.tsx'
import { Input } from '@/components/ui/input'
import { Textarea } from '@/components/ui/textarea'
import { BeforeAfter, useAgentName } from './parts.tsx'
import { hearsWords, lineChanges } from './words.ts'

/** Said only when the agent does not just answer: it is asleep, stopped, turned off or at its limit. */
function Hears({ agent }: { agent: string }) {
  const nameOf = useAgentName()
  const { data } = usePoll(() => api.botState(agent), 30_000, [agent])
  const line = data?.state ? hearsWords(nameOf(agent), data.disabled ? 'disabled' : statusOfState(data.state, data.stuck)) : null
  return line && <p className="m-0 text-sm text-warn" role="status" data-testid="ask-hears">{line}</p>
}

/** In an empty box. */
export const SAY_IT = 'Say it in your own words'

export function AskBox({ agent, busy, onType, onSend, onCancel }: { agent: string; busy?: boolean; onType?: (text: string) => void; onSend: (words: string) => void; onCancel: () => void }) {
  const nameOf = useAgentName()
  const id = useId()
  const [typed, setTyped] = useState('')
  useUnsavedWords(!!typed.trim())
  return (
    <div className="flex min-w-0 flex-col gap-2 border-t border-line-soft pt-3" data-testid="ask-box">
      <label className="text-sm font-semibold" htmlFor={id}>What should {nameOf(agent)} change?</label>
      <Textarea id={id} autoFocus maxLength={4000} className="max-h-[40vh] min-h-24 text-base" placeholder={SAY_IT} value={typed} onChange={e => { setTyped(e.target.value); onType?.(e.target.value) }} />
      <p className="m-0 text-sm text-dim">This goes to its chat as your message. The new version comes back to this card.</p>
      <Hears agent={agent} />
      <div className="flex flex-wrap gap-2">
        <Button className="max-w-full" disabled={busy || !typed.trim()} onClick={() => onSend(typed)}>{busy ? 'Sending…' : `Send to ${nameOf(agent)}`}</Button>
        <Button variant="outline" disabled={busy} onClick={onCancel}>Cancel</Button>
      </div>
    </div>
  )
}

/** The button and the box on a row of a list (Home, Memory & learning), which holds the typed words until they are sent. */
export function AskOnRow({ agent, again, busy, onSend }: { agent: string; again?: boolean; busy?: boolean; onSend: (words: string) => Promise<void> }) {
  const [open, setOpen] = useState(false)
  const [failed, setFailed] = useState('')
  if (!open) return <Button variant="outline" size="sm" className="self-start" disabled={busy} onClick={() => setOpen(true)} data-testid="review-ask">{again ? 'Ask again' : 'Ask for changes'}</Button>
  return (
    <div className="flex min-w-0 flex-col gap-2">
      <AskBox agent={agent} busy={busy} onCancel={() => { setOpen(false); setFailed('') }}
        onSend={words => { setFailed(''); void onSend(words).then(() => setOpen(false), e => setFailed(e instanceof Error ? e.message : String(e))) }} />
      {failed && <div role="alert"><ErrorBox error={failed} /></div>}
    </div>
  )
}

const Quoted = ({ children }: { children: string }) => <blockquote className="m-0 max-h-40 overflow-y-auto border-l-2 border-border pl-3 text-sm whitespace-pre-wrap wrap-anywhere">{showHidden(children)}</blockquote>

export function AskedNote({ agent, asked, now }: { agent: string; asked: NonNullable<Proposal['asked']>; now?: number }) {
  return (
    <div className="flex min-w-0 flex-col gap-1.5 rounded-md border border-border bg-muted/40 p-3" data-testid="asked">
      <p className="m-0 text-sm"><span className="font-semibold">You asked for changes</span> <span className="text-dim">· {heldAge(Date.parse(asked.at), now)}</span></p>
      <Quoted>{asked.words}</Quoted>
      <p className="m-0 text-sm text-dim">The new version will show here. You can still answer this one.</p>
      <Hears agent={agent} />
    </div>
  )
}

/** Says that the text below is a new one, what the owner had asked for, and the lines that differ from what they last read. */
export function NewVersion({ revised, text, now, whole = true }: { revised: Pick<NonNullable<Proposal['revised']>, 'at' | 'before' | 'asked'>; text: string; now?: number; /** The whole text comes under it. */ whole?: boolean }) {
  const { before, after } = lineChanges(revised.before, text)
  return (
    <div className="flex min-w-0 flex-col gap-2 rounded-md border border-border bg-muted/40 p-3" data-testid="new-version">
      <p className="m-0 text-sm"><span className="font-semibold">New version</span> <span className="text-dim">· {heldAge(Date.parse(revised.at), now)}</span></p>
      {revised.asked && <><p className="m-0 text-sm text-dim">You asked:</p><Quoted>{revised.asked}</Quoted></>}
      <p className="m-0 text-sm text-dim">What changed{whole ? ', then the whole text' : ''}:</p>
      <BeforeAfter before={before.filter(l => l.changed)} after={after.filter(l => l.changed)} />
    </div>
  )
}

/** The card's full address, to send to somebody or to the agent. Where the browser does not let a page copy, it is shown to copy by hand. */
export function CopyLink({ agent, id }: { agent: string; id: string }) {
  const [state, setState] = useState<'' | 'copied' | 'failed'>('')
  const url = (): string => location.origin + proposalHref(agent, id)
  const copy = async (): Promise<void> => {
    const ok = await copyText(url())
    setState(ok ? 'copied' : 'failed')
  }
  useEffect(() => {
    if (state !== 'copied') return
    const t = setTimeout(() => setState(''), 2000)
    return () => clearTimeout(t)
  }, [state])
  return (
    <div className="flex min-w-0 flex-col items-start gap-1">
      <Button variant="ghost" size="sm" className="-ml-2 text-dim" onClick={() => void copy()} data-testid="copy-link"><LinkIcon aria-hidden /><span role="status">{state === 'copied' ? 'Copied' : 'Copy link'}</span></Button>
      {state === 'failed' && (
        <div className="flex w-full min-w-0 flex-col gap-1">
          <label className="text-sm text-dim" htmlFor="card-link">This page may not copy by itself. Copy the address here:</label>
          <Input id="card-link" readOnly autoFocus value={url()} onFocus={e => e.target.select()} className="font-mono text-sm" />
        </div>
      )}
    </div>
  )
}
