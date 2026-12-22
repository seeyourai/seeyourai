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

/** How long a name made for a clone may be. */
export const CLONE_NAME_MAX = 40

/** An opening sentence that says who the reader is, not what to do. */
const ROLE = /^(?:you are|you['’]re|you['’]ve been|act as|acting as|your role)\b/i
/** Where a role sentence goes on to the task: "…: fix the login", "…, started to fix the login". At least two words. */
const ROLE_THEN_TASK = /(?::\s+|\b(?:started|asked|sent|here|hired) to\s+)(\S+\s.+)$/i
/** Words before the task that name nothing: a label, a please. */
const TASK_LEAD = /^(?:(?:your )?(?:task|goal|job|brief|context)(?: is(?: to)?)?\s*:\s*|your (?:task|goal|job) is(?: to)?\s+|please\s+)+/i
/** A heading on its own line. */
const HEADING_ONLY = /^(?:(?:your )?(?:task|goal|job|brief|context|role|background|why))?$/i

/** A sentence that says outright what the clone is for: "Goal: …", "Question (their words): …". */
const STATED = /^(?:your )?(?:goal|task|question)(?: is)?(?:\s*\([^)]*\))?\s*:\s*["“'‘]?(\S+\s.+)$/i

const usable = (s: string): boolean => (s.match(/[\p{L}\p{N}]/gu)?.length ?? 0) >= 2

function cutName(s: string): string {
  const clean = s.replace(/[\s.,;:!?\-–—]+$/, '')
  if (clean.length <= CLONE_NAME_MAX) return clean
  const cut = clean.slice(0, CLONE_NAME_MAX)
  const sp = cut.lastIndexOf(' ')
  const head = (sp > CLONE_NAME_MAX / 3 ? cut.slice(0, sp) : clean.slice(0, CLONE_NAME_MAX - 1)).replace(/[\s.,;:\-–—]+$/, '')
  return `${head}…`
}

/** The first words of a brief that say what to do, or '' when it has none. */
function taskWords(brief: string): string {
  // A line that starts in lower case carries on the line before it (a hard-wrapped brief).
  const sentences = brief.replace(/\r?\n[ \t]*(?=\p{Ll})/gu, ' ').split(/\n+|(?<=[.!?]["”]?)(?<!\b(?:e\.g|i\.e|vs)\.)\s+/u)
  const stated = sentences.map(x => STATED.exec(x.trim())?.[1]).find(Boolean)
  for (const sentence of stated ? [stated.charAt(0).toUpperCase() + stated.slice(1), ...sentences] : sentences) {
    let s = sentence.replace(/^[\s#>*_`"'“”‘’\-–—•]+|[*_`"'“”‘’]+$|\*\*|`/g, '').replace(/\s+/g, ' ').trim()
    const whole = s
    s = s.replace(TASK_LEAD, '')
    if (ROLE.test(s)) s = (ROLE_THEN_TASK.exec(s)?.[1] ?? '').replace(TASK_LEAD, '')
    s = s.replace(/[.!?:]+$/, '')
    if (usable(s) && !HEADING_ONLY.test(s)) return whole.startsWith(s) ? s : s.charAt(0).toUpperCase() + s.slice(1)
  }
  return ''
}

/**
 * The name of a clone started without a title: the first task words of its brief, else "Clone of <agent>"
 * and the local time. Never empty, never one letter.
 */
export function nameClone(c: { agent: string; brief: string; now: number }): string {
  const words = taskWords(c.brief)
  if (words) return cutName(words)
  const d = new Date(c.now)
  const two = (n: number) => String(n).padStart(2, '0')
  return `Clone of ${c.agent}, ${two(d.getMonth() + 1)}-${two(d.getDate())} ${two(d.getHours())}:${two(d.getMinutes())}`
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
