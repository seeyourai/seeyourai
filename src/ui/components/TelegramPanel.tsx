// The Telegram section of a bot's config: on or off, its bot token, a connection test, and who
// may message it. Always shown, so a bot with no Telegram yet can be given it. The rules live
// on the server (commands/bot-telegram.ts); this only shows what it says.
//
// The token is never sent to this page unless "Reveal secrets" is on, as for every secret in
// the config: a saved one is a blank field that a new one can be typed over.

import { useEffect, useState } from 'react'
import { api, type ConfigEntry, type DmPolicy, type TelegramState, type TelegramTest } from '../api.ts'
import { ErrorBox, Loading } from './basics.tsx'

const POLICIES: { value: DmPolicy; label: string }[] = [
  { value: 'pairing', label: 'pairing — strangers get a code to approve; the allowlist below may message it' },
  { value: 'allowlist', label: 'allowlist — only the ids below; everyone else is ignored' },
  { value: 'disabled', label: 'disabled — nobody may message it' },
]

const msg = (e: unknown) => (e instanceof Error ? e.message : String(e))
const row = { gap: 8, alignItems: 'center', flexWrap: 'wrap' } as const

export function TelegramPanel({ bot, token, edits, onSaveToken, onRemoveToken, onChanged }: {
  bot: string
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
    const warn = st?.enabled ? ' Telegram is on: the bot will not reach Telegram after its next restart.' : ''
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
    <div style={{ border: '1px solid var(--border)', borderRadius: 8, padding: 12, marginBottom: 12 }}>
      {err && <ErrorBox error={err} />}

      <label className="small row" style={{ ...row, cursor: 'pointer' }}>
        <input type="checkbox" checked={st.enabled} disabled={busy !== null || st.localModel}
          onChange={e => void toggle(e.target.checked)} />
        <b>Telegram {st.enabled ? 'on' : 'off'}</b>
        <span className="tiny faint">loads the Telegram channel in BOT_CMD — takes effect at the bot’s next restart</span>
      </label>
      {st.localModel && (
        <div className="tiny" style={{ color: 'var(--warn)', marginTop: 4 }}>
          Telegram is off for this bot: it runs on a local model, and Claude Code turns channel plugins off for those. Switch it to Claude to use Telegram. Web chat works.
        </div>
      )}
      {!st.localModel && !st.enabled && !st.hasToken && (
        <div className="tiny faint" style={{ marginTop: 4 }}>Save a bot token below first (from @BotFather on Telegram).</div>
      )}
      {st.enabled && !st.hasToken && (
        <div className="tiny" style={{ color: 'var(--warn)', marginTop: 4 }}>⚠ On, but there is no bot token: the channel cannot start.</div>
      )}

      <div className="small muted" style={{ marginTop: 12, marginBottom: 4 }}>
        Bot token <span className="tag" style={{ marginLeft: 4 }}>secret</span>
      </div>
      <div className="row" style={row}>
        <input className="field mono-sm" style={{ flex: '1 1 260px' }}
          type={token && !token.masked ? 'text' : 'password'} autoComplete="off" spellCheck={false}
          value={typed}
          placeholder={st.hasToken ? '••••• saved — type a new one to replace it' : '123456789:AAH… from @BotFather'}
          onChange={e => { setTyped(e.target.value); setTest(null) }} />
        <button className="btn" disabled={!fresh || busy !== null} onClick={saveToken}>{busy === 'token' ? '…' : 'Save'}</button>
        <button className="btn" disabled={(!fresh && !st.hasToken) || busy !== null} onClick={runTest}
          title={fresh ? 'test the token typed here (not saved yet)' : 'test the saved token'}>
          {busy === 'test' ? 'Testing…' : 'Test connection'}
        </button>
        {st.hasToken && <button className="btn ghost" disabled={busy !== null} onClick={removeToken} title="remove the token">✕</button>}
      </div>
      {test && (
        <div className="small" style={{ marginTop: 6, color: test.ok ? 'var(--ok)' : 'var(--err)' }}>
          {test.ok ? `✓ Connected: this token is @${test.username}` : `✗ ${test.reason}`}
          {fresh && <span className="tiny faint"> (the typed token — not saved yet)</span>}
        </div>
      )}
      {shared.length > 0 && (
        <div className="small" style={{ marginTop: 6, color: 'var(--warn)' }}>
          ⚠ Also used by {shared.join(', ')} — only one bot can listen on a token at a time.
        </div>
      )}
      <div className="tiny faint" style={{ marginTop: 4 }}>The test asks Telegram who the token is (getMe). It never reads messages, so a running bot is not disturbed.</div>

      <div className="small muted" style={{ marginTop: 14, marginBottom: 4 }}>Who can message it</div>
      <select className="field" style={{ maxWidth: '100%' }} value={st.access.dmPolicy} disabled={busy !== null}
        onChange={e => void access({ policy: e.target.value as DmPolicy })}>
        {POLICIES.map(p => <option key={p.value} value={p.value}>{p.label}</option>)}
      </select>
      <div className="row" style={{ ...row, marginTop: 8 }}>
        {st.access.allowFrom.length === 0 && <span className="tiny faint">Nobody is on the allowlist.</span>}
        {st.access.allowFrom.map(id => (
          <span key={id} className="tag mono-sm row" style={{ gap: 4, alignItems: 'center' }}>
            {id}
            <button className="btn ghost" style={{ padding: '0 4px' }} disabled={busy !== null} title={`remove ${id}`}
              onClick={() => { if (window.confirm(`Stop ${id} from messaging ${bot}?`)) void access({ disallow: id }) }}>✕</button>
          </span>
        ))}
      </div>
      <div className="row" style={{ ...row, marginTop: 8 }}>
        <input className="field mono-sm" style={{ width: 180 }} inputMode="numeric" placeholder="Telegram user id"
          value={newId} onChange={e => setNewId(e.target.value)} onKeyDown={e => { if (e.key === 'Enter') addId() }} />
        <button className="btn" disabled={!newId.trim() || busy !== null} onClick={addId}>Allow</button>
      </div>
      {st.access.pending > 0 && (
        <div className="tiny" style={{ marginTop: 6 }}>
          {st.access.pending} waiting to pair — approve with <code>seeyourai bot access {bot} pair &lt;code&gt;</code>.
        </div>
      )}
      <div className="tiny faint" style={{ marginTop: 6 }}>
        A numeric id, not a @username. Saved to <code>{st.access.file}</code>; the channel reads it as each message arrives, so no restart is needed.
      </div>
    </div>
  )
}
