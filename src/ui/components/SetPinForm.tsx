// "Set a PIN" / "Change PIN", in place: two boxes (and the current PIN when changing). Used by the sign-in sheet
// (first PIN at the computer itself) and the Access page. It only collects; the caller sends.

import { useState } from 'react'
import { newPinProblem } from '../owner-signin.ts'
import { Button } from '@/components/ui/button'
import { Input } from '@/components/ui/input'

export interface SetPinFormProps {
  mode: 'set' | 'change'
  busy?: boolean
  error?: string | null
  /** The label of the button. */
  submitLabel?: string
  onSubmit?: (pin: string, current: string) => void
}

export function SetPinForm({ mode, busy = false, error, submitLabel, onSubmit }: SetPinFormProps) {
  const [current, setCurrent] = useState('')
  const [pin, setPin] = useState('')
  const [again, setAgain] = useState('')
  const problem = pin || again ? newPinProblem(pin, again) : null
  return (
    <form className="flex flex-col gap-2" data-testid="set-pin-form" onSubmit={e => { e.preventDefault(); if (!newPinProblem(pin, again)) onSubmit?.(pin.trim(), current.trim()) }}>
      {mode === 'change' && (
        <>
          <label className="text-xs text-faint" htmlFor="set-pin-current">Current PIN (or sign in again)</label>
          <Input id="set-pin-current" data-testid="set-pin-current" type="password" inputMode="numeric" autoComplete="current-password" value={current} onChange={e => setCurrent(e.target.value)} className="h-11" />
        </>
      )}
      <label className="text-xs text-faint" htmlFor="set-pin-new">{mode === 'change' ? 'New PIN' : 'Choose a PIN'} (6 to 12 digits)</label>
      <Input id="set-pin-new" data-testid="set-pin-new" type="password" inputMode="numeric" autoComplete="new-password" value={pin} onChange={e => setPin(e.target.value)} className="h-11" />
      <label className="text-xs text-faint" htmlFor="set-pin-again">Same PIN again</label>
      <Input id="set-pin-again" data-testid="set-pin-again" type="password" inputMode="numeric" autoComplete="new-password" value={again} onChange={e => setAgain(e.target.value)} className="h-11" />
      {problem && <p className="m-0 text-xs text-faint" data-testid="set-pin-problem">{problem}</p>}
      {error && <p role="alert" className="m-0 text-sm text-err" data-testid="set-pin-error">{error}</p>}
      <Button type="submit" size="lg" disabled={busy || !pin || !again || problem !== null}>{submitLabel ?? (mode === 'change' ? 'Change PIN' : 'Set PIN')}</Button>
    </form>
  )
}
