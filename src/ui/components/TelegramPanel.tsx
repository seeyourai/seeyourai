// The Telegram section of a bot's config: on or off, its bot token, a connection test, and who
// may message it. Always shown, so a bot with no Telegram yet can be given it. The rules live
// on the server (commands/bot-telegram.ts); this only shows what it says.
//
// The token is never sent to this page unless "Reveal secrets" is on, as for every secret in
// the config: a saved one is a blank field that a new one can be typed over.

import { XIcon } from 'lucide-react'
import { useEffect, useState } from 'react'
import { api, type ConfigEntry, type DmPolicy, type TelegramState, type TelegramTest } from '../api.ts'
import { shortenHomePath } from '../../lib/core/home-path.ts'
import { ErrorBox, Loading } from './basics.tsx'
import { Badge } from '@/components/ui/badge'
import { Button } from '@/components/ui/button'
import { Card } from '@/components/ui/card'
import { Input } from '@/components/ui/input'
import { Label } from '@/components/ui/label'
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from '@/components/ui/select'
import { Switch } from '@/components/ui/switch'

const POLICIES: { value: DmPolicy; label: string }[] = [
  { value: 'pairing', label: 'pairing — strangers get a code to approve; the allowlist below may message it' },
  { value: 'allowlist', label: 'allowlist — only the ids below; everyone else is ignored' },
  { value: 'disabled', label: 'disabled — nobody may message it' },
]

const msg = (e: unknown) => (e instanceof Error ? e.message : String(e))

export function TelegramPanel({ bot, userHome, token, edits, onSaveToken, onRemoveToken, onChanged }: {
  bot: string
  userHome?: string
  /** The config's TELEGRAM_BOT_TOKEN entry, if it has one (masked unless revealed). */
  token?: ConfigEntry
  /** Bumped when the config changes elsewhere, so this re-reads. */
  edits: number
  onSaveToken: (value: string) => Promise<void>
  onRemoveToken: () => Promise<void>
  /** BOT_CMD changed here: the config re-reads, and a restart is due. */
  onChanged: () => void
}) {
  const [st, setSt] = useState<TelegramState | null>(null)
  const [err, setErr] = useState<string | null>(null)
  const [busy, setBusy] = useState<string | null>(null)
  const saved = token && !token.masked ? token.value : ''
  const [typed, setTyped] = useState(saved)
  const [test, setTest] = useState<TelegramTest | null>(null)
  const [newId, setNewId] = useState('')

  const load = async () => {
    try { setSt(await api.telegram(bot)); setErr(null) } catch (e) { setErr(msg(e)) }
  }
  useEffect(() => { void load() }, [bot, edits])
  useEffect(() => { setTyped(saved); setTest(null) }, [saved, token?.masked])

  /** true = it worked; a failure is shown. */
  const act = async (what: string, fn: () => Promise<void>): Promise<boolean> => {
    setBusy(what); setErr(null)
    try { await fn(); return true } catch (e) { setErr(msg(e)); return false } finally { setBusy(null) }
  }
  const toggle = (on: boolean) => act('toggle', async () => {
    const r = await api.setTelegramEnabled(bot, on)
    setSt(r)
    if (r.changed) onChanged()
  })
  const fresh = typed.trim() !== '' && typed.trim() !== saved
  // Cleared first: a masked token stays blank once saved, and a revealed one comes back with the config.
  const saveToken = () => act('token', async () => {
    const v = typed.trim()
    setTyped('')
    try { await onSaveToken(v) } catch (e) { setTyped(v); throw e }
    await load()
  })
  const removeToken = () => {
    const warn = st?.enabled ? ' Telegram is on: the agent will not reach Telegram after its next restart.' : ''
    if (!window.confirm(`Remove ${bot}'s Telegram bot token?${warn}`)) return
    void act('token', async () => { await onRemoveToken(); await load() })
  }
  const runTest = () => act('test', async () => { setTest(await api.testTelegram(bot, fresh ? typed.trim() : undefined)) })
  const access = (change: Parameters<typeof api.telegramAccess>[1]) => act('access', async () => {
    const r = await api.telegramAccess(bot, change)
    setSt(s => (s ? { ...s, access: r.access } : s))
  })
  const addId = () => { const id = newId.trim(); if (id) void access({ allow: id }).then(ok => { if (ok) setNewId('') }) }

  if (!st) return err ? <ErrorBox error={err} /> : <Loading what="Telegram" />
  // The test's answer is about the token tested, which may be a typed one: show its own list.
  const shared = test ? test.sharedWith : st.sharedWith

  return (
    <Card className="mb-3 gap-0 p-3">
      {err && <ErrorBox error={err} />}

      <Label className="flex-wrap gap-2 text-sm cursor-pointer">
        <Switch size="sm" checked={st.enabled} disabled={busy !== null} aria-label={`Telegram ${st.enabled ? 'on' : 'off'}`}
          onCheckedChange={on => void toggle(on)} />
        <b>Telegram {st.enabled ? 'on' : 'off'}</b>
        <span className="text-xs font-normal text-faint">loads the Telegram channel in BOT_CMD — takes effect at the agent’s next restart</span>
      </Label>
      {st.enabled && st.stockPlugin && (
        <div className="text-xs text-faint mt-1">
          This agent uses Claude Code’s Telegram plugin, which only hears messages while the agent runs, so it cannot sleep.{' '}
          <Button size="sm" variant="outline" disabled={busy !== null} onClick={() => void act('builtin', async () => { const r = await api.useBuiltInTelegram(bot); setSt(r); if (r.changed) onChanged() })}>Use the built-in channel</Button>
        </div>
      )}
      {st.localModel && (
        <div className="text-xs text-faint mt-1">
          This agent runs on a local model, so each Telegram message is typed into its session, and its answer is sent back to the chat. One at a time, and no permission buttons.
        </div>
      )}
      {!st.enabled && !st.hasToken && (
        <div className="text-xs text-faint mt-1">Save a bot token below first (from @BotFather on Telegram).</div>
      )}
      {st.enabled && !st.hasToken && (
        <div className="text-xs text-warn mt-1">On, but there is no bot token: the channel cannot start.</div>
      )}

      <div className="mt-3 mb-1 flex items-center gap-1 text-sm text-muted-foreground">
        Bot token <Badge variant="outline" className="ml-1">secret</Badge>
      </div>
      <div className="flex flex-wrap items-center gap-2">
        <Input className="flex-[1_1_260px] font-mono text-xs"
          type={token && !token.masked ? 'text' : 'password'} autoComplete="off" spellCheck={false}
          value={typed}
          placeholder={st.hasToken ? '••••• saved — type a new one to replace it' : '123456789:AAH… from @BotFather'}
          onChange={e => { setTyped(e.target.value); setTest(null) }} />
        <Button disabled={!fresh || busy !== null} onClick={saveToken}>{busy === 'token' ? '…' : 'Save'}</Button>
        <Button disabled={(!fresh && !st.hasToken) || busy !== null} onClick={runTest}
          title={fresh ? 'test the token typed here (not saved yet)' : 'test the saved token'}>
          {busy === 'test' ? 'Testing…' : 'Test connection'}
        </Button>
        {st.hasToken && <Button variant="outline" disabled={busy !== null} onClick={removeToken} title="remove the token" aria-label="Remove the token"><XIcon aria-hidden /></Button>}
      </div>
      {test && (
        <div className={`text-sm mt-1.5 ${test.ok ? 'text-ok' : 'text-err'}`}>
          {test.ok ? `✓ Connected: this token is @${test.username}` : `✗ ${test.reason}`}
          {fresh && <span className="text-xs text-faint"> (the typed token — not saved yet)</span>}
        </div>
      )}
      {shared.length > 0 && (
        <div className="text-sm mt-1.5 text-warn">
          Also used by {shared.join(', ')} — only one agent can listen on a token at a time.
        </div>
      )}
      <div className="text-xs text-faint mt-1">The test asks Telegram who the token is (getMe). It never reads messages, so a running agent is not disturbed.</div>

      <div className="mt-3.5 mb-1 text-sm text-muted-foreground">Who can message it</div>
      <Select value={st.access.dmPolicy} disabled={busy !== null} onValueChange={v => void access({ policy: v as DmPolicy })}>
        <SelectTrigger aria-label="Who can message it" className="w-full max-w-full min-w-0 max-desk:data-[size=default]:h-11 pointer-coarse:data-[size=default]:h-11"><SelectValue /></SelectTrigger>
        <SelectContent>
          {POLICIES.map(p => <SelectItem key={p.value} value={p.value} className="max-desk:min-h-11 pointer-coarse:min-h-11">{p.label}</SelectItem>)}
        </SelectContent>
      </Select>
      <div className="mt-2 flex flex-wrap items-center gap-2">
        {st.access.allowFrom.length === 0 && <span className="text-xs text-faint">Nobody is on the allowlist.</span>}
        {st.access.allowFrom.map(id => (
          <Badge key={id} variant="outline" className="h-auto gap-1 py-0 pr-0 font-mono text-xs">
            {id}
            <Button variant="ghost" size="icon-xs" disabled={busy !== null} title={`remove ${id}`} aria-label={`remove ${id}`}
              onClick={() => { if (window.confirm(`Stop ${id} from messaging ${bot}?`)) void access({ disallow: id }) }}><XIcon aria-hidden /></Button>
          </Badge>
        ))}
      </div>
      <div className="mt-2 flex flex-wrap items-center gap-2">
        <Input className="w-[180px] font-mono text-xs" inputMode="numeric" placeholder="Telegram user id"
          value={newId} onChange={e => setNewId(e.target.value)} onKeyDown={e => { if (e.key === 'Enter') addId() }} />
        <Button disabled={!newId.trim() || busy !== null} onClick={addId}>Allow</Button>
      </div>
      {st.access.pending > 0 && (
        <div className="text-xs mt-1.5">
          {st.access.pending} waiting to pair — approve with <code>seeyourai agent access {bot} pair &lt;code&gt;</code>.
        </div>
      )}
      <div className="text-xs text-faint mt-1.5">
        A numeric id, not a @username. Saved to <code className="break-all">{shortenHomePath(st.access.file, userHome)}</code>; the channel reads it as each message arrives, so no restart is needed.
      </div>
    </Card>
  )
}
