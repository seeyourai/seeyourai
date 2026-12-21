// Session tokens: how the daemon knows a brain call comes from one agent's own session.
//
// When an agent's session is launched, issue() writes a fresh random token to <home>/run/sessions/<agent> (folder 0700, file
// 0600) and the session's environment carries the PATH of that file (SEEYOURAI_BRAIN_TOKEN_FILE), never the token. The client
// reads the file and sends the text; the daemon verifies it against the files here.
//
// The file holds the token and, on a second line, the agent's lasting ID: a token left behind by a removed agent is worth nothing
// to a later agent of the same name.
//
// What it proves: the caller could read a file only this user can read, which the launch handed to this agent's session. It
// stops mistakes (a tool or another agent's session naming the wrong agent). It does NOT stop a hostile program running as the
// same user: that program can read the file too.

import { chmodSync, existsSync, lstatSync, mkdirSync, readdirSync, readFileSync, renameSync, rmSync, writeFileSync } from 'node:fs'
import { randomBytes, timingSafeEqual } from 'node:crypto'
import { join } from 'node:path'
import { BRAIN_TOKEN_FILE_ENV } from '../lib/core/agent-session.ts'
import { checkAgent } from '../brain/brain-changes.ts'
import { BOT_ID_KEY, BOT_ID_RE } from '../agents/keys.ts'
import { botEnvPath, botsDirOf } from '../lib/core/declared.ts'
import { parseEnvFile } from '../lib/core/env-file.ts'

/** The environment variable that carries the token file's path into a session. */
export const TOKEN_FILE_ENV = BRAIN_TOKEN_FILE_ENV

export const sessionsDir = (home: string): string => join(home, 'run', 'sessions')
/** Where an agent's token lives; throws for anything that is not an agent name, before the name is part of a path. */
export function tokenFileOf(home: string, agent: string): string {
  checkAgent(agent)
  if (agent.endsWith('.tmp')) throw new Error('not an agent name')
  return join(sessionsDir(home), agent)
}

const uid = (): number | null => (typeof process.getuid === 'function' ? process.getuid() : null)

/** The folder is a real folder of ours with mode 0700, or the reason it is not. */
function checkDir(dir: string): void {
  const l = lstatSync(dir)
  if (l.isSymbolicLink() || !l.isDirectory()) throw new Error(`${dir} is a link or not a folder`)
  const me = uid()
  if (me !== null && l.uid !== me) throw new Error(`${dir} belongs to another user`)
  if ((l.mode & 0o777) !== 0o700) throw new Error(`${dir} has the wrong mode`)
}

/** A token file is a plain file of ours with mode 0600, or the reason it is not. */
function checkFile(file: string): void {
  const l = lstatSync(file)
  if (l.isSymbolicLink() || !l.isFile()) throw new Error('the token file is a link or not a file')
  const me = uid()
  if (me !== null && l.uid !== me) throw new Error('the token file belongs to another user')
  if ((l.mode & 0o777) !== 0o600) throw new Error('the token file has the wrong mode')
}

/** `run` itself is a real folder, not a link to one (startBrainSocket refuses the same). */
function checkRun(home: string): void {
  const run = join(home, 'run')
  if (!lstatSync(run).isDirectory()) throw new Error(`${run} is a link or not a folder`)
}

/** The lasting ID the agent's declaration has now; '' when it has none, null when there is no such agent. */
function idNow(home: string, agent: string): string | null {
  try {
    const id = (parseEnvFile(readFileSync(botEnvPath(botsDirOf(home), agent), 'utf8'))[BOT_ID_KEY] ?? '').trim()
    return BOT_ID_RE.test(id) ? id : ''
  } catch { return null }
}

function prepareDir(home: string): void {
  const run = join(home, 'run')
  mkdirSync(run, { recursive: true, mode: 0o700 })
  // As the socket does: a link in place of the folder could put the tokens anywhere.
  checkRun(home)
  const dir = sessionsDir(home)
  mkdirSync(dir, { recursive: true, mode: 0o700 })
  if (!lstatSync(dir).isSymbolicLink()) chmodSync(dir, 0o700)
  checkDir(dir)
}

/**
 * Make this agent's token for a session that is being launched, replacing the old one. Returns the file's PATH (for the
 * session's environment) or null with a reason that never holds the token. Call it only where a session really starts.
 */
export function issue(home: string, agent: string): { path: string } | { error: string } {
  try {
    const path = tokenFileOf(home, agent)
    const id = idNow(home, agent)
    if (id === null) throw new Error('the agent is not declared here')
    prepareDir(home)
    const tmp = `${path}.${process.pid}.tmp`
    rmSync(tmp, { force: true })
    writeFileSync(tmp, `${randomBytes(32).toString('hex')}\n${id}\n`, { mode: 0o600, flag: 'wx' })
    chmodSync(tmp, 0o600)
    if (existsSync(path) && lstatSync(path).isSymbolicLink()) rmSync(path, { force: true })
    renameSync(tmp, path)
    checkFile(path)
    return { path }
  } catch (e) {
    return { error: e instanceof Error ? e.message.replace(/[0-9a-f]{64}/g, '…') : 'could not write the token file' }
  }
}

/** The token text in the file at `path`, or '' when it cannot be read (the caller then sends none). */
export function readTokenFile(path: string | undefined): string {
  if (!path) return ''
  try {
    checkFile(path)
    return readFileSync(path, 'utf8').split('\n')[0]!.trim()
  } catch { return '' }
}

/** The agent this token belongs to, or null. A missing, empty or wrong token is simply null; there is no error of its own. */
export function verify(home: string, token: unknown): string | null {
  if (typeof token !== 'string' || !/^[0-9a-f]{64}$/.test(token)) return null
  let dir: string
  try { checkRun(home); dir = sessionsDir(home); checkDir(dir) } catch { return null }
  let names: string[]
  try { names = readdirSync(dir) } catch { return null }
  const given = Buffer.from(token)
  let found: string | null = null
  for (const name of names) {
    let file: string
    try { file = tokenFileOf(home, name) } catch { continue }
    try {
      checkFile(file)
      const [text = '', id = ''] = readFileSync(file, 'utf8').split('\n')
      const have = Buffer.from(text)
      // Every file is compared, so the time does not say which one matched.
      if (have.length === given.length && timingSafeEqual(have, given) && id === idNow(home, name)) found ??= name
    } catch { /* an unreadable or wrongly made file never verifies */ }
  }
  return found
}

/** The agent is removed: its token goes too. Never throws; a folder that is not ours is left alone. */
export function dropSessionToken(home: string, agent: string): void {
  try { checkRun(home); checkDir(sessionsDir(home)); rmSync(tokenFileOf(home, agent), { force: true }) } catch { /* none there, or not ours */ }
}

/**
 * For the launcher: issue this agent's token and put its file PATH in the environment the session will get. If issuing fails the
 * launch goes on without one and `log` says so (the reason never holds the token). Returns whether a token was made.
 */
export async function giveSessionToken(home: string, agent: string, env: Record<string, string>, log: (line: string) => Promise<unknown> | unknown): Promise<boolean> {
  const t = issue(home, agent)
  if ('path' in t) { env[TOKEN_FILE_ENV] = t.path; return true }
  delete env[TOKEN_FILE_ENV]
  await log(`no brain session token this launch (${t.error}): this session's own brain reads are refused until the agent is restarted`)
  return false
}
