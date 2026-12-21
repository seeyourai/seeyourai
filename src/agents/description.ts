// Pure, browser-safe validation for an agent's one-line description (BOT_DESCRIPTION).

export const DESCRIPTION_KEY = 'BOT_DESCRIPTION'
export const DESCRIPTION_MAX = 200

export type DescriptionCheck = { ok: true; description: string | null } | { ok: false; error: string }

/** Validate and normalize a one-line agent description (collapses whitespace, strips control chars). */
export function checkDescription(raw: unknown): DescriptionCheck {
  if (raw === null || raw === undefined) return { ok: true, description: null }
  if (typeof raw !== 'string') return { ok: false, error: 'a description is text' }
  const description = raw.replace(/[\u0000-\u001f\u007f\u2028\u2029]+/g, ' ').replace(/\s+/g, ' ').trim()
  if (!description) return { ok: true, description: null }
  if ([...description].length > DESCRIPTION_MAX) {
    return { ok: false, error: `a description is at most ${DESCRIPTION_MAX} characters` }
  }
  return { ok: true, description }
}

/** Read a validated description from a parsed .env record, or '' when absent/invalid. */
export function descriptionOf(env: Readonly<Record<string, string | undefined>>): string {
  const r = checkDescription(env[DESCRIPTION_KEY] ?? null)
  return r.ok && r.description ? r.description : ''
}
