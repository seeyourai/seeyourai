// Terminal: watch a bot's live tmux pane, and type into a running session.

import { XIcon } from 'lucide-react'
import { useEffect, useRef, useState } from 'react'
import { api, type TermSessions } from '../api.ts'
import { usePoll } from '../hooks.ts'
import { useAccess } from '../components/AccessBanner.tsx'
import { isTerminalOffError, terminalOffPanel, TERMINAL_SWITCH_HREF } from '../access-state.ts'
import { TerminalRenderer } from '../components/TerminalRenderer.tsx'
import { ErrorBox, Loading } from '../components/basics.tsx'
import { AttachHint } from '../components/AttachHint.tsx'
import { Button } from '@/components/ui/button'
import { Card } from '@/components/ui/card'
import { Input } from '@/components/ui/input'
import { TERMINAL_KEYS } from '../../lib/system/terminal-keys.ts'
import { CommandInput } from '../components/CommandInput.tsx'
import { TerminalModes } from '../components/FullTerminal.tsx'
import { SdkTranscript } from '../components/SdkTranscript.tsx'

// Spawn a standalone ad-hoc session — a plain shell (or any command, e.g. claude) in a fresh tmux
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
    return <div className="tiny linkish mt-3" onClick={() => setOpen(true)}>+ new ad-hoc session</div>
  }
  return (
    <div className="mt-3 flex flex-col gap-1.5">
      <Input className="font-mono text-sm" placeholder="name (optional)" value={name} onChange={e => setName(e.target.value)} disabled={busy} />
      <Input className="font-mono text-sm" placeholder="working dir (default: home)" value={cwd} onChange={e => setCwd(e.target.value)} disabled={busy} />
      <Input className="font-mono text-sm" placeholder="command (default: a plain shell)" value={cmd} onChange={e => setCmd(e.target.value)} disabled={busy} />
      <div className="row gap-1.5">
        <Button disabled={busy} onClick={() => void spawn()}>{busy ? 'spawning…' : 'Spawn'}</Button>
        <Button variant="outline" disabled={busy} onClick={() => setOpen(false)}>Cancel</Button>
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
      className={`frow justify-between border-l-2 ${active === name ? 'bg-raised border-l-brand' : 'border-l-transparent'}`}
      onClick={() => onPick(name)}
    >
      <span className="row gap-2 min-w-0">
        <span className={`st ${running ? 'ok' : 'off'}`} />
        <span className="overflow-hidden text-ellipsis whitespace-nowrap">{name}</span>
      </span>
      {adhoc && (
        <span className="row gap-1.5 flex-none">
          <span className="tag">adhoc</span>
          {/* Kill is adhoc-only (the server refuses to kill a bot session). */}
          <Button
            variant="ghost"
            size="icon-xs"
            className="text-faint"
            aria-label={`Kill ${name}`}
            title="Kill this ad-hoc session"
            onClick={e => { e.stopPropagation(); if (confirm(`Kill ad-hoc session ${name}?`)) onKill(name) }}
          ><XIcon aria-hidden /></Button>
        </span>
      )}
    </div>
  )
  return (
    <Card className="split-list gap-0 p-4">
      <div className="tiny faint mb-2">Sessions</div>
      {sessions.bots.map(b => row(b.name, b.running, false))}
      {sessions.adhoc.length > 0 && <div className="tiny faint mt-2.5 mb-1">ad-hoc</div>}
      {sessions.adhoc.map(a => row(a.name, a.running ?? true, true))}
      <SpawnForm onSpawned={onSpawned} />
    </Card>
  )
}

const KEY_LABELS: Array<[keyof typeof TERMINAL_KEYS, string]> = [['Enter', 'Enter'], ['Esc', 'Esc'], ['Up', '↑'], ['Down', '↓'], ['Space', 'Space'], ['Tab', 'Tab']]

export function KeyButtons({ disabled, onKey }: { disabled: boolean; onKey: (key: string) => void }) {
  return (
    <div className="grid grid-cols-3 gap-2 mt-2.5 sm:flex sm:flex-wrap" role="group" aria-label="Send a key">
      {KEY_LABELS.map(([key, label]) => (
        <Button key={key} variant="outline" className="min-w-14" data-key={key} disabled={disabled} onClick={() => onKey(key)}>{label}</Button>
      ))}
    </div>
  )
}

function useTerminalPoll<T>(
  read: (o: { confirmFresh: () => boolean; signal: AbortSignal }) => Promise<T>,
  everyMs: number,
  deps?: unknown[],
) {
  const last = useRef<AbortSignal | null>(null)
  return usePoll(signal => {
    // Mounting, picking a different pane or pressing Retry is a foreground read.
    const opening = last.current !== signal
    last.current = signal
    return read({ confirmFresh: () => opening, signal })
  }, everyMs, deps)
}

// Terminal is off for the computer: the owner turns it on right here. api.setTerminal is the Access page's
// call, and a refusal opens the same sign-in sheet (owner-signin), so the step-up is identical.
function TerminalOffPanel({ owner, onOn }: { owner: boolean; onOn: () => void }) {
  const view = terminalOffPanel(owner)
  const [busy, setBusy] = useState(false)
  const [err, setErr] = useState<string | null>(null)
  const turnOn = async () => {
    setBusy(true); setErr(null)
    try { await api.setTerminal(true); onOn() } catch (e) { setErr(e instanceof Error ? e.message : String(e)) } finally { setBusy(false) }
  }
  return (
    <Card className="flex-col items-start gap-2 p-4" data-testid="terminal-off-panel">
      <div className="font-semibold">{view.title}</div>
      <div className="small faint">{view.body}</div>
      {view.canTurnOn && <Button disabled={busy} onClick={() => void turnOn()} data-testid="terminal-turn-on">{busy ? 'Turning on…' : 'Turn on'}</Button>}
      {err && <ErrorBox error={err} />}
      {view.canTurnOn && <a className="tiny underline" href={TERMINAL_SWITCH_HREF} data-testid="terminal-off-link">Access settings</a>}
    </Card>
  )
}

function TerminalReadError({ error, retry }: { error: string; retry: () => void }) {
  const { access } = useAccess()
  if (isTerminalOffError(error)) return <TerminalOffPanel owner={access?.owner === true} onOn={retry} />
  return (
    <div className="flex flex-col items-start gap-2">
      <ErrorBox error={error} />
      <Button variant="outline" size="sm" onClick={retry}>Retry</Button>
    </div>
  )
}

function SdkPane({ name }: { name: string }) {
  const transcript = useTerminalPoll(o => api.sdkTranscript(name, o), 3000, [name])
  return (
    <>
      {transcript.error && <TerminalReadError error={transcript.error} retry={transcript.reload} />}
      {transcript.data && <SdkTranscript bot={name} entries={transcript.data.entries} />}
      {transcript.loading && <Loading what="transcript" />}
    </>
  )
}

function Pane({ name, initialDraft }: { name: string; initialDraft?: string }) {
  const pane = useTerminalPoll(o => api.termPane(name, o), 3000, [name])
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

  const sendKey = async (key: string) => {
    if (sending) return
    setSending(true); setSendErr(null)
    try {
      await api.termKey(name, key)
      pane.reload()
    } catch (e) {
      setSendErr(e instanceof Error ? e.message : String(e))
    } finally {
      setSending(false)
    }
  }

  return (
    <div className="flex-1 min-w-0">
      <div className="row between mb-2">
        <span className="text-xs muted">{pane.data?.session ?? name}</span>
        <span className="tiny faint row gap-1.5">
          <span className={`st ${running ? 'ok' : 'off'}`} />
          {running ? 'live · refreshing every 3s' : 'not running'}
        </span>
      </div>

      {pane.error && <TerminalReadError error={pane.error} retry={pane.reload} />}
      {!pane.data && pane.loading && <Loading what="Capturing pane" />}
      {pane.data && (
        <div ref={bodyRef}>
          <TerminalRenderer content={pane.data.text} label={pane.data.session} emptyText={running ? '(waiting for output)' : '(session not running)'} />
        </div>
      )}

      {pane.data?.attach && running && <AttachHint host={pane.data.attach.host} command={pane.data.attach.command} />}

      <div className="row gap-2 mt-2.5 items-start">
        <CommandInput
          className="font-mono text-sm"
          text={draft}
          onChange={setDraft}
          onSubmit={() => void send()}
          commands={inventory.data?.commands ?? []}
          disabled={!running || sending}
          placeholder={running ? 'type a line, Enter to send — / completes commands…' : 'session not running'}
          requireSlash
        />
        <Button disabled={!running || sending || !draft.trim()} onClick={() => void send()}>
          {sending ? 'sending…' : 'Send'}
        </Button>
      </div>
      {/* Bare keys, for a picker or prompt that wants Enter, Esc or an arrow and no text. */}
      <KeyButtons disabled={!running || sending} onKey={key => void sendKey(key)} />
      {sendErr && <div className="mt-2"><ErrorBox error={sendErr} /></div>}
      <div className="tiny faint mt-2">
        Keystrokes go to the live tmux session, followed by Enter — the same as typing at the machine. The buttons send just that key.
        Start with <span className="mono-sm">/</span> for command autocomplete (↑↓ to pick, Tab to complete).
      </div>
    </div>
  )
}

/** One agent's terminal: its live pane, or for an Agent SDK agent its transcript. The Terminal page's, and the Terminal view of the agent's own page. */
export function AgentTerminal({ name, sdk, cmd, fill = false }: { name: string; sdk: boolean; cmd?: string | undefined; fill?: boolean }) {
  if (sdk) return fill ? <div className="flex min-h-0 min-w-0 flex-1 flex-col overflow-y-auto"><SdkPane name={name} /></div> : <SdkPane name={name} />
  return <TerminalModes name={name} fill={fill}><Pane name={name} initialDraft={cmd} /></TerminalModes>
}

/** An agent's terminal on its own page (the switch over its chat). Asks what kind of session it has first, as the Terminal page does. */
export function AgentPageTerminal({ name }: { name: string }) {
  const sessions = useTerminalPoll(api.termSessions, 10_000)
  if (!sessions.data) return sessions.error ? <TerminalReadError error={sessions.error} retry={sessions.reload} /> : <Loading what="Opening the terminal" />
  return <AgentTerminal name={name} sdk={!!sessions.data.bots.find(b => b.name === name)?.sdk} fill />
}

// /terminal?bot=<name>&cmd=<text> opens that bot's pane with the composer pre-filled and never
// sends, so a bot can hand its operator a command. Read once at mount.
function readDeepLink(): { bot: string | null; cmd: string } {
  const q = new URLSearchParams(location.search)
  return { bot: q.get('bot'), cmd: q.get('cmd') ?? '' }
}

export function TerminalView() {
  const sessions = useTerminalPoll(api.termSessions, 10_000)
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
    return sessions.error ? <TerminalReadError error={sessions.error} retry={sessions.reload} /> : <Loading what="Listing sessions" />
  }

  return (
    <div className="split">
      <SessionList sessions={sessions.data} active={active} onPick={setActive} onSpawned={onSpawned} onKill={name => void kill(name)} />
      <div className="split-main">
        {active
          ? <AgentTerminal name={active} sdk={!!sessions.data.bots.find(b => b.name === active)?.sdk} cmd={active === deepLink.bot ? deepLink.cmd : undefined} />
          : <div className="empty">Pick a session.</div>}
      </div>
    </div>
  )
}
