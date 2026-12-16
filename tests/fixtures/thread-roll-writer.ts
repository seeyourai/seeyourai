// Child process for tests/thread-roll.test.ts: one writer of a web thread, as the dashboard, the web
// channel or the command line would be, appending through appendThreadLine with rolling on.
//   bun thread-roll-writer.ts <home> <bot> <thread> <writer> <count> <switchAt> <nowBefore> <nowAfter> [crashAt]
// Line n is { direction: 'in', text, ts, id: <writer>-<n>, writer, n }, written at nowBefore while
// n < switchAt and at nowAfter from then on (the clock is injected; nothing waits). With `crashAt`
// (a RollStep), the process ends right there with no cleanup at all, as a crash would. It says
// "ready" once loaded and starts when a line comes on stdin.

import { appendThreadLine } from '../../src/commands/chat.ts'
import type { RollStep } from '../../src/lib/channels/thread-roll.ts'

const [home, bot, thread, writer, count, switchAt, nowBefore, nowAfter, crashAt] = process.argv.slice(2) as [string, string, string, string, string, string, string, string, string | undefined]
// Ready: wait for the word to start (a line on stdin), so two writers begin at the same moment.
process.stdout.write('ready\n')
for await (const _ of Bun.stdin.stream()) break
const noGate = () => null // no check for older thread writers here (thread-writers.test.ts has its own)
const step = crashAt ? (s: RollStep) => { if (s === crashAt) process.exit(9) } : undefined
for (let n = 0; n < Number(count); n++) {
  const ts = n < Number(switchAt) ? nowBefore : nowAfter
  await appendThreadLine(home, bot, thread, { direction: 'in', text: `${writer} line ${n}`, ts, id: `${writer}-${n}`, writer, n }, { enabled: true, gate: noGate, now: () => new Date(ts), step, log: () => {} })
}
process.stdout.write('done\n')
