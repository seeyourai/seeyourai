// How fast a Live turn was answered (packages/talk-sdk call-speed.ts), shown small: "2.9 s", from when
// the person went quiet to the first sound of the answer, under the
// bot's line (the chat, the call screen's caption); a tap opens where that time went, stage by stage,
// and the recent turns' median and p90, per version. The numbers are this computer's own
// (/api/voice/speed) plus the turns timed on this page since it opened.

import { useEffect, useState } from 'react'
import { api } from '../api.ts'
import { felt, seconds, STAGE_WORDS, STAGES, type SpeedReport, type TurnSpeed } from '../../../packages/talk-sdk/src/browser/call-speed.ts'
import type { PageSDK, SdkBot, SdkState } from '../../../packages/talk-sdk/src/browser/sdk.ts'

/** A stage shorter than this is not worth a row (a queue that was not waited on). */
const TINY_MS = 50

/** The kept turns of `bot`, read again after each turn timed here (its own save has landed by then, mostly). */
export function useCallSpeed(sdk: PageSDK<SdkBot>, bot: string | null): SpeedReport | null {
  const [report, setReport] = useState<SpeedReport | null>(null)
  useEffect(() => {
    setReport(null)
    if (!bot) return
    let on = true
    let timer: ReturnType<typeof setTimeout> | null = null
    const load = () => { void api.callSpeed(bot).then(r => { if (on) setReport(r) }, () => { /* a bonus: nothing shows */ }) }
    load()
    const off = sdk.on('speed', e => { if (e.bot === bot) { if (timer) clearTimeout(timer); timer = setTimeout(load, 800) } })
    return () => { on = false; off(); if (timer) clearTimeout(timer) }
  }, [sdk, bot])
  return report
}

/** The figure for the bot's line `id`: timed on this page, or kept on the host. */
export function speedOf(id: string | undefined, state: SdkState, report: SpeedReport | null): TurnSpeed | null {
  if (!id) return null
  return state.speeds[id] ?? report?.turns.findLast(t => t.replyId === id) ?? null
}

/** "2.9 s" (what the person felt), and a tap for the breakdown. Nothing when no audio played (no figure to give). */
export function SpeedFigure({ speed, report, className = '' }: { speed: TurnSpeed; report: SpeedReport | null; className?: string }) {
  const [open, setOpen] = useState(false)
  const f = felt(speed)
  if (!f) return null
  const label = `Answered in ${seconds(f.ms)}, from when you ${f.from === 'quiet' ? 'went quiet' : 'finished your turn'} to its voice`
  return (
    <div className={`call-speed text-xs text-faint ${className}`}>
      <button type="button" className="bg-transparent border-0 p-0 text-xs text-faint underline decoration-dotted underline-offset-2 cursor-pointer font-sans tabular-nums"
        aria-expanded={open} aria-label={label} title={label} onClick={() => setOpen(o => !o)}>
        {seconds(f.ms)}
      </button>
      {open && <SpeedBreakdown speed={speed} report={report} />}
    </div>
  )
}

/** Where one turn's time went, and how the last turns compare. */
export function SpeedBreakdown({ speed, report }: { speed: TurnSpeed; report: SpeedReport | null }) {
  const f = felt(speed)
  const rows = STAGES.filter(s => speed.stages[s] !== null && (s !== 'queued' || speed.stages[s]! >= TINY_MS))
  return (
    <div className="call-speed-panel mt-1 rounded-ctl border border-solid border-line bg-surface p-2 text-left text-xs text-dim" role="group" aria-label="Where the time went">
      <ul className="m-0 p-0 list-none flex flex-col gap-0.5">
        {rows.map(s => (
          <li key={s} className="flex justify-between gap-3"><span>{STAGE_WORDS[s]}</span><span className="tabular-nums text-fg">{seconds(speed.stages[s])}</span></li>
        ))}
        {f?.from === 'quiet' && (
          <li className="flex justify-between gap-3 border-0 border-t border-solid border-line-soft pt-0.5 mt-0.5">
            <span>From when you went quiet to its voice</span><span className="tabular-nums text-fg font-semibold">{seconds(f.ms)}</span>
          </li>
        )}
        {speed.totalMs !== null && (
          <li className={`flex justify-between gap-3 ${f?.from === 'end' ? 'border-0 border-t border-solid border-line-soft pt-0.5 mt-0.5' : ''}`}>
            <span>From the end of your turn</span><span className={`tabular-nums ${f?.from === 'end' ? 'text-fg font-semibold' : ''}`}>{seconds(speed.totalMs)}</span>
          </li>
        )}
      </ul>
      {f?.from === 'end' && <p className="m-0 mt-1 text-faint" data-testid="call-speed-fallback">When you went quiet was not caught (a hold, a tap or a long turn), so this one is timed from the end of your turn.</p>}
      {report?.recent && (
        <p className="m-0 mt-1.5">Last {report.recent.n} {report.recent.n === 1 ? 'turn' : 'turns'}: median <span className="tabular-nums text-fg">{seconds(report.recent.medianMs)}</span>, slowest tenth <span className="tabular-nums text-fg">{seconds(report.recent.p90Ms)}</span></p>
      )}
      {report && report.versions.length > 1 && <p className="m-0 mt-1.5">By version (median · slowest tenth):</p>}
      {report && report.versions.length > 1 && (
        <ul className="m-0 p-0 list-none flex flex-col gap-0.5" aria-label="By version">
          {report.versions.slice(-3).map(v => (
            <li key={v.v} className="flex justify-between gap-3"><span className="font-mono">{v.v}</span><span className="tabular-nums">{seconds(v.medianMs)} · {seconds(v.p90Ms)} <span className="text-faint">({v.n})</span></span></li>
          ))}
        </ul>
      )}
    </div>
  )
}
