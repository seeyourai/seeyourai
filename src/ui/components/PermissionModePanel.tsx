// How a bot answers Claude Code's permission prompts: Auto (the default) or Bypass. Bypass is
// the owner's choice, so the server refuses it from anything but a signed-in session
// (commands/bot-admin-routes.ts); this only shows what it says. Applies at the next restart.

import { useEffect, useState } from 'react'
import { api, type PermissionModeState } from '../api.ts'
import { ErrorBox, Loading } from './basics.tsx'
import { Button } from './ui/button.tsx'
import { Card } from './ui/card.tsx'

const NOTE = 'text-xs text-faint'
const msg = (e: unknown) => (e instanceof Error ? e.message : String(e))

const CHOICES = [
  {
    mode: 'auto' as const,
    title: 'Auto (recommended)',
    note: 'Routine work goes ahead. A check stops actions that look risky, and the agent asks you in chat or on Telegram before trying again.',
  },
  {
    mode: 'bypass' as const,
    title: 'Skip all permission checks (dangerous)',
    note: 'Bypass: skips nearly all checks (Claude Code can still ask before a removal it can\'t rule out). It can run any command and change any file your account can. Only you can choose it, from your signed-in session.',
  },
]

export function PermissionModePanel({ bot, edits, onChanged }: {
  bot: string
  /** Bumped when the config changes elsewhere, so this re-reads. */
  edits: number
  /** BOT_CMD changed here: the config re-reads, and a restart is due. */
  onChanged: () => void
}) {
  const [st, setSt] = useState<PermissionModeState | null>(null)
  const [err, setErr] = useState<string | null>(null)
  const [busy, setBusy] = useState(false)

  useEffect(() => {
    api.permissionMode(bot).then(s => { setSt(s); setErr(null) }, e => setErr(msg(e)))
  }, [bot, edits])

  const choose = async (mode: 'auto' | 'bypass') => {
    if (mode === 'bypass' && !window.confirm(`Skip all permission checks for ${bot}? This is dangerous: after its next restart it can run any command and change any file your account can, with almost no check. It stays this way after updates until you choose Auto.`)) return
    setBusy(true); setErr(null)
    try {
      const r = await api.setPermissionMode(bot, mode)
      setSt(r)
      if (r.changed) onChanged()
    } catch (e) { setErr(msg(e)) } finally { setBusy(false) }
  }

  if (!st) return err ? <ErrorBox error={err} /> : <Loading what="permissions" />
  const current = st.mode === 'auto' || st.mode === 'bypass' ? st.mode : null

  return (
    <Card className="mb-3 gap-2 p-3" data-testid="permission-mode">
      <div className="text-sm font-semibold">Permissions</div>
      {err && <ErrorBox error={err} />}
      {st.warning && <div className="small warn-t" data-testid="permission-mode-warning">{st.warning}</div>}
      {st.fixed ? <div className={NOTE}>{st.fixed}</div> : (
        <>
          <div className="flex flex-col gap-2">
            {CHOICES.map(c => {
              const on = current === c.mode
              const blocked = c.mode === 'bypass' && !on && !st.bypassHere
              return (
                <Button key={c.mode} variant={on ? 'default' : 'outline'} aria-pressed={on}
                  disabled={busy || blocked} onClick={() => { if (!on) void choose(c.mode) }}
                  className="h-auto min-h-11 flex-col items-start gap-0.5 whitespace-normal py-2 text-left">
                  <span className="text-sm font-medium">{c.title}{on ? ' · current' : ''}</span>
                  <span className={`text-xs font-normal ${on ? 'opacity-85' : 'text-muted-foreground'}`}>{c.note}</span>
                </Button>
              )
            })}
          </div>
          {!current && (
            <div className={NOTE}>
              Now: {st.mode === 'other' ? `--permission-mode ${st.value}` : "no permission flag (Claude Code's own default)"}.
            </div>
          )}
          {current !== 'bypass' && !st.bypassHere && (
            <div className={NOTE}>
              {st.bypassRefusal === 'sign-in-off'
                ? 'Bypass can only be turned on from a signed-in session, and sign-in is off on this computer.'
                : 'Bypass can only be turned on from your own signed-in session.'}{' '}
              Or in a terminal: <code>seeyourai agent permissions {bot} bypass</code>
            </div>
          )}
          <div className={NOTE}>Takes effect when the agent next restarts.</div>
        </>
      )}
    </Card>
  )
}
