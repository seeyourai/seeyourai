// Asking the person at the terminal. Every question the CLI asks goes through here.
// Ctrl-C and Ctrl-D both mean they left; what that does is up to the command asking.

import { createInterface } from 'node:readline/promises'

export { askHidden, askEndedWithReturn } from '../lib/core/ask-hidden.ts'

/** Is someone at a terminal to answer? */
export const atTerminal = (): boolean => !!process.stdin.isTTY && !!process.stdout.isTTY

export interface Prompt {
  /** Their answer. Rejects when they leave. */
  ask: (question: string) => Promise<string>
  /** Gives the terminal back. Safe to call more than once. */
  close: () => void
}

/**
 * One reader for several questions, kept until close(). `onLeave` runs when they leave
 * while it is open, between questions too.
 */
export function openPrompt(onLeave?: () => void): Prompt {
  const rl = createInterface({ input: process.stdin, output: process.stdout })
  let open = true
  rl.on('close', () => {
    if (!open) return
    open = false
    onLeave?.()
  })
  return {
    ask: question => rl.question(question),
    close: () => {
      if (!open) return
      open = false
      rl.close()
    },
  }
}

/** One question; the terminal is given back after it, so another program can have it. Rejects when they leave. */
export async function askOnce(question: string): Promise<string> {
  const p = openPrompt()
  try {
    return await p.ask(question)
  } finally {
    p.close()
  }
}
