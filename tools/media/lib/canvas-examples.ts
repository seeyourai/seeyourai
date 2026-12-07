// The canvases the docs and the built-in skill show a bot how to make, as the exact input of its `canvas`
// tool, with invented names and numbers. The pictures (stages/home.ts: canvas-decision, canvas-work, canvas-throughput) are drawn
// from these, and tests/canvas-examples.test.ts checks that the same JSON is what docs/CANVAS.md and the
// skill (.agents/skills/seeyourai/SKILL.md) print, and that the canvas accepts it.

type Obj = Record<string, unknown>
const V = '1.0'

/** What one bot is doing, as read from its board. */
export interface BotWork {
  bot: string
  /** The card In Progress, or none. */
  now?: string
  /** The next cards in its queue, in order (at most 3 are shown). */
  next: string[]
  /** Cards that wait on the person. */
  waiting: string[]
}

export const EXAMPLE_WORK: BotWork[] = [
  { bot: 'helperbot', now: 'Order new soil sensor batteries', next: ['Check the smoke alarms', 'Order a new watering can', 'Renew the library books'], waiting: ['Pick the plumber'] },
  { bot: 'researchbot', now: 'Summarise the energy tariffs', next: ['Compare two heat pump quotes', 'Find the boiler manual'], waiting: ['Choose which tariff to switch to', 'Approve the survey budget'] },
]

/** "What is everyone working on": a Card per bot: the card In Progress, the next three, and what waits on the person. */
export function workInput(bots: readonly BotWork[] = EXAMPLE_WORK): { action: 'show'; title: string; a2ui: Obj[] } {
  const components: Obj[] = [{ id: 'root', component: 'Column', children: bots.map((_, i) => `card${i}`) }]
  bots.forEach((b, i) => {
    const kids = [`now${i}`, `nexth${i}`, `next${i}`, ...(b.waiting.length ? b.waiting.map((_, j) => `wait${i}_${j}`) : [`none${i}`])]
    components.push(
      { id: `card${i}`, component: 'Card', child: `col${i}` },
      { id: `col${i}`, component: 'Column', children: kids },
      b.now
        ? { id: `now${i}`, component: 'Item', title: b.bot, description: b.now, badge: 'In progress', tone: 'ok' }
        : { id: `now${i}`, component: 'Item', title: b.bot, description: 'Nothing in hand', badge: 'Idle', tone: 'dashed' },
      { id: `nexth${i}`, component: 'Text', variant: 'caption', text: 'Next in its queue' },
      { id: `next${i}`, component: 'Text', text: b.next.slice(0, 3).map((t, n) => `${n + 1}. ${t}`).join('\n') || 'Nothing queued' },
    )
    if (b.waiting.length) b.waiting.forEach((t, j) => components.push({ id: `wait${i}_${j}`, component: 'Badge', tone: 'attention', text: `Waiting on you: ${t}` }))
    else components.push({ id: `none${i}`, component: 'Text', variant: 'caption', text: 'Nothing waits on you' })
  })
  return {
    action: 'show',
    title: 'What everyone is working on',
    a2ui: [{ version: V, createSurface: { surfaceId: 'work' } }, { version: V, updateComponents: { surfaceId: 'work', components } }],
  }
}

/** Cards finished on each of the last seven days, oldest first, and how many are still to do. */
export interface Throughput { days: { label: string; done: number }[]; queued: number }

export const EXAMPLE_THROUGHPUT: Throughput = {
  days: [['Mon', 2], ['Tue', 4], ['Wed', 3], ['Thu', 5], ['Fri', 4], ['Sat', 1], ['Sun', 4]].map(([label, done]) => ({ label: label as string, done: done as number })),
  queued: 11,
}

/** "Throughput": cards finished a day, and a rough "at this pace the queue takes N days". */
export function throughputInput(t: Throughput = EXAMPLE_THROUGHPUT): { action: 'show'; title: string; a2ui: Obj[] } {
  const total = t.days.reduce((n, d) => n + d.done, 0)
  const perDay = total / t.days.length
  const left = perDay > 0 ? Math.max(1, Math.round(t.queued / perDay)) : null
  const oneDecimal = (n: number) => String(Math.round(n * 10) / 10)
  const components: Obj[] = [
    { id: 'root', component: 'Column', children: ['tiles', 'bars', 'pace'] },
    { id: 'tiles', component: 'Row', children: ['finished', 'rate', 'queued'] },
    { id: 'finished', component: 'Metric', label: 'Finished', value: String(total), note: 'in 7 days', weight: 1 },
    { id: 'rate', component: 'Metric', label: 'A day', value: oneDecimal(perDay), weight: 1 },
    { id: 'queued', component: 'Metric', label: 'Queued', value: String(t.queued), weight: 1 },
    { id: 'bars', component: 'Bars', unit: 'done', items: t.days.map(d => ({ label: d.label, value: d.done })) },
    { id: 'pace', component: 'Text', text: left === null ? 'Nothing finished this week, so no pace to go by.' : `At this pace the queue takes about ${left} ${left === 1 ? 'day' : 'days'}.` },
  ]
  return {
    action: 'show',
    title: 'Throughput, last 7 days',
    a2ui: [{ version: V, createSurface: { surfaceId: 'pace' } }, { version: V, updateComponents: { surfaceId: 'pace', components } }],
  }
}

/** A decision card: the question as the heading, before and after side by side, what Yes does, a link to the change, one main Button and a quieter one. */
export function decisionInput(): { action: 'show'; title: string; a2ui: Obj[] } {
  const components: Obj[] = [
    { id: 'root', component: 'Column', children: ['q', 'sizes', 'what', 'link', 'choices'] },
    { id: 'q', component: 'Text', variant: 'h2', text: 'Should new releases ship a smaller download?' },
    { id: 'sizes', component: 'Row', children: ['now', 'after'] },
    { id: 'now', component: 'Metric', label: 'Today', value: '61 MB', weight: 1 },
    { id: 'after', component: 'Metric', label: 'With the change', value: '38 MB', delta: '−38%', trend: 'down', deltaTone: 'good', weight: 1 },
    { id: 'what', component: 'Text', text: 'Yes compresses the next release. First start is about 0.2 s slower.' },
    { id: 'link', component: 'Link', text: 'See the change (pull request 42)', url: 'https://example.com/pull/42' },
    { id: 'choices', component: 'Row', children: ['yes', 'no'] },
    { id: 'yes', component: 'Button', variant: 'primary', child: 'yest', action: { event: { name: 'decide', context: { change: 'compress', answer: 'yes' } } } },
    { id: 'yest', component: 'Text', text: 'Yes, ship it smaller' },
    { id: 'no', component: 'Button', child: 'not', action: { event: { name: 'decide', context: { change: 'compress', answer: 'no' } } } },
    { id: 'not', component: 'Text', text: 'Not now' },
  ]
  return {
    action: 'show',
    title: 'One decision',
    a2ui: [{ version: V, createSurface: { surfaceId: 'decide' } }, { version: V, updateComponents: { surfaceId: 'decide', components } }],
  }
}
