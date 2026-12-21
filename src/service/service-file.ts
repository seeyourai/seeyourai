// Which launchd / systemd files run a bot, read from what they execute: names are
// given by hand, comments name commands too, and two harness homes can each have a
// bot of the same name.

import { existsSync, readdirSync, readFileSync, realpathSync } from 'node:fs'
import { readdir, readFile } from 'node:fs/promises'
import { homedir } from 'node:os'
import { join, resolve } from 'node:path'
import { botEnvPath, botsDirOf } from '../lib/core/declared.ts'
import { xmlUnescape } from '../lib/core/xml.ts'

export interface ServiceFile {
  /** File name in its folder. */
  file: string
  path: string
  content: string
  /** launchd label or systemd unit. */
  id: string
  /** 'unsure' = it does not say which harness home it is for, and two could be meant. */
  whose: Whose
}

export type Whose = 'ours' | 'unsure'

/** The harness home asked for; without one, every match counts. */
export interface ForHome {
  seeyouraiHome: string
  /** Where `~` is. */
  home?: string
}


interface Runs {
  argv: string[]
  env: Record<string, string>
  label?: string
  /** systemd's EnvironmentFile=, as written. */
  envFiles?: string[]
  /** launchd's WorkingDirectory / systemd's WorkingDirectory=, as written. */
  workingDirectory?: string
}

function readPlist(content: string): Runs {
  const text = content.replace(/<!--[\s\S]*?-->/g, '')
  const strings = (s: string) => [...s.matchAll(/<string>([\s\S]*?)<\/string>/g)].map(m => xmlUnescape(m[1]!))
  const argv = strings(/<key>\s*ProgramArguments\s*<\/key>\s*<array>([\s\S]*?)<\/array>/.exec(text)?.[1] ?? '')
  const dict = /<key>\s*EnvironmentVariables\s*<\/key>\s*<dict>([\s\S]*?)<\/dict>/.exec(text)?.[1] ?? ''
  const env = Object.fromEntries([...dict.matchAll(/<key>([\s\S]*?)<\/key>\s*<string>([\s\S]*?)<\/string>/g)].map(m => [xmlUnescape(m[1]!).trim(), xmlUnescape(m[2]!)]))
  const label = /<key>\s*Label\s*<\/key>\s*<string>([^<]+)<\/string>/.exec(text)?.[1]
  const wd = /<key>\s*WorkingDirectory\s*<\/key>\s*<string>([^<]+)<\/string>/.exec(text)?.[1]
  return { argv, env, ...(label ? { label: xmlUnescape(label).trim() } : {}), ...(wd ? { workingDirectory: xmlUnescape(wd).trim() } : {}) }
}

function readUnit(content: string): Runs {
  const argv: string[] = []
  const env: Record<string, string> = {}
  let envFiles: string[] = []
  let workingDirectory: string | undefined
  let section = ''
  for (const line of content.replace(/^\s*[#;].*\n?/gm, '').replace(/\\\n/g, ' ').split('\n').map(l => l.trim())) {
    section = /^\[(.+)\]$/.exec(line)?.[1] ?? section
    if (section !== 'Service') continue
    const run = /^ExecStart\s*=\s*(.+)$/.exec(line)?.[1]
    if (run) argv.push(run)
    const wd = /^WorkingDirectory\s*=\s*-?(.+)$/.exec(line)?.[1]
    if (wd) workingDirectory = wd.trim()
    const from = /^EnvironmentFile\s*=\s*(.*)$/.exec(line)?.[1]
    if (from !== undefined) envFiles = from ? [...envFiles, from] : [] // empty = start over
    const set = /^Environment\s*=\s*(.+)$/.exec(line)?.[1] ?? ''
    for (const m of set.matchAll(/"((?:[^"\\]|\\.)*)"|'([^']*)'|(\S+)/g)) {
      const pair = (m[1]?.replace(/\\(.)/g, '$1') ?? m[2] ?? m[3]!).replaceAll('%%', '%')
      const eq = pair.indexOf('=')
      if (eq > 0) env[pair.slice(0, eq)] = pair.slice(eq + 1)
    }
  }
  return { argv, env, envFiles, ...(workingDirectory ? { workingDirectory } : {}) }
}

const esc = (s: string) => s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')

function launches(argv: string[], bot: string): boolean {
  if (!argv.some(a => /seeyourai|cli\.[tj]s/.test(a))) return false
  if (argv.some((a, i) => i > 0 && a === 'launch' && argv[i + 1] === bot)) return true
  // One shell line, or a unit's ExecStart.
  const line = new RegExp(`(?<![\\w./-])launch["']?\\s+(["']?)${esc(bot)}\\1(?![\\w.-])`)
  return argv.some(a => /\s/.test(a) && line.test(a))
}

export const expand = (v: string, home: string) => v.replace(/^~(?=\/|$)|\$HOME\b|\$\{HOME\}|%h/g, () => home)

const declaredHome = (r: Runs, home: string) => declared(r, HOME_VAR, home)

/** What it sets `name` to; null = nothing; undefined = something else decides, which cannot be read here. */
function declared(r: Runs, name: string, home: string): string | null | undefined {
  let v: string | undefined = r.env[name]
  for (const f of r.envFiles ?? []) {
    // These win over Environment=. A leading - means it may be missing.
    const path = expand(f.replace(/^-/, ''), home)
    const text = textOf(path)
    if (text === null && (!f.startsWith('-') || existsSync(path) || /[*?[]/.test(path))) return undefined
    for (const m of (text ?? '').matchAll(new RegExp(`^\\s*${name}\\s*=\\s*(.*?)\\s*$`, 'gm'))) v = m[1]!.replace(/^(["'])(.*)\1$/, '$2')
  }
  let line: string | undefined
  for (const a of r.argv) {
    const m = assigns(name).exec(a)
    if (m) line = m[1] ?? m[2] ?? m[3]
  }
  if (line === undefined) {
    const shell = shellSays(r.argv, name, home, v)
    if (shell === undefined) return undefined
    line = shell ?? v
  }
  return line ? expand(line, home) : null
}

const HOME_VAR = 'SEEYOURAI_HOME'
const assigns = (name: string) => new RegExp(`(?<![\\w])${name}=(?:"([^"]*)"|'([^']*)'|([^\\s;]+))`)

/** What the files a shell reads first set it to; null = nothing, undefined = cannot be told. */
function shellSays(argv: string[], name: string, home: string, given?: string): string | null | undefined {
  const line = argv.join(' ')
  const sh = /(?:^|[\s/"'])(ba|z|da|k|)sh["']?((?:\s+--?\w+)+)/.exec(line)
  if (!sh) return null
  const texts = [...line.matchAll(/(?:^|[;&|({\s"'])(?:source|\.)\s+["']?([^\s"';&|)]+)/g)].map(m => textOf(expand(m[1]!, home)))
  const login = /-\w*l/.test(sh[2]!)
  const profile = (f: string) => (existsSync(join(home, f)) ? textOf(join(home, f)) : '')
  const sourced = (t: string) => [...t.matchAll(/^\s*(?:\[.*&&\s*)?(?:source|\.)\s+["']?([^\s"';&|)]+)/gm)].map(m => textOf(expand(m[1]!, home)) ?? '')
  if (sh[1] === 'z') texts.push(profile('.zshenv'), ...(login ? [profile('.zprofile')] : []))
  else if (login) {
    const first = (sh[1] === 'ba' ? ['.bash_profile', '.bash_login', '.profile'] : ['.profile']).find(f => existsSync(join(home, f)))
    if (first) texts.push(profile(first))
    if (texts.some(t => t?.includes('bashrc'))) texts.push(profile('.bashrc'))
  }
  // What a profile sources; what cannot be read there, the shell mostly cannot either.
  for (const t of [...texts]) for (const u of t ? sourced(t) : []) texts.push(u, ...sourced(u))
  const said = new Set<string>()
  const alone = new RegExp(`^(?:export\\s+)?${name}=(?:"[^"]*"|'[^']*'|[^\\s;"']+)\\s*;?\\s*(?:#.*)?$`)
  for (const t of texts) {
    if (t === null) return undefined
    for (const l of t.split('\n').filter(l => l.includes(name) && !/^\s*(?:#|alias\s)/.test(l))) {
      const m = assigns(name).exec(l)
      // For one command, under a condition, in a function: it may or may not be set.
      if (m && !alone.test(l)) return undefined
      if (!m) {
        // : ${NAME:=x}
        if (new RegExp(`\\$\\{${name}:?=`).test(l) && !given) return undefined
        // It only uses it, most likely.
        if (/\b(?:unset|read|declare|typeset|printf)\b/.test(l)) return undefined
        continue
      }
      // ${NAME:-x} keeps what is there.
      const keep = new RegExp(`^\\$\\{${name}:?[-=](.*)\\}$`).exec(m[1] ?? m[2] ?? m[3]!)
      if (keep && given) continue
      const v = expand(keep ? keep[1]!.replace(/^(["'])(.*)\1$/, '$2') : m[1] ?? m[2] ?? m[3]!, home)
      if (!v || /[$`]/.test(v)) return undefined
      said.add(v)
    }
  }
  return said.size > 1 ? undefined : [...said][0] ?? null
}

function textOf(path: string): string | null {
  try {
    return readFileSync(path, 'utf8')
  } catch {
    return null
  }
}

export function real(p: string): string {
  try {
    return realpathSync(p)
  } catch {
    return resolve(p)
  }
}

/** What a service file, with a unit's drop-ins, sets `name` to; null = nothing; undefined = cannot be told. */
export function serviceSays(path: string, name: string, home: string = homedir()): string | null | undefined {
  let content = textOf(path)
  if (content === null) return undefined
  if (path.endsWith('.plist')) return saidBy(readPlist(content), name, home)
  try {
    if (existsSync(`${path}.d`)) for (const f of readdirSync(`${path}.d`).filter(f => f.endsWith('.conf')).sort()) content += `\n${readFileSync(join(`${path}.d`, f), 'utf8')}`
  } catch {
    return undefined
  }
  return saidBy(readUnit(content), name, home)
}

/** The port a dashboard's service gives on its command line or sets; null = the usual one; undefined = cannot be told. */
export function servicePort(path: string, home: string = homedir()): string | null | undefined {
  const content = textOf(path)
  const argv = content === null ? [] : (path.endsWith('.plist') ? readPlist(content) : readUnit(content)).argv
  return /--port[=\s]["']?(\d+)/.exec(argv.join(' '))?.[1] ?? serviceSays(path, 'SEEYOURAI_PORT', home)
}

function saidBy(r: Runs, name: string, home: string): string | null | undefined {
  const said = declared(r, name, home)
  // A script between the service and the harness may set it.
  return said === null && !/(?:^|[\s/"'])(?:seeyourai|cli\.[tj]s)(?=["'\s]|$)/.test(r.argv.join(' ')) ? undefined : said
}

/** Every service file in `dir` that launches this bot. One that says it is another home's is not. */
export async function serviceFiles(bot: string, dir: string, ext: string, who?: ForHome): Promise<ServiceFile[]> {
  return (await launching(bot, dir, ext, who)).filter((f): f is ServiceFile => f.whose !== 'other')
}

/** Those that say they launch another home's bot of this name. */
export async function othersServiceFiles(bot: string, dir: string, ext: string, who: ForHome): Promise<string[]> {
  return (await launching(bot, dir, ext, who)).filter(f => f.whose === 'other').map(f => f.path)
}

async function launching(bot: string, dir: string, ext: string, who?: ForHome): Promise<(Omit<ServiceFile, 'whose'> & { whose: Whose | 'other' })[]> {
  const files = (await readdir(dir).catch(() => [] as string[])).filter(f => f.endsWith(ext)).sort()
  const home = who?.home ?? homedir()
  const usual = join(home, '.seeyourai')
  const out: (Omit<ServiceFile, 'whose'> & { whose: Whose | 'other' })[] = []
  for (const file of files) {
    const path = join(dir, file)
    const content = await readFile(path, 'utf8').catch(() => '')
    const r = ext === '.plist' ? readPlist(content) : readUnit(content)
    if (!launches(r.argv, bot)) continue
    let whose: Whose | 'other' = 'ours'
    if (who) {
      const said = declaredHome(r, home)
      if (said === undefined) whose = 'unsure'
      else if (said !== null) whose = real(said) === real(who.seeyouraiHome) ? 'ours' : 'other'
      // Says nothing: the usual home's, unless that is not the one asked for and has such a bot.
      else if (real(usual) !== real(who.seeyouraiHome) && existsSync(botEnvPath(botsDirOf(usual), bot))) whose = 'unsure'
    }
    out.push({ file, path, content, id: r.label ?? file.slice(0, -ext.length), whose })
  }
  return out
}

/** Nothing is done to a service that may be another bot's. */
export function assertSure(bot: string, services: { file: string; whose?: ServiceFile['whose'] }[]): void {
  const s = services.find(x => x.whose === 'unsure')
  if (s) throw new Error(`${s.file} launches '${bot}' without saying for which SEEYOURAI_HOME, and it could be another home's. Set SEEYOURAI_HOME in it first.`)
}

/** A shell line's words, quotes taken off. Enough for a service's command line, not a shell. */
function shellWords(line: string): string[] {
  return [...line.matchAll(/"((?:[^"\\]|\\.)*)"|'([^']*)'|([^\s;&|()]+)/g)].map(m => m[1]?.replace(/\\(.)/g, '$1') ?? m[2] ?? m[3]!)
}

/** Which harness checkout a service file runs, and its launchd label (plist only). `checkout`
 *  null = it cannot be told: a launcher that is not a checkout's, or a command looked up on PATH.
 *  `files`: every file its command line names, as real paths (a release binary is one). */
export function serviceCheckout(path: string, home: string = homedir()): { checkout: string | null; label?: string; why: string; files: string[] } {
  const content = textOf(path)
  if (content === null) return { checkout: null, why: `${path} cannot be read`, files: [] }
  const r = path.endsWith('.plist') ? readPlist(content) : readUnit(content)
  const label = r.label ? { label: r.label } : {}
  const wd = r.workingDirectory ? expand(r.workingDirectory, home) : null
  const found = new Set<string>()
  const files: string[] = []
  for (const w of r.argv.flatMap(a => (/\s/.test(a) ? shellWords(a) : [a])).map(w => expand(w, home))) {
    if (!w.includes('/')) continue // looked up on PATH, or not a file
    const abs = w.startsWith('/') ? w : wd ? resolve(wd, w) : null
    if (!abs) continue
    // A launcher symlinked from elsewhere (~/.seeyourai/bin/seeyourai) runs the checkout it points into.
    const file = real(abs)
    files.push(file)
    const m = /^(.*)\/(?:bin\/seeyourai|src\/cli\.[tj]s)$/.exec(file)
    if (m && existsSync(join(m[1]!, 'src', 'cli.ts'))) found.add(m[1]!)
  }
  if (found.size === 1) return { checkout: [...found][0]!, ...label, why: '', files }
  return {
    checkout: null,
    ...label,
    why: found.size > 1 ? `${path} names more than one harness checkout (${[...found].join(', ')})` : `it cannot be told from ${path} which harness checkout it runs`,
    files,
  }
}
