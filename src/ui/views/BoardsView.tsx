// Boards (`/boards`, under Other): the boards of this install, the bots on each, a form for a new one, and
// which board each bot works on. Bots share the default board unless told otherwise. Nothing here deletes a board.

import { useState } from 'react'
import { api, type BoardSpaces } from '../api.ts'
import { usePoll } from '../hooks.ts'
import { botChoices, countsLine, SHARED, spaceLabel } from '../board-choice.ts'
import { Empty, ErrorBox, Loading } from '../components/basics.tsx'
import { Section, SectionStack } from '../components/Section.tsx'
import { Field } from '../components/form-parts.tsx'
import { Button } from '@/components/ui/button'
import { Card } from '@/components/ui/card'
import { Input } from '@/components/ui/input'
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from '@/components/ui/select'

export function BoardsView() {
  const state = usePoll(() => api.boards(), 30_000)
  const [fresh, setFresh] = useState<BoardSpaces | null>(null)
  const [err, setErr] = useState<string | null>(null)
  const data = fresh ?? state.data
  if (!data) return state.error ? <ErrorBox error={state.error} /> : <Loading what="Loading boards" />
  const run = async (f: () => Promise<BoardSpaces>) => {
    setErr(null)
    try { setFresh(await f()) } catch (e) { setErr(e instanceof Error ? e.message : String(e)) }
  }
  return <BoardsPanel data={data} err={err} onMake={(name, prefix) => run(() => api.newBoard(name, prefix))} onUse={(bot, space) => run(() => api.useBoard(bot, space))} />
}

/** The page itself, given what to show and what to do (the tests and the screenshots draw it directly). */
export function BoardsPanel({ data, err, onMake, onUse }: { data: BoardSpaces; err?: string | null; onMake: (name: string, prefix?: string) => Promise<void>; onUse: (bot: string, space: string) => Promise<void> }) {
  const choices = botChoices(data.spaces, data.unmoved)
  return (
    <SectionStack data-testid="boards-view">
      <div className="ph mb-0!"><h1>Boards</h1></div>
      <div className="small muted">Bots share the Shared board unless you give one its own. Cards stay where they are when a bot changes boards.</div>
      {err && <ErrorBox error={err} />}
      <Section title="Boards" note={data.spaces.length}>
        <div className="flex flex-col gap-2">
          {data.spaces.map(s => (
            <Card key={s.space} size="sm" className="gap-1 px-3.5" data-testid={`board-${s.space}`}>
              <div className="flex flex-wrap items-baseline gap-x-2"><b>{spaceLabel(s.space)}</b><span className="mono-sm faint">{s.prefix}-</span></div>
              <div className="small muted">{s.exists ? countsLine(s) : 'Made when a bot first uses it'}</div>
              <div className="small muted">{s.bots.length ? `Bots: ${s.bots.join(', ')}` : 'No bots'}</div>
            </Card>
          ))}
        </div>
      </Section>
      <NewBoard onMake={onMake} />
      <Section title="Which board each bot works on">
        {choices.length === 0 && <Empty>No bots yet.</Empty>}
        <div className="flex flex-col gap-2">
          {choices.map(c => (
            <div key={c.bot} className="flex min-h-11 items-center justify-between gap-3" data-testid={`choice-${c.bot}`}>
              <span className="min-w-0 truncate">{c.bot}</span>
              <Select value={c.value} onValueChange={v => void onUse(c.bot, v)}>
                <SelectTrigger aria-label={`Board for ${c.bot}`} className="w-[190px] max-desk:data-[size=default]:h-11 pointer-coarse:data-[size=default]:h-11"><SelectValue /></SelectTrigger>
                <SelectContent>
                  <SelectItem value={SHARED} className="max-desk:min-h-11 pointer-coarse:min-h-11">{spaceLabel(SHARED)}</SelectItem>
                  {data.spaces.filter(s => s.space !== SHARED).map(s => <SelectItem key={s.space} value={s.space} className="max-desk:min-h-11 pointer-coarse:min-h-11">{s.space}</SelectItem>)}
                  {c.value === 'own' && <SelectItem value="own" disabled>Its own backlog/ (not moved yet)</SelectItem>}
                </SelectContent>
              </Select>
            </div>
          ))}
        </div>
      </Section>
    </SectionStack>
  )
}

function NewBoard({ onMake }: { onMake: (name: string, prefix?: string) => Promise<void> }) {
  const [name, setName] = useState('')
  const [prefix, setPrefix] = useState('')
  const [busy, setBusy] = useState(false)
  const make = async () => {
    setBusy(true)
    try { await onMake(name.trim(), prefix.trim() || undefined); setName(''); setPrefix('') } finally { setBusy(false) }
  }
  return (
    <Section title="New board">
      <Card size="sm" className="gap-0 px-3.5" data-testid="new-board">
        <Field id="nb-board-name" label="Name"><Input id="nb-board-name" value={name} maxLength={40} autoCapitalize="off" autoCorrect="off" spellCheck={false} placeholder="garden" onChange={e => setName(e.target.value)} /></Field>
        <Field id="nb-board-prefix" label="Prefix" hint="its card ids, like GARD-12; made from the name if left empty"><Input id="nb-board-prefix" className="w-[140px]" value={prefix} maxLength={8} autoCapitalize="characters" autoCorrect="off" spellCheck={false} placeholder="GARD" onChange={e => setPrefix(e.target.value)} /></Field>
        <div className="mt-3"><Button size="lg" disabled={busy || !name.trim()} onClick={() => void make()}>{busy ? 'Making it…' : 'Make the board'}</Button></div>
      </Card>
    </Section>
  )
}
