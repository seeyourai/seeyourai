// Files a job brings back besides its commits: a video, screenshots, a built site as a .zip, a report (docs/WORKERS.md).
//
// A job writes them, flat, into one folder in its own working folder (`.seeyourai-files`), which its task names. When the job
// and everything it started has ended, the WORKER (outside the sandbox) reads that folder and sends each file to the primary
// with the job's key, before the job's end report; the primary checks each one again and keeps it with the job record
// (`<home>/jobs/<id>.files/<name>`), for the same two weeks as its commits. `seeyourai job fetch <id> --files <folder>` copies
// them to a folder the person names; `job status`, the card, the job-ended notice and the job's page list them.
//
// Every file is untrusted bytes from another computer: plain files only (no links, folders, devices or hard links), a short
// plain name that cannot leave the folder, caps per file, per job and in number. Nothing here runs a file, and the dashboard
// serves only a short list of image and video types as themselves; everything else is a download.
//
//   worker  : makeOutputDir() before the job, collectOutputs() after it
//   primary : checkOutputName() / outputType() on arrival and when serving

import { constants } from 'node:fs'
import { lstat, mkdir, mkdtemp, open, readdir, rename, rm, rmdir, writeFile } from 'node:fs/promises'
import { dirname, join } from 'node:path'
import { JOB_ID_RE } from './job-store.ts'
import { checkOutputName, MAX_LEFT_OUT, OUTPUT_DIR_NAME, OUTPUT_LIMITS, sameName, sizeWords, type OutputLeftOut } from './job-output-words.ts'

export * from './job-output-words.ts'

export const outputDir = (jobDir: string): string => join(jobDir, OUTPUT_DIR_NAME)
/** The most entries the worker looks at in the folder. */
const MAX_ENTRIES = 1000

/** Where the primary keeps a job's files. */
export const jobOutputsDir = (home: string, id: string): string => join(home, 'jobs', `${id}.files`)
/** Those of a run that lost its worker, until its end is taken (job-lost.ts). */
export const firstOutputsDir = (home: string, id: string): string => join(home, 'jobs', `${id}.first.files`)
export function jobOutputPath(home: string, id: string, name: string): string | null {
  return JOB_ID_RE.test(id) && checkOutputName(name) ? join(jobOutputsDir(home, id), name) : null
}

// ---------------------------------------------------------------- worker side

/**
 * Make the job's files folder (after its checkout) and return its path. Whatever the repo put at that name is removed first
 * (rm removes a link itself, never what it points to), like the job's temp folder (workspace.ts makeJobTmpDir).
 */
export async function makeOutputDir(jobDir: string): Promise<string> {
  const dir = outputDir(jobDir)
  await rm(dir, { recursive: true, force: true })
  await mkdir(dir, { mode: 0o700 })
  await writeFile(join(dir, '.gitignore'), '*\n', { flag: 'wx', mode: 0o600 })
  return dir
}

/** The line a job's task carries when its files can come back. */
export function outputsTaskLine(): string {
  const mb = (n: number) => n / 1024 / 1024
  return `To bring files back with your result (a video, screenshots, a built site as a .zip, a report), put them in the folder ${OUTPUT_DIR_NAME} in your working folder. `
    + `Plain files only, directly in that folder (no subfolders or links), named with letters, digits, dots, dashes and underscores. `
    + `At most ${OUTPUT_LIMITS.files} files, ${mb(OUTPUT_LIMITS.fileBytes)} MB each and ${mb(OUTPUT_LIMITS.jobBytes)} MB in all; anything else is left out. They are never committed.`
}

export interface CollectedOutput { name: string; bytes: number; data: Buffer }

/**
 * Read the files a job left in its files folder, after the job and everything it started has ended. Run by the worker OUTSIDE
 * the sandbox on a folder the job could write: the folder must be a real folder (not a link), every file is opened without
 * following a link and checked on the open handle (a plain file, one link, within the caps), and only then read.
 * The folder is first moved out of the job's own folder, to one only the worker can write: a process of the job that outlived
 * it could otherwise put a link to another folder at that name between the check and the read. It is moved back after.
 * Returns the files to send (in name order) and what was left out, with why.
 */
export async function collectOutputs(jobDir: string, limits: { fileBytes: number; jobBytes: number; files: number } = OUTPUT_LIMITS, /** Called once the folder is moved, before it is read (tests). */ onMoved?: () => Promise<void>): Promise<{ files: CollectedOutput[]; left: OutputLeftOut[] }> {
  const at = outputDir(jobDir)
  if (!(await lstat(at).catch(() => null))) return { files: [], left: [] }
  const aside = await mkdtemp(join(dirname(jobDir), '.files-'))
  const moved = join(aside, OUTPUT_DIR_NAME)
  try {
    await rename(at, moved)
    await onMoved?.()
    return await readOutputs(moved, limits)
  } finally {
    await rename(moved, at).catch(() => rm(moved, { recursive: true, force: true }).catch(() => {}))
    await rmdir(aside).catch(() => {})
  }
}

async function readOutputs(dir: string, limits: { fileBytes: number; jobBytes: number; files: number }): Promise<{ files: CollectedOutput[]; left: OutputLeftOut[] }> {
  const files: CollectedOutput[] = []
  const left: OutputLeftOut[] = []
  const leave = (name: string, why: string) => { if (left.length < MAX_LEFT_OUT) left.push({ name: name.replace(/[^\x21-\x7e]/g, '?').slice(0, 100), why }) }
  const top = await lstat(dir).catch(() => null)
  if (!top) return { files, left }
  if (top.isSymbolicLink() || !top.isDirectory()) { leave(OUTPUT_DIR_NAME, 'it is not a plain folder, so nothing in it was read'); return { files, left } }
  let names: string[]
  try { names = await readdir(dir) } catch { leave(OUTPUT_DIR_NAME, 'it could not be read'); return { files, left } }
  names.sort()
  if (names.length > MAX_ENTRIES) leave(OUTPUT_DIR_NAME, `it holds ${names.length} entries; only the first ${MAX_ENTRIES} were looked at`)
  let total = 0
  for (const name of names.slice(0, MAX_ENTRIES)) {
    if (name === '.gitignore') continue
    if (!checkOutputName(name)) { leave(name, 'its name is not allowed (letters, digits, . _ - only, at most 100, not starting with a dot)'); continue }
    const st = await lstat(join(dir, name)).catch(() => null)
    if (!st) { leave(name, 'it vanished'); continue }
    if (st.isSymbolicLink()) { leave(name, 'it is a link'); continue }
    if (st.isDirectory()) { leave(name, 'it is a folder (zip it to bring it back)'); continue }
    if (!st.isFile()) { leave(name, 'it is not a plain file'); continue }
    if (files.some(f => sameName(f.name, name))) { leave(name, 'another file has this name in other capitals'); continue }
    if (files.length >= limits.files) { leave(name, `over the limit of ${limits.files} files`); continue }
    const got = await readOne(join(dir, name), limits.fileBytes)
    if ('why' in got) { leave(name, got.why); continue }
    if (total + got.data.length > limits.jobBytes) { leave(name, `over the limit of ${sizeWords(limits.jobBytes)} for one job`); continue }
    total += got.data.length
    files.push({ name, bytes: got.data.length, data: got.data })
  }
  return { files, left }
}

/** One file, opened without following a link and checked on its handle, read whole when it is within `max`. */
async function readOne(path: string, max: number): Promise<{ data: Buffer } | { why: string }> {
  let fh: Awaited<ReturnType<typeof open>> | null = null
  try {
    fh = await open(path, constants.O_RDONLY | constants.O_NOFOLLOW | constants.O_NONBLOCK)
    const st = await fh.stat()
    if (!st.isFile()) return { why: 'it is not a plain file' }
    // A second link may be one to a file the job's sandbox hid from it (the worker reads outside the sandbox).
    if (st.nlink > 1) return { why: 'it is a hard link' }
    if (st.size === 0) return { why: 'it is empty' }
    if (st.size > max) return { why: `it is ${sizeWords(st.size)}, over the limit of ${sizeWords(max)} a file` }
    const buf = Buffer.alloc(st.size + 1)
    let got = 0
    while (got < buf.length) {
      const { bytesRead } = await fh.read(buf, got, buf.length - got, got)
      if (!bytesRead) break
      got += bytesRead
    }
    if (got !== st.size) return { why: 'it changed while it was read' }
    return { data: buf.subarray(0, got) }
  } catch (e) {
    const code = (e as NodeJS.ErrnoException).code
    return { why: code === 'ELOOP' || code === 'EMLINK' ? 'it is a link' : 'it could not be read' }
  } finally { await fh?.close().catch(() => {}) }
}
