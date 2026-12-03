// Terminal: watch a bot's live tmux pane, and type into a running session.

import { useEffect, useRef, useState } from 'react'
import { api, type TermSessions } from '../api.ts'
import { usePoll } from '../hooks.ts'
import { TerminalRenderer } from '../components/TerminalRenderer.tsx'
import { ErrorBox, Loading } from '../components/basics.tsx'
import { CommandInput } from '../components/CommandInput.tsx'

// Spawn a standalone ad-hoc session — a Claude (or any command) in a fresh tmux
// session OUTSIDE the bot lifecycle, so a harness restart doesn't bounce it.
function SpawnForm({ onSpawned }: { onSpawned: (session: string) => void }) {
  const [open, setOpen] = useState(false)
  const [name, setName] = useState('')
  const [cwd, setCwd] = useState('')
  const [cmd, setCmd] = useState('')
  const [busy, setBusy] = useState(false)
  const [err, setErr] = useState<string | null>(null)

  const spawn = async () => {
    if (busy) return
    setBusy(true); setErr(null)
    try {
      const r = await api.termSpawn({ name: name.trim() || undefined, cwd: cwd.trim() || undefined, cmd: cmd.trim() || undefined })
      setName(''); setCwd(''); setCmd(''); setOpen(false)
      onSpawned(r.session)
    } catch (e) {
      setErr(e instanceof Error ? e.message : String(e))
    } finally {
      setBusy(false)
    }
  }

  if (!open) {
    return <div className="tiny linkish" style={{ marginTop: 12 }} onClick={() => setOpen(true)}>+ new ad-hoc session</div>
  }
  return (
    <div style={{ marginTop: 12, display: 'flex', flexDirection: 'column', gap: 6 }}>
      <input className="field" placeholder="name (optional)" value={name} onChange={e => setName(e.target.value)} disabled={busy} />
      <input className="field" placeholder="working dir (default: home)" value={cwd} onChange={e => setCwd(e.target.value)} disabled={busy} />
      <input className="field" placeholder="command (default: claude)" value={cmd} onChange={e => setCmd(e.target.value)} disabled={busy} />
      <div className="row" style={{ gap: 6 }}>
        <button className="btn" disabled={busy} onClick={() => void spawn()}>{busy ? 'spawning…' : 'Spawn'}</button>
        <button className="btn ghost" disabled={busy} onClick={() => setOpen(false)}>Cancel</button>
      </div>
      {err && <ErrorBox error={err} />}
    </div>
  )
}

function SessionList({ sessions, active, onPick, onSpawned, onKill }: {
  sessions: TermSessions
  active: string | null
  onPick: (name: string) => void
  onSpawned: (session: string) => void
  onKill: (name: string) => void
}) {
  const row = (name: string, running: boolean, adhoc: boolean) => (
    <div
      key={name}
      className="frow"
      style={{
        justifyContent: 'space-between',
        background: active === name ? 'var(--raised)' : undefined,
        borderLeft: active === name ? '2px solid var(--accent)' : '2px solid transparent',
      }}
      onClick={() => onPick(name)}
    >
      <span className="row" style={{ gap: 8, minWidth: 0 }}>
        <span className={`dot ${running ? 'ok' : 'off'}`} />
        <span style={{ overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}>{name}</span>
      </span>
      {adhoc && (
        <span className="row" style={{ gap: 6, flex: 'none' }}>
          <span className="tag">adhoc</span>
          {/* Kill is adhoc-only (the server refuses to kill a bot session). */}
          <button
            className="pinstar"
            aria-label={`Kill ${name}`}
            title="Kill this ad-hoc session"
            onClick={e => { e.stopPropagation(); if (confirm(`Kill ad-hoc session ${name}?`)) onKill(name) }}
          >✕</button>
        </span>
      )}
    </div>
  )
  return (
    <div className="card split-list">
      <div className="tiny faint" style={{ textTransform: 'uppercase', letterSpacing: '.08em', marginBottom: 8 }}>Sessions</div>
      {sessions.bots.map(b => row(b.name, b.running, false))}
      {sessions.adhoc.length > 0 && <div className="tiny faint" style={{ margin: '10px 0 4px' }}>ad-hoc</div>}
      {sessions.adhoc.map(a => row(a.name, a.running ?? true, true))}
      <SpawnForm onSpawned={onSpawned} />
    </div>
  )
}

function Pane({ name, initialDraft }: { name: string; initialDraft?: string }) {
  const pane = usePoll(() => api.termPane(name), 3000, [name])
  // The bot's own command inventory feeds slash-command autocomplete in the
  // composer (same completion as the bot page's Run-a-command console). Fetched
  // once per bot; an ad-hoc session has no inventory, the fetch fails quietly,
  // and the box behaves as the plain input it always was.
  const inventory = usePoll(() => api.inventory(name), 0, [name])
  // A deep link (?cmd=...) pre-fills the composer so the human reviews and hits
  // Send themselves — the link must never type into a live session on its own.
  const [draft, setDraft] = useState(initialDraft ?? '')
  const [sending, setSending] = useState(false)
  const [sendErr, setSendErr] = useState<string | null>(null)
  const bodyRef = useRef<HTMLDivElement | null>(null)

  // Follow the tail as the pane updates, the way a terminal does.
  useEffect(() => {
    const el = bodyRef.current?.querySelector('.term-body')
    if (el) el.scrollTop = el.scrollHeight
  }, [pane.data?.text])

  const running = pane.data?.running ?? false

  const send = async () => {
    const text = draft.trim()
    if (!text || sending) return
    setSending(true); setSendErr(null)
    try {
      await api.termSend(name, text)
      setDraft('')
      pane.reload()
    } catch (e) {
      setSendErr(e instanceof Error ? e.message : String(e))
    } finally {
      setSending(false)
    }
  }

  return (
    <div style={{ flex: 1, minWidth: 0 }}>
      <div className="row between" style={{ marginBottom: 8 }}>
        <span className="mono-sm muted">{pane.data?.session ?? name}</span>
        <span className="tiny faint row" style={{ gap: 6 }}>
          <span className={`dot ${running ? 'ok' : 'off'}`} />
          {running ? 'live · refreshing every 3s' : 'not running'}
        </span>
      </div>

      {pane.error && !pane.data && <ErrorBox error={pane.error} />}
      {!pane.data && pane.loading && <Loading what="Capturing pane" />}
      {pane.data && (
        <div ref={bodyRef}>
          <TerminalRenderer content={pane.data.text} label={pane.data.session} emptyText={running ? '(waiting for output)' : '(session not running)'} />
        </div>
      )}

      <div className="row" style={{ gap: 8, marginTop: 10, alignItems: 'flex-start' }}>
        <CommandInput
          className="field"
          text={draft}
          onChange={setDraft}
          onSubmit={() => void send()}
          commands={inventory.data?.commands ?? []}
          disabled={!running || sending}
          placeholder={running ? 'type a line, Enter to send — / completes commands…' : 'session not running'}
          requireSlash
        />
        <button className="btn" disabled={!running || sending || !draft.trim()} onClick={() => void send()}>
          {sending ? 'sending…' : 'Send'}
        </button>
      </div>
      {sendErr && <div style={{ marginTop: 8 }}><ErrorBox error={sendErr} /></div>}
      <div className="tiny faint" style={{ marginTop: 8 }}>
        Keystrokes go to the live tmux session, followed by Enter — the same as typing at the machine.
        Start with <span className="mono-sm">/</span> for command autocomplete (↑↓ to pick, Tab to complete).
      </div>
    </div>
  )
}

// /terminal?bot=<name>&cmd=<text> opens that bot's pane with the composer pre-filled and never
// sends, so a bot can hand its operator a command. Read once at mount.
function readDeepLink(): { bot: string | null; cmd: string } {
  const q = new URLSearchParams(location.search)
  return { bot: q.get('bot'), cmd: q.get('cmd') ?? '' }
}

export function TerminalView() {
  const sessions = usePoll(() => api.termSessions(), 10_000)
  const [deepLink] = useState(readDeepLink)
  const [active, setActive] = useState<string | null>(deepLink.bot)

  // Default to the first running bot once sessions load.
  useEffect(() => {
    if (active || !sessions.data) return
    const firstRunning = sessions.data.bots.find(b => b.running) ?? sessions.data.bots[0]
    if (firstRunning) setActive(firstRunning.name)
  }, [sessions.data, active])

  const kill = async (name: string) => {
    try {
      await api.termKill(name)
      if (active === name) setActive(null)
      sessions.reload()
    } catch { /* surfaced on next poll */ }
  }
  const onSpawned = (session: string) => { setActive(session); sessions.reload() }

  if (!sessions.data) {
    return sessions.error ? <ErrorBox error={sessions.error} /> : <Loading what="Listing sessions" />
  }

  return (
    <div className="split">
      <SessionList sessions={sessions.data} active={active} onPick={setActive} onSpawned={onSpawned} onKill={name => void kill(name)} />
      <div className="split-main">
        {active
          ? <Pane name={active} initialDraft={active === deepLink.bot ? deepLink.cmd : undefined} />
          : <div className="empty">Pick a session.</div>}
      </div>
    </div>
  )
}
