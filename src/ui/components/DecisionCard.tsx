// A decision card in the conversation (rules: lib/channels/chat-decision.ts): the bot's question as the
// heading, an optional line of context, its lettered choices as buttons, and a quiet "Something else" that
// only puts the cursor in the composer. It sits in the chat like the bot's message, so it stays next to
// what it is about and in the history; on a phone it is as wide as a message can be.
//
// A tap is sent once: the card locks itself at the tap (a second tap does nothing), and the daemon takes
// one answer per card. Once the thread holds an answer (the tap's own line, or anything the person typed
// after the card) the card shows it and every button stays off.

import { useState } from 'react'
import { CheckIcon, LoaderCircleIcon } from 'lucide-react'
import { cn } from 'cn'
import { LETTERS, SOMETHING_ELSE, type CardState, type Decision } from '../../lib/channels/chat-decision.ts'
import { Button } from './ui/button.tsx'
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from './ui/card.tsx'

export interface DecisionCardProps {
  decision: Decision
  state: CardState
  /** Send the tap. Resolves once the host has it; a rejection is shown and the card can be tapped again. */
  onAnswer?: (choice: number) => Promise<unknown>
  /** "Something else": the composer takes the focus. */
  onSomethingElse?: () => void
  /** No answering from here (a read-only chat). */
  readOnly?: boolean
}

export function DecisionCard({ decision, state, onAnswer, onSomethingElse, readOnly = false }: DecisionCardProps) {
  // The choice being sent: set at the tap, so a second tap (or a tap on another choice) does nothing.
  const [sending, setSending] = useState<number | null>(null)
  const [error, setError] = useState<string | null>(null)
  const answered = state.answered
  const chosen = answered ? state.choice : sending ?? undefined
  const off = answered || sending !== null || readOnly || !onAnswer
  const tap = (i: number) => {
    if (off) return
    setSending(i)
    setError(null)
    onAnswer!(i).catch(e => {
      setSending(null)
      setError(e instanceof Error ? e.message : String(e))
    })
  }
  return (
    <Card size="sm" role="group" aria-label={`Question: ${decision.question}`} data-testid="decision-card"
      data-answered={answered ? '' : undefined} className="decision-card w-full">
      <CardHeader>
        <CardTitle role="heading" aria-level={3} className="text-[17px] font-semibold wrap-anywhere desk:text-base">{decision.question}</CardTitle>
        {decision.context && <CardDescription className="wrap-anywhere">{decision.context}</CardDescription>}
      </CardHeader>
      <CardContent className="flex flex-col gap-2">
        {decision.choices.map((c, i) => {
          const mine = chosen === i
          const primary = !answered && sending === null && decision.recommended === i
          return (
            <Button key={i} type="button" variant={primary ? 'default' : 'outline'} disabled={off}
              aria-pressed={answered ? mine : undefined} data-choice={LETTERS[i]} onClick={() => tap(i)}
              className={cn('h-auto min-h-11 justify-start gap-2.5 py-2 text-left whitespace-normal', !primary && 'text-foreground',
                mine && 'border-primary font-semibold ring-2 ring-primary/30 disabled:opacity-100')}>
              <span aria-hidden="true" className={cn('flex size-6 flex-none items-center justify-center rounded-full border text-xs font-semibold',
                primary ? 'border-primary-foreground/60' : mine ? 'border-primary bg-primary text-primary-foreground' : 'border-border')}>
                {mine && answered ? <CheckIcon className="size-3.5" /> : mine ? <LoaderCircleIcon className="size-3.5 animate-spin" /> : LETTERS[i]}
              </span>
              <span className="min-w-0 flex-1 wrap-anywhere">{c}</span>
              {mine && answered && <span className="flex-none text-xs font-normal text-muted-foreground">Your answer</span>}
            </Button>
          )
        })}
        {answered && state.choice === undefined && (
          <p className="text-sm text-muted-foreground wrap-anywhere" role="status">
            You answered in the chat{state.text ? <>: <span className="text-foreground">“{shortAnswer(state.text)}”</span></> : ''}
          </p>
        )}
        {!answered && !readOnly && (
          <Button type="button" variant="ghost" size="sm" className="self-start" disabled={sending !== null} onClick={onSomethingElse}>
            {SOMETHING_ELSE}
          </Button>
        )}
        {error && <p role="alert" className="text-sm text-err">Not sent: {error}</p>}
      </CardContent>
    </Card>
  )
}

/** The typed answer, one line, cut short. */
function shortAnswer(text: string): string {
  const s = text.replace(/\[attached [^\]]*\]/g, '').replace(/\s+/g, ' ').trim()
  return s.length > 80 ? `${s.slice(0, 79)}…` : s
}
