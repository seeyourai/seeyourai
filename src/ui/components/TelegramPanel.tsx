// The Telegram section of a bot's config: a checklist of what is left to do, the Telegram plugin
// (and a button to install it), on or off, its bot token, a connection test, who may message it
// (with pairings to approve), and where its alerts go. Always shown, so a bot with no Telegram
// yet can be given it. The rules live on the server (commands/bot-telegram.ts) and the checklist
// in ui/telegram-steps.ts; this only shows what they say.
//
// The token is never sent to this page unless "Reveal secrets" is on, as for every secret in
// the config: a saved one is a blank field that a new one can be typed over.

import { useEffect, useState } from 'react'
import { api, type ConfigEntry, type DmPolicy, type TelegramState, type TelegramTest } from '../api.ts'
import { ageOf, telegramSteps, type SetupStep } from '../telegram-steps.ts'
import { ErrorBox, Loading } from './basics.tsx'

const POLICIES: { value: DmPolicy; label: string }[] = [
  { value: 'pairing', label: 'pairing — strangers get a code to approve; the allowlist below may message it' },
  { value: 'allowlist', label: 'allowlist — only the ids below; everyone else is ignored' },
  { value: 'disabled', label: 'disabled — nobody may message it' },
]

const TOKEN_KEY = 'TELEGRAM_BOT_TOKEN'
const CHAT_ID_KEY = 'TELEGRAM_CHAT_ID'

const msg = (e: unknown) => (e instanceof Error ? e.message : String(e))
const row = { gap: 8, alignItems: 'center', flexWrap: 'wrap' } as const
const head = { marginTop: 14, marginBottom: 4 } as const

/** Where the alerts go now, in words. */
function alertsLine(st: TelegramState): string {
  const a = st.alerts
  if (!a.to) return 'Nobody gets them yet.'
  if (a.via === 'global') return `Now they go to ${a.to}, set for every bot (TELEGRAM_ADMIN_CHAT_ID in the machine's seeyourai config), which comes first.`
  if (a.via === 'per-bot') return `Now they go to ${a.to}, this bot's TELEGRAM_ADMIN_CHAT_ID, which comes first.`
  return `Now they go to ${a.to}.`
}

export function TelegramPanel({ bot, token, edits, onSaveKey, onRemoveKey, onChanged, onRestart }: {
  bot: string
  /** The config's TELEGRAM_BOT_TOKEN entry, if it has one (masked unless revealed). */
  token?: ConfigEntry
  /** Bumped when the config changes elsewhere, so this re-reads. */
  edits: number
  /** Saves one key of the bot's .env (the token, TELEGRAM_CHAT_ID). A failure reaches the caller. */
  onSaveKey: (key: string, value: string) => Promise<void>
  onRemoveKey: (key: string) => Promise<void>
  /** BOT_CMD changed here: the config re-reads, and a restart is due. */
  onChanged: () => void
  /** Restarts the bot (it asks first). */
  onRestart?: () => Promise<void>
}) {
  const [st, setSt] = useState<TelegramState | null>(null)
  const [err, setErr] = useState<string | null>(null)
  const [note, setNote] = useState<string | null>(null)
  const [busy, setBusy] = useState<string | null>(null)
  const saved = token && !token.masked ? token.value : ''
  const [typed, setTyped] = useState(saved)
  const [test, setTest] = useState<TelegramTest | null>(null)
  /** The last test of the SAVED token: what the checklist goes by. */
  const [savedTest, setSavedTest] = useState<TelegramTest | null>(null)
  const [newId, setNewId] = useState('')
  const [chatId, setChatId] = useState<string | null>(null)

  const load = async () => {
    try { setSt(await api.telegram(bot)); setErr(null) } catch (e) { setErr(msg(e)) }
  }
  useEffect(() => { void load() }, [bot, edits])
  useEffect(() => { setTyped(saved); setTest(null) }, [saved, token?.masked])

  // Test the saved token once it is there, so the checklist knows. getMe only: a running bot is not disturbed.
  const hasToken = st?.hasToken ?? false
  useEffect(() => {
    setSavedTest(null)
    if (!hasToken) return
    let live = true
    api.testTelegram(bot).then(t => { if (live) setSavedTest(t) }, () => {})
    return () => { live = false }
  }, [bot, hasToken, edits])

  // Re-read while something is still to happen: a restart, a DM that brings a code, an install.
  const steps = st && !st.localModel ? telegramSteps(st, savedTest) : []
  const settled = steps.every(s => s.done) && !st?.access.pending.some(p => !p.expired)
  const every = st?.plugin.installing ? 2000 : settled ? 0 : 10_000
  useEffect(() => {
    if (!every) return
    const t = setInterval(() => void load(), every)
    return () => clearInterval(t)
  }, [bot, every])

  /** true = it worked; a failure is shown. */
  const act = async (what: string, fn: () => Promise<void>): Promise<boolean> => {
    setBusy(what); setErr(null); setNote(null)
    try { await fn(); return true } catch (e) { setErr(msg(e)); return false } finally { setBusy(null) }
  }
  const toggle = (on: boolean) => act('toggle', async () => {
    const r = await api.setTelegramEnabled(bot, on)
    setSt(r)
    if (r.changed) onChanged()
  })
  const install = () => act('install', async () => {
    const r = await api.installTelegramPlugin(bot)
    if ('pending' in r) { setNote('Installing the plugin. This can take a minute.'); await load(); return }
    setSt(r)
    setNote(`Installed ${r.plugin.name}.${r.enabled ? ' Restart the bot so it starts Telegram.' : ''}`)
  })
  const fresh = typed.trim() !== '' && typed.trim() !== saved
  // Cleared first: a masked token stays blank once saved, and a revealed one comes back with the config.
  const saveToken = () => act('token', async () => {
    const v = typed.trim()
    setTyped('')
    try { await onSaveKey(TOKEN_KEY, v) } catch (e) { setTyped(v); throw e }
    await load()
  })
  const removeToken = () => {
    const warn = st?.enabled ? ' Telegram is on: the bot will not reach Telegram after its next restart.' : ''
    if (!window.confirm(`Remove ${bot}'s Telegram bot token?${warn}`)) return
    void act('token', async () => { await onRemoveKey(TOKEN_KEY); await load() })
  }
  const runTest = () => act('test', async () => {
    const t = await api.testTelegram(bot, fresh ? typed.trim() : undefined)
    setTest(t)
    if (!fresh) setSavedTest(t)
  })
  const access = (change: Parameters<typeof api.telegramAccess>[1]) => act('access', async () => {
    const r = await api.telegramAccess(bot, change)
    setSt(s => (s ? { ...s, access: r.access } : s))
  })
  const addId = () => { const id = newId.trim(); if (id) void access({ allow: id }).then(ok => { if (ok) setNewId('') }) }
  const approve = (code: string) => act('access', async () => {
    const r = await api.approveTelegram(bot, code)
    setSt(s => (s ? { ...s, access: r.access, alerts: r.alerts, chatId: r.chatIdSet ?? s.chatId } : s))
    setNote(r.said)
    if (r.chatIdSet) onChanged()
  })
  const typedChat = chatId ?? st?.chatId ?? ''
  const saveChat = () => act('chat', async () => {
    const v = typedChat.trim()
    if (v && !/^\d{1,20}$/.test(v)) throw new Error('A Telegram user id is a number, like 123456789 (not a @username).')
    if (v) await onSaveKey(CHAT_ID_KEY, v); else await onRemoveKey(CHAT_ID_KEY)
    setChatId(null)
    await load()
  })
  const restart = () => onRestart && act('restart', async () => { await onRestart(); await load() })

  if (!st) return err ? <ErrorBox error={err} /> : <Loading what="Telegram" />
  // The test's answer is about the token tested, which may be a typed one: show its own list.
  const shared = test ? test.sharedWith : st.sharedWith
  const now = Date.now()
  const button = (s: SetupStep) =>
    s.action === 'install' ? <button className="btn" disabled={busy !== null || st.plugin.installing} onClick={() => void install()}>{st.plugin.installing || busy === 'install' ? 'Installing…' : st.plugin.state === 'disabled' ? 'Turn plugin on' : 'Install plugin'}</button>
    : s.action === 'test' ? <button className="btn ghost" disabled={busy !== null} onClick={() => void runTest()}>{busy === 'test' ? 'Testing…' : 'Test connection'}</button>
    : s.action === 'restart' && onRestart ? <button className="btn ghost" disabled={busy !== null} onClick={() => void restart()}>{busy === 'restart' ? 'Restarting…' : 'Restart'}</button>
    : null
  const left = steps.filter(s => !s.done).length

  return (
    <div data-section="telegram" style={{ border: '1px solid var(--border)', borderRadius: 8, padding: 12, marginBottom: 12 }}>
      {err && <ErrorBox error={err} />}

      {!st.localModel && st.plugin.state !== 'installed' && (
        <div className="small" style={{ border: '1px solid var(--warn)', borderRadius: 6, padding: 10, marginBottom: 12 }}>
          <div style={{ color: 'var(--warn)', marginBottom: 6 }}>
            ⚠ The Telegram plugin is {st.plugin.state === 'disabled' ? 'installed but turned off' : 'not installed'} on this machine.
            Without it, Claude Code starts the bot without Telegram and says nothing.
          </div>
          <div className="row" style={row}>
            {button({ id: 'plugin', label: '', done: false, action: 'install' })}
            <span className="tiny faint">or run: <code>{st.plugin.fix}</code></span>
          </div>
          {st.plugin.lastError && <div className="tiny" style={{ color: 'var(--err)', marginTop: 6, whiteSpace: 'pre-wrap' }}>✗ {st.plugin.lastError}</div>}
        </div>
      )}
      {steps.length > 0 && (
        <div style={{ marginBottom: 14 }}>
          <div className="small" style={{ marginBottom: 6 }}>
            <b>{left ? `Set up Telegram — ${steps.length - left} of ${steps.length} done` : '✓ Telegram is set up'}</b>
          </div>
          {steps.map((s, i) => (
            <div key={s.id} className="small row" style={{ ...row, alignItems: 'baseline', marginBottom: 4 }}>
              <span style={{ width: 18, color: s.done ? 'var(--ok)' : 'var(--warn)' }}>{s.done ? '✓' : `${i + 1}.`}</span>
              <span style={{ minWidth: 0, flex: '1 1 200px' }}>
                <span className={s.done ? 'faint' : undefined}>{s.label}</span>
                {!s.done && s.todo && <span className="tiny muted"> — {s.todo}</span>}
              </span>
              {!s.done && s.action !== 'install' && button(s)}
            </div>
          ))}
        </div>
      )}

      {note && <div className="small" style={{ color: 'var(--ok)', marginBottom: 10 }}>✓ {note}</div>}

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

      <div className="small muted" style={head}>Who can message it</div>
      <select className="field" style={{ maxWidth: '100%' }} value={st.access.dmPolicy} disabled={busy !== null}
        onChange={e => void access({ policy: e.target.value as DmPolicy })}>
        {POLICIES.map(p => <option key={p.value} value={p.value}>{p.label}</option>)}
      </select>

      {st.access.pending.length > 0 && (
        <div style={{ marginTop: 10 }}>
          <div className="small" style={{ marginBottom: 4 }}>Waiting to pair</div>
          {st.access.pending.map(p => (
            <div key={p.code} className="row small" style={{ ...row, marginBottom: 6 }}>
              <span className="tag mono-sm" style={{ fontSize: 14, letterSpacing: '.08em', textTransform: 'none' }}>{p.code}</span>
              <span className="tiny muted" style={{ flex: '1 1 160px' }}>
                from {p.senderId}{p.createdAt ? ` · ${ageOf(p.createdAt, now)}` : ''}{p.expired ? ' · expired: they can message the bot again for a new code' : ''}
              </span>
              {!p.expired && <button className="btn" disabled={busy !== null} onClick={() => void approve(p.code)}>Approve</button>}
              <button className="btn ghost" disabled={busy !== null} onClick={() => void access({ deny: p.code })}>{p.expired ? 'Remove' : 'Deny'}</button>
            </div>
          ))}
          <div className="tiny faint">Approve only a code the bot sent you. Anyone who messages the bot gets one.</div>
        </div>
      )}

      <div className="row" style={{ ...row, marginTop: 10 }}>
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
      <div className="tiny faint" style={{ marginTop: 6 }}>
        A numeric id, not a @username. Saved to <code style={{ overflowWrap: 'anywhere' }}>{st.access.file}</code>; the channel reads it as each message arrives, so no restart is needed.
      </div>

      <div className="small muted" style={head}>Alerts <span className="tiny faint">{CHAT_ID_KEY}</span></div>
      <div className="row" style={row}>
        <input className="field mono-sm" style={{ width: 180 }} inputMode="numeric" placeholder="your Telegram user id"
          value={typedChat} onChange={e => setChatId(e.target.value)} onKeyDown={e => { if (e.key === 'Enter') void saveChat() }} />
        <button className="btn" disabled={typedChat.trim() === st.chatId || busy !== null} onClick={() => void saveChat()}>{busy === 'chat' ? '…' : 'Save'}</button>
      </div>
      <div className="tiny faint" style={{ marginTop: 4 }}>
        Where the bot’s own alerts and its back-online message go. Normally your own Telegram user id: approving your pairing fills it in. {alertsLine(st)}
      </div>
    </div>
  )
}
