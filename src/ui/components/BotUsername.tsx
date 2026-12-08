// "Username" in a bot's Settings, under its display name: what people @ and mail it (BOT_USERNAME,
// commands/bot-username.ts). The display name (BotNameField) is only what pages show; the username is an
// address, so changing it asks first: the new one is previewed (a dry run lists what changes and what does not),
// then confirmed. Nothing restarts and nothing moves: the ID, folder and session stay, and the old username
// keeps arriving.

import { useState } from 'react'
import { api } from '../api.ts'
import { BOT_NAME_RE } from '../../lib/bot/bot-name.ts'
import { ErrorBox } from './basics.tsx'
import { Section } from './Section.tsx'
import { Button } from '@/components/ui/button'
import { Card } from '@/components/ui/card'
import { Input } from '@/components/ui/input'
import { Label } from '@/components/ui/label'

export function BotUsername({ bot, username }: { bot: string; username?: string }) {
  const current = username || bot
  const [open, setOpen] = useState(false)
  const [to, setTo] = useState('')
  const [changes, setChanges] = useState<string[] | null>(null)
  const [busy, setBusy] = useState(false)
  const [err, setErr] = useState<string | null>(null)
  const [done, setDone] = useState<string | null>(null)
  const next = to.trim()
  const valid = BOT_NAME_RE.test(next) && next.toLowerCase() !== current.toLowerCase()

  const reset = () => { setOpen(false); setTo(''); setChanges(null); setErr(null) }
  const preview = async () => {
    setBusy(true); setErr(null)
    try { setChanges((await api.renameUsername(bot, next, true)).changes) } catch (e) { setErr(e instanceof Error ? e.message : String(e)) } finally { setBusy(false) }
  }
  const change = async () => {
    setBusy(true); setErr(null)
    try {
      await api.renameUsername(bot, next)
      await api.bots() // every list shows the new username
      reset()
      setDone(`Its username is now ${next}. Mail to ${current} still arrives.`)
    } catch (e) { setErr(e instanceof Error ? e.message : String(e)) } finally { setBusy(false) }
  }

  return (
    <Section title="Username" className="mb-4" testid="bot-username" note="what people @ and mail it">
      <Card className="flex flex-col gap-3 p-4">
        <p className="m-0 text-sm text-muted-foreground">
          Its username is <code className="mono-sm" data-testid="bot-username-current">{current}</code>. Changing it changes its address; its ID, folder and chat history stay, and the old username keeps arriving.
        </p>
        {!open && <div><Button variant="outline" onClick={() => { setOpen(true); setDone(null) }} data-testid="bot-username-open">Rename (changes its address)…</Button></div>}
        {open && (
          <form className="flex flex-col gap-2" onSubmit={e => { e.preventDefault(); if (valid && !changes) void preview() }}>
            <Label htmlFor="bot-new-username">New username</Label>
            <div className="flex flex-wrap items-center gap-2">
              <Input id="bot-new-username" className="min-w-0 flex-1 basis-56" value={to} autoComplete="off" spellCheck={false} disabled={busy || !!changes}
                data-testid="bot-new-username" onChange={e => { setTo(e.target.value); setErr(null) }} />
              {!changes && <Button type="submit" disabled={busy || !valid}>{busy ? 'Checking…' : 'Preview'}</Button>}
              <Button type="button" variant="ghost" disabled={busy} onClick={reset}>Cancel</Button>
            </div>
            {next && !valid && <p className="m-0 text-xs text-destructive">Letters, digits, - and _, starting with a letter or digit, and not its username already.</p>}
          </form>
        )}
        {changes && (
          <div className="flex flex-col gap-2" data-testid="bot-username-changes">
            <b className="text-sm">Changing {current} to {next}:</b>
            <ul className="m-0 flex list-disc flex-col gap-1 pl-5 text-sm">{changes.map((c, i) => <li key={i}>{c}</li>)}</ul>
            <div><Button disabled={busy} onClick={() => void change()} data-testid="bot-username-go">{busy ? 'Changing…' : `Change to ${next}`}</Button></div>
          </div>
        )}
        {err && <ErrorBox error={err} />}
        {done && <p className="m-0 text-sm text-ok" role="status">{done}</p>}
      </Card>
    </Section>
  )
}
