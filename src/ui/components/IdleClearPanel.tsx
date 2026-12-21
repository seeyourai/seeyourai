// "Clear when idle" for one agent: IDLE_CLEAR_MINUTES and IDLE_COMPACT_TOKENS in its .env, written
// through the config API. Applies at the next minute's check, no restart (session/idle-clear.ts).

import { useEffect, useState } from 'react'
import { api } from '../api.ts'
import { BIG_WINDOW_IDLE_MINUTES, bigWindowHint, CONTEXT_WINDOW_KEY, contextWindowOf, windowLabel } from '../../agent-settings/view.ts'
import { DEFAULT_COMPACT_TOKENS, idleSummary, minutesLabel } from '../../session/view.ts'
import { Button } from './ui/button.tsx'
import { ErrorBox } from './basics.tsx'
import { Card } from './ui/card.tsx'
import { Label } from './ui/label.tsx'
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from './ui/select.tsx'

const NOTE = 'text-xs text-faint'
const TOUCH = 'max-desk:min-h-11 pointer-coarse:min-h-11'
const TRIGGER = 'w-full max-w-full min-w-0 sm:w-auto sm:min-w-44 max-desk:data-[size=default]:h-11 pointer-coarse:data-[size=default]:h-11'
const MINUTES = [15, 30, 60, 120, 240]
const TOKENS = [50_000, 100_000, 200_000, 400_000]
const WINDOWS = [200_000, 300_000, 500_000, 1_000_000]

const msg = (e: unknown) => (e instanceof Error ? e.message : String(e))
const tokensLabel = (t: number) => `${Math.round(t / 1000)}k tokens`

function Pick({ label, value, options, onChange, disabled }: {
  label: string; value: string; options: { value: string; label: string }[]; onChange: (v: string) => void; disabled?: boolean
}) {
  return (
    <div className="flex min-w-0 flex-col gap-1.5">
      <Label>{label}</Label>
      <Select value={value} onValueChange={onChange} disabled={disabled}>
        <SelectTrigger aria-label={label} className={TRIGGER}><SelectValue /></SelectTrigger>
        <SelectContent>
          {options.map(o => <SelectItem key={o.value} value={o.value} className={TOUCH}>{o.label}</SelectItem>)}
        </SelectContent>
      </Select>
    </div>
  )
}

export function IdleClearPanel({ bot, minutes, tokens, window: windowRaw = '', claudeCode = true, save = '', onSaved }: {
  bot: string
  /** The .env values as they are now ('' = not set). */
  minutes: string
  tokens: string
  /** CONTEXT_WINDOW_TOKENS as it is now ('' = Claude Code's own default). */
  window?: string
  /** Only Claude Code agents take a context window. */
  claudeCode?: boolean
  /** IDLE_SAVE_BEFORE_CLEAR from the .env; empty counts as on. */
  save?: string
  /** A value was written: the config re-reads. No restart is due. */
  onSaved: () => void
}) {
  const [fit, setFit] = useState<number | null>(null)
  const [err, setErr] = useState<string | null>(null)
  const [busy, setBusy] = useState(false)

  useEffect(() => {
    let live = true
    api.idleFit(bot).then(
      j => { if (live) setFit(typeof j.recommended === 'number' ? j.recommended : null) },
      () => {},
    )
    return () => { live = false }
  }, [bot])

  const set = async (key: string, value: string) => {
    setBusy(true); setErr(null)
    try { await api.setConfig(bot, key, value); onSaved() } catch (e) { setErr(msg(e)) } finally { setBusy(false) }
  }

  const m = Number(minutes)
  const cur = Number.isFinite(m) && m > 0 ? m : 0
  const t = Number(tokens)
  const curTokens = Number.isFinite(t) && t > 0 ? t : DEFAULT_COMPACT_TOKENS
  const minuteOpts = [...new Set([...MINUTES, ...(cur ? [cur] : [])])].sort((a, b) => a - b)
  const win = contextWindowOf(windowRaw)
  const windowOpts = [...new Set([...WINDOWS, ...(win ? [win] : [])])].sort((a, b) => a - b)
  const hint = bigWindowHint(win, cur)
  const tokenOpts = [...new Set([...TOKENS, curTokens])].sort((a, b) => a - b)

  return (
    <Card className="mb-3 gap-2 p-3" data-testid="idle-clear">
      <div className="text-sm font-semibold">Clear when idle</div>
      <div className="text-sm" data-testid="idle-clear-summary">{idleSummary(minutes, tokens, claudeCode ? save : '0')}</div>
      {err && <ErrorBox error={err} />}
      <div className="flex flex-wrap gap-3">
        <Pick label="Idle for" disabled={busy} value={String(cur)}
          options={[{ value: '0', label: 'Off' }, ...minuteOpts.map(x => ({ value: String(x), label: minutesLabel(x) }))]}
          onChange={v => void set('IDLE_CLEAR_MINUTES', v)} />
        <Pick label="Compact instead over" disabled={busy || cur === 0} value={String(curTokens)}
          options={tokenOpts.map(x => ({ value: String(x), label: tokensLabel(x) }))}
          onChange={v => void set('IDLE_COMPACT_TOKENS', v)} />
      </div>
      <div className="flex flex-wrap gap-3" data-testid="context-window">
        <Pick label="Context window" disabled={busy || !claudeCode} value={claudeCode ? String(win ?? 'default') : 'default'}
          options={[{ value: 'default', label: 'Default' }, ...windowOpts.map(x => ({ value: String(x), label: windowLabel(x) }))]}
          onChange={v => void set(CONTEXT_WINDOW_KEY, v === 'default' ? '' : v)} />
      </div>
      <div className={NOTE} data-testid="context-window-note">
        {claudeCode
          ? 'How much a conversation holds before Claude Code compacts it. Default is Claude Code’s own. Takes effect at the next restart.'
          : 'Only Claude Code agents use this. This agent’s tool ignores it.'}
      </div>
      {claudeCode && hint && (
        <div className={`${NOTE} flex flex-wrap items-center gap-2`} data-testid="context-window-hint">
          {hint}
          <Button type="button" variant="outline" size="sm" disabled={busy} onClick={() => void set('IDLE_CLEAR_MINUTES', String(BIG_WINDOW_IDLE_MINUTES))}>Use {BIG_WINDOW_IDLE_MINUTES} min</Button>
        </div>
      )}
      {fit !== null && (
        <div className={`${NOTE} flex flex-wrap items-center gap-2`} data-testid="idle-clear-fit">
          This agent’s history suggests {minutesLabel(fit)}.
          {fit !== cur && <>{' '}<Button type="button" variant="outline" size="sm" disabled={busy} onClick={() => void set('IDLE_CLEAR_MINUTES', String(fit))}>Use {minutesLabel(fit)}</Button></>}
        </div>
      )}
      <div className={NOTE}>
        The prompt cache lasts about an hour. An agent left idle longer re-sends its whole history at full price on the next message. Clearing or compacting while it is idle avoids that. A clear forgets the chat; a compact keeps a summary.
      </div>
    </Card>
  )
}
