// Home's "Update available" line for a computer, and the Update button for THIS one: the same
// update `seeyourai update` does, through GET and POST /api/harness/update (the Computers page's
// panel, HarnessPanel, uses the same route). The button asks twice, in place: "Update" then
// "Update now?". The update restarts this dashboard, so the page keeps asking until it answers
// again with the run done; bots keep running. Another computer on an older release gets the same
// two taps (POST /api/peers/update): that computer is asked to update itself to the latest release,
// the line says "Updating…" until its version changes in the peers poll ("Updated to X"), or after
// a few minutes "Still on A: open its dashboard". The link to its own dashboard stays as the
// fallback, and is the only way when it is too old to be asked.

import { useCallback, useEffect, useRef, useState } from 'react'
import { api, ApiError, type HarnessUpdateInfo } from '../api.ts'
import { peerUpdateLine, selfUpdateLine, type PeerUpdatePhase, type UpdatePhase } from '../update-home.ts'
import type { PeerAddr } from '../work-links.ts'

const TONE = { info: 'text-dim', ok: 'text-ok', err: 'text-err', warn: 'text-warn' } as const
const CONFIRM_MS = 8000
const RELOAD_MS = 2500
const PEER_POLL_MS = 5000

/** What this computer knows about its own update, and what to do about it. */
export function useSelfUpdate() {
  const [info, setInfo] = useState<HarnessUpdateInfo | null>(null)
  const [hidden, setHidden] = useState(false)
  const [phase, setPhase] = useState<UpdatePhase>({ kind: 'idle' })
  const phaseRef = useRef(phase)
  phaseRef.current = phase
  const runId = useRef<string | null>(null)

  const load = useCallback(async () => {
    try {
      const i = await api.harnessUpdate()
      setInfo(i)
      const id = runId.current
      if (!id && i.updating && i.run) { runId.current = i.run.id; setPhase({ kind: 'waiting', down: false }) }
      else if (id && i.run && i.run.id === id && (i.run.state === 'done' || i.run.interrupted)) {
        runId.current = null
        setPhase({ kind: 'finished', run: i.run })
      } else if (id) setPhase({ kind: 'waiting', down: false })
    } catch (e) {
      // Not for this device (no full access): no line at all. A lookup that fails is no news.
      if (e instanceof ApiError && e.status === 403) setHidden(true)
      // While the update restarts the dashboard, not answering is expected.
      else if (runId.current) setPhase({ kind: 'waiting', down: true })
    }
  }, [])

  const waiting = phase.kind === 'waiting' || phase.kind === 'starting'
  useEffect(() => {
    void load()
    const t = setInterval(() => void load(), waiting ? 2000 : 5 * 60_000)
    return () => clearInterval(t)
  }, [load, waiting])

  // A first tap that is not followed by a second goes back.
  useEffect(() => {
    if (phase.kind !== 'confirming') return
    const t = setTimeout(() => { if (phaseRef.current.kind === 'confirming') setPhase({ kind: 'idle' }) }, CONFIRM_MS)
    return () => clearTimeout(t)
  }, [phase.kind])

  // Updated: the open page still runs the old code, so load the new one. A short wait lets
  // "Updated to X" be read first; the button stays for a page that did not reload.
  const updated = phase.kind === 'finished' && phase.run.outcome === 'updated'
  useEffect(() => {
    if (!updated) return
    const t = setTimeout(() => location.reload(), RELOAD_MS)
    return () => clearTimeout(t)
  }, [updated])

  const press = async (kind: 'update' | 'confirm') => {
    if (kind === 'update') { setPhase({ kind: 'confirming' }); return }
    // The release or commit the line showed: the run installs that one and no other.
    const to = info?.binary ? (info.target ? { version: info.target } : null) : info?.newSha ? { expect: info.newSha } : null
    if (!to) return
    setPhase({ kind: 'starting' })
    try {
      const r = await api.startHarnessUpdate(to)
      runId.current = r.id
      setPhase({ kind: 'waiting', down: false })
    } catch (e) {
      setPhase({ kind: 'error', text: e instanceof Error ? e.message : String(e) })
    }
  }
  // `allowed`: this device may update computers (full access); false once the route says no.
  return { info: hidden ? null : info, phase, press, allowed: !hidden }
}

/** This computer's line, under its heading. */
export function SelfUpdate({ u }: { u: ReturnType<typeof useSelfUpdate> }) {
  const line = selfUpdateLine(u.info, u.phase)
  if (!line) return null
  return (
    <div className="flex flex-wrap items-center gap-2 px-3.5 py-1.5 text-[12.5px]" data-testid="self-update">
      <span className={TONE[line.tone]}>{line.text}</span>
      {line.button && <button className="btn slim" onClick={() => void u.press(line.button!.kind)}>{line.button.label}</button>}
      {u.phase.kind === 'finished' && u.phase.run.outcome === 'updated' && <button className="btn slim ghost" onClick={() => location.reload()}>Reload now</button>}
    </div>
  )
}

type PeerFacts = { name: string; version?: string; self?: boolean; reachable?: boolean }

/** Asking another computer to update: the two taps, the answer, and the wait for its version to change. */
export function usePeerUpdate(peer: PeerFacts, reload?: () => void) {
  const [phase, setPhase] = useState<PeerUpdatePhase>({ kind: 'idle' })
  const [now, setNow] = useState(() => Date.now())
  const phaseRef = useRef(phase)
  phaseRef.current = phase

  useEffect(() => {
    if (phase.kind !== 'confirming') return
    const t = setTimeout(() => { if (phaseRef.current.kind === 'confirming') setPhase({ kind: 'idle' }) }, CONFIRM_MS)
    return () => clearTimeout(t)
  }, [phase.kind])

  // While it updates: ask for the computers' versions more often than Home does, and keep the
  // clock moving so the wait can end.
  useEffect(() => {
    if (phase.kind !== 'waiting') return
    const t = setInterval(() => { setNow(Date.now()); reload?.() }, PEER_POLL_MS)
    return () => clearInterval(t)
  }, [phase.kind, reload])

  const press = async (kind: 'update' | 'confirm') => {
    if (kind === 'update') { setPhase({ kind: 'confirming' }); return }
    const from = peer.version
    if (!from) return
    setPhase({ kind: 'asking' })
    try {
      const r = await api.updatePeer(peer.name)
      setNow(Date.now())
      setPhase(r.accepted ? { kind: 'waiting', from, since: Date.now() } : { kind: 'refused', text: r.text, tooOld: r.reason === 'too-old' })
    } catch (e) {
      setPhase({ kind: 'refused', text: e instanceof Error ? e.message : String(e) })
    }
  }
  return { phase, now, press }
}

/** Another computer's line: an Update button that asks it to update itself, and a link to ITS dashboard. */
export function PeerUpdate({ peer, newest, peers, canUpdate = false, reload }: { peer: PeerFacts; newest: string | null; peers?: readonly PeerAddr[]; canUpdate?: boolean; reload?: () => void }) {
  const u = usePeerUpdate(peer, reload)
  const line = peerUpdateLine(peer, newest, peers, { phase: u.phase, now: u.now, canUpdate })
  if (!line) return null
  return (
    <div className="flex flex-wrap items-center gap-2 px-3.5 py-1.5 text-[12.5px]" data-testid="peer-update">
      <span className={TONE[line.tone]}>{line.text}</span>
      {line.button && <button className="btn slim" onClick={() => void u.press(line.button!.kind)}>{line.button.label}</button>}
      {line.href ? <a className="btn slim ghost" href={line.href} target="_blank" rel="noopener noreferrer">Open its dashboard</a> : !line.button && (u.phase.kind === 'idle' || u.phase.kind === 'refused') && <span className="faint">update it on that computer</span>}
    </div>
  )
}
