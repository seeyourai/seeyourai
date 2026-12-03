// `seeyourai speech` and `seeyourai speech setup`.

import { runSpeechSetup, speechPlan, speechSetupRunning, SpeechSetupError, type Manual, type SpeechDeps, type SpeechEvent, type SpeechPlan } from '../lib/voice/speech-setup.ts'
import type { MachineCheck } from '../commands/machine-check.ts'

export interface SpeechCliDeps {
  speech?: SpeechDeps
  out: (text: string) => void
  /** A terminal: progress is redrawn in place. */
  tty: boolean
  /** Asks; absent = there is nobody to ask. */
  ask?: (question: string) => Promise<string>
  /** What this account's dashboard says about speech; null = it cannot be asked. */
  dashboard?: () => Promise<MachineCheck | null>
  signal?: AbortSignal
}

const fixText = (m: Manual) => `  ${m.text}\n${m.command ? `    ${m.command}\n` : ''}`

function parts(plan: SpeechPlan): string {
  return plan.parts.map(p => `${p.state === 'ok' ? 'ok     ' : 'missing'}  ${p.label}: ${p.detail}\n`).join('')
}

async function dashboardLine(d: SpeechCliDeps): Promise<string> {
  const c = await d.dashboard?.().catch(() => null)
  if (!c) return ''
  return `\nThe dashboard: ${c.detail}\n${c.state !== 'ok' && c.fix ? fixText(c.fix) : ''}`
}

/** Exit code: 0 = all there, 1 = not. */
export async function speechStatus(d: SpeechCliDeps): Promise<number> {
  const plan = speechPlan(d.speech)
  d.out(parts(plan))
  if (plan.ready) d.out('\nSpeech to text is installed. `seeyourai speech setup` tries it.\n')
  else {
    if (plan.manual.length) d.out(`\nTo do by hand first:\n${plan.manual.map(fixText).join('')}`)
    else d.out('\nTo set it up, here or with the button on the Talk page:\n    seeyourai speech setup\n')
  }
  if (speechSetupRunning(d.speech)) d.out('\nIt is being set up right now.\n')
  d.out(await dashboardLine(d))
  return plan.ready ? 0 : 1
}

export async function speechSetup(opts: { yes: boolean }, d: SpeechCliDeps): Promise<number> {
  const plan = speechPlan(d.speech)
  d.out(parts(plan))
  // The dashboard is what listens, with settings and a PATH of its own.
  const theirs = plan.ready ? null : await d.dashboard?.().catch(() => null)
  if (theirs?.state === 'ok') {
    d.out(`\nThe dashboard already has all it needs, so nothing was done. It says: ${theirs.detail}\nWhat is missing above is only missing for this terminal.\n`)
    return 0
  }
  if (!plan.can) {
    d.out(`\nNothing was installed. To do by hand first:\n${plan.manual.map(fixText).join('')}`)
    return 1
  }
  if (!plan.ready) {
    d.out(`\nThis will:\n${plan.will.map(w => `  - ${w}\n`).join('')}`)
    if (plan.brew) d.out(`  Homebrew is run as: ${plan.brew.join(' ')}\n`)
    if (plan.download) d.out(`  From: ${plan.download.url}\n`)
    if (!opts.yes) {
      if (!d.ask) {
        d.out('\nNothing was installed: there is no terminal to ask at. Run it with --yes.\n')
        return 1
      }
      if (!/^y(es)?$/i.test((await d.ask('\nGo ahead? [y/N] ')).trim())) {
        d.out('Nothing was installed.\n')
        return 1
      }
    }
  }
  d.out('\n')
  const show = progress(d)
  try {
    const said = await runSpeechSetup(d.speech ?? {}, show.event, d.signal ?? new AbortController().signal)
    show.end()
    d.out(`Speech to text works. ${said}\n`)
    d.out(await dashboardLine(d))
    return 0
  } catch (e) {
    show.end()
    d.out(`\nFAILED: ${e instanceof Error ? e.message : String(e)}\n`)
    if (e instanceof SpeechSetupError && e.fix) d.out(fixText(e.fix))
    return 1
  }
}

function progress(d: SpeechCliDeps) {
  let open = false
  let step = ''
  let tenth = -1
  const end = () => { if (open) d.out('\n'); open = false }
  const event = (e: SpeechEvent) => {
    if (e.total) {
      const pct = Math.floor(((e.done ?? 0) / e.total) * 100)
      const text = `${e.text}: ${pct}% of ${Math.round(e.total / 1e6)} MB`
      if (d.tty) { d.out(`\r${text}`); open = true }
      else if (Math.floor(pct / 10) !== tenth) { tenth = Math.floor(pct / 10); d.out(`${text}\n`) }
      return
    }
    end()
    d.out(step === e.step ? `  ${e.text}\n` : `${e.text}\n`)
    step = e.step
  }
  return { event, end }
}
