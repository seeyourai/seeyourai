// `seeyourai provision add|list|update|remove` — one locked-down bot per app user.
//
// An app with an app talk API token asks the operator for a bot for one of its
// users → `provision add --app <app> --external-id <uuid> --template <file> …`
// creates a bot named `<prefix>-<hex>` from that id, in
// ~/.seeyourai/provisioned/<bot>/ (OUTSIDE any git repo: an app user's chats
// must never reach a remote), registers it with the harness, puts it on the
// app's token allowlist, and loads its LaunchAgent. `provision remove` unloads
// it and MOVES everything to provisioned/.removed/<bot>-<ts>/. Nothing is ever
// deleted. `provision update` rewrites the about block and/or the display name
// in the bot's CLAUDE.md, and/or the speech model and talk journal in its .env.
//
// What the bot is FOR is the app's business: it supplies the CLAUDE.md
// template. The harness fills a few placeholders and owns the lockdown.
//
// The content (names, sanitising, every generated file) is pure, in
// lib/bot/provision.ts. This module is the IO: it scans, plans, and applies. A plan
// is computed in full before anything is written, which is what `--dry-run`
// prints.
//
// Provisioned bots are found by the PROVISIONED / PROVISIONED_APP /
// PROVISIONED_EXTERNAL_ID keys in their .env, never by name. Idempotent: a
// second `provision add` for the same (app, external id) finds the bot, creates
// only what is missing (normally nothing), and never overwrites a file that exists.

import { ensureAgentDataDir } from '../lib/bot/data-dir.ts'
import { lstat, mkdir, open, readdir, readFile, rename, rm, stat, writeFile, chmod } from 'node:fs/promises'
import { copyFolder } from '../lib/bot/copy-folder.ts'
import { dirname, join } from 'node:path'
import { withBotLock } from '../lib/bot/bot-lock.ts'
import { parseEnvFile, setLiveEnvLine, type EnvRecord } from '../lib/bot/env-file.ts'
import { expandTilde, isDir } from '../lib/core/paths.ts'
import { readDeclared, sessionOf } from '../lib/bot/bot-roster.ts'
import type { ExecResult } from '../lib/system/proc.ts'
import { authDir } from '../lib/access/auth-store.ts'
import { retireBotId, readRetired } from '../lib/bot/retired-bots.ts'
import { addBotToApp, APP_NAME_RE, appsForBot, loadAppTokens, removeBotFromApp } from '../lib/access/app-tokens.ts'
import { BOT_NAME_RE } from '../lib/bot/bot-name.ts'
import {
  botNameCandidates,
  DEFAULT_PROFILE,
  ENV_APP,
  ENV_APPROVER_BOT,
  ENV_EXTERNAL_ID,
  ENV_PROFILE,
  getAbout,
  getProfile,
  isProvisionedBotName,
  isProvisionedEnv,
  parseExternalId,
  PROFILES,
  PROVISIONED_DIRNAME,
  provisionedDirOf,
  provisionPaths,
  removalStamp,
  renderClaudeMd,
  renderMemoryIndex,
  renderProvisionedEnv,
  renderProvisionedPlist,
  sanitizeAbout,
  sanitizeDisplayName,
  setAboutBlock,
  TEMPLATE_MAX_BYTES,
  validatePrefix,
  validateTemplate,
  type ProvisionPaths,
} from '../lib/bot/provision.ts'
import { DEFAULT_JOURNAL_THREADS, ENV_TALK_JOURNAL, ENV_TALK_JOURNAL_THREADS, GUIDANCE_MAX_BYTES, guidanceError, parseJournalFlag, type JournalSetting } from '../lib/talk/journal-provision.ts'
import { FsMemoryStore } from '../lib/bot/memory-store.ts'
import { parseJournalConfig } from '../lib/talk/talk-journal.ts'
import { schedulerDir } from '../lib/bot/schedule-runs.ts'
import { enableHint, missingImports } from './talk-journal.ts'
import { ENV_SPEECH_MODEL, parseSpeechModel, SPEECH_MODELS, type SpeechModel } from '../lib/voice/speech-model.ts'
import { writeFileAtomic } from '../lib/core/atomic-write.ts'

export interface ProvisionDeps {
  /** ~/.seeyourai */
  seeyouraiHome: string
  /** ~/.seeyourai/bots */
  botsDir: string
  /** The harness the bot runs on (SEEYOURAI_DIR, channel servers, launcher). */
  harnessDir: string
  /** The user's home directory. */
  home: string
  /** ~/Library/LaunchAgents */
  launchAgentsDir: string
  platform: NodeJS.Platform
  uid: number
  /** argv runner for launchctl (injected so tests never touch launchd). */
  exec: (argv: string[]) => Promise<ExecResult>
  hasSession: (session: string) => Promise<boolean>
  killSession: (session: string) => Promise<boolean>
  now: () => Date
}

export interface PlannedFile {
  path: string
  /** create = absent, will be written · keep = exists, left alone · update = rewritten (another bot's deny list) */
  action: 'create' | 'keep' | 'update'
  content: string
  mode?: number
}

export interface ProvisionAddResult {
  app: string
  external_id: string
  bot: string
  bot_dir: string
  /** The bot already existed for this (app, external id). */
  existed: boolean
  files: PlannedFile[]
  /** Side effects beyond file writes, in order (app allowlist, launchctl). */
  actions: string[]
  warnings: string[]
  dryRun: boolean
}

export interface ProvisionAddOpts {
  app: string
  externalId: string
  /** Path to the app's CLAUDE.md template. Read once, now; copied, never re-read. */
  template: string
  /** Bot-name prefix; defaults to the app name. */
  prefix?: string
  /** Untrusted; rejected (never stripped) unless plain letters. */
  name?: string
  /** Untrusted; sanitised and rendered after the template body. */
  about?: string
  /** The bot that handles this bot's approvals/escalations; its folder is denied. */
  approverBot?: string
  otelEndpoint?: string
  /** Which speech-to-text model hears this bot's audio: one of SPEECH_MODELS. */
  speechModel?: string
  /** The talk journal: web threads (TALK_JOURNAL_THREADS syntax) or `off`. Default: on, for the app's thread. */
  talkJournal?: string
  /** Path to guidance for the journal. Read once, now; copied, never re-read. */
  talkJournalGuidance?: string
  dryRun?: boolean
  /** Load the LaunchAgent (launchctl bootstrap). Off in tests. */
  start?: boolean
}

// --- scanning ------------------------------------------------------------------

async function exists(p: string): Promise<boolean> {
  return stat(p).then(() => true, () => false)
}

async function readEnv(path: string): Promise<EnvRecord | null> {
  const t = await readFile(path, 'utf8').catch(() => null)
  return t === null ? null : parseEnvFile(t)
}

async function declaredBots(botsDir: string): Promise<Map<string, EnvRecord>> {
  const out = new Map<string, EnvRecord>()
  for (const { name, env } of (await readDeclared(botsDir, { sort: true, unreadable: 'skip' })) ?? []) out.set(name, env)
  return out
}

/** Bots whose .env carries the provisioning provenance, i.e. made by `provision add`. */
async function provisionedBots(botsDir: string): Promise<Map<string, EnvRecord>> {
  const all = await declaredBots(botsDir)
  return new Map([...all].filter(([, env]) => isProvisionedEnv(env)))
}

async function listNames(dir: string, onlyDirs: boolean): Promise<string[]> {
  const names = await readdir(dir).catch(() => [] as string[])
  if (!onlyDirs) return names
  const out: string[] = []
  for (const n of names) if (await isDir(join(dir, n))) out.push(n)
  return out
}

function botDirOf(deps: ProvisionDeps, bot: string, env: EnvRecord): string {
  return expandTilde(env.BOT_DIR || join(deps.seeyouraiHome, 'checkouts', bot))
}

function pathsFor(deps: ProvisionDeps, bot: string): ProvisionPaths {
  return provisionPaths({ seeyouraiHome: deps.seeyouraiHome, botsDir: deps.botsDir, launchAgentsDir: deps.launchAgentsDir, bot })
}

function isInside(child: string, parent: string): boolean {
  const p = parent.replace(/\/+$/, '')
  return child === p || child.startsWith(`${p}/`)
}

function requireApp(app: string | undefined): string {
  const a = (app ?? '').trim()
  if (!a || !APP_NAME_RE.test(a)) throw new Error(`--app must be an app name (got '${app ?? ''}')`)
  return a
}

function requireExternalId(raw: string | undefined): string {
  const id = parseExternalId(raw ?? '')
  if (!id) throw new Error(`--external-id must be a UUID v4 (got '${raw ?? ''}')`)
  return id
}

function requireSpeechModel(raw: string | undefined): SpeechModel | undefined {
  if (raw === undefined) return undefined
  const m = parseSpeechModel(raw)
  if (!m) throw new Error(`--speech-model must be ${SPEECH_MODELS.join(' or ')} (got '${raw}')`)
  return m
}

/** Find the bot for an (app, external id), or null. */
async function findProvisionedBot(deps: ProvisionDeps, app: string, externalId: string): Promise<{ bot: string; env: EnvRecord } | null> {
  for (const [bot, env] of await provisionedBots(deps.botsDir)) {
    if (env[ENV_APP] === app && env[ENV_EXTERNAL_ID] === externalId) return { bot, env }
  }
  return null
}

/**
 * The remove/update guard: this bot was made by `provision add` and still lives
 * where `provision add` put it. Anything else is refused — these verbs move and
 * rewrite a whole bot, and must never reach a hand-built one.
 */
function assertProvisioned(deps: ProvisionDeps, bot: string, env: EnvRecord, verb: string): ProvisionPaths {
  if (!isProvisionedEnv(env)) throw new Error(`${bot} is not a provisioned agent (no PROVISIONED=1 / PROVISIONED_APP / PROVISIONED_EXTERNAL_ID in its .env) — use \`seeyourai agent remove\``)
  if (!isProvisionedBotName(bot)) throw new Error(`${bot}: not a name \`provision add\` makes — not ${verb} it`)
  const paths = pathsFor(deps, bot)
  if (botDirOf(deps, bot, env) !== paths.botDir) throw new Error(`${bot}: BOT_DIR is not ${paths.botDir} — not ${verb} it`)
  return paths
}

// --- template --------------------------------------------------------------------

/**
 * Read the app's template: a readable REGULAR file (a symlink to one is fine; a
 * dir, fifo or device is not), at most TEMPLATE_MAX_BYTES, valid UTF-8, and
 * passing validateTemplate (known placeholders only, no about markers).
 */
async function readTemplate(path: string): Promise<string> {
  if (!path) throw new Error('--template is required (the CLAUDE.md template for this app\'s agents)')
  const { file, text } = await readOperatorFile('--template', path, TEMPLATE_MAX_BYTES)
  const v = validateTemplate(text)
  if (!v.ok) throw new Error(`--template ${file}: ${v.error}`)
  return text
}

/** The operator's journal guidance, checked the same way. */
async function readGuidance(path: string): Promise<string> {
  if (!path) throw new Error('--talk-journal-guidance needs a file')
  const { file, text } = await readOperatorFile('--talk-journal-guidance', path, GUIDANCE_MAX_BYTES)
  const err = guidanceError(text)
  if (err) throw new Error(`--talk-journal-guidance ${file}: ${err}`)
  return text
}

async function readOperatorFile(flag: string, path: string, maxBytes: number): Promise<{ file: string; text: string }> {
  const p = expandTilde(path)
  const st = await stat(p).catch(() => null)
  if (!st) throw new Error(`${flag} ${p}: no such file`)
  if (!st.isFile()) throw new Error(`${flag} ${p}: not a regular file`)
  if (st.size > maxBytes) throw new Error(`${flag} ${p}: ${st.size} bytes, over the ${maxBytes}-byte cap`)
  // Read through one handle with a bounded buffer, so a file that grows after the stat can't blow the cap.
  const fh = await open(p, 'r')
  let bytes: Uint8Array
  try {
    const buf = new Uint8Array(maxBytes + 1)
    const { bytesRead } = await fh.read(buf, 0, buf.length, 0)
    if (bytesRead > maxBytes) throw new Error(`${flag} ${p}: over the ${maxBytes}-byte cap`)
    bytes = buf.subarray(0, bytesRead)
  } finally {
    await fh.close()
  }
  try { return { file: p, text: new TextDecoder('utf-8', { fatal: true }).decode(bytes) } } catch { throw new Error(`${flag} ${p}: not valid UTF-8`) }
}

/** What a declaration says about the talk journal now. */
function journalOf(env: EnvRecord): { on: boolean; threads: string[] } {
  const cfg = parseJournalConfig(env)
  const on = cfg.enabled && !cfg.errors.length
  return { on, threads: on ? cfg.threads.map(t => t.id) : [] }
}

/** Whether a declaration already says exactly this. No key at all counts as off. */
function journalMatches(env: EnvRecord, want: JournalSetting): boolean {
  return want.on ? journalOf(env).on && env[ENV_TALK_JOURNAL_THREADS] === want.threads : !parseJournalConfig(env).enabled
}

// --- add -------------------------------------------------------------------------

export async function provisionAdd(opts: ProvisionAddOpts, deps: ProvisionDeps): Promise<ProvisionAddResult> {
  const app = requireApp(opts.app)
  const externalId = requireExternalId(opts.externalId)
  const prefix = opts.prefix ?? app
  const perr = validatePrefix(prefix)
  if (perr) throw new Error(opts.prefix === undefined ? `--app '${app}' is not usable as a bot-name prefix; pass --prefix (${perr})` : `--prefix: ${perr}`)
  const nameR = sanitizeDisplayName(opts.name)
  if (!nameR.ok) throw new Error(nameR.error)
  const speechModel = requireSpeechModel(opts.speechModel)
  const asked = opts.talkJournal === undefined ? undefined : parseJournalFlag(opts.talkJournal, nameR.name)
  if (asked && !asked.on && opts.talkJournalGuidance !== undefined) throw new Error('--talk-journal-guidance with --talk-journal off: nothing would read it')
  const template = await readTemplate(opts.template)
  const guidance = opts.talkJournalGuidance === undefined ? undefined : await readGuidance(opts.talkJournalGuidance)
  const profile = getProfile(DEFAULT_PROFILE)

  // The approver: a real, non-provisioned bot whose folder this bot must not read.
  let approverBot: string | undefined
  let approverBotDir: string | undefined
  if (opts.approverBot !== undefined) {
    approverBot = opts.approverBot.trim()
    if (!approverBot || !BOT_NAME_RE.test(approverBot)) throw new Error(`--approver-bot must be an agent name (got '${opts.approverBot}')`)
    const approverEnv = await readEnv(join(deps.botsDir, `${approverBot}.env`))
    if (!approverEnv) throw new Error(`--approver-bot '${approverBot}': no such agent (${join(deps.botsDir, `${approverBot}.env`)})`)
    if (isProvisionedEnv(approverEnv)) throw new Error(`--approver-bot '${approverBot}' is itself a provisioned agent`)
    approverBotDir = botDirOf(deps, approverBot, approverEnv)
  }

  // The app must already exist: adding the bot never mints or reprints a token.
  const authPath = authDir(deps.seeyouraiHome)
  const { apps } = await loadAppTokens(authPath)
  if (!apps.some(a => a.name === app)) throw new Error(`--app '${app}': no such app (seeyourai app list)`)

  const warnings: string[] = []
  const declared = await declaredBots(deps.botsDir)
  const provisionedDir = provisionedDirOf(deps.seeyouraiHome)
  const retired = readRetired(deps.seeyouraiHome) // throws if the list is damaged: no guessing

  // Name: the bot this (app, external id) already has, else the shortest free candidate.
  let bot: string | null = null
  let existed = false
  const mine = [...declared].filter(([, env]) => isProvisionedEnv(env) && env[ENV_APP] === app && env[ENV_EXTERNAL_ID] === externalId).map(([b]) => b)
  if (mine.length) {
    bot = mine[0]!
    existed = true
    if (mine.length > 1) warnings.push(`${app} user ${externalId} has more than one agent (${mine.join(', ')}); using ${bot}`)
  } else {
    for (const cand of botNameCandidates(prefix, externalId)) {
      // Taken = any declaration (provisioned or not), or a leftover dir/plist we didn't make for this user.
      if (declared.has(cand)) continue
      if (retired[cand.toLowerCase()]) continue
      if (await exists(join(provisionedDir, cand))) continue
      if (await exists(join(deps.launchAgentsDir, `bot.${cand}.plist`))) continue
      bot = cand
      break
    }
    if (!bot) throw new Error(`${app} user ${externalId}: every candidate agent name is taken — resolve by hand`)
  }

  const paths = pathsFor(deps, bot)
  const existingEnv = declared.get(bot)
  if (existed && existingEnv) {
    if (botDirOf(deps, bot, existingEnv) !== paths.botDir) throw new Error(`${bot}: BOT_DIR is ${botDirOf(deps, bot, existingEnv)}, expected ${paths.botDir} — not touching it`)
    if ((existingEnv[ENV_APPROVER_BOT] ?? undefined) !== approverBot) {
      warnings.push(`${bot} already exists with approver '${existingEnv[ENV_APPROVER_BOT] ?? '(none)'}'; --approver-bot was not applied`)
    }
    if (speechModel !== undefined && (existingEnv[ENV_SPEECH_MODEL] || 'default') !== speechModel) {
      warnings.push(`${bot} already exists, so --speech-model was not applied (use: seeyourai provision update --app ${app} --external-id ${externalId} --speech-model ${speechModel})`)
    }
    if (asked && !journalMatches(existingEnv, asked)) {
      warnings.push(`${bot} already exists, so --talk-journal was not applied (use: seeyourai provision update --app ${app} --external-id ${externalId} --talk-journal "${asked.on ? asked.threads : 'off'}")`)
    }
  }
  if (approverBotDir && isInside(paths.botDir, approverBotDir)) {
    throw new Error(`--approver-bot '${approverBot}': its folder ${approverBotDir} contains this agent's folder, so it can't be denied`)
  }

  const harnessHomeEntries = (await listNames(deps.seeyouraiHome, false)).filter(e => e !== PROVISIONED_DIRNAME)
  const otherBots = (await listNames(provisionedDir, true)).filter(b => b !== bot && b !== '.removed')

  const createdAt = deps.now().toISOString()
  const claudeMd = renderClaudeMd(template, { DISPLAY_NAME: nameR.name, APP: app, BOT: bot, APPROVER_BOT: approverBot }, opts.about ?? '')
  const settings = profile.settings({ bot, paths, home: deps.home, approverBotDir, harnessHomeEntries, otherBots, otelEndpoint: opts.otelEndpoint })

  // On unless the operator says off. A bot that exists keeps what its .env says.
  const journal: JournalSetting = asked ?? { on: true, threads: DEFAULT_JOURNAL_THREADS }
  const journalOn = existingEnv ? journalOf(existingEnv).on : journal.on

  // The .env goes FIRST: it is what claims the name (the provenance keys), so a
  // run that dies halfway is completed by the next run instead of lengthening the name.
  const want: Array<Omit<PlannedFile, 'action'>> = [
    { path: paths.envPath, content: renderProvisionedEnv({ bot, app, externalId, approverBot, harnessDir: deps.harnessDir, paths, profile, speechModel, talkJournal: journal, createdAt }), mode: 0o600 },
    { path: paths.settingsPath, content: JSON.stringify(settings, null, 2) + '\n', mode: 0o600 },
    { path: paths.templateCopyPath, content: template, mode: 0o600 },
    { path: paths.mcpPath, content: profile.mcp(deps.harnessDir), mode: 0o600 },
    { path: paths.claudeMdPath, content: claudeMd, mode: 0o600 },
    { path: paths.memoryIndexPath, content: renderMemoryIndex(journalOn), mode: 0o600 },
  ]
  if (guidance !== undefined && journalOn) want.push({ path: paths.journalGuidancePath, content: guidance, mode: 0o600 })
  if (deps.platform === 'darwin') {
    want.push({ path: paths.plistPath, content: renderProvisionedPlist({ bot, harnessDir: deps.harnessDir, home: deps.home, paths }), mode: 0o644 })
  } else {
    warnings.push(`no LaunchAgent on ${deps.platform}: start it with your service manager (seeyourai agent launch ${bot})`)
  }

  const files: PlannedFile[] = []
  for (const f of want) files.push({ ...f, action: (await exists(f.path)) ? 'keep' : 'create' })
  if (guidance !== undefined && !journalOn) warnings.push(`${bot}'s talk journal is off, so --talk-journal-guidance was not applied`)
  else if (await exists(paths.journalGuidancePath)) {
    const have = await readFile(paths.journalGuidancePath, 'utf8').catch(() => null)
    if (guidance !== undefined && have !== guidance) warnings.push(`${paths.journalGuidancePath} already exists and was left alone, so --talk-journal-guidance was not applied (use provision update)`)
    else if (guidance === undefined && !existed && journalOn) warnings.push(`${paths.journalGuidancePath} already exists and will be used for ${bot}'s notes`)
  }
  if (existed && files.some(f => f.action === 'create')) warnings.push(`${bot} was incomplete; creating only the missing files`)
  const mdKept = files.find(f => f.path === paths.claudeMdPath)?.action === 'keep'
  if (existed && mdKept && (opts.about !== undefined || opts.name !== undefined)) {
    warnings.push(`${bot} already exists, so --name/--about were not applied (use: seeyourai provision update --app ${app} --external-id ${externalId} --name … --about …)`)
  }

  // Every OTHER provisioned bot's deny list must name this bot's dir too (rules can't negate).
  files.push(...(await siblingDenyRefresh(deps, bot, warnings)))

  const actions: string[] = []
  if (!(await appsForBot(authPath, bot)).includes(app)) actions.push(`app add-bot ${app} ${bot}`)
  const target = `gui/${deps.uid}/${paths.launchdLabel}`
  if (opts.start && deps.platform === 'darwin') {
    // `launchctl print` is read-only, so it runs in a dry run too.
    const loaded = (await deps.exec(['launchctl', 'print', target])).code === 0
    if (!loaded) actions.push(`launchctl bootstrap gui/${deps.uid} ${paths.plistPath}`)
  }

  const result: ProvisionAddResult = { app, external_id: externalId, bot, bot_dir: paths.botDir, existed, files, actions, warnings, dryRun: !!opts.dryRun }
  if (opts.dryRun) return result

  // --- apply ---
  await mkdir(provisionedDir, { recursive: true, mode: 0o700 })
  await mkdir(paths.botDir, { recursive: true, mode: 0o700 })
  await chmod(paths.botDir, 0o700).catch(() => {})
  await mkdir(join(paths.botDir, 'memory'), { recursive: true })
  ensureAgentDataDir(deps.seeyouraiHome, bot)
  await mkdir(paths.watchdogDir, { recursive: true })
  for (const f of files) {
    if (f.action === 'keep') continue
    await mkdir(dirname(f.path), { recursive: true })
    await writeFile(f.path, f.content, { mode: f.mode ?? 0o600 })
    if (f.mode !== undefined) await chmod(f.path, f.mode).catch(() => {})
  }
  for (const a of actions) {
    if (a.startsWith('app add-bot ')) {
      const r = await addBotToApp(authPath, app, bot)
      if (!r.ok) throw new Error(`app add-bot: ${r.error}`)
    } else if (a.startsWith('launchctl bootstrap ')) {
      const r = await deps.exec(['launchctl', 'bootstrap', `gui/${deps.uid}`, paths.plistPath])
      if (r.code !== 0) throw new Error(`launchctl bootstrap failed (${r.code}): ${r.stderr || r.stdout}`)
    }
  }
  return result
}

/** Re-derive every other provisioned bot's deny list, so it names every provisioned dir that exists now. */
async function siblingDenyRefresh(deps: ProvisionDeps, newBot: string, warnings: string[]): Promise<PlannedFile[]> {
  const out: PlannedFile[] = []
  const bots = await provisionedBots(deps.botsDir)
  const provisionedDir = provisionedDirOf(deps.seeyouraiHome)
  const dirs = new Set([...(await listNames(provisionedDir, true)).filter(b => b !== '.removed'), newBot])
  const harnessHomeEntries = (await listNames(deps.seeyouraiHome, false)).filter(e => e !== PROVISIONED_DIRNAME)
  for (const [bot, env] of bots) {
    if (bot === newBot) continue
    const profile = PROFILES[env[ENV_PROFILE] || DEFAULT_PROFILE]
    if (!profile) { warnings.push(`${bot}: unknown profile '${env[ENV_PROFILE]}' — its deny list was NOT refreshed`); continue }
    const p = pathsFor(deps, bot)
    const text = await readFile(p.settingsPath, 'utf8').catch(() => null)
    if (text === null) continue
    let json: { permissions?: { deny?: unknown } }
    try { json = JSON.parse(text) } catch { warnings.push(`${p.settingsPath}: not valid JSON — its deny list was NOT refreshed`); continue }
    let approverBotDir: string | undefined
    const approver = env[ENV_APPROVER_BOT]
    if (approver) {
      const approverEnv = await readEnv(join(deps.botsDir, `${approver}.env`))
      if (!approverEnv) { warnings.push(`${bot}: approver agent '${approver}' not found — its deny list was NOT refreshed`); continue }
      approverBotDir = botDirOf(deps, approver, approverEnv)
    }
    const deny = profile.deny({
      paths: p,
      home: deps.home,
      approverBotDir,
      harnessHomeEntries,
      otherBots: [...dirs].filter(b => b !== bot),
    })
    if (JSON.stringify(json.permissions?.deny) === JSON.stringify(deny)) continue
    const next = { ...json, permissions: { ...(json.permissions ?? {}), deny } }
    out.push({ path: p.settingsPath, action: 'update', content: JSON.stringify(next, null, 2) + '\n', mode: 0o600 })
  }
  return out
}

export function formatProvisionPlan(r: ProvisionAddResult): string {
  const lines: string[] = [`provision add${r.dryRun ? ' (dry run — nothing written)' : ''}: ${r.bot} for ${r.app} user ${r.external_id}${r.existed ? ' (already exists)' : ''}`]
  for (const f of r.files) {
    lines.push('', `=== ${f.action.toUpperCase()} ${f.path}${f.mode !== undefined ? ` (mode ${f.mode.toString(8)})` : ''}`)
    if (f.action !== 'keep') lines.push(f.content.replace(/\n$/, ''))
  }
  lines.push('', 'actions:', ...(r.actions.length ? r.actions.map(a => `  ${a}`) : ['  (none)']))
  for (const w of r.warnings) lines.push(`warning: ${w}`)
  return lines.join('\n') + '\n'
}

// --- list ------------------------------------------------------------------------

export interface ProvisionListEntry {
  bot: string
  app: string
  external_id: string
  approver_bot: string
  profile: string
  /** App tokens whose allowlist names this bot. */
  apps: string[]
  bot_dir: string
  running: boolean
  /** Which speech-to-text model hears it (an unset or unknown value is `default`). */
  speech_model: SpeechModel
  /** The harness keeps notes on its conversations. */
  talk_journal: boolean
  /** The web threads those notes cover (empty when off). */
  talk_journal_threads: string[]
}

export async function provisionList(deps: ProvisionDeps, opts: { app?: string } = {}): Promise<ProvisionListEntry[]> {
  const out: ProvisionListEntry[] = []
  for (const [bot, env] of await provisionedBots(deps.botsDir)) {
    if (opts.app !== undefined && env[ENV_APP] !== opts.app) continue
    const journal = journalOf(env)
    out.push({
      bot,
      app: env[ENV_APP]!,
      external_id: env[ENV_EXTERNAL_ID]!,
      approver_bot: env[ENV_APPROVER_BOT] ?? '',
      profile: env[ENV_PROFILE] || DEFAULT_PROFILE,
      apps: await appsForBot(authDir(deps.seeyouraiHome), bot),
      bot_dir: botDirOf(deps, bot, env),
      running: await deps.hasSession(sessionOf(bot, env)).catch(() => false),
      speech_model: parseSpeechModel(env[ENV_SPEECH_MODEL] ?? '') ?? 'default',
      talk_journal: journal.on,
      talk_journal_threads: journal.threads,
    })
  }
  return out
}

const journalCell = (e: ProvisionListEntry): string => (e.talk_journal ? e.talk_journal_threads.join(',') : 'off')

export function formatProvisionList(entries: ProvisionListEntry[]): string {
  if (!entries.length) return 'no provisioned agents (add one: seeyourai provision add --app <app> --external-id <uuid> --template <file>)\n'
  const w = Math.max(3, ...entries.map(e => e.bot.length))
  const aw = Math.max(3, ...entries.map(e => e.app.length))
  const jw = Math.max(7, ...entries.map(e => journalCell(e).length))
  return [
    `${'BOT'.padEnd(w)}  STATUS   ${'APP'.padEnd(aw)}  EXTERNAL_ID                           ${'JOURNAL'.padEnd(jw)}  APPROVER  TOKENS`,
    ...entries.map(e => `${e.bot.padEnd(w)}  ${(e.running ? 'RUNNING' : 'stopped').padEnd(7)}  ${e.app.padEnd(aw)}  ${e.external_id}  ${journalCell(e).padEnd(jw)}  ${e.approver_bot || '-'}  ${e.apps.join(',') || '-'}`),
    '',
  ].join('\n')
}

// --- update (the about block, the display name, the speech model, the talk journal) ----

export interface ProvisionUpdateResult {
  app: string
  external_id: string
  bot: string
  claude_md: string
  /** The about as rendered (sanitised); '' = cleared. */
  about: string
  /** The about that was there before. */
  previous: string
  /** The display name as rendered, when --name was given. */
  name?: string
  /** The speech model now set, when --speech-model was given. */
  speech_model?: SpeechModel
  /** The talk journal now set, when --talk-journal was given. */
  talk_journal?: JournalSetting
  /** When --talk-journal-guidance was given. */
  journal_guidance?: 'set' | 'cleared'
  /** What this did not do, for the operator. */
  notes: string[]
  changed: boolean
  dryRun: boolean
}

interface Planned {
  changed: boolean
  apply: () => Promise<void>
}

/** A rename would replace a symlink with a plain file and leave its target behind. */
async function assertRegular(path: string): Promise<void> {
  if (!(await lstat(path)).isFile()) throw new Error(`${path}: not a regular file — not updating it`)
}


/**
 * Set these keys (null = remove) in a provisioned bot's .env, and nothing else.
 * The text is read here (not reused from an earlier scan), the provenance guard
 * is re-run on exactly what was read, and the result is checked to differ in
 * those keys only before it replaces the file.
 */
async function planEnv(deps: ProvisionDeps, bot: string, edits: Record<string, string | null>): Promise<Planned> {
  const { envPath } = pathsFor(deps, bot)
  await assertRegular(envPath)
  const before = await readFile(envPath, 'utf8')
  const env = parseEnvFile(before)
  assertProvisioned(deps, bot, env, 'updating')
  const want: EnvRecord = { ...env }
  let after = before
  for (const [key, value] of Object.entries(edits)) {
    // A default on a bot that never had the key is already true: leave the file alone.
    if (env[key] === value || (env[key] === undefined && (value === null || value === NO_KEY_MEANS[key]))) continue
    try { after = setLiveEnvLine(after, key, value) } catch (e) { throw new Error(`${bot}: ${(e as Error).message}`) }
    if (value === null) delete want[key]
    else want[key] = value
  }
  const got = parseEnvFile(after)
  for (const k of new Set([...Object.keys(want), ...Object.keys(got)])) {
    if (want[k] !== got[k]) throw new Error(`${bot}: rewriting ${Object.keys(edits).join('/')} would also change ${k} — not updating it`)
  }
  return { changed: after !== before, apply: () => writeFileAtomic(envPath, after, { mode: 0o600 }) }
}
const NO_KEY_MEANS: Record<string, string> = { [ENV_SPEECH_MODEL]: 'default', [ENV_TALK_JOURNAL]: 'off' }

/** Set the journal guidance (null = take it away). */
async function planGuidance(path: string, text: string | null): Promise<Planned> {
  const have = await exists(path)
  if (have || (await lstat(path).catch(() => null))) await assertRegular(path)
  if (text === null) return { changed: have, apply: () => rm(path) }
  const before = have ? await readFile(path, 'utf8') : null
  return { changed: before !== text, apply: () => writeFileAtomic(path, text, { mode: 0o600 }) }
}

/**
 * Update a provisioned bot. `speechModel` changes only SPEECH_MODEL in its .env
 * (read per clip, so it takes effect at once). The rest is its CLAUDE.md:
 *   - `about` given → ONLY the about block changes; everything outside the
 *     markers is left byte-for-byte; the same about twice is a no-op; '' clears it.
 *   - `name` given → CLAUDE.md is re-rendered from the template COPY taken at add
 *     time with the new name, keeping the current about (or the new one).
 * `talkJournal` / `talkJournalGuidance` ('' = take it away) change the journal's keys
 * in the .env and the guidance file beside it, only when given, and take effect at the
 * next check. The bot's MEMORY.md is never touched: a note says so when it lacks the lines.
 * CLAUDE.md is read at session start, so it takes effect on the bot's next session.
 */
export async function provisionUpdate(
  opts: { app: string; externalId: string; about?: string; name?: string; speechModel?: string; talkJournal?: string; talkJournalGuidance?: string; dryRun?: boolean },
  deps: ProvisionDeps,
): Promise<ProvisionUpdateResult> {
  const app = requireApp(opts.app)
  const externalId = requireExternalId(opts.externalId)
  const speechModel = requireSpeechModel(opts.speechModel)
  const editsMd = opts.about !== undefined || opts.name !== undefined
  const editsJournal = opts.talkJournal !== undefined || opts.talkJournalGuidance !== undefined
  if (!editsMd && speechModel === undefined && !editsJournal) throw new Error('provision update: pass --about and/or --name (an empty --about clears it), and/or --speech-model, --talk-journal, --talk-journal-guidance')
  let name: string | undefined
  if (opts.name !== undefined) {
    const r = sanitizeDisplayName(opts.name)
    if (!r.ok) throw new Error(r.error)
    name = r.name
  }
  const journal = opts.talkJournal === undefined ? undefined : parseJournalFlag(opts.talkJournal, name)
  if (journal && !journal.on && opts.talkJournalGuidance) throw new Error('--talk-journal-guidance with --talk-journal off: nothing would read it')
  const guidance = opts.talkJournalGuidance === undefined ? undefined : opts.talkJournalGuidance === '' ? null : await readGuidance(opts.talkJournalGuidance)
  const found = await findProvisionedBot(deps, app, externalId)
  if (!found) throw new Error(`no provisioned agent for ${app} user ${externalId}`)
  const { bot, env } = found
  const paths = assertProvisioned(deps, bot, env, 'updating')
  const edits: Record<string, string | null> = {}
  if (speechModel !== undefined) edits[ENV_SPEECH_MODEL] = speechModel
  if (journal) {
    edits[ENV_TALK_JOURNAL] = journal.on ? 'on' : 'off'
    edits[ENV_TALK_JOURNAL_THREADS] = journal.on ? journal.threads : null
  }
  const envPlan = Object.keys(edits).length ? await planEnv(deps, bot, edits) : null
  const guidePlan = guidance === undefined ? null : await planGuidance(paths.journalGuidancePath, guidance)
  const notes: string[] = []
  const journalOn = journal ? journal.on : journalOf(env).on
  if (editsJournal && journalOn) {
    const store = new FsMemoryStore(b => (b === bot ? paths.botDir : undefined))
    const missing = await missingImports(store, bot, parseJournalConfig(env).daily)
    if (missing.length) notes.push(`${paths.memoryIndexPath} was NOT changed. ${enableHint(bot, paths.botDir, missing).trimEnd()}`)
  }
  if (guidance && !journalOn) notes.push(`${bot}'s talk journal is off, so nothing reads the guidance yet`)
  const md = await readFile(paths.claudeMdPath, 'utf8').catch(() => (editsMd ? null : ''))
  if (md === null) throw new Error(`${bot}: no CLAUDE.md at ${paths.claudeMdPath} (re-run provision add to complete it)`)

  const previous = getAbout(md)
  const about = opts.about !== undefined ? sanitizeAbout(opts.about) : previous
  let next: string
  if (name !== undefined) {
    const template = await readFile(paths.templateCopyPath, 'utf8').catch(() => null)
    if (template === null) throw new Error(`${bot}: no template copy at ${paths.templateCopyPath}, so the name can't be re-rendered`)
    next = renderClaudeMd(template, { DISPLAY_NAME: name, APP: env[ENV_APP]!, BOT: bot, APPROVER_BOT: env[ENV_APPROVER_BOT] }, about)
  } else {
    next = opts.about !== undefined ? setAboutBlock(md, about) : md
  }
  const result: ProvisionUpdateResult = { app, external_id: externalId, bot, claude_md: paths.claudeMdPath, about, previous, notes, changed: next !== md || !!envPlan?.changed || !!guidePlan?.changed, dryRun: !!opts.dryRun }
  if (name !== undefined) result.name = name
  if (speechModel !== undefined) result.speech_model = speechModel
  if (journal) result.talk_journal = journal
  if (guidance !== undefined) result.journal_guidance = guidance === null ? 'cleared' : 'set'
  if (opts.dryRun || !result.changed) return result

  // A session starting mid-write never reads half a file.
  if (next !== md) await writeFileAtomic(paths.claudeMdPath, next, { mode: 0o600 })
  // New guidance lands before the journal can be turned on without it.
  if (guidePlan?.changed && guidance !== null) await guidePlan.apply()
  if (envPlan?.changed) await envPlan.apply()
  if (guidePlan?.changed && guidance === null) await guidePlan.apply()
  return result
}

export function formatProvisionUpdate(r: ProvisionUpdateResult): string {
  const parts: string[] = []
  if (r.name !== undefined) parts.push(`name '${r.name}'`)
  if (r.speech_model !== undefined) parts.push(`speech model '${r.speech_model}' (used from the next clip)`)
  if (r.talk_journal) parts.push(r.talk_journal.on ? `talk journal on (${r.talk_journal.threads})` : 'talk journal off (notes already written are kept)')
  if (r.journal_guidance) parts.push(`journal guidance ${r.journal_guidance}`)
  const mdAsked = r.name !== undefined || r.about !== r.previous || (r.speech_model === undefined && !r.talk_journal && !r.journal_guidance)
  if (mdAsked) parts.push(r.about === r.previous ? 'about unchanged' : r.about ? `about set (${Array.from(r.about).length} chars)` : 'about cleared')
  const what = r.changed ? parts.join(', ') : 'unchanged'
  const tail = r.dryRun ? ' (dry run — nothing written)' : r.changed && mdAsked ? ". It takes effect on the agent's next session." : ''
  return `provision update: ${r.bot} (${r.app} user ${r.external_id}): ${what}${tail}\n${r.about && mdAsked ? `  about: ${r.about}\n` : ''}${r.notes.map(n => `note: ${n}\n`).join('')}`
}

// --- remove ----------------------------------------------------------------------

export interface ProvisionRemoveResult {
  bot: string
  app: string
  external_id: string
  moved_to: string
  steps: string[]
  dryRun: boolean
}

/** Move, never delete. Falls back to copy-then-remove-source across filesystems. */
async function moveSafe(src: string, dst: string): Promise<void> {
  await mkdir(dirname(dst), { recursive: true })
  try {
    await rename(src, dst)
  } catch (e) {
    if ((e as NodeJS.ErrnoException).code !== 'EXDEV') throw e
    await copyFolder(src, dst) // relative links kept relative: the source is removed next
    await rm(src, { recursive: true })
  }
}

export async function provisionRemove(
  opts: { bot?: string; app?: string; externalId?: string; dryRun?: boolean },
  deps: ProvisionDeps,
): Promise<ProvisionRemoveResult> {
  let bot: string
  let env: EnvRecord
  if (opts.app !== undefined || opts.externalId !== undefined) {
    const app = requireApp(opts.app)
    const externalId = requireExternalId(opts.externalId)
    const found = await findProvisionedBot(deps, app, externalId)
    if (!found) throw new Error(`no provisioned agent for ${app} user ${externalId}`)
    ;({ bot, env } = found)
    if (opts.bot && opts.bot !== bot) throw new Error(`${app} user ${externalId} is ${bot}, not ${opts.bot}`)
  } else {
    bot = (opts.bot ?? '').trim()
    if (!bot) throw new Error('usage: seeyourai provision remove (--bot <bot> | --app <app> --external-id <uuid>)')
    if (!BOT_NAME_RE.test(bot)) throw new Error(`not an agent name: ${bot}`)
    const e = await readEnv(join(deps.botsDir, `${bot}.env`))
    if (!e) throw new Error(`no such agent: ${bot}`)
    env = e
  }
  // Refuse anything `provision add` did not make: this verb moves a whole bot dir.
  const paths = assertProvisioned(deps, bot, env, 'moving')

  const dest = join(paths.provisionedDir, '.removed', `${bot}-${removalStamp(deps.now())}`)
  const harnessDest = join(dest, '.harness')
  const steps: string[] = []
  const label = `gui/${deps.uid}/${paths.launchdLabel}`
  if (deps.platform === 'darwin') steps.push(`launchctl bootout ${label}`)
  steps.push(`kill tmux session ${sessionOf(bot, env)}`)
  const apps = await appsForBot(authDir(deps.seeyouraiHome), bot)
  for (const a of apps) steps.push(`app remove-bot ${a} ${bot}`)
  const moves: Array<[string, string]> = [
    [paths.botDir, dest],
    [paths.envPath, join(harnessDest, `${bot}.env`)],
    [paths.settingsPath, join(harnessDest, `${bot}.settings.json`)],
    [paths.templateCopyPath, join(harnessDest, `${bot}.claude-template.md`)],
    [paths.journalGuidancePath, join(harnessDest, `${bot}.journal.md`)],
    [paths.journalStatePath, join(harnessDest, `${bot}.journal-state.json`)],
    [paths.plistPath, join(harnessDest, `bot.${bot}.plist`)],
    [join(deps.seeyouraiHome, 'channels', bot), join(harnessDest, 'channels')],
    [join(deps.seeyouraiHome, 'mail', bot), join(harnessDest, 'mail')],
    [schedulerDir(deps.seeyouraiHome, bot), join(harnessDest, 'scheduler')],
  ]
  const present: Array<[string, string]> = []
  for (const m of moves) if (await exists(m[0])) present.push(m)
  for (const [s, d] of present) steps.push(`move ${s} -> ${d}`)

  const result: ProvisionRemoveResult = { bot, app: env[ENV_APP]!, external_id: env[ENV_EXTERNAL_ID]!, moved_to: dest, steps, dryRun: !!opts.dryRun }
  if (opts.dryRun) return result

  await withBotLock(deps.seeyouraiHome, bot, 'remove', async () => {
    if (!(await exists(paths.envPath))) throw new Error(`no such agent: ${bot}`) // removed just before
    if (await exists(dest)) throw new Error(`${dest} already exists`)
    if (deps.platform === 'darwin') await deps.exec(['launchctl', 'bootout', label]) // not loaded → nonzero; fine
    await deps.killSession(sessionOf(bot, env)).catch(() => false)
    for (const a of apps) await removeBotFromApp(authDir(deps.seeyouraiHome), a, bot)
    await mkdir(dirname(dest), { recursive: true, mode: 0o700 })
    // The brain dir first (it becomes `dest`), then the harness-side files into it.
    for (const [s, d] of present) await moveSafe(s, d)
    await retireBotId(deps.seeyouraiHome, bot, deps.now()) // this ID is never given to a new bot
  })
  return result
}
