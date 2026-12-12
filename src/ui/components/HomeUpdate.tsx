// Home's "Update available" line for a computer, and the Update button for THIS one: the same
// update `seeyourai update` does, through GET and POST /api/harness/update (the Computers page's
// panel, HarnessPanel, uses the same route). The button asks twice, in place: "Update" then
// "Update now?". The update restarts this dashboard, so the page keeps asking until it answers
// again with the run done; bots keep running. An enrolled worker's Update tells that worker, over
// its own connection, to take the newest official release (POST /api/workers/<name>/update: no
// version or address goes with it). Any other computer's line is a link to its own page.

import { useCallback, useEffect, useRef, useState } from 'react'
import { api, ApiError, type HarnessUpdateInfo } from '../api.ts'
import { comparable, peerUpdateLine, selfUpdateLine, workerUpdateHiddenReason, workerUpdateLine, workerUpdateResult, type UpdatePhase, type WorkerFacts } from '../update-home.ts'
import { Button } from './ui/button.tsx'
import { WhatsNew } from './WhatsNew.tsx'
import type { PeerAddr } from '../work-links.ts'

const TONE = { info: 'text-dim', ok: 'text-ok', err: 'text-err', warn: 'text-warn' } as const
const CONFIRM_MS = 8000
const RELOAD_MS = 2500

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
  return { info: hidden ? null : info, phase, press }
}

/** This computer's line, under its heading. */
export function SelfUpdate({ u }: { u: ReturnType<typeof useSelfUpdate> }) {
  const line = selfUpdateLine(u.info, u.phase)
  if (!line) return null
  return (
    <div className="flex flex-wrap items-center gap-2 px-3.5 py-1.5 text-[12.5px]" data-testid="self-update">
      <span className={TONE[line.tone]}>{line.text}</span>
      {line.button && <Button size="sm" onClick={() => void u.press(line.button!.kind)}>{line.button.label}</Button>}
      {line.button && u.info?.binary && comparable(u.info.version) && comparable(u.info.latest) && <WhatsNew from={u.info.version} to={u.info.latest} />}
      {u.phase.kind === 'finished' && u.phase.run.outcome === 'updated' && <Button variant="outline" size="sm" onClick={() => location.reload()}>Reload now</Button>}
    </div>
  )
}

/** Another computer's line: a link to ITS dashboard, where it is updated. */
export function PeerUpdate({ peer, newest, peers }: { peer: { name: string; version?: string; self?: boolean; reachable?: boolean }; newest: string | null; peers?: readonly PeerAddr[] }) {
  const line = peerUpdateLine(peer, newest, peers)
  if (!line) return null
  return (
    <div className="flex flex-wrap items-center gap-2 px-3.5 py-1.5 text-[12.5px] text-dim" data-testid="peer-update">
      <span>{line.text}</span>
      {comparable(peer.version) && comparable(newest) && <WhatsNew from={peer.version} to={newest} />}
      {line.href ? <Button asChild variant="outline" size="sm"><a href={line.href} target="_blank" rel="noopener noreferrer">Open its dashboard</a></Button> : <span className="faint">update it on that computer</span>}
    </div>
  )
}

/**
 * An enrolled worker's line, with Update for the owner: two taps, then the command is followed
 * until the worker reports back (it updates and restarts its own dashboard, so this can take minutes).
 */
export function WorkerUpdate({ worker, newest, isOwner, onChanged }: { worker: WorkerFacts; newest: string | null; isOwner: boolean; onChanged: () => void }) {
  const [phase, setPhase] = useState<'idle' | 'confirming' | 'running'>('idle')
  const [note, setNote] = useState<{ tone: 'ok' | 'err'; text: string } | null>(null)
  useEffect(() => {
    if (phase !== 'confirming') return
    const t = setTimeout(() => setPhase('idle'), CONFIRM_MS)
    return () => clearTimeout(t)
  }, [phase])
  const line = workerUpdateLine(worker, newest, isOwner)
  if (!line && !note) return null

  const run = async () => {
    setPhase('running'); setNote(null)
    try {
      let { command } = await api.workerUpdate(worker.name)
      for (let i = 0; i < 41 && command.status !== 'done' && command.status !== 'failed'; i++) command = (await api.workerCommand(worker.name, command.id, 15)).command
      setNote(workerUpdateResult(command))
      onChanged()
    } catch (e) {
      setNote({ tone: 'err', text: e instanceof Error ? e.message : String(e) })
    } finally {
      setPhase('idle')
    }
  }
  return (
    <div className="flex flex-wrap items-center gap-2 px-3.5 py-1.5 text-[12.5px] text-dim" data-testid="worker-update">
      {phase === 'running' ? <span role="status">Updating {worker.name}… it restarts its dashboard when done.</span> : note ? <span role="status" className={TONE[note.tone]}>{note.text}</span> : line && <span>{phase === 'confirming' ? `${line.text}. Its dashboard restarts; agents keep running.` : line.text}</span>}
      {line && !note && phase !== 'running' && (
        <>
          {line.canUpdate
            ? <Button size="sm" onClick={() => (phase === 'confirming' ? void run() : setPhase('confirming'))}>{phase === 'confirming' ? 'Update now?' : 'Update'}</Button>
            : <span className="faint" data-testid="worker-update-why">{workerUpdateHiddenReason(isOwner, worker.connected)}</span>}
          <WhatsNew from={line.from} to={line.to} />
        </>
      )}
    </div>
  )
}
