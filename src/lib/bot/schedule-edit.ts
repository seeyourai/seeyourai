// Changing a schedule file (`schedules/<name>.md`) from the dashboard: create, change the time or the
// prompt, pause and resume, and remove. Every change is one read-modify-write of the file: the lines
// of the frontmatter this does not own (any key it does not know) and the line endings stay as they
// were, and so does the prompt unless it is the thing being changed. A write goes to a temp file in
// the same folder and is renamed over the old one, so a reader (the tick) sees the old file or the
// new one, never half of one. A file name is made from the title here, never taken from the request:
// no separator, no dot, a length cap. Removing moves the file into `schedules/.trash/`.

import { link, lstat, mkdir, readdir, readFile, rename, stat, unlink, writeFile } from 'node:fs/promises'
import { join } from 'node:path'
import { isPlainName } from './schedule-detail.ts'
import { parseFrontmatterKey } from './schedule-file.ts'

import { MAX_NAME_CHARS, MAX_PROMPT_BYTES_SAVED, MAX_TITLE_CHARS } from './schedule-when.ts'

export const TRASH_DIR = '.trash'

/** A refusal with the HTTP status the route gives it. */
export class ScheduleError extends Error {
  constructor(message: string, readonly status: 400 | 404 | 409 | 413 = 400) {
    super(message)
  }
}

/** The file name (without `.md`) a title makes: lowercase letters and digits joined by single dashes. */
export function slugOf(title: string): string {
  const slug = title
    .normalize('NFKD')
    .replace(/[̀-ͯ]/g, '')
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-+|-+$/g, '')
    .slice(0, MAX_NAME_CHARS)
    .replace(/-+$/, '')
  return slug || 'schedule'
}

// --- the text of a file -----------------------------------------------------------------

interface Split {
  /** The opening `---` line, with its line end; '' when the file has no frontmatter. */
  open: string
  /** The lines between the fences, each with its line end. */
  lines: string[]
  /** The closing `---` line, with its line end. */
  close: string
  /** Everything after, byte for byte. */
  rest: string
}

const eolOf = (text: string) => (text.includes('\r\n') ? '\r\n' : '\n')
const bare = (line: string) => line.replace(/\r?\n$/, '')

function split(text: string): Split {
  const all = text.split(/(?<=\n)/)
  if (all[0] !== undefined && bare(all[0]) === '---') {
    for (let i = 1; i < all.length; i++) {
      if (bare(all[i]!) === '---') return { open: all[0], lines: all.slice(1, i), close: all[i]!, rest: all.slice(i + 1).join('') }
    }
  }
  return { open: '', lines: [], close: '', rest: text }
}

/** `key: value` set in the frontmatter, or the key's line taken out when `value` is null; nothing else changes. */
export function setKey(text: string, key: string, value: string | null): string {
  const eol = eolOf(text)
  const s = split(text)
  if (!s.open) return value === null ? text : `---${eol}${key}: ${value}${eol}---${eol}${text}`
  const at = s.lines.findIndex(l => l.startsWith(`${key}:`))
  const lines = [...s.lines]
  if (at >= 0) {
    if (value === null) lines.splice(at, 1)
    else lines[at] = `${key}: ${value}${/\r?\n$/.exec(lines[at]!)?.[0] ?? ''}`
  } else if (value !== null) {
    if (lines.length && !/\n$/.test(lines.at(-1)!)) lines[lines.length - 1] += eol
    lines.push(`${key}: ${value}${eol}`)
  }
  return s.open + lines.join('') + s.close + s.rest
}

/** The file with a new prompt after the frontmatter; the frontmatter is not touched. */
export function setPrompt(text: string, prompt: string): string {
  const s = split(text)
  const eol = eolOf(text)
  const body = prompt.replace(/\r\n/g, '\n').replace(/\s+$/, '').replace(/\n/g, eol) + eol
  if (!s.open) return body
  return s.open + s.lines.join('') + (/\n$/.test(s.close) ? s.close : s.close + eol) + body
}

/** A new file: one trigger (cron, `at`, or `repeat`), optional bounds and `until:`, the prompt. */
export function newFile(
  when:
    | string
    | { cron: string; starts?: string; ends?: string; count?: number; until?: string }
    | { at: string; until?: string }
    | { repeat: string; starts?: string; ends?: string; count?: number; until?: string },
  prompt: string,
): string {
  const lines: string[] = []
  const bounds = (w: { starts?: string; ends?: string; count?: number; until?: string }) => {
    if (w.starts) lines.push(`starts: "${w.starts}"`)
    if (w.ends) lines.push(`ends: "${w.ends}"`)
    if (w.count !== undefined) lines.push(`count: ${w.count}`)
    if (w.until) lines.push(`until: "${w.until}"`)
  }
  if (typeof when === 'string') {
    lines.push(`cron: "${when}"`)
  } else if ('repeat' in when) {
    lines.push(`repeat: "${when.repeat}"`)
    bounds(when)
  } else if ('cron' in when) {
    lines.push(`cron: "${when.cron}"`)
    bounds(when)
  } else {
    lines.push(`at: "${when.at}"`)
    if (when.until) lines.push(`until: "${when.until}"`)
  }
  return `---\n${lines.join('\n')}\n---\n${prompt.replace(/\r\n/g, '\n').replace(/\s+$/, '')}\n`
}

// --- the folder ---------------------------------------------------------------------------

const locks = new Map<string, Promise<unknown>>()
/** One change to a file at a time (the daemon is one process, so a queue per path is enough). */
function exclusive<T>(path: string, fn: () => Promise<T>): Promise<T> {
  const run = (locks.get(path) ?? Promise.resolve()).then(fn, fn)
  locks.set(path, run.catch(() => {}))
  return run
}

const schedulesOf = (botDir: string) => join(botDir, 'schedules')

/** The prompt must be there and a size the session can take. */
export function promptProblem(prompt: unknown): string | null {
  if (typeof prompt !== 'string' || !prompt.trim()) return 'Write what the agent should do: the prompt is empty.'
  const n = Buffer.byteLength(prompt)
  return n > MAX_PROMPT_BYTES_SAVED ? `The prompt is ${(n / 1000).toFixed(1)} KB; a schedule has to stay under ${MAX_PROMPT_BYTES_SAVED / 1000} KB, or the session may never run it. Link to a file in the agent's folder for the detail.` : null
}

/** Write `text` to `path` through a temp file in the same folder, keeping the file's mode when it has one. */
async function writeAtomic(path: string, text: string, mode?: number): Promise<void> {
  const tmp = `${path}.${process.pid}.${Math.random().toString(36).slice(2, 8)}.tmp`
  await writeFile(tmp, text, { mode: mode ?? 0o644 })
  try {
    await rename(tmp, path)
  } catch (e) {
    await unlink(tmp).catch(() => {})
    throw e
  }
}

/** The path of an existing schedule's file: the name is one the folder lists, and the file is a plain file, not a link. */
async function existing(botDir: string, name: string): Promise<{ path: string; mode: number }> {
  if (!isPlainName(name) || name.startsWith('.')) throw new ScheduleError('That is not a schedule name.')
  const dir = schedulesOf(botDir)
  const listed = (await readdir(dir).catch(() => [] as string[])).includes(`${name}.md`)
  if (!listed) throw new ScheduleError(`There is no schedule called "${name}".`, 404)
  const path = join(dir, `${name}.md`)
  const st = await lstat(path)
  if (st.isSymbolicLink() || !st.isFile()) throw new ScheduleError(`"${name}" is a link or a folder, not a file; change it where it lives.`)
  return { path, mode: st.mode & 0o777 }
}

/** A new schedule. The name comes from the title; an existing one of that name is never overwritten. */
export async function createSchedule(
  botDir: string,
  o: { title: string; cron?: string; at?: string; repeat?: string; starts?: string; ends?: string; count?: number; until?: string; prompt: string },
): Promise<{ name: string }> {
  const title = o.title.trim()
  if (!title) throw new ScheduleError('Give the schedule a title.')
  if (title.length > MAX_TITLE_CHARS) throw new ScheduleError(`The title is over ${MAX_TITLE_CHARS} characters.`)
  const kinds = [o.cron, o.at, o.repeat].filter(v => v !== undefined && v !== '').length
  if (kinds !== 1) {
    throw new ScheduleError(o.cron && o.at && !o.repeat
      ? 'Give either a cron line or a one-time date, not both.'
      : kinds === 0
        ? 'A schedule needs a time.'
        : 'Give one time: a cron line, a one-time date, or a repeat rule.')
  }
  const bad = promptProblem(o.prompt)
  if (bad) throw new ScheduleError(bad, Buffer.byteLength(o.prompt ?? '') > MAX_PROMPT_BYTES_SAVED ? 413 : 400)
  const name = slugOf(title)
  const dir = schedulesOf(botDir)
  await mkdir(dir, { recursive: true })
  const path = join(dir, `${name}.md`)
  const tmp = `${path}.${process.pid}.${Math.random().toString(36).slice(2, 8)}.tmp`
  const bounds = {
    ...(o.starts ? { starts: o.starts } : {}),
    ...(o.ends ? { ends: o.ends } : {}),
    ...(o.count !== undefined ? { count: o.count } : {}),
    ...(o.until ? { until: o.until } : {}),
  }
  const when = o.repeat ? { repeat: o.repeat, ...bounds } : o.cron ? { cron: o.cron, ...bounds } : { at: o.at!, ...(o.until ? { until: o.until } : {}) }
  await writeFile(tmp, newFile(when, o.prompt), { mode: 0o644 })
  try {
    // A hard link fails if the name is taken, which a rename would not: nothing is overwritten.
    await link(tmp, path)
  } catch (e) {
    if ((e as NodeJS.ErrnoException).code === 'EEXIST') throw new ScheduleError(`There is already a schedule called "${name}". Pick another title.`, 409)
    throw e
  } finally {
    await unlink(tmp).catch(() => {})
  }
  return { name }
}

/** The time, bounds, window, and/or the prompt of an existing schedule; whatever is not given stays. */
export async function updateSchedule(
  botDir: string,
  name: string,
  o: {
    cron?: string
    at?: string
    repeat?: string
    starts?: string | null
    ends?: string | null
    count?: number | null
    until?: string | null
    prompt?: string
  },
): Promise<void> {
  const triggers = [o.cron, o.at, o.repeat].filter(v => v !== undefined).length
  if (triggers > 1) throw new ScheduleError('Give one time: a cron line, a one-time date, or a repeat rule.')
  if (o.prompt !== undefined) {
    const bad = promptProblem(o.prompt)
    if (bad) throw new ScheduleError(bad, Buffer.byteLength(o.prompt) > MAX_PROMPT_BYTES_SAVED ? 413 : 400)
  }
  const { path, mode } = await existing(botDir, name)
  await exclusive(path, async () => {
    let text = await readFile(path, 'utf8')
    const before = text
    if (o.cron !== undefined) {
      text = setKey(text, 'cron', `"${o.cron}"`)
      text = setKey(text, 'at', null)
      text = setKey(text, 'repeat', null)
      text = setKey(text, 'ran', null)
      text = setKey(text, 'missed', null)
    } else if (o.at !== undefined) {
      text = setKey(text, 'at', `"${o.at}"`)
      text = setKey(text, 'cron', null)
      text = setKey(text, 'repeat', null)
      text = setKey(text, 'ran', null)
      text = setKey(text, 'missed', null)
      text = setKey(text, 'starts', null)
      text = setKey(text, 'ends', null)
      text = setKey(text, 'count', null)
      text = setKey(text, 'runs', null)
    } else if (o.repeat !== undefined) {
      text = setKey(text, 'repeat', `"${o.repeat}"`)
      text = setKey(text, 'cron', null)
      text = setKey(text, 'at', null)
      text = setKey(text, 'ran', null)
      text = setKey(text, 'missed', null)
    }
    if (o.at === undefined) {
      if (o.starts !== undefined) text = setKey(text, 'starts', o.starts ? `"${o.starts}"` : null)
      if (o.ends !== undefined) text = setKey(text, 'ends', o.ends ? `"${o.ends}"` : null)
      if (o.count !== undefined) {
        text = setKey(text, 'count', o.count !== null ? String(o.count) : null)
        if (o.count === null) text = setKey(text, 'runs', null)
      }
    }
    if (o.until !== undefined) text = setKey(text, 'until', o.until ? `"${o.until}"` : null)
    // A different trigger has not started yet: forget the old start and its wrap-up. An edit of the end,
    // the dates or the count keeps both: the window that fired still closes once, at its (new) end, and a
    // wrap-up already said is not said again (a later end is later than the stamp, so it closes then).
    const changed = (key: 'cron' | 'at' | 'repeat', next: string | undefined) => next !== undefined && next !== parseFrontmatterKey(before, key)
    if (changed('cron', o.cron) || changed('at', o.at) || changed('repeat', o.repeat)) {
      text = setKey(text, 'window_start', null)
      text = setKey(text, 'window_ended', null)
    }
    if (o.prompt !== undefined) text = setPrompt(text, o.prompt)
    await writeAtomic(path, text, mode)
  })
}

/** Stamp `ran:` or `missed:` on a one-time schedule so it never fires or alerts again. */
export async function markOneTime(botDir: string, name: string, key: 'ran' | 'missed', iso: string): Promise<void> {
  const { path, mode } = await existing(botDir, name)
  await exclusive(path, async () => {
    const text = await readFile(path, 'utf8')
    await writeAtomic(path, setKey(text, key, `"${iso}"`), mode)
  })
}

/** Stamp `window_ended:` so the wrap-up is said once for this window. */
export async function markWindowEnded(botDir: string, name: string, iso: string): Promise<void> {
  const { path, mode } = await existing(botDir, name)
  await exclusive(path, async () => {
    const text = await readFile(path, 'utf8')
    await writeAtomic(path, setKey(text, 'window_ended', `"${iso}"`), mode)
  })
}

/** Stamp `window_start:` when a start was delivered, so only that window is closed. */
export async function markWindowStart(botDir: string, name: string, iso: string): Promise<void> {
  const { path, mode } = await existing(botDir, name)
  await exclusive(path, async () => {
    const text = await readFile(path, 'utf8')
    await writeAtomic(path, setKey(text, 'window_start', `"${iso}"`), mode)
  })
}

/** Stamp `runs:` on a repeating schedule with a `count:` limit so it stops after N runs. */
export async function markCronRun(botDir: string, name: string, runs: number): Promise<void> {
  const { path, mode } = await existing(botDir, name)
  await exclusive(path, async () => {
    const text = await readFile(path, 'utf8')
    await writeAtomic(path, setKey(text, 'runs', String(runs)), mode)
  })
}

/** Pause (`enabled: false`) or resume (the line taken out: absent means on). */
export async function setPaused(botDir: string, name: string, paused: boolean): Promise<void> {
  const { path, mode } = await existing(botDir, name)
  await exclusive(path, async () => {
    await writeAtomic(path, setKey(await readFile(path, 'utf8'), 'enabled', paused ? 'false' : null), mode)
  })
}

/** The file's whole text as the person wrote it (for the edit form), and its size. */
export async function readSource(botDir: string, name: string): Promise<{ text: string; size: number }> {
  const { path } = await existing(botDir, name)
  const size = (await stat(path)).size
  if (size > 256 * 1024) throw new ScheduleError('This file is too large to edit here.', 413)
  return { text: await readFile(path, 'utf8'), size }
}

/** Move the file to `schedules/.trash/<name>-<time>.md`. Returns where it went, relative to the bot's folder. */
export async function trashSchedule(botDir: string, name: string, now: Date): Promise<{ kept: string }> {
  const { path } = await existing(botDir, name)
  const pad = (n: number) => String(n).padStart(2, '0')
  const stamp = `${now.getFullYear()}${pad(now.getMonth() + 1)}${pad(now.getDate())}-${pad(now.getHours())}${pad(now.getMinutes())}${pad(now.getSeconds())}`
  const trash = join(schedulesOf(botDir), TRASH_DIR)
  await mkdir(trash, { recursive: true })
  return exclusive(path, async () => {
    for (let n = 0; n < 100; n++) {
      const file = `${name}-${stamp}${n ? `-${n}` : ''}.md`
      const target = join(trash, file)
      try {
        // Never over a file already in the trash.
        await link(path, target)
      } catch (e) {
        if ((e as NodeJS.ErrnoException).code === 'EEXIST') continue
        throw e
      }
      await unlink(path)
      return { kept: `schedules/${TRASH_DIR}/${file}` }
    }
    throw new ScheduleError('Could not find a free name in the trash.', 409)
  })
}
