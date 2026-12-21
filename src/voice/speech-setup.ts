// Sets up speech to text on this machine: ffmpeg, whisper-cli, a model file. A plan
// (what is there, what would be installed) and a run. Used by `seeyourai speech`
// and by the dashboard's Talk page.
//
// The run ends by transcribing a tone through voice/voice.ts. Only that says it works:
// an exit code or a finished download does not.

import { createHash } from 'node:crypto'
import { closeSync, createReadStream, existsSync, lstatSync, mkdirSync, openSync, readdirSync, readFileSync, readSync, renameSync, rmSync, statfsSync, statSync, writeFileSync } from 'node:fs'
import { open } from 'node:fs/promises'
import { homedir } from 'node:os'
import { dirname, join } from 'node:path'
import { machineLockHeld, tryMachineLock } from '../lib/core/machine-lock.ts'
import { tildeify } from '../lib/core/paths.ts'
import { descendantPids, pidAlive, readProcTableSync, type ProcRow } from '../lib/core/proc.ts'
import { createVoiceService, findTool, isProgram, toolDirs, VoiceError, voiceConfigFromEnv, type ToolPlaces, type TranscribeResult } from './voice.ts'

// ---------------------------------------------------------------- what is needed

export interface ModelSpec {
  name: string
  bytes: number
  sha256: string
  url: string
}

/** A fixed revision, so what is downloaded cannot change under the checksum. */
const REVISION = '5359861c739e955e79d9a303bcbc70fb988958b1'
export const SPEECH_MODEL: ModelSpec = {
  name: 'ggml-small.en.bin',
  bytes: 487_614_201,
  sha256: 'c6138d6d58ecc8322097e0f987c32f1be8bb0a18532a3f88f734d1bbf9c41e5d',
  url: `https://huggingface.co/ggerganov/whisper.cpp/resolve/${REVISION}/ggml-small.en.bin`,
}

/** Left free on the disk after the download. */
export const DISK_MARGIN = 512 * 1024 * 1024
const STALL_MS = 60_000

const TOOLS = [
  { id: 'ffmpeg', bin: 'ffmpeg', setting: 'SEEYOURAI_FFMPEG', formula: 'ffmpeg', label: 'ffmpeg' },
  { id: 'whisper', bin: 'whisper-cli', setting: 'SEEYOURAI_WHISPER', formula: 'whisper-cpp', label: 'whisper-cli (whisper.cpp)' },
] as const
const MODEL_SETTING = 'SEEYOURAI_WHISPER_MODEL'

/**
 * How Homebrew is run: no updates nobody asked for. What ffmpeg and whisper-cpp need,
 * it still updates when what is there is too old for them; it has no switch for that.
 */
export const BREW_ENV = {
  HOMEBREW_NO_AUTO_UPDATE: '1',
  HOMEBREW_NO_INSTALL_UPGRADE: '1',
  HOMEBREW_NO_INSTALLED_DEPENDENTS_CHECK: '1',
  HOMEBREW_NO_INSTALL_CLEANUP: '1',
  HOMEBREW_NO_ENV_HINTS: '1',
  NONINTERACTIVE: '1',
}

// ---------------------------------------------------------------- injected

export type SetupRunner = (cmd: string[], o: {
  env: Record<string, string | undefined>
  signal: AbortSignal
  onLine: (line: string) => void
}) => Promise<{ code: number; tail: string[] }>

export interface SpeechDeps {
  platform?: NodeJS.Platform
  arch?: string
  home?: string
  env?: Record<string, string | undefined>
  /** Where programs are looked for, in place of the platform's own list. */
  dirs?: string[]
  exists?: (p: string) => boolean
  /** The first four bytes of a file; null = cannot be told. */
  head?: (p: string) => string | null
  freeBytes?: (dir: string) => number | null
  osRelease?: () => string
  run?: SetupRunner
  fetch?: (url: string, init: RequestInit) => Promise<Response>
  /** Transcribe this WAV for real. */
  check?: (wav: Uint8Array) => Promise<TranscribeResult>
  model?: ModelSpec
  stallMs?: number
  /** Between tries while the voice service is busy. */
  busyMs?: number
}

const places = (d: SpeechDeps): ToolPlaces => ({ platform: d.platform, arch: d.arch, home: d.home, dirs: d.dirs, exists: d.exists })
const sizeOf = (p: string): number | null => {
  try { return statSync(p).size } catch { return null }
}

const headOf = (p: string): string | null => {
  let fd: number | undefined
  try {
    if (!statSync(p).isFile()) return null
    fd = openSync(p, 'r')
    const b = Buffer.alloc(4)
    return b.toString('latin1', 0, readSync(fd, b, 0, 4, 0))
  } catch {
    return null
  } finally {
    if (fd !== undefined) closeSync(fd)
  }
}
/** How a model file starts ('ggml', little-endian). Any size and kind: what whisper-cli loads is fine. */
const MODEL_HEADS = ['lmgg', 'GGUF']

// ---------------------------------------------------------------- the plan

export interface SpeechPart {
  id: 'ffmpeg' | 'whisper' | 'model'
  label: string
  /** setup = the run installs it. manual = it cannot, see `manual`. */
  state: 'ok' | 'setup' | 'manual'
  path: string
  detail: string
}

export interface Manual {
  text: string
  command?: string
}

export interface SpeechPlan {
  /** Everything is in place. Whether it works, only a run says. */
  ready: boolean
  /** A run can do all that is missing. */
  can: boolean
  parts: SpeechPart[]
  /** What a run would do, in words. */
  will: string[]
  brew?: string[]
  download?: { url: string; to: string; bytes: number }
  /** To do by hand first. */
  manual: Manual[]
}

export const mb = (n: number): string => `${Math.round(n / 1e6)} MB`

export function speechPlan(d: SpeechDeps = {}): SpeechPlan {
  const env = d.env ?? process.env
  const platform = d.platform ?? process.platform
  const exists = d.exists ?? existsSync
  const program = d.exists ?? isProgram
  const spec = d.model ?? SPEECH_MODEL
  const where = places(d)
  const cfg = voiceConfigFromEnv(env, where)
  const parts: SpeechPart[] = []
  const manual: Manual[] = []
  const formulas: string[] = []
  const missing: (typeof TOOLS)[number][] = []

  for (const t of TOOLS) {
    const path = t.id === 'ffmpeg' ? cfg.ffmpeg : cfg.whisper
    const part = (state: SpeechPart['state'], detail: string) => parts.push({ id: t.id, label: t.label, state, path, detail })
    if (program(path)) part('ok', path)
    else if (env[t.setting]) {
      const at = findTool(t.bin, env.PATH, where)
      const what = exists(path) ? 'that is not a program' : 'nothing is there'
      part('manual', `${t.setting} points at ${path}, and ${what}.`)
      manual.push({ text: `${t.setting} points at ${path}, and ${what}. ${at ? `There is one at ${at}. ` : ''}Correct that setting, or remove it.` })
    } else {
      missing.push(t)
      part('setup', 'Not installed.')
    }
  }

  const brewBin = platform === 'darwin' ? findTool('brew', env.PATH, where) : null
  if (missing.length && brewBin) formulas.push(...missing.map(t => t.formula))
  else if (missing.length) {
    for (const p of parts) if (p.state === 'setup') p.state = 'manual'
    if (platform === 'darwin') {
      manual.push({
        text: 'Install Homebrew (https://brew.sh), then set speech up again.',
        command: '/bin/bash -c "$(curl -fsSL https://raw.githubusercontent.com/Homebrew/install/HEAD/install.sh)"',
      })
    } else {
      manual.push(...linuxSteps(missing.map(t => t.id), readOsRelease(d), !!findTool('brew', env.PATH, where)))
    }
  }

  let download: SpeechPlan['download']
  const model = (state: SpeechPart['state'], detail: string) => parts.push({ id: 'model', label: 'Speech model', state, path: cfg.model, detail })
  const there = exists(cfg.model)
  const head = there ? (d.head ?? headOf)(cfg.model) : null
  if (env[MODEL_SETTING]) {
    if (there) model('ok', cfg.model)
    else {
      model('manual', `${MODEL_SETTING} points at ${cfg.model}, and nothing is there.`)
      manual.push({ text: `${MODEL_SETTING} points at ${cfg.model}, and nothing is there. Put a whisper.cpp model there, or remove that setting.` })
    }
  } else if (there && (head === null || MODEL_HEADS.includes(head))) model('ok', cfg.model)
  else {
    model('setup', there ? 'The file there is not a speech model.' : 'Not downloaded.')
    download = { url: spec.url, to: cfg.model, bytes: spec.bytes }
  }

  const can = manual.length === 0
  const brew = formulas.length ? [brewBin!, 'install', ...formulas] : undefined
  const will = [
    ...(brew ? [`Install ${formulas.join(' and ')} with Homebrew, and what they need. Homebrew downloads that (how much depends on what it already has) and may update libraries these need.${formulas.includes('whisper-cpp') && (d.arch ?? process.arch) !== 'arm64' ? ' On an Intel Mac it may have to build them, which can take an hour.' : ''}`] : []),
    ...(download ? [`Download the speech model ${spec.name} (${mb(download.bytes)}) to ${tildeify(download.to, d.home ?? homedir())}${there ? '. The file there is kept, renamed' : ''}.`] : []),
    'Transcribe a test tone, to see that it works.',
  ]
  return { ready: can && !brew && !download, can, parts, will, ...(brew ? { brew } : {}), ...(download ? { download } : {}), manual }
}

/** Every part is where the daemon looks too, whatever PATH it has. */
export function onlyOnThisPath(plan: SpeechPlan, d: SpeechDeps = {}): boolean {
  const env = d.env ?? process.env
  const usual = d.dirs ?? toolDirs(places(d))
  return TOOLS.some(t => {
    const p = plan.parts.find(x => x.id === t.id)!
    return p.state === 'ok' && !env[t.setting] && !usual.includes(dirname(p.path))
  })
}

// ---------------------------------------------------------------- Linux

function readOsRelease(d: SpeechDeps): Record<string, string> {
  let text = ''
  try { text = (d.osRelease ?? (() => readFileSync('/etc/os-release', 'utf8')))() } catch { /* unknown */ }
  const out: Record<string, string> = {}
  for (const l of text.split('\n')) {
    const m = /^([A-Z_]+)=(.*)$/.exec(l.trim())
    if (m) out[m[1]!] = m[2]!.replace(/^"(.*)"$/, '$1')
  }
  return out
}

/** Nothing here runs as root, so on Linux the system's packages are for a person to install. */
function linuxSteps(need: readonly ('ffmpeg' | 'whisper')[], os: Record<string, string>, brew: boolean): Manual[] {
  const ids = [os.ID, ...(os.ID_LIKE ?? '').split(' ')].filter(Boolean)
  const is = (...names: string[]) => names.some(n => ids.includes(n))
  const version = Number.parseFloat(os.VERSION_ID ?? '')
  const apt = is('debian', 'ubuntu')
  const [install, ffmpeg] = apt ? ['sudo apt install', 'ffmpeg'] as const
    : is('fedora', 'rhel', 'centos') ? ['sudo dnf install', 'ffmpeg-free'] as const
      : is('arch') ? ['sudo pacman -S', 'ffmpeg'] as const
        : is('alpine') ? ['sudo apk add', 'ffmpeg'] as const
          : is('suse', 'opensuse') ? ['sudo zypper install', 'ffmpeg'] as const
            : [null, 'ffmpeg'] as const
  // Packages that have the whisper-cli command in them.
  const whisper = os.ID === 'ubuntu' ? (version > 26.04 ? 'whisper.cpp-tools' : version === 26.04 ? 'whisper.cpp' : null)
    : os.ID === 'debian' ? (Number.isNaN(version) || version >= 14 ? 'whisper.cpp-tools' : null)
      : is('arch') ? 'whisper-cpp'
        : is('alpine') ? 'whisper.cpp' : null

  const packages = [...(need.includes('ffmpeg') ? [ffmpeg] : []), ...(need.includes('whisper') && whisper ? [whisper] : [])]
  const out: Manual[] = []
  if (packages.length && install) out.push({ text: `Install ${packages.join(' and ')}. It needs root, so it is not done for you.`, command: `${install} ${packages.join(' ')}` })
  else if (packages.length) out.push({ text: `Install ${packages.join(' and ')} with your system's package manager.` })
  if (need.includes('whisper') && !whisper) {
    const text = 'No package with the whisper-cli command is known for this system. Build it: the steps are in docs/LINUX.md, "Speech to text".'
    out.push(brew ? { text: 'Install whisper-cli with Homebrew. (No system package with it is known here.)', command: 'brew install whisper-cpp' } : { text })
  }
  return out.map((m, i) => (i === out.length - 1 ? { ...m, text: `${m.text} Then set speech up again for the rest.` } : m))
}

// ---------------------------------------------------------------- the run

export class SpeechSetupError extends Error {
  constructor(message: string, readonly why: 'manual' | 'busy' | 'cancelled' | 'disk' | 'tools' | 'model' | 'check', readonly fix?: Manual) {
    super(message)
  }
}

export interface SpeechEvent {
  step: 'tools' | 'model' | 'verify' | 'check'
  text: string
  done?: number
  total?: number
}

const cancelled = () => new SpeechSetupError('Stopped. What is already downloaded is kept, so it goes on from there next time.', 'cancelled')

/** How the last run ended. */
export type SpeechOutcome = { ok: true; said: string } | { ok: false; error: string; why: SpeechSetupError['why']; fix?: Manual }
interface Kept { at: number; of: string; outcome: SpeechOutcome }

const modelDir = (d: SpeechDeps): string => join(d.home ?? homedir(), '.local/share/whisper')
/** In the folder all of this account's harnesses download to, whatever their SEEYOURAI_HOME. */
const lockPath = (d: SpeechDeps): string => join(modelDir(d), '.speech-setup.lock')
/** Beside it, how the last run ended: for a page that did not start it, and after a restart. */
const outcomePath = (d: SpeechDeps): string => join(modelDir(d), '.speech-setup.result.json')

/** What an outcome is about. Other programs or another model, and it says nothing any more. */
const about = (plan: SpeechPlan): string => JSON.stringify(plan.parts.map(p => {
  try {
    const st = statSync(p.path)
    return [p.path, p.state, st.size, st.mtimeMs]
  } catch {
    return [p.path, p.state]
  }
}))

const outcomeOf = (e: unknown): SpeechOutcome => (e instanceof SpeechSetupError
  ? { ok: false, error: e.message, why: e.why, ...(e.fix ? { fix: e.fix } : {}) }
  : { ok: false, error: e instanceof Error ? e.message : String(e), why: 'tools' })

const kept = (d: SpeechDeps, outcome: SpeechOutcome): Kept => ({ at: Date.now(), of: about(speechPlan(d)), outcome })

function readKept(d: SpeechDeps): Kept | null {
  try {
    const k = JSON.parse(readFileSync(outcomePath(d), 'utf8')) as Kept
    const o = k.outcome
    return typeof k.at === 'number' && (o.ok ? typeof o.said : typeof o.error) === 'string' ? k : null
  } catch {
    return null
  }
}

/** How the last run ended, if what it was about is still what is here. */
export function lastOutcome(plan: SpeechPlan, d: SpeechDeps = {}, mine?: Kept): (SpeechOutcome & { at: number }) | null {
  const file = readKept(d)
  const k = mine && mine.at >= (file?.at ?? 0) ? mine : file
  return k && k.of === about(plan) ? { ...k.outcome, at: k.at } : null
}

/** Is a run going on, in this process or another? */
export const speechSetupRunning = (d: SpeechDeps = {}): boolean => machineLockHeld(lockPath(d))

/** How much of the model is here, from a run in another process too. */
export function downloaded(d: SpeechDeps = {}): number {
  return sizeOf(`${voiceConfigFromEnv(d.env ?? process.env, places(d)).model}.part`) ?? 0
}

/** Do what the plan says, then try it. Resolves with what the trial heard; throws SpeechSetupError. */
export async function runSpeechSetup(d: SpeechDeps, onEvent: (e: SpeechEvent) => void, signal: AbortSignal): Promise<string> {
  // The kernel drops it with its process, so a crashed run leaves nothing stale behind.
  let release = tryMachineLock(lockPath(d))
  // A page looking whether it is held is in the way for an instant.
  for (let n = 0; !release && n < 5; n++) {
    await Bun.sleep(20)
    release = tryMachineLock(lockPath(d))
  }
  if (!release) throw new SpeechSetupError('Speech is already being set up on this machine, by another page or a terminal.', 'busy')
  try {
    const plan = speechPlan(d)
    const first = plan.manual[0]
    if (first) throw new SpeechSetupError(first.text, 'manual', first)
    if (plan.download) room(d, plan.download.to, plan.download.bytes)
    if (plan.brew) await installTools(plan.brew, d, onEvent, signal)
    if (signal.aborted) throw cancelled()
    if (plan.download) await fetchModel(plan.download.to, d, onEvent, signal)
    if (signal.aborted) throw cancelled()
    const said = await trial(d, onEvent, signal)
    keepOutcome(d, { ok: true, said })
    return said
  } catch (e) {
    // What is to be done by hand, the plan says, for as long as it is so.
    if (!(e instanceof SpeechSetupError && e.why === 'manual')) keepOutcome(d, outcomeOf(e))
    throw e
  } finally {
    release()
  }
}

function keepOutcome(d: SpeechDeps, outcome: SpeechOutcome): void {
  try { writeFileSync(outcomePath(d), JSON.stringify(kept(d, outcome)), { mode: 0o600 }) } catch { /* told this time, not remembered */ }
}

async function installTools(brew: string[], d: SpeechDeps, onEvent: (e: SpeechEvent) => void, signal: AbortSignal): Promise<void> {
  const env = d.env ?? process.env
  const say = (text: string) => onEvent({ step: 'tools', text })
  say(`Installing ${brew.slice(2).join(' and ')} with Homebrew`)
  const stopping = () => say('Stopping. Homebrew first finishes or undoes what it is doing.')
  signal.addEventListener('abort', stopping, { once: true })
  const PATH = [dirname(brew[0]!), env.PATH || '/usr/bin:/bin:/usr/sbin:/sbin'].join(':')
  const r = await (d.run ?? spawnLines)(brew, { env: { ...env, PATH, ...BREW_ENV }, signal, onLine: l => { if (!signal.aborted) say(l.replace(/^==> /, '')) } })
    .finally(() => signal.removeEventListener('abort', stopping))
  if (signal.aborted) throw cancelled()
  // What counts is whether they are there now.
  const left = speechPlan(d).brew?.slice(2)
  if (!left) return
  const said = r.tail.slice(-4).join('\n')
  const unlinked = left.filter(f => inCellar(dirname(dirname(brew[0]!)), f))
  if (unlinked.length) throw new SpeechSetupError(`Homebrew has ${unlinked.join(' and ')}, but not linked to where programs are looked for.`, 'tools', { text: 'Run this in a terminal, then try again.', command: `brew link ${unlinked.join(' ')}` })
  throw r.code !== 0
    ? new SpeechSetupError(`Homebrew could not install ${left.join(' and ')} (exit ${r.code}).${said ? `\n${said}` : ''}`, 'tools', { text: 'To see all of it, run this in a terminal.', command: `brew install ${left.join(' ')}` })
    : new SpeechSetupError(`Homebrew says it is done, but what is needed from ${left.join(' and ')} is not in any usual place. An old version may be installed.`, 'tools', { text: 'Run this in a terminal, then try again.', command: `brew upgrade ${left.join(' ')}` })
}

/** Installed, whether or not linked. */
function inCellar(prefix: string, formula: string): boolean {
  const bin = TOOLS.find(t => t.formula === formula)!.bin
  const at = join(prefix, 'Cellar', formula)
  try {
    return readdirSync(at).some(v => existsSync(join(at, v, 'bin', bin)))
  } catch {
    return false
  }
}

/** What `root` started that still runs. `known` = an earlier answer: a parent may be gone by now. */
function family(root: number, known: ProcRow[]): ProcRow[] {
  const all = readProcTableSync().filter(p => !p.stat.startsWith('Z'))
  if (!all.length) return known.filter(p => pidAlive(p.pid))
  const seeds = all.filter(p => p.pgid === root || known.some(k => k.pid === p.pid && Math.abs(k.start - p.start) <= 2000)).map(p => p.pid)
  const ours = new Set([...seeds, ...descendantPids(seeds, all)])
  return all.filter(p => ours.has(p.pid))
}

/**
 * Stopping is Ctrl-C, once, and then waiting: for the program and for all it started.
 * It is never killed. Homebrew killed half way leaves what it was changing unlinked.
 */
export const spawnLines: SetupRunner = async (cmd, o) => {
  if (o.signal.aborted) return { code: 130, tail: [] }
  const tail: string[] = []
  let proc: ReturnType<typeof Bun.spawn>
  try {
    // A group of its own, as a shell gives it: Ctrl-C reaches all of it, and only from here.
    proc = Bun.spawn(cmd, { stdin: 'ignore', stdout: 'pipe', stderr: 'pipe', env: o.env, detached: true })
  } catch (e) {
    return { code: 127, tail: [e instanceof Error ? e.message : String(e)] }
  }
  let left: ProcRow[] = []
  let look: ReturnType<typeof setInterval> | undefined
  const stop = () => {
    left = family(proc.pid, left) // before it: what is orphaned by it has lost its parent after
    try { process.kill(-proc.pid, 'SIGINT') } catch { /* gone */ }
    look = setInterval(() => { left = family(proc.pid, left) }, 500)
  }
  o.signal.addEventListener('abort', stop, { once: true })
  const lines = async (stream: ReadableStream<Uint8Array>) => {
    let rest = ''
    const dec = new TextDecoder()
    const line = (l: string) => {
      const text = l.replace(/\u001b\[[0-9;?]*[A-Za-z]/g, '').replace(/[\u0000-\u001f\u007f]/g, '').trim().slice(0, 300)
      if (!text) return
      tail.push(text)
      if (tail.length > 20) tail.shift()
      o.onLine(text)
    }
    for await (const chunk of stream) {
      const all = (rest + dec.decode(chunk, { stream: true })).split(/[\r\n]/)
      rest = all.pop()!.slice(-2000)
      all.forEach(line)
    }
    line(rest)
  }
  try {
    // Not the pipes first: a child it leaves behind may hold them open.
    const reading = Promise.all([lines(proc.stdout as ReadableStream<Uint8Array>), lines(proc.stderr as ReadableStream<Uint8Array>)]).catch(() => {})
    const code = await proc.exited
    if (o.signal.aborted) while ((left = family(proc.pid, left)).length) await Bun.sleep(300)
    await Promise.race([reading, new Promise(r => setTimeout(r, 1000))])
    return { code, tail }
  } finally {
    clearInterval(look)
    o.signal.removeEventListener('abort', stop)
  }
}

// ---------------------------------------------------------------- the model

const freeOn = (dir: string): number | null => {
  let at = dir
  while (!existsSync(at) && dirname(at) !== at) at = dirname(at)
  try {
    const s = statfsSync(at)
    return s.bavail * s.bsize
  } catch {
    return null
  }
}

function room(d: SpeechDeps, to: string, bytes: number): void {
  const need = Math.max(0, bytes - (sizeOf(`${to}.part`) ?? 0)) + DISK_MARGIN
  const free = (d.freeBytes ?? freeOn)(dirname(to))
  if (free !== null && free < need) {
    throw new SpeechSetupError(`Not enough room on the disk: ${mb(free)} free where the model goes, and this needs ${mb(need)} (some of that is left free).`, 'disk', { text: 'Free some space, then try again.' })
  }
}

async function fetchModel(to: string, d: SpeechDeps, onEvent: (e: SpeechEvent) => void, signal: AbortSignal): Promise<void> {
  const spec = d.model ?? SPEECH_MODEL
  const part = `${to}.part`
  mkdirSync(dirname(to), { recursive: true })
  room(d, to, spec.bytes)
  const tell = (done: number) => onEvent({ step: 'model', text: `Downloading the speech model ${spec.name}`, done, total: spec.bytes })
  const again = { text: 'Try again. It goes on from where it stopped.' }

  let have = 0
  try {
    const st = lstatSync(part)
    if (st.isFile() && st.size <= spec.bytes) have = st.size
    else rmSync(part, { recursive: false })
  } catch { /* none */ }
  tell(have)

  if (have < spec.bytes) {
    try {
      have = await download(part, have, spec, d, tell, signal)
    } catch (e) {
      if (signal.aborted) throw cancelled()
      if (e instanceof SpeechSetupError) throw e
      throw new SpeechSetupError(`The download stopped: ${e instanceof Error ? e.message : String(e)}`, 'model', again)
    }
  }
  if (signal.aborted) throw cancelled()

  onEvent({ step: 'verify', text: 'Checking the download' })
  const size = sizeOf(part) ?? 0
  if (size < spec.bytes) throw new SpeechSetupError(`The download stopped at ${size} of ${spec.bytes} bytes.`, 'model', again)
  const sum = size === spec.bytes ? await sha256(part, signal) : ''
  if (signal.aborted) throw cancelled()
  if (size !== spec.bytes || sum !== spec.sha256) {
    rmSync(part, { force: true })
    throw new SpeechSetupError(
      `The download is not the file it should be (${size !== spec.bytes ? `${size} bytes, not ${spec.bytes}` : 'its checksum is wrong'}). It was deleted and not used.`,
      'model', { text: 'Try again. If it happens twice, something between this machine and huggingface.co is changing the file.' })
  }
  keep(to)
  renameSync(part, to)
}

/** Out of the way, never over: a broken file, a link that leads nowhere. */
function keep(path: string): void {
  if (!lstatSync(path, { throwIfNoEntry: false })) return
  let n = 1
  const at = () => `${path}.old${n > 1 ? n : ''}`
  while (lstatSync(at(), { throwIfNoEntry: false })) n++
  renameSync(path, at())
}

/** Into `part`, from `have` on. Returns how much is there. */
async function download(part: string, have: number, spec: ModelSpec, d: SpeechDeps, tell: (n: number) => void, signal: AbortSignal): Promise<number> {
  const get = d.fetch ?? ((url, init) => fetch(url, init))
  const ac = new AbortController()
  // Listened for from the start: an end that comes before the first read counts too.
  const dead = new Promise<never>((_, no) => ac.signal.addEventListener('abort', () => no(ac.signal.reason ?? new Error('stopped')), { once: true }))
  dead.catch(() => {})
  const stop = () => ac.abort()
  signal.addEventListener('abort', stop, { once: true })
  let stalled: ReturnType<typeof setTimeout> | undefined
  const alive = () => {
    clearTimeout(stalled)
    stalled = setTimeout(() => ac.abort(new Error('nothing arrived for a minute')), d.stallMs ?? STALL_MS)
  }
  const ask = async (from: number) => {
    alive()
    const res = await get(spec.url, { signal: ac.signal, redirect: 'follow', headers: { 'accept-encoding': 'identity', ...(from ? { range: `bytes=${from}-` } : {}) } })
    if (res.url && !res.url.startsWith('https://')) throw new Error(`sent on to ${new URL(res.url).origin}, which is not https`)
    return res
  }
  let file: Awaited<ReturnType<typeof open>> | undefined
  try {
    let res = await ask(have)
    if (have) {
      const range = /^bytes (\d+)-\d+\/(\d+)$/.exec(res.headers.get('content-range') ?? '')
      const goesOn = res.status === 206 && Number(range?.[1]) === have && Number(range?.[2]) === spec.bytes
      if (!goesOn) {
        have = 0
        if (res.status !== 200) {
          await res.body?.cancel().catch(() => {})
          res = await ask(0)
        }
      }
    }
    if (res.status !== (have ? 206 : 200) || !res.body) throw new Error(`${new URL(spec.url).host} answered ${res.status}`)
    const length = res.headers.get('content-length')
    if (length !== null && Number(length) !== spec.bytes - have) {
      await res.body.cancel().catch(() => {})
      throw new SpeechSetupError(`The file on ${new URL(spec.url).host} is not the one expected (${Number(length) + have} bytes, not ${spec.bytes}). Nothing was downloaded.`, 'model')
    }
    file = await open(part, have ? 'a' : 'w', 0o644)
    let told = 0
    const reader = res.body.getReader()
    for (;;) {
      const r = await Promise.race([reader.read(), dead])
      if (r.done) break
      alive()
      await file.write(r.value)
      have += r.value.byteLength
      // A server that does not stop: enough to know it is the wrong file.
      if (have > spec.bytes) { ac.abort(); break }
      if (Date.now() - told > 200) { told = Date.now(); tell(have) }
    }
    await file.sync()
    tell(Math.min(have, spec.bytes))
    return have
  } finally {
    clearTimeout(stalled)
    signal.removeEventListener('abort', stop)
    ac.abort()
    await file?.close().catch(() => {})
  }
}

async function sha256(path: string, signal: AbortSignal): Promise<string> {
  const h = createHash('sha256')
  for await (const chunk of createReadStream(path, { highWaterMark: 1 << 20 })) {
    if (signal.aborted) break
    h.update(chunk as Uint8Array)
  }
  return h.digest('hex')
}

// ---------------------------------------------------------------- does it work

/** A second of a plain tone. Not silence: that is turned away before whisper runs. */
export function testTone(): Uint8Array {
  const rate = 16_000
  const n = Math.round(rate * 1.2)
  const buf = Buffer.alloc(44 + n * 2)
  buf.write('RIFF', 0); buf.writeUInt32LE(36 + n * 2, 4); buf.write('WAVEfmt ', 8)
  buf.writeUInt32LE(16, 16); buf.writeUInt16LE(1, 20); buf.writeUInt16LE(1, 22)
  buf.writeUInt32LE(rate, 24); buf.writeUInt32LE(rate * 2, 28); buf.writeUInt16LE(2, 32); buf.writeUInt16LE(16, 34)
  buf.write('data', 36); buf.writeUInt32LE(n * 2, 40)
  for (let i = 0; i < n; i++) buf.writeInt16LE(Math.round(8000 * Math.sin((2 * Math.PI * 440 * i) / rate)), 44 + i * 2)
  return new Uint8Array(buf)
}

/** Only asked when a trial failed: if the model is not the one this downloads, it may be that. */
async function oddModel(d: SpeechDeps): Promise<Manual | null> {
  const env = d.env ?? process.env
  const spec = d.model ?? SPEECH_MODEL
  const path = voiceConfigFromEnv(env, places(d)).model
  const size = sizeOf(path)
  if (env[MODEL_SETTING] || size === null) return null
  if (size === spec.bytes && (await sha256(path, new AbortController().signal).catch(() => null)) === spec.sha256) return null
  const short = tildeify(path, d.home ?? homedir())
  return { text: `The model is ${size === spec.bytes ? 'not' : `${size} bytes, and not`} the one this downloads (${spec.name}, ${spec.bytes} bytes). If it is damaged, move it away and set up again.`, command: `mv -n ${short} ${short}.old` }
}

/** How often a busy voice service is asked again, a second apart. */
const BUSY_TRIES = 60

async function trial(d: SpeechDeps, onEvent: (e: SpeechEvent) => void, signal: AbortSignal): Promise<string> {
  onEvent({ step: 'check', text: 'Trying it on a test tone' })
  let last = ''
  const check = d.check ?? ((wav: Uint8Array) =>
    createVoiceService({ ...voiceConfigFromEnv(d.env ?? process.env, places(d)), kokoro: null }, { log: l => { last = l } })
      .transcribe(wav, 'audio/wav', { vocab: 'caller' }))
  const tryIt = async (n = 0): Promise<TranscribeResult> => {
    try {
      return await check(testTone())
    } catch (e) {
      // Somebody is being listened to: says nothing about whether it works.
      if (!(e instanceof VoiceError && e.status === 429)) throw e
      if (n >= BUSY_TRIES) throw new SpeechSetupError('Everything is in place, but it could not be tried: it was busy with something else.', 'check', { text: 'Try again in a moment.' })
      onEvent({ step: 'check', text: 'Waiting to try it: it is busy with something else' })
      await Bun.sleep(d.busyMs ?? 1000)
      if (signal.aborted) throw cancelled()
      return tryIt(n + 1)
    }
  }
  let r: TranscribeResult
  try {
    r = await tryIt()
  } catch (e) {
    if (e instanceof SpeechSetupError) throw e
    const odd = await oddModel(d)
    throw new SpeechSetupError(`Everything is in place, but a test failed: ${last || (e instanceof Error ? e.message : String(e))}`, 'check', odd ?? { text: 'Run `seeyourai speech setup` in a terminal to try again and see why.', command: 'seeyourai speech setup' })
  }
  // Turned away before whisper ran: that proves nothing.
  if (r.reason === 'silence' || r.reason === 'too-short') throw new SpeechSetupError(`Everything is in place, but a test failed: ffmpeg lost the test tone (${r.reason}).`, 'check')
  const took = `${(r.ms / 1000).toFixed(1)} s`
  return r.text ? `It transcribed a test tone in ${took} and heard "${r.text}".` : `It listened to a test tone in ${took} and heard no words in it, which is right.`
}

// ---------------------------------------------------------------- one run, watched

export interface SpeechStatus {
  plan: SpeechPlan
  running: boolean
  /** Told to stop, and not yet stopped: something is being finished or undone. */
  stopping?: true
  /** Running, but in another process. */
  elsewhere?: true
  progress?: SpeechEvent
  /** None = not tried yet, as things are now. */
  result?: SpeechOutcome & { at: number }
}

/** The dashboard's: started, watched and stopped by different requests. */
export function createSpeechSetup(d: SpeechDeps = {}) {
  let ac: AbortController | null = null
  let progress: SpeechEvent | undefined
  let mine: Kept | undefined
  let last: Promise<void> = Promise.resolve()

  const status = (): SpeechStatus => {
    const plan = speechPlan(d)
    if (ac) return { plan, running: true, ...(ac.signal.aborted ? { stopping: true as const } : {}), ...(progress ? { progress } : {}) }
    if (!speechSetupRunning(d)) {
      const result = lastOutcome(plan, d, mine)
      return { plan, running: false, ...(result ? { result } : {}) }
    }
    const done = downloaded(d)
    const total = (d.model ?? SPEECH_MODEL).bytes
    return { plan, running: true, elsewhere: true, progress: done ? { step: 'model', text: 'Downloading the speech model', done, total } : { step: 'tools', text: 'Working' } }
  }

  return {
    status,
    /** Throws when it cannot start. */
    start(): SpeechStatus {
      if (ac || speechSetupRunning(d)) throw new SpeechSetupError('Speech is already being set up on this machine.', 'busy')
      const first = speechPlan(d).manual[0]
      if (first) throw new SpeechSetupError(first.text, 'manual', first)
      const now = (ac = new AbortController())
      progress = undefined
      mine = undefined
      last = runSpeechSetup(d, e => { progress = e }, now.signal).then(
        said => { mine = kept(d, { ok: true, said }) },
        e => { mine = kept(d, outcomeOf(e)) },
      ).finally(() => { ac = null })
      return status()
    },
    /** False = none of ours is running. */
    cancel(): boolean {
      if (!ac) return false
      ac.abort() // again is nothing: a second Ctrl-C would interrupt the undoing
      return true
    },
    /** The run in progress, if any, is over. */
    settled: (): Promise<void> => last,
  }
}

export type SpeechSetup = ReturnType<typeof createSpeechSetup>
