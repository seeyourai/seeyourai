// The Schedules page. helperbot has ten schedules: six repeating, two one-time, and two with a
// check. One repeating schedule is paused (`enabled: false`: photo-sort) and one has ended.
// Yesterday every repeating one ran. Today one ran, one was sent and never answered, one got an
// error answer (logged out), one never reached it, one check found nothing new, and one check
// could not start. alpha has two: one ran, one never reached it. tidy-notes has a prompt and
// `ack: required`.

import { mkdirSync, utimesSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { escapeCwd } from '../../../src/lib/claude/transcript.ts'
import { runsBetween } from '../../../src/lib/bot/cron.ts'
import { tickStamp } from '../../../src/lib/bot/schedule-file.ts'
import { writeChecks } from '../../../src/lib/bot/schedule-check.ts'
import { hostStandIns, standIns, startExample, type StageCtx } from '../lib/serve-kit.ts'

const DAY = 86_400_000

/** A daily cron `hoursAgo` hours before `now`, on the minute `minute`. */
const daily = (now: number, hoursAgo: number, minute = 0) => `${minute} ${new Date(now - hoursAgo * 3600_000).getHours()} * * *`
/** Its latest slot before `now`. */
const lastSlot = (cron: string, now: number) => runsBetween(cron, new Date(now - DAY), new Date(now), 2000).at(-1)!.getTime()


/** The prompt of helperbot's tidy-notes: made up, long enough to read as a real one. */
const TIDY_PROMPT = `# Tidy the notes

Look through the notes folder and tidy it:

1. Merge notes that cover the same thing into one.
2. Move anything older than a month into archive/.
3. Fix links that point at a note that was moved.

Leave anything you are not sure about where it is, and list it at the end.
When you are done, say how many notes you merged and moved.
`

interface Example {
  name: string
  crons: Record<string, string>
  /** One-time schedules (`at:` and optional `ran:`/`missed:`). */
  once?: Record<string, { at: string; ran?: string; body: string }>
  /** Schedules whose file has more than a cron. */
  files?: Record<string, { head?: string; body: string }>
  /** Today: which ran, which were sent and never answered, which got an error. Yesterday every one ran. */
  today: { ran?: string[]; noReply?: string[]; error?: string[] }
}

function writeBot(root: string, botsDir: string, now: number, e: Example): void {
  const dir = join(root, 'bots', e.name)
  mkdirSync(join(dir, 'schedules'), { recursive: true })
  writeFileSync(join(dir, 'AGENTS.md'), `# ${e.name}\n`)
  writeFileSync(join(botsDir, `${e.name}.env`), `BOT_DIR=${dir}\nBOT_CMD='claude'\n`)

  const bodyOf = (name: string) => e.files?.[name]?.body ?? `Do the ${name.replace('-', ' ')}.\n`
  for (const [name, cron] of Object.entries(e.crons)) {
    const file = join(dir, 'schedules', `${name}.md`)
    writeFileSync(file, `---\ncron: "${cron}"\n${e.files?.[name]?.head ?? ''}---\n${bodyOf(name)}`)
    // Made a while ago (macOS moves the birth time back with it), so yesterday's slots count too.
    const ago = new Date(now - 40 * 3600_000)
    utimesSync(file, ago, ago)
  }
  for (const [name, o] of Object.entries(e.once ?? {})) {
    const file = join(dir, 'schedules', `${name}.md`)
    const ranLine = o.ran ? `ran: "${o.ran}"\n` : ''
    writeFileSync(file, `---\nat: "${o.at}"\n${ranLine}---\n${o.body}`)
  }

  const iso = (t: number) => new Date(t).toISOString()
  const header = (name: string, due: number) => `[scheduled-tick ${tickStamp(new Date(due))}] Time to run the "${name}" schedule — its full instructions follow (also saved in schedules/${name}.md). Execute them now.\n\n${bodyOf(name).trim()}`
  const typed = (name: string, due: number) => ({ type: 'user', origin: { kind: 'human' }, promptSource: 'typed', message: { role: 'user', content: `\n\n<pasted_content id="1c97">\n${header(name, due)}\n</pasted_content>` }, timestamp: iso(due + 2000) })
  const says = (t: number, stop = 'end_turn') => ({ type: 'assistant', message: { role: 'assistant', model: 'claude-opus-5', stop_reason: stop, content: [{ type: 'text', text: 'Done.' }] }, timestamp: iso(t) })
  const loggedOut = (t: number) => ({ type: 'assistant', error: 'authentication_failed', isApiErrorMessage: true, message: { role: 'assistant', model: '<synthetic>', stop_reason: 'stop_sequence', content: [{ type: 'text', text: 'Login expired · Please run /login' }] }, timestamp: iso(t) })

  const records: object[] = []
  // Yesterday every one ran; today as `e.today` says, and what is in none of its lists never came.
  for (const [name, cron] of Object.entries(e.crons)) {
    const y = lastSlot(cron, now) - DAY
    records.push(typed(name, y), says(y + 60_000, 'tool_use'), says(y + 2000 + 98_000))
  }
  for (const name of e.today.ran ?? []) {
    const t = lastSlot(e.crons[name]!, now)
    records.push(typed(name, t), says(t + 40_000, 'tool_use'), says(t + 2000 + 134_000))
  }
  for (const name of e.today.noReply ?? []) records.push(typed(name, lastSlot(e.crons[name]!, now)))
  for (const name of e.today.error ?? []) {
    const t = lastSlot(e.crons[name]!, now)
    records.push(typed(name, t), loggedOut(t + 3000))
  }
  records.sort((a, b) => String((a as { timestamp: string }).timestamp).localeCompare((b as { timestamp: string }).timestamp))

  const projects = join(root, '.claude', 'projects', escapeCwd(dir))
  mkdirSync(projects, { recursive: true })
  writeFileSync(join(projects, 'example.jsonl'), records.map(r => JSON.stringify(r) + '\n').join(''))
}

function localIso(ms: number): string {
  const d = new Date(ms)
  const p = (n: number) => String(n).padStart(2, '0')
  return `${d.getFullYear()}-${p(d.getMonth() + 1)}-${p(d.getDate())}T${p(d.getHours())}:${p(d.getMinutes())}`
}

function exampleMachine(root: string, host: string, now: number): void {
  const botsDir = join(root, '.seeyourai', 'bots')
  mkdirSync(botsDir, { recursive: true })
  const inTwoDays = new Date(now + 2 * DAY)
  inTwoDays.setHours(8, 0, 0, 0)
  const yesterday = new Date(now - DAY)
  yesterday.setHours(9, 30, 0, 0)
  const twoWeeksAgo = new Date(now - 14 * DAY)
  const twoDaysAgo = new Date(now - 2 * DAY)
  const helperCrons: Record<string, string> = {
    'morning-brief': daily(now, 4, 0),
    'inbox-digest': daily(now, 2, 30),
    'tidy-notes': daily(now, 1, 15),
    'nightly-backup': daily(now, 7, 0),
    'photo-sort': daily(now, 9, 15),
    'holiday-lights': daily(now, 6, 0),
    'feed-check': daily(now, 6, 10),
    'pr-watch': daily(now, 8, 20),
  }
  writeBot(root, botsDir, now, {
    name: 'helperbot',
    crons: helperCrons,
    once: {
      'dentist-reminder': { at: localIso(inTwoDays.getTime()), body: 'Remind Alex about the dentist appointment.\n' },
      'renew-passport': { at: localIso(yesterday.getTime()), ran: new Date(yesterday.getTime() + 1500).toISOString(), body: 'Check if the passport renewal form was mailed.\n' },
    },
    files: {
      'tidy-notes': { head: 'ack: required\n', body: TIDY_PROMPT },
      'photo-sort': { head: 'enabled: false\n', body: 'Sort the photos from the camera folder into one folder per month.\n' },
      'holiday-lights': { head: `starts: "${localIso(twoWeeksAgo.getTime()).slice(0, 10)}"\nends: "${localIso(twoDaysAgo.getTime()).slice(0, 10)}"\n`, body: 'Check the outdoor lights timer.\n' },
      'pr-watch': { head: 'when: gh pr list --search "review-requested:@me" --json number | grep -q number\nwhen_timeout: 30\n', body: 'Review pull requests assigned to you and tell Alex which ones need a look.\n' },
    },
    today: { ran: ['morning-brief'], noReply: ['inbox-digest'], error: ['tidy-notes'] },
  })
  const due = (name: string) => lastSlot(helperCrons[name]!, now)
  const id = (name: string, n: number) => `${due(name).toString(36)}-${n.toString(16).padStart(8, '0')}`
  writeChecks(join(root, '.seeyourai'), 'helperbot', [
    { id: id('feed-check', 1), schedule: 'feed-check', due: due('feed-check'), startedAt: due('feed-check'), finishedAt: due('feed-check') + 400, state: 'error', error: 'cannot start: ./scripts/new-mail.sh' },
    { id: id('pr-watch', 2), schedule: 'pr-watch', due: due('pr-watch'), startedAt: due('pr-watch'), finishedAt: due('pr-watch') + 200, state: 'nothing' },
  ])
  writeBot(root, botsDir, now, {
    name: 'alpha',
    crons: { 'plant-check': daily(now, 5, 0), 'bin-day': daily(now, 3, 30) },
    today: { ran: ['plant-check'] },
  })

  const { sh } = standIns(root)
  sh('tmux', 'exit 1')
  sh('ps', 'exit 0')
  hostStandIns(sh, host)
}

export async function serve(ctx: StageCtx): Promise<void> {
  exampleMachine(ctx.root, ctx.host, ctx.now)
  await startExample({ ctx, hasSession: () => true })
}
