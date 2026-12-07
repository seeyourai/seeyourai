// The made-up conversation of stages/chat-history.ts, apart from the stage so the scene (which runs
// in a browser program with no server code) can read the same lines.

export const BOT = 'helperbot'
const MIN = 60_000
/** Alex's line, and the bot's answer. Cycled, with a number on the end so no two lines are the same. */
const TALK: [string, string][] = [
  ['Can you find the ferry times for Saturday?', 'The first boat leaves at 08:15 and the last one back is at 19:40.'],
  ['What should I plant in the raised bed this week?', 'Lettuce and spinach do well now. Peas can go in along the fence.'],
  ['Add oat milk and lemons to the shopping list.', 'Done. The list has 9 things on it now.'],
  ['Is it going to rain tomorrow?', 'Light rain after 15:00, about 2 mm. Mornings are dry.'],
  ['Remind me to call the plumber on Thursday.', 'I will remind you on Thursday at 09:00.'],
  ['How long should the bread bake?', '35 minutes at 220 degrees, then 10 more with the lid off.'],
  ['Can you summarise the notes from the meeting?', 'Three decisions: move the launch a week, keep the budget, add a second tester.'],
  ['Thanks, that helps.', 'Glad to. Anything else for today?'],
]
const DAYS = 5

export function lines(now: number): string[] {
  const out: string[] = []
  const midnight = Math.floor(now / 86_400_000) * 86_400_000
  let n = 0
  for (let k = DAYS - 1; k >= 0; k--) {
    const start = midnight - k * 86_400_000 + (k === 0 ? 7 : 8) * 60 * MIN
    const count = k === 0 ? 20 : 32
    for (let i = 0; i < count; i++) {
      const [ask, answer] = TALK[Math.floor(n / 2) % TALK.length]!
      const text = `${n % 2 === 0 ? ask : answer} (${Math.floor(n / 2) + 1})`
      out.push(JSON.stringify({ id: `m${String(n + 1).padStart(4, '0')}`, direction: n % 2 === 0 ? 'in' : 'out', text, ts: new Date(start + i * 22 * MIN).toISOString() }))
      n++
    }
  }
  return out
}
