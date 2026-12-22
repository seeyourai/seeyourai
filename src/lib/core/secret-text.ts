// Does a text on its way to a job or a clone carry a secret? In core, so the brain's change queue asks it too (a declined
// proposal's reason reaches the job). Checked: starting text, answers, messages and mail. Not checked: the contents of files.

import { secretKinds } from './mask-secrets.ts'

/** `token: --allow-local` or `secret = ALLOW_BETA` as an answer's last words: a flag or a setting by its name, or a secret that looks like one. */
const LAST_NAME = /\b(?:[Tt]oken|[Ss]ecret|[Aa][Pp][Ii][ _-]?[Kk]ey)\s*[=:]\s*(--[a-z]{1,12}(?:-[a-z]{1,12})*|[A-Z]{1,12}(?:_[A-Z]{1,12})+)[\s.,;:!?)\]'"`]*$/

/** Taken out before a text is typed (workers/instance.ts typedMessage), so they cannot split a secret in two here. */
const INVISIBLE = /[\x00-\x08\x0b\x0c\x0e-\x1f\x7f-\x9f\u200b-\u200f\u2028-\u202e\u2060-\u206f\ufeff]/g

/**
 * Does this text, on its way to a job or a clone, carry a secret? A name is let through only when the QUESTION it answers has that
 * exact word (the job knows it already) and nothing follows it. With no question at hand there is no exception.
 */
export function answerHoldsSecret(text: string, question?: string): boolean {
  const answer = text.replace(INVISIBLE, '')
  const last = question === undefined ? null : LAST_NAME.exec(answer)
  const known = last && question!.split(/[^\w-]+/).includes(last[1]!)
  return secretKinds(known ? `${answer.slice(0, answer.lastIndexOf(last[1]!))}x` : answer).length > 0
}

/** What the sender of such a text is told, on every way in. */
export const SECRET_NOT_SENT = 'This looks like it holds a secret (a password, key or token), so it was not sent. Send it without the value: name the setting or file the secret is kept in, or ask the owner.'

/** Thrown by what delivers text to a job or clone, so a caller that did not look first cannot take it for sent. */
export class SecretTextError extends Error {
  readonly status = 422
  constructor() { super(SECRET_NOT_SENT) }
}
