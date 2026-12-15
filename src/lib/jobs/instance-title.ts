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

/** An explicit title (one line, cut to 80), else the derived one. */
export function cloneTitle(c: { title?: string; task: string }): string {
  const t = (c.title ?? '').replace(/\s+/g, ' ').trim()
  return t ? (t.length > 80 ? `${t.slice(0, 79).trimEnd()}…` : t) : deriveTitle(c.task)
}

/** The first line of a clone's chat: short, never the brief. */
export const cloneStartedLine = (title: string, on?: string): string => `Clone started${on ? ` on ${on}` : ''}: ${title}`

/** The second line of a clone-on-a-worker's chat: what its sandbox cannot read, so the owner is not surprised. */
export const cloneSandboxLine = (on: string): string => `It runs in a sandbox on ${on}: it cannot read the seeyourai home folders of the computer the agent runs on (logs, data, mail, other agents). If it needs one, start it on that computer with: seeyourai instance start --here`
