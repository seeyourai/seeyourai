// `seeyourai bot attach <bot>` / `peek <bot>`: see a live agent's tmux pane, or a snapshot of it.
// This is how you unstick a bot on a prompt, so it fails with a clear message. Killing the pane
// destroys the agent's context, so attach says how to detach.

import type { BotContext } from '../lib/bot/config.ts'
import { hasSession, capturePane, attach, switchClient, sendKeysLiteral, sendEnter } from '../lib/system/tmux.ts'
import { analyzePrompt, type PromptInfo } from '../lib/bot/prompt-detect.ts'
import { sleep } from '../lib/system/proc.ts'


// Thrown when the bot has no live session, so the CLI can print a clean message.
export class NotRunningError extends Error {}
// Thrown when we won't send keys — no prompt on screen, or an invalid choice.
export class NoPromptError extends Error {}

function notRunning(ctx: BotContext, withStartHint: boolean): NotRunningError {
  const base = `${ctx.botName} isn't running — no tmux session '${ctx.tmuxSession}'.`
  return new NotRunningError(withStartHint ? `${base}\nStart it:  seeyourai agent run ${ctx.botName}` : base)
}

// Attach to the bot's live session. Attach-only: if it isn't running, fail with a
// clear message rather than starting it (that's what `run` is for).
export async function attachBot(ctx: BotContext): Promise<number> {
  if (!(await hasSession(ctx.tmuxSession))) throw notRunning(ctx, true)
  // Spell out the safe path — the detach hint, and the loud "don't kill it".
  process.stderr.write(
    `Attaching to ${ctx.botName}.  Detach with:  Ctrl-b  then  d   (leaves the agent running)\n` +
      `Do NOT press Ctrl-c or close the pane — that kills the live agent and loses its context.\n`,
  )
  // If we're already inside tmux, switch the client instead of nesting.
  return process.env.TMUX ? switchClient(ctx.tmuxSession) : attach(ctx.tmuxSession)
}

// Capture + analyze the pane for a blocked prompt. Returns the raw pane and the
// analysis so the caller can DISPLAY it before any keys are sent.
export async function inspectPrompt(ctx: BotContext): Promise<{ pane: string; info: PromptInfo }> {
  if (!(await hasSession(ctx.tmuxSession))) throw notRunning(ctx, false)
  const pane = (await capturePane(ctx.tmuxSession)) ?? ''
  return { pane, info: analyzePrompt(pane) }
}

// Send the operator's answer to a blocked prompt. Refuses unless a prompt is on screen; a
// number must match a parsed option; 'enter'/'' answers the highlighted default. The pane is
// captured again to see whether the prompt cleared.
export async function sendPromptChoice(
  ctx: BotContext,
  choice: string,
): Promise<{ prompt: PromptInfo; sentKeys: string; cleared: boolean }> {
  const { info } = await inspectPrompt(ctx)
  if (!info.blocked) {
    throw new NoPromptError(`${ctx.botName} isn't waiting on a prompt right now — refusing to send keys blind.`)
  }
  const c = choice.trim().toLowerCase()
  let sentKeys: string
  if (/^\d+$/.test(c)) {
    if (info.options.length && !info.options.some(o => o.key === c)) {
      throw new NoPromptError(
        `no option "${c}" in this prompt (available: ${info.options.map(o => o.key).join(', ')}).`,
      )
    }
    // In Claude Code select dialogs the digit is the hotkey that confirms.
    await sendKeysLiteral(ctx.tmuxSession, c)
    sentKeys = c
  } else if (c === 'enter' || c === 'default' || c === '') {
    await sendEnter(ctx.tmuxSession)
    sentKeys = 'Enter'
  } else {
    throw new NoPromptError(`unrecognized choice "${choice}" — use an option number, or "enter" for the default.`)
  }

  // Confirm it took (don't assert "answered" without evidence).
  await sleep(1300)
  const after = (await capturePane(ctx.tmuxSession)) ?? ''
  const cleared = !analyzePrompt(after).blocked
  return { prompt: info, sentKeys, cleared }
}
