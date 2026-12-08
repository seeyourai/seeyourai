// The web channel's `ask` tool: a decision card INSIDE the conversation. The bot asks one question
// with up to three lettered choices; the card is one more line of the thread (an "out" line with a
// `decision` field), drawn in the chat like a message. The rules are src/lib/channels/chat-decision.ts;
// this is their I/O. A tap comes back as the person's own message, written by the daemon
// (commands/chat.ts answerCard), replying to the card.
//
// Takes its writer and its clock as parameters, so the tests run it in a temp folder.

import { randomBytes } from 'crypto'
import { checkDecision, decisionText, MAX_CHOICES, SOMETHING_ELSE } from '../../src/lib/channels/chat-decision.ts'

export const ASK_TOOL = {
  name: 'ask',
  description: [
    'Ask the human ONE decision as a card inside the conversation, like a message: the question as its heading, an optional line of context, and up to 3 lettered choices (A, B, C) as buttons. A quiet "Something else" choice is always added, which just lets them type. Use it for any choice you need from them while you talk; it works best on a phone and stays in the history next to what it is about.',
    'Say the reasons in a `reply` first, then ask. Choices say what they do ("Yes, post it", not "OK"); `recommended` (a letter) is drawn as the filled button.',
    `Their tap arrives as their message, replying to the card: [card answer: A. Yes, post it]. They may type instead; that answers it too. Once answered, the card shows the answer and its buttons are off. For bigger things to look at (a dashboard page, numbers, pictures) use \`canvas\`, beside the chat.`,
  ].join('\n'),
  inputSchema: {
    type: 'object',
    properties: {
      thread: { type: 'string', description: 'Thread id to ask in (the `thread` from the inbound message).' },
      question: { type: 'string', description: 'The decision, one line, e.g. "Post this to the newsletter now?"' },
      context: { type: 'string', description: 'Optional: one short line under the question (what it is about, what it costs).' },
      choices: { type: 'array', items: { type: 'string' }, minItems: 1, maxItems: MAX_CHOICES, description: `1-${MAX_CHOICES} short answers, lettered A, B, C in this order. Leave out "${SOMETHING_ELSE}"; it is added.` },
      recommended: { type: 'string', enum: ['A', 'B', 'C'], description: 'Optional: the letter of the choice you recommend.' },
    },
    required: ['thread', 'question', 'choices'],
  },
} as const

export interface AskIO {
  /** Append one line to a thread (the server's keepLine on its thread file). */
  append: (thread: string, rec: object) => Promise<void>
  sanitize: (thread: string) => string
  now?: () => Date
  newId?: () => string
}

type Result = { content: { type: 'text'; text: string }[]; isError?: true }

/** One call of the tool. Never throws: a refusal comes back as the bot's error text. */
export async function runAsk(args: unknown, io: AskIO): Promise<Result> {
  const a = (args && typeof args === 'object' ? args : {}) as Record<string, unknown>
  const checked = checkDecision(a)
  if (!checked.ok) return { content: [{ type: 'text', text: `ask: ${checked.error}` }], isError: true }
  const thread = io.sanitize(String(a.thread ?? 'main'))
  const id = (io.newId ?? (() => randomBytes(4).toString('hex')))()
  const rec = { direction: 'out', text: decisionText(checked.decision), ts: (io.now ?? (() => new Date()))().toISOString(), id, decision: checked.decision }
  try {
    await io.append(thread, rec)
  } catch (e) {
    return { content: [{ type: 'text', text: `ask: could not post the card: ${e instanceof Error ? e.message : String(e)}` }], isError: true }
  }
  return { content: [{ type: 'text', text: `card posted (thread ${thread}, id ${id}). Their answer comes as a message replying to it.` }] }
}
