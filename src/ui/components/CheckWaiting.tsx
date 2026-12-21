// One schedule that does not run until the owner approves its `when:` check (GET /api/schedules/checks-waiting),
// as a line under Home's "Waiting on you", in its agent's block: what the schedule is for, the exact command in full
// (what is approved, so never cut: see check-command.ts), and one Approve button. Approving is the owner's own signed-in
// session only (POST /api/schedules/check-approval); a device that may not is told how to do it at their own terminal.
// The button sends the version shown (its hash): if the check changed since, nothing is approved and the new one shows.

import { useState } from 'react'
import { api, ApiError, type WaitingScheduleCheck } from '../api.ts'
import { hasHiddenChars, visibleCommand } from '../check-command.ts'
import { relative } from '../format.ts'
import { scheduleHref } from '../../lib/core/links.ts'
import { ErrorBox } from './basics.tsx'
import { Link } from './bot-parts.tsx'
import { Badge } from './ui/badge.tsx'
import { Button } from './ui/button.tsx'

export function CheckWaitingRow({ c, refusal, onDone, now = Date.now() }: { c: WaitingScheduleCheck; refusal: string | null; onDone: () => void; now?: number }) {
  const [busy, setBusy] = useState(false)
  const [err, setErr] = useState<string | null>(null)
  const approve = async () => {
    setBusy(true); setErr(null)
    try {
      await api.approveScheduleCheck({ bot: c.bot, name: c.name, hash: c.hash, decision: 'approved' })
      onDone()
    } catch (e) {
      setErr(e instanceof Error ? e.message : String(e))
      // Changed since it was shown: read again, so the new command is what is on screen now.
      if (e instanceof ApiError && e.status === 409) onDone()
    } finally {
      setBusy(false)
    }
  }
  const hidden = hasHiddenChars(c.command)
  return (
    <li className="flex flex-col gap-1.5 py-1.5" data-testid="check-waiting" data-schedule={c.name}>
      <span className="flex flex-wrap items-center gap-1.5">
        <Link className="text-base leading-snug text-fg hover:underline [overflow-wrap:anywhere]" to={scheduleHref(c.bot, c.name)}>Schedule “{c.name}” is not running</Link>
        <Badge variant="warn">Check needs your OK</Badge>
      </span>
      {c.purpose && <span className="text-sm text-dim [overflow-wrap:anywhere]" data-testid="check-waiting-purpose">{c.purpose}</span>}
      <span className="text-xs text-faint">
        Nothing in it runs until you approve this check. Waiting {relative(new Date(c.since).toISOString(), now).replace(/ ago$/, '')} · time limit {c.timeoutSec}s
      </span>
      <pre className="m-0 rounded-ctl border border-line-soft bg-surface p-3 font-mono text-xs leading-relaxed whitespace-pre-wrap [overflow-wrap:anywhere] text-(--code-text)" data-testid="check-waiting-command">{visibleCommand(c.command)}</pre>
      {hidden && <span className="text-xs text-warn" data-testid="check-waiting-hidden">It holds characters that draw nothing; each is shown as its code (⟨U+…⟩).</span>}
      {refusal
        ? <p className="m-0 text-sm" data-testid="check-waiting-terminal">
            {refusal === 'sign-in-off' ? 'Sign-in is off on this computer, so approve it in your own terminal:' : 'Sign in as the owner to approve it here, or in your own terminal:'}
            <code className="mt-1 block break-all font-mono text-xs">seeyourai schedule approve {c.bot} {c.name}</code>
          </p>
        : <div><Button type="button" size="sm" disabled={busy} onClick={() => void approve()} data-testid="check-waiting-approve">Approve</Button></div>}
      {err && <ErrorBox error={err} />}
    </li>
  )
}
