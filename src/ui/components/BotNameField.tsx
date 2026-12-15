// "Name" in a bot's Settings: the name every page shows for it (its display name, BOT_DISPLAY_NAME in its
// declaration, commands/bot-rename.ts). Its ID, the name it was made with, stays what its folder, its .env,
// its mail address and its logs are called, and is shown here under the field so the owner can still
// tell which bot is which on disk. Saving changes that one value: nothing is moved, nothing restarts.
// Its username (the address people @ and mail) is folded under "Advanced" in the same section (BotUsername).

import { useState, useSyncExternalStore } from 'react'
import { api } from '../api.ts'
import { botDisplayName, botUsername, namesVersion, subscribeNames } from '../bot-identity.ts'
import { checkDisplayName, DISPLAY_NAME_MAX } from '../../lib/bot/display-name.ts'
import { ErrorBox } from './basics.tsx'
import { Section } from './Section.tsx'
import { BotUsername } from './BotUsername.tsx'
import { ChevronRightIcon } from 'lucide-react'
import { Button } from '@/components/ui/button'
import { Card } from '@/components/ui/card'
import { Input } from '@/components/ui/input'
import { Label } from '@/components/ui/label'

export function BotNameField({ bot, username }: { bot: string; username?: string }) {
  useSyncExternalStore(subscribeNames, namesVersion, namesVersion)
  const saved = botDisplayName(bot)
  const handle = botUsername(bot, bot)
  // What is typed; null = untouched, so the saved name shows (and follows a rename made elsewhere).
  const [draft, setDraft] = useState<string | null>(null)
  const [busy, setBusy] = useState(false)
  const [err, setErr] = useState<string | null>(null)
  const [done, setDone] = useState<string | null>(null)
  const value = draft ?? saved
  const checked = checkDisplayName(value)
  const next = checked.ok ? (checked.name === bot ? '' : checked.name ?? '') : null
  const changed = next !== null && next !== saved

  const save = async (name: string) => {
    setBusy(true); setErr(null); setDone(null)
    try {
      const r = await api.setDisplayName(bot, name)
      await api.bots() // registers it: every place this page names the bot redraws
      setDraft(null)
      setDone(r.displayName ? `Every page now calls it ${r.displayName}.` : `Every page calls it ${bot} again.`)
    } catch (e) { setErr(e instanceof Error ? e.message : String(e)) }
    finally { setBusy(false) }
  }

  return (
    <Section title="Name" className="mb-4" testid="bot-name-field">
      <Card className="flex flex-col gap-3 p-4">
        <form className="flex flex-col gap-2" onSubmit={e => { e.preventDefault(); if (changed && next !== null) void save(next) }}>
          <Label htmlFor="bot-display-name">What every page calls it</Label>
          <div className="flex flex-wrap items-center gap-2">
            <Input id="bot-display-name" className="min-w-0 flex-1 basis-56" value={value} placeholder={bot} maxLength={DISPLAY_NAME_MAX + 20}
              autoComplete="off" spellCheck={false} disabled={busy} data-testid="bot-display-name"
              onChange={e => { setDraft(e.target.value); setDone(null) }} />
            <Button type="submit" disabled={busy || !changed} data-testid="bot-display-name-save">{busy ? 'Saving…' : 'Save'}</Button>
            {saved && <Button type="button" variant="ghost" disabled={busy} onClick={() => void save('')}>Use {bot}</Button>}
          </div>
          <p className="m-0 text-xs text-muted-foreground">
            {handle.toLowerCase() !== bot.toLowerCase() && <>Handle <code className="mono-sm" data-testid="bot-display-name-handle">@{handle}</code> · </>}Its ID stays <code className="mono-sm" data-testid="bot-display-name-id">{bot}</code>: its folder, its mail address and its logs keep that name. Nothing restarts.
          </p>
          {!checked.ok && <p className="m-0 text-xs text-destructive">{checked.error}</p>}
        </form>
        {err && <ErrorBox error={err} />}
        {done && <p className="m-0 text-sm text-ok" role="status">{done}</p>}
        <details className="group/adv" data-testid="name-advanced">
          <summary className="flex min-h-11 cursor-pointer list-none items-center gap-2 text-sm select-none [&::-webkit-details-marker]:hidden">
            <ChevronRightIcon aria-hidden className="size-3.5 flex-none text-dim transition-transform group-open/adv:rotate-90" />
            <b className="font-semibold text-fg">Advanced</b>
            <span className="text-dim">Username and address</span>
          </summary>
          <BotUsername bot={bot} username={username} />
        </details>
      </Card>
    </Section>
  )
}
