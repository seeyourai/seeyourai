// Phone calls in the web channel (the daemon's /ws/call, src/lib/call): a call is a web thread
// whose lines carry mode "call". The bot sees mode="call" on the message, answers in short
// spoken sentences, and hangs up with reply { end_call: true }.

/** What the bot is told about calls (tool replies). */
export const CALL_INSTRUCTIONS =
  'PHONE CALLS. A message with mode="call" was SPOKEN on a phone call and your reply is read out loud. ' +
  'Answer like a person on the phone: one to three short sentences, no markdown, lists, links, code or emoji. ' +
  'For anything slow, first reply with a quick spoken line ("Let me check.") and then the answer. ' +
  'A line like `📞 (phone call: …)` means the phone is ringing: pick up by replying with a short hello. ' +
  'To hang up, reply with your goodbye and `end_call: true`. `📞 (the caller hung up …)` needs no reply.'

/** The same for a bot whose last text is its reply (no tool, so it cannot hang up). */
export const CALL_INSTRUCTIONS_TEXT =
  'A message with mode="call" was spoken on a phone call and your answer is read out loud: one to three short sentences, no markdown, lists, links or code.'

/** The envelope attributes a thread line adds: mode="call" for a line said on a call. */
export function callMeta(rec: { mode?: unknown } | null | undefined): { mode?: 'call' } {
  return rec?.mode === 'call' ? { mode: 'call' } : {}
}

/** The fields reply { end_call } adds to the "out" line; an error for a bad value. */
export function endCallField(v: unknown): { end_call?: true } | { error: string } {
  if (v === undefined || v === false) return {}
  if (v === true) return { end_call: true }
  return { error: 'reply: `end_call` must be true or false' }
}
