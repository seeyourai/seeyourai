// A clone's short title: what the person sees in the header, the sidebar and on the card. The long task stays its brief (given to the clone only).

export const TITLE_MAX = 60

/** The first sentence of a task, whitespace collapsed, cut at about 60 characters on a word boundary with "…". '' for an empty task. */
export function deriveTitle(task: string): string {
  const flat = task.replace(/\s+/g, ' ').trim()
  if (!flat) return ''
  const first = /^.*?[.!?](?=\s|$)/.exec(flat)?.[0].replace(/[.!?]+$/, '') ?? flat
  const one = first.trim() || flat
  if (one.length <= TITLE_MAX) return one
  const cut = one.slice(0, TITLE_MAX + 1)
  const sp = cut.lastIndexOf(' ')
  const head = (sp > TITLE_MAX / 3 ? cut.slice(0, sp) : one.slice(0, TITLE_MAX)).replace(/[\s,;:\-–—]+$/, '')
  return `${head}…`
}

/** One "Clone started:" or "Clone started on <host>:" announcement, at the start of a line. */
const CLONE_STARTED_LEAD = /^(?:Clone started(?: on [^:]+)?: )+/

/** The host named by a leading announcement, preferring the last prefix that names one. '' when there is none. */
function leadingHost(text: string): string {
  const lead = text.trim().match(CLONE_STARTED_LEAD)
  if (!lead) return ''
  const parts = lead[0].match(/Clone started(?: on [^:]+)?: /g) ?? []
  for (let i = parts.length - 1; i >= 0; i--) {
    const host = /^Clone started on ([^:]+): $/.exec(parts[i]!)
    if (host) return host[1]!
  }
  return ''
}

/** An explicit title (one line, cut to 80), else the derived one. A title that already carries the started announcement is the words after it. */
export function cloneTitle(c: { title?: string; task: string }): string {
  const t = (c.title ?? '').replace(/\s+/g, ' ').trim().replace(CLONE_STARTED_LEAD, '').trim()
  return t ? (t.length > 80 ? `${t.slice(0, 79).trimEnd()}…` : t) : deriveTitle(c.task)
}

/** The longest title an owner or a clone may give a clone by renaming it. */
export const RENAME_MAX = 80

/** A new title for a clone, checked: trimmed, one line, 1 to 80 characters. The error says what to fix. */
export function checkRename(raw: unknown): { ok: true; title: string } | { ok: false; error: string } {
  if (typeof raw !== 'string') return { ok: false, error: 'send a title (text)' }
  const title = raw.trim()
  if (!title) return { ok: false, error: 'the title is empty' }
  // eslint-disable-next-line no-control-regex
  if (/[\u0000-\u001f\u007f\u2028\u2029]/.test(title)) return { ok: false, error: 'the title must be one line, with no control characters' }
  if ([...title].length > RENAME_MAX) return { ok: false, error: `the title is over ${RENAME_MAX} characters: shorten it` }
  return { ok: true, title }
}

/** True when `text` is the clone's started announcement, including one whose prefix was applied more than once. */
export function isCloneStartedText(text: string): boolean {
  return CLONE_STARTED_LEAD.test(text.trim())
}

/** The words of a started announcement, with every leading prefix removed. */
export function cloneStartedBody(text: string): string {
  return text.trim().replace(CLONE_STARTED_LEAD, '').trim()
}

/**
 * The first line of a clone's chat: short, never the brief.
 * Idempotent: a title that already starts with this line is not prefixed again, and a host already named in it is kept when `on` is omitted.
 */
export function cloneStartedLine(title: string, on?: string): string {
  const raw = title.trim()
  const body = cloneStartedBody(raw)
  const host = (on ?? '').trim() || leadingHost(raw)
  return `Clone started${host ? ` on ${host}` : ''}: ${body}`
}

/** The second line of a clone-on-a-worker's chat: what its sandbox cannot read, so the owner is not surprised. */
export const cloneSandboxLine = (on: string): string => `It runs in a sandbox on ${on}: it cannot read the seeyourai home folders of the computer the agent runs on (logs, data, mail, other agents). If it needs one, start it on that computer with: seeyourai instance start --here`
