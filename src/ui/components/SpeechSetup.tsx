// Setting up speech to text, where somebody first wants to speak (TalkView). What is
// missing, one button, progress. The work is lib/voice/speech-setup.ts on the host that
// serves this page: that is where the microphone's sound goes, whichever host the bot
// is on. Shown until the person closes it: the programs are in place a while before a
// trial says they work.

import { useEffect, useRef, useState, type CSSProperties } from 'react'
import { api, type SpeechStatus } from '../api.ts'
import { ErrorBox, Loading } from './basics.tsx'
import { relative } from '../format.ts'
import { Command } from './bot-parts.tsx'

const mb = (n: number) => Math.round(n / 1e6)
/** "about 500 MB" */
const about = (bytes: number) => `about ${Math.ceil(bytes / 1e8) * 100} MB`

export function SpeechSetup({ onHold, onReady, onClose }: {
  /** Something is going on: keep showing this. */
  onHold: () => void
  /** It may work now: look again. */
  onReady: () => void
  /** Enough of this: put the microphone back. */
  onClose: () => void
}) {
  const [s, setS] = useState<SpeechStatus | null>(null)
  const [error, setError] = useState<string | null>(null)
  const [busy, setBusy] = useState(false)
  /** The failure that was read and closed. */
  const [closed, setClosed] = useState(0)
  const call = useRef({ onHold, onReady })
  call.current = { onHold, onReady }

  const take = (n: SpeechStatus) => {
    setS(n)
    setError(null)
    if (n.running) call.current.onHold()
  }
  const running = !!s?.running
  useEffect(() => {
    let stop = false
    let t: ReturnType<typeof setTimeout>
    const loop = async () => {
      try {
        const n = await api.speech()
        if (!stop) take(n)
      } catch (e) {
        if (!stop) setError(e instanceof Error ? e.message : String(e))
      }
      if (!stop) t = setTimeout(loop, running ? 1000 : 5000)
    }
    void loop()
    return () => { stop = true; clearTimeout(t) }
  }, [running])

  // In place, tried or not: the microphone works as well as it does.
  const ready = !!s && !s.running && s.plan.ready
  useEffect(() => { if (ready) call.current.onReady() }, [ready])

  const act = async (f: () => Promise<SpeechStatus>) => {
    setBusy(true)
    try {
      take(await f())
    } catch (e) {
      setError(e instanceof Error ? e.message : String(e))
    } finally {
      setBusy(false)
    }
  }
  const start = () => act(api.speechSetup)

  const result = s?.result && s.result.at !== closed ? s.result : undefined
  const failed = result?.ok === false ? result : null
  const said = result?.ok ? result.said : null
  const state = !s ? 'loading' : s.running ? 'working' : failed ? 'failed' : !s.plan.ready ? 'missing' : said ? 'done' : 'untried'
  return (
    <div className="card talk-explainer speech-setup" data-testid="speech-setup" data-state={state}>
      {!s && !error && <Loading what="Looking at what speech needs" />}
      {error && <ErrorBox error={error} />}
      {s && state === 'missing' && <Missing s={s} busy={busy} onStart={start} />}
      {s && state === 'working' && <Working s={s} busy={busy} onStop={() => act(api.speechCancel)} />}
      {s && state === 'failed' && failed && (
        <>
          <h3>{failed.why === 'cancelled' ? 'Setup was stopped' : s.plan.ready ? 'Speech did not pass its test' : 'Speech is not set up'}</h3>
          <p className={`small wrap speech-said${failed.why === 'cancelled' ? '' : ' field-err'}`}>{failed.error}</p>
          {failed.fix && <div className="small muted speech-hand">{failed.fix.text}{failed.fix.command && <Command>{failed.fix.command}</Command>}</div>}
          <Offer s={s} busy={busy} onStart={start} label={failed.why === 'cancelled' ? 'Go on' : 'Try again'}
            onClose={() => { setClosed(failed.at); onClose() }} note={`On ${s.host}, ${ended(failed.at)}.`} />
        </>
      )}
      {s && state === 'untried' && (
        <>
          <h3>Speech is here, but not tried yet</h3>
          <p className="small muted">What it needs is on <b>{s.host}</b>. Trying it transcribes a test tone.</p>
          <div className="row speech-do">
            <button type="button" className="btn big" disabled={busy} onClick={start}>Try it</button>
            <button type="button" className="btn big ghost" onClick={() => { onReady(); onClose() }}>Start talking</button>
          </div>
        </>
      )}
      {s && state === 'done' && said && (
        <>
          <h3>Speech is set up</h3>
          <p className="small muted">{said}</p>
          <div className="row speech-do"><button type="button" className="btn big" onClick={() => { onReady(); onClose() }}>Start talking</button></div>
        </>
      )}
    </div>
  )
}

const ended = (at: number) => {
  const r = relative(new Date(at).toISOString())
  return r === 'now' ? 'just now' : r
}

/** What a run will do and how big it is, and the button; or what is to be done by hand. */
function Offer({ s, busy, onStart, label, onClose, note }: { s: SpeechStatus; busy: boolean; onStart: () => void; label: string; onClose?: () => void; note?: string }) {
  const close = onClose && <button type="button" className="btn big ghost" onClick={onClose}>Close</button>
  return (
    <>
      {s.plan.can ? <Will s={s} /> : <ByHand s={s} />}
      {note && <p className="tiny faint speech-note">{note}</p>}
      {(s.plan.can || close) && (
        <div className="row speech-do">
          {s.plan.can && (
            <button type="button" className="btn big" disabled={busy} onClick={onStart}>
              {label}{s.plan.download ? ` (${about(s.plan.download.bytes)})` : ''}
            </button>
          )}
          {close}
        </div>
      )}
    </>
  )
}

function Will({ s }: { s: SpeechStatus }) {
  return (
    <>
      <p className="small">The button will:</p>
      <ul className="small wrap">{s.plan.will.map(w => <li key={w}>{w}</li>)}</ul>
    </>
  )
}

function Missing({ s, busy, onStart }: { s: SpeechStatus; busy: boolean; onStart: () => void }) {
  return (
    <>
      <h3>Set up speech</h3>
      <p className="small muted">
        What you say is turned into text on <b>{s.host}</b>, the machine this page comes from, and goes nowhere else.
        Missing there: {s.plan.parts.filter(p => p.state !== 'ok').map(p => (p.id === 'model' ? 'the speech model' : p.label)).join(', ')}.
      </p>
      <Offer s={s} busy={busy} onStart={onStart} label="Set up speech on this machine" />
    </>
  )
}

/** What the harness does not do by itself. */
function ByHand({ s }: { s: SpeechStatus }) {
  return (
    <>
      <p className="small">To do by hand on {s.host} first:</p>
      {s.plan.manual.map(m => <div className="small speech-hand" key={m.text}>{m.text}{m.command && <Command>{m.command}</Command>}</div>)}
    </>
  )
}

function Working({ s, busy, onStop }: { s: SpeechStatus; busy: boolean; onStop: () => void }) {
  const p = s.progress
  const part = p?.total && !s.stopping ? (p.done ?? 0) / p.total : null
  return (
    <>
      <h3>Setting up speech</h3>
      <p className="small wrap muted" aria-live="polite">{p?.text ?? 'Starting'}{part !== null && p ? `: ${mb(p.done ?? 0)} of ${mb(p.total!)} MB` : ''}</p>
      <div className={`bar${part === null ? ' busy' : ''}`} role="progressbar" aria-label="Setting up speech" aria-valuemin={0} aria-valuemax={100} aria-valuenow={part === null ? undefined : Math.round(part * 100)}>
        <i className="w-(--w)" style={{ '--w': part === null ? '30%' : `${Math.round(part * 100)}%` } as CSSProperties} />
      </div>
      <p className="tiny faint">{s.stopping ? 'This can take a while.' : s.elsewhere ? 'It was started from another page or a terminal.' : 'It goes on if you leave this page.'}</p>
      {!s.elsewhere && !s.stopping && p?.step !== 'check' && <div className="row speech-do"><button type="button" className="btn ghost" disabled={busy} onClick={onStop}>Stop</button></div>}
    </>
  )
}
