// A decision card IN the conversation: a bot asks one question with up to three lettered choices,
// and the card sits in the chat thread like a message, so it stays next to what it is about, shows
// in history, and works on a phone without a side pane. Pure, with no I/O: the bot's `ask` tool
// (channels/web/ask.ts), the daemon's answer route (commands/chat.ts answerCard) and the page
// (ui/components/DecisionCard.tsx) all use these rules.
//
// ON DISK. A card is an "out" line of the thread with one more field, `decision`:
//   { direction: "out", text: <the card as plain text>, ts, id, decision: { question, context?, choices, recommended? } }
// `text` is the card written out ("Question?\nA. one\nB. two"), so anything that only reads text (an older
// page, a notification, the spoken reply) still says it.
// A tap on a choice is an "in" line, the person's answer, written by the daemon:
//   { direction: "in", text: "[card answer: A. one]", ts, id, replyTo: <card id>, choice: 0 }
// `replyTo` makes the bot's channel tell it which card it answers (the quote line every reply gets).
//
// ANSWERED. A card is answered once the person has said anything after it in the thread: a tap on
// one of its choices, or a message they typed (a "Something else"). Then its buttons are off for good;
// the daemon refuses a second answer.

/** At most this many choices, lettered A, B, C. (One decision per card: Sam's rule for cards.) */
export const MAX_CHOICES = 3
export const LETTERS = ['A', 'B', 'C'] as const
export const MAX_QUESTION = 200
export const MAX_CONTEXT = 240
export const MAX_CHOICE = 60
/** What the composer says while an unanswered card is the newest message. */
export const ANSWER_HINT = 'Answer, or say anything else'
/** The quiet extra choice on every card: it only puts the cursor in the composer. */
export const SOMETHING_ELSE = 'Something else'

export interface Decision {
  question: string
  context?: string
  choices: string[]
  /** The index of the choice the bot recommends: drawn as the filled button. */
  recommended?: number
}

const CONTROL = /[\u0000-\u001f\u007f-\u009f\u2028\u2029]/g
const oneLine = (s: string) => s.replace(CONTROL, ' ').replace(/\s+/g, ' ').trim()

export type DecisionCheck = { ok: true; decision: Decision } | { ok: false; error: string }

/** The `ask` tool's arguments, checked: a card, or the first thing wrong, said so a bot can fix it. */
export function checkDecision(input: { question?: unknown; context?: unknown; choices?: unknown; recommended?: unknown }): DecisionCheck {
  if (typeof input.question !== 'string' || !oneLine(input.question)) return { ok: false, error: 'question is required: one line, the decision you need' }
  const question = oneLine(input.question)
  if (question.length > MAX_QUESTION) return { ok: false, error: `question is ${question.length} characters; the most is ${MAX_QUESTION}. Put the reasons in a reply before the card` }
  let context: string | undefined
  if (input.context !== undefined && input.context !== null && input.context !== '') {
    if (typeof input.context !== 'string') return { ok: false, error: 'context must be one short line of text' }
    context = oneLine(input.context) || undefined
    if (context && context.length > MAX_CONTEXT) return { ok: false, error: `context is ${context.length} characters; the most is ${MAX_CONTEXT}: one line` }
  }
  if (!Array.isArray(input.choices) || !input.choices.length) return { ok: false, error: `choices must be a list of 1-${MAX_CHOICES} short answers, like ["Yes, post it", "Make changes first"]` }
  if (input.choices.length > MAX_CHOICES) return { ok: false, error: `${input.choices.length} choices; the most is ${MAX_CHOICES}. One decision per card ("Something else" is added for you)` }
  const choices: string[] = []
  for (const [i, c] of input.choices.entries()) {
    const s = typeof c === 'string' ? oneLine(c) : ''
    if (!s) return { ok: false, error: `choice ${LETTERS[i]} must be a short non-empty string` }
    if (s.length > MAX_CHOICE) return { ok: false, error: `choice ${LETTERS[i]} is ${s.length} characters; the most is ${MAX_CHOICE}. Say what it does: "Yes, post it", not a sentence` }
    if (s.toLowerCase() === SOMETHING_ELSE.toLowerCase()) return { ok: false, error: `"${SOMETHING_ELSE}" is added to every card for you; leave it out` }
    if (choices.some(x => x.toLowerCase() === s.toLowerCase())) return { ok: false, error: `choice ${LETTERS[i]} is the same as an earlier one` }
    choices.push(s)
  }
  let recommended: number | undefined
  if (input.recommended !== undefined && input.recommended !== null && input.recommended !== '') {
    const at = typeof input.recommended === 'string' ? LETTERS.indexOf(input.recommended.trim().toUpperCase() as never) : -1
    if (at < 0 || at >= choices.length) return { ok: false, error: `recommended must be the letter of one of the choices (${LETTERS.slice(0, choices.length).join(', ')})` }
    recommended = at
  }
  return { ok: true, decision: { question, ...(context ? { context } : {}), choices, ...(recommended !== undefined ? { recommended } : {}) } }
}

/** A card read off a line (disk or wire), or null when it is not a well-formed one. */
export function parseDecision(v: unknown): Decision | null {
  if (!v || typeof v !== 'object' || Array.isArray(v)) return null
  const d = v as Record<string, unknown>
  const r = checkDecision({
    question: d.question, context: d.context, choices: d.choices,
    recommended: typeof d.recommended === 'number' ? LETTERS[d.recommended] ?? 'bad' : undefined,
  })
  return r.ok ? r.decision : null
}

/** "A. Yes, post it" */
export const choiceLabel = (d: Decision, i: number): string => `${LETTERS[i]}. ${d.choices[i]}`

/** The card as plain text: the line's `text`, for whatever reads text only. */
export function decisionText(d: Decision): string {
  return [d.question, ...(d.context ? [d.context] : []), ...d.choices.map((_, i) => choiceLabel(d, i))].join('\n')
}

/** What the bot is told when the person taps a choice: one fixed shape, on one line. */
export const answerText = (d: Decision, i: number): string => `[card answer: ${choiceLabel(d, i)}]`

/** The fields of a thread line these rules read. */
export interface CardLine {
  id: string
  direction: 'in' | 'out'
  text: string
  decision?: unknown
  replyTo?: string
  choice?: unknown
}

/** The person's tap answer to `cardId`, when `l` is one. */
export function tappedChoice(l: CardLine, cardId: string): number | null {
  return l.direction === 'in' && l.replyTo === cardId && typeof l.choice === 'number' && Number.isInteger(l.choice) && l.choice >= 0 && l.choice < MAX_CHOICES ? l.choice : null
}

export type CardState =
  | { answered: false }
  /** `choice`: the tapped one; absent when they typed instead (`text`, their words). `by`: the answering line's id. */
  | { answered: true; by: string; choice?: number; text?: string }

/** Has the card with id `cardId` in `lines` been answered, and how. Lines are in thread order. */
export function cardState(lines: readonly CardLine[], cardId: string): CardState {
  const at = lines.findIndex(l => l.id === cardId)
  if (at < 0) return { answered: false }
  for (let i = at + 1; i < lines.length; i++) {
    const l = lines[i]!
    if (l.direction !== 'in') continue
    const c = tappedChoice(l, cardId)
    return c !== null ? { answered: true, by: l.id, choice: c } : { answered: true, by: l.id, text: l.text }
  }
  return { answered: false }
}

/** The id of the newest line when it is an unanswered card (the composer's hint is up), else null. */
export function openCard(lines: readonly CardLine[]): string | null {
  const last = lines[lines.length - 1]
  return last && last.direction === 'out' && parseDecision(last.decision) ? last.id : null
}

/** The words of a tap answer's own line ("A. Yes, post it"), for when its card is not in view; null when `text` is not one. */
export function answerWords(text: string): string | null {
  const m = /^\[card answer: ([A-C]\. [^\n\]]+)\]$/.exec(text)
  return m ? m[1]! : null
}
