// Cost over time: daily bars split by bot or by model, the same spend rolled up two ways, from
// gatherUsage (UsageDay).

import { useMemo, useState, type CSSProperties } from 'react'
import { money, shortModel, type Usage, type UsageDay } from '../api.ts'
import { botColor } from '../bot-identity.ts'

const OTHER = '#3f3f46'
const MAX_SERIES = 6
type Mode = 'bot' | 'model'

// Distinct, CVD-validated categorical hues for the "by bot" split, assigned in
// rank order (top spender → slot 1). A FIXED order, never a hashed hue — the hash
// made several bots collide on the same green, so you couldn't tell them apart.
// Validated dark (validate_palette.js: all checks pass, worst adjacent CVD ΔE 8.4).
const BOT_COLORS = ['#3987e5', '#d95926', '#199e70', '#c98500', '#d55181', '#9085e9']

// Recognizable, stable colors for the common model families, so "opus" reads as
// the same band every time; anything unknown falls back to a hashed hue.
export function modelColor(model: string): string {
  const m = model.toLowerCase()
  if (m.includes('opus')) return '#f97316' // accent orange — the expensive one
  if (m.includes('sonnet')) return '#38bdf8'
  if (m.includes('haiku')) return '#22c55e'
  return botColor(model)
}

interface Stack {
  field: 'byLabel' | 'byModel'
  labels: string[]
  hasOther: boolean
  short: (label: string) => string
  color: (label: string) => string
}

function pickStack(series: UsageDay[], mode: Mode): Stack {
  const field = mode === 'bot' ? 'byLabel' : 'byModel'
  const totals = new Map<string, number>()
  for (const d of series) {
    for (const [label, c] of Object.entries(d[field])) totals.set(label, (totals.get(label) ?? 0) + c)
  }
  const ranked = [...totals.entries()].sort((a, b) => b[1] - a[1]).map(([l]) => l)
  const labels = ranked.slice(0, MAX_SERIES)
  const set = new Set(labels)
  // By bot: a fixed categorical palette in rank order — distinct color per bot.
  // By model: the recognizable opus/sonnet/haiku colors.
  const byBot = new Map(labels.map((l, i) => [l, BOT_COLORS[i % BOT_COLORS.length]]))
  const color =
    mode === 'bot'
      ? (label: string) => (label === '__other__' ? OTHER : byBot.get(label) ?? OTHER)
      : (label: string) => (label === '__other__' ? OTHER : set.has(label) ? modelColor(label) : OTHER)
  return {
    field,
    labels,
    hasOther: ranked.length > labels.length,
    short: (label: string) => (mode === 'model' ? shortModel(label) : label),
    color,
  }
}

function bandValue(day: UsageDay, label: string, stack: Stack): number {
  const rec = day[stack.field]
  if (label === '__other__') {
    let sum = 0
    for (const [l, c] of Object.entries(rec)) if (!stack.labels.includes(l)) sum += c
    return sum
  }
  return rec[label] ?? 0
}

export function CostTimeline({ usage }: { usage: Usage }) {
  const { series, seriesDays } = usage
  const [mode, setMode] = useState<Mode>('bot')
  const [hover, setHover] = useState<number | null>(null)
  const stack = useMemo(() => pickStack(series, mode), [series, mode])

  if (!series.some(d => d.cost > 0)) {
    return <p className="m-0 text-sm text-muted-foreground">{usage.totals.messages ? 'No costs in this period' : 'No usage yet'}</p>
  }

  const bands = stack.hasOther ? [...stack.labels, '__other__'] : stack.labels
  const max = Math.max(0.01, ...series.map(d => d.cost))
  const windowTotal = series.reduce((a, d) => a + d.cost, 0)

  const W = 760, H = 340
  const padL = 44, padR = 8, padT = 10, padB = 22
  const plotW = W - padL - padR
  const plotH = H - padT - padB
  const bw = plotW / series.length
  const barW = Math.max(2, bw - 2)
  const ticks = [0, max / 2, max]
  const active = hover !== null ? series[hover] : null
  const activeRec = active ? active[stack.field] : null

  return (
    <div className="card">
      <div className="row between mb-1">
        <span className="tiny faint uppercase tracking-[.08em]">
          Cost over time · last {seriesDays} days
        </span>
        <span className="row gap-2.5">
          <span className="chips">
            <span className={`chip ${mode === 'bot' ? 'on' : ''}`} onClick={() => setMode('bot')}>by agent</span>
            <span className={`chip ${mode === 'model' ? 'on' : ''}`} onClick={() => setMode('model')}>by model</span>
          </span>
          <span className="mono-sm">{money(windowTotal)}</span>
        </span>
      </div>

      {/* Fixed-height readout so the chart never jumps under the pointer. */}
      <div className="small h-5 mb-1">
        {active && activeRec ? (
          <span className="row gap-2.5 flex-wrap">
            <span className="mono-sm">{active.day}</span>
            <b>{money(active.cost)}</b>
            {Object.entries(activeRec)
              .sort((a, b) => b[1] - a[1])
              .slice(0, 4)
              .map(([l, c]) => (
                <span key={l} className="tiny faint row gap-[5px]">
                  <span className="dot bg-(--c)" style={{ '--c': stack.color(l) } as CSSProperties} />
                  {stack.short(l)} {money(c)}
                </span>
              ))}
          </span>
        ) : (
          <span className="tiny faint">Hover a day for its {mode === 'bot' ? 'agent' : mode} breakdown.</span>
        )}
      </div>

      <svg
        viewBox={`0 0 ${W} ${H}`}
        width="100%"
        className="h-auto block"
        role="img"
        aria-label={`Daily cost by ${mode === 'bot' ? 'agent' : mode} for the last ${seriesDays} days`}
        onMouseLeave={() => setHover(null)}
      >
        <defs>
          <linearGradient id="costband" x1="0" y1="1" x2="0" y2="0">
            <stop offset="0%" stopColor="var(--accent-from)" />
            <stop offset="100%" stopColor="var(--accent-to)" />
          </linearGradient>
        </defs>

        {ticks.map((t, i) => {
          const y = padT + plotH - (t / max) * plotH
          return (
            <g key={i}>
              <line x1={padL} y1={y} x2={W - padR} y2={y} stroke="var(--border)" strokeWidth={1} />
              <text x={padL - 6} y={y + 3} textAnchor="end" fontSize={9} fill="var(--text-faint)" fontFamily="var(--mono)">
                {t >= 1 ? '$' + t.toFixed(0) : '$' + t.toFixed(2)}
              </text>
            </g>
          )
        })}

        {series.map((day, i) => {
          const x = padL + i * bw
          let yCursor = padT + plotH
          const single = bands.length <= 1
          return (
            <g key={day.day} onMouseEnter={() => setHover(i)}>
              <rect x={x} y={padT} width={bw} height={plotH} fill="transparent" />
              {single ? (
                (() => {
                  const h = (day.cost / max) * plotH
                  return h > 0 ? (
                    <rect x={x + (bw - barW) / 2} y={padT + plotH - h} width={barW} height={h} rx={1.5} fill="url(#costband)" />
                  ) : null
                })()
              ) : (
                bands.map(label => {
                  const v = bandValue(day, label, stack)
                  if (v <= 0) return null
                  const h = (v / max) * plotH
                  yCursor -= h
                  return (
                    <rect
                      key={label}
                      x={x + (bw - barW) / 2}
                      y={yCursor}
                      width={barW}
                      height={h}
                      fill={stack.color(label)}
                      opacity={hover === null || hover === i ? 1 : 0.5}
                    />
                  )
                })
              )}
              {hover === i && (
                <rect x={x} y={padT} width={bw} height={plotH} fill="none" stroke="var(--border)" strokeWidth={1} />
              )}
            </g>
          )
        })}

        {[0, Math.floor(series.length / 2), series.length - 1].map(i => {
          const d = series[i]
          if (!d) return null
          const x = padL + i * bw + bw / 2
          return (
            <text key={i} x={x} y={H - 6} textAnchor="middle" fontSize={9} fill="var(--text-faint)" fontFamily="var(--mono)">
              {d.day.slice(5)}
            </text>
          )
        })}
      </svg>

      {bands.length > 1 && (
        <div className="row gap-3.5 mt-2 flex-wrap">
          {stack.labels.map(l => (
            <span key={l} className="tiny muted row gap-[5px]">
              <span className="dot bg-(--c)" style={{ '--c': stack.color(l) } as CSSProperties} />
              {stack.short(l)}
            </span>
          ))}
          {stack.hasOther && (
            <span className="tiny faint row gap-[5px]">
              <span className="dot bg-(--off)" />
              other
            </span>
          )}
        </div>
      )}
    </div>
  )
}
