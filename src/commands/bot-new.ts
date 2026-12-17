// Make a bot that works: check the request, say what would be made, make it. The
// one implementation behind `seeyourai bot new` and the dashboard's New bot page.
// Starting it and waiting for it are commands/bot-lifecycle.ts and bot-ready.ts.

import { SOUL_FILE, soulTemplate, withSoulImport } from '../lib/bot/soul.ts'
import { ensureAgentDataDir } from '../lib/bot/data-dir.ts'
import { checkDisplayName } from '../lib/bot/display-name.ts'
import { renameBot } from './bot-rename.ts'
import { BOT_ID_RE, newBotId } from '../lib/bot/bot-id.ts'
import { retiredIdError } from '../lib/bot/retired-bots.ts'
import { leadNamed, setLeadBot } from '../lib/bot/lead-bot.ts'
import { declaredBots } from './fleet-change.ts'
import { accessSync, constants, existsSync, lstatSync, readdirSync, realpathSync, statSync } from 'node:fs'
import { homedir, hostname as osHostname } from 'node:os'
import { basename, dirname, isAbsolute, join, resolve } from 'node:path'
import { BOT_NAME_RE } from '../lib/bot/bot-name.ts'
import { declaredBotDir } from '../lib/bot/config.ts'
import { parseEnvFile, setLiveEnvLine } from '../lib/bot/env-file.ts'
import { botEnvPath, botsDirOf, readDeclared, sessionOf } from '../lib/bot/bot-roster.ts'
import { expandTilde, tildeify } from '../lib/core/paths.ts'
import { agentsDirOf, brainRepoAt, brainRoot, sharedMemoryImport } from '../lib/core/brain-root.ts'
import { readAboutYou } from '../lib/bot/about-you.ts'
import { mailServerSpec, missingChannelServer } from '../lib/channels/channel-setup.ts'
import { execGroup } from '../lib/system/proc.ts'
import { hideCredentials } from '../lib/access/hide-credentials.ts'
import { hasSession } from '../lib/system/tmux.ts'
import { approveOwnMcpServers } from './bot-folder.ts'
import { buzzForNewAgent } from '../lib/buzz/apply.ts'
import { addOllamaBot, assertWritable, mcpWith, placeBot } from './bot-create.ts'
import { INSTRUCTIONS_FILE, instructionsFileIn } from '../lib/bot/instructions-file.ts'
import { HOST_GITIGNORE, hostBrainTop, hostFolderFor, hostFolderTaken } from '../lib/bot/host-folder.ts'
import { computerIdOf } from '../lib/system/computer-id.ts'
import { REPLIES, webServerSpec } from './bot-provider.ts'
import { renderBotEnvScaffold } from './bots.ts'
import { makeShortcut, noteShortcut } from './bot-shortcut.ts'
import { missingProgram, missingProgramSays, type ReadyDeps } from './bot-ready.ts'
import { serviceTarget } from './bot-service.ts'
import type { MachineCheck } from './machine-check.ts'
import { signInFix } from '../lib/claude/sign-in.ts'
import { newSpace } from '../lib/bot/board-manage.ts'
import { getBoardsRoot } from '../lib/bot/board-spaces.ts'
import { findTemplate, RESUME_SECTION, RIGHT_HAND_SECTION, SCOPE_SECTION, type BotTemplate } from '../lib/bot/bot-templates.ts'
import { isCodexEffort } from '../lib/harness/codex-models.ts'
import { CODEX_CONFIG_FILE } from '../lib/harness/codex.ts'
import { isModelId } from '../lib/harness/model-choices.ts'
import { applyHarnessToEnv, type HarnessProbe, type RunsOn } from './bot-harness.ts'
import { trustAgyWorkspace } from '../lib/harness/agy-trust.ts'
import { MAINTAINER_PURPOSE, MAINTAINER_ROLE, maintainerLaunchCmd, maintainerTemplate, reservedUsernameError, ROLE_KEY } from '../lib/bot/maintainer-role.ts'

export type Where = 'new' | 'existing' | 'repo'

export interface NewBotRequest {
  /** Its username: the handle it is declared, mailed and started by. */
  name: string
  /** What people see for it (lib/bot/display-name.ts); absent = its username. */
  displayName?: string
  /** Becomes AGENTS.md, unless the folder has an AGENTS.md or a CLAUDE.md. */
  purpose?: string
  where: Where
  /** Its permanent ID (lib/bot/bot-id.ts). Absent = made here. A new folder is named after it. */
  id?: string
  /** Default <brain>/agents/<its ID> (lib/core/brain-root.ts); the page never sends one, `seeyourai bot new --dir` may. */
  dir?: string
  repo?: string
  /** A starting point (lib/bot/bot-templates.ts); absent = assistant. */
  template?: string
  provider?: 'claude' | 'ollama'
  harness?: 'claude-code' | 'antigravity' | 'grok' | 'codex'
  model?: string
  effort?: string
  context?: string
  ollamaUrl?: string
  replies?: string
  /** Ollama: turn the model's thinking off. */
  noThinking?: boolean
  remoteControl?: boolean
  /** Commit and push everything in its folder, every minute. Off unless asked for in a
   *  folder or repository that was there before; in a new folder, what bots do. */
  gitSync?: boolean
  /** Start it at login, through launchd or systemd. */
  service?: boolean
  /** The person has read that the bot acts as them. */
  consent?: boolean
  /** Its board: `own` (or absent) = a new board named after it (lib/bot/board-manage.ts); `shared` = the install's default board. */
  board?: 'shared' | 'own'
}

export interface NewBotDeps {
  seeyouraiHome: string
  harnessDir: string
  /** Where `~` is. */
  home?: string
  /** Where the command was typed (the CLI sets it; the dashboard never does). Inside a brain repo, a new agent's folder defaults to `<brain>/<name>`. */
  cwd?: string
  /** This computer's hostname, for the Host's folder in a one-repo brain (lib/bot/host-folder.ts). Default: the OS's. */
  hostName?: () => string
  /** Where shortcuts go, and what they run; null = make none. */
  shortcut: { bindir: string; runner: string[] } | null
  hasSession?: (session: string) => Promise<boolean>
  which?: (bin: string) => string | null
  clone?: (repo: string, dir: string) => Promise<boolean>
  say?: (line: string) => void
  serviceFile?: (name: string) => string | null
  /** How `claude` is looked for. */
  ready?: Pick<ReadyDeps, 'which' | 'path'>
  /** "Logged in to Claude" (machine-check's loginCheck). Not signed in: the bot is made but
   *  not started. Absent: not asked. */
  signedIn?: () => Promise<MachineCheck | null>
  /** Which agent tools this computer has (bot-harness.ts). */
  probe?: HarnessProbe
  /** `bot new --reuse-retired-id`: the owner, at the command line, takes a removed bot's ID. Never set from the API. */
  reuseRetired?: boolean
  /** Set by the owner entry points. Never taken from a creation request. */
  trustAgy?: boolean
  /** The built-in Host (commands/maintainer.ts ensureMaintainer): web chat only, its own template
   *  and permissions, BOT_ROLE in its .env, never the lead. Only ensureMaintainer sets it; never taken
   *  from a creation request (the dashboard's page or `agent new`). */
  role?: typeof MAINTAINER_ROLE
}

/** Why a new bot was not started. */
export const NOT_SIGNED_IN_YET = 'Claude is not signed in on this machine, so it was not started.'

/** Claude is not signed in on this machine: why we think so, and how to sign in. */
export interface NotSignedIn {
  detail: string
  fix: { text: string; command: string }
}

export type NewBotField = 'name' | 'displayName' | 'template' | 'purpose' | 'dir' | 'repo' | 'model' | 'effort' | 'context' | 'replies' | 'consent'

export interface NewBotPlan {
  name: string
  /** Its permanent ID: what a new folder is named after. */
  id: string
  dir: string
  errors: Partial<Record<NewBotField, string>>
  warnings: string[]
  /** What pressing the button does, in order. */
  will: string[]
  /** The instructions file the folder already has (AGENTS.md or CLAUDE.md), so what it is
   *  for is already written; null when it has none. */
  instructionsFile: string | null
  /** The Host only: the one-repo brain it joins (`<top>/host-<computer>`), or null in a plain brain (agents/<id>). */
  hostBrain?: string | null
  /** Claude is not signed in, so it is made but not started. */
  notSignedIn?: NotSignedIn
}

export class NewBotError extends Error {
  constructor(message: string, readonly status: number, readonly field?: NewBotField) {
    super(message)
  }
}

/** Said before a bot is made, in both front ends. */
export const CONSENT = {
  claude: 'This agent runs as you on this machine, in Claude Code\'s auto mode: routine work goes ahead without asking, and a check stops actions that look risky. What it does, it does with your account\'s rights. Turning permission checks off is a separate choice, per agent, in its Settings.',
  antigravity: 'This agent runs as you on this machine in Antigravity. What it does, it does with your account\'s rights.',
  grok: 'This agent runs as you on this machine in Grok Build. What it does, it does with your account\'s rights.',
  codex: 'This agent runs as you on this machine in Codex. What it does, it does with your account\'s rights.',
  ollama: 'This agent runs as you on this machine. Claude Code asks before most actions and waits for your answer in its terminal; what you allow, it can do with your account\'s rights.',
} as const

export const runsOnOf = (r: Pick<NewBotRequest, 'provider' | 'harness'>): RunsOn =>
  r.provider === 'ollama' ? 'ollama' : (r.harness === 'antigravity' || r.harness === 'grok' || r.harness === 'codex' ? r.harness : 'claude-code')

const CONTROL = /[\x00-\x1f\x7f]/
const PURPOSE_MAX = 16_000
/** Names that are already mail senders, or the program itself. */
const RESERVED = new Set(['seeyourai', 'dashboard'])

// --- checks --------------------------------------------------------------------

async function retiredProblem(home: string, name: string): Promise<string | null> {
  try {
    return retiredIdError(home, name)
  } catch (e) {
    return e instanceof Error ? e.message : String(e)
  }
}

/** Why this cannot be an agent's name, or null. `maintainer` is the Host's alone (`isMaintainer`). */
export function nameError(name: string, isMaintainer = false): string | null {
  if (!name) return 'Give it a name.'
  if (!BOT_NAME_RE.test(name)) return "Letters, digits, '-' and '_' only, starting with a letter or digit, at most 64."
  if (RESERVED.has(name.toLowerCase())) return `'${name}' is used by seeyourai itself; choose another.`
  return reservedUsernameError(name, isMaintainer)
}

/** Only what plainly is a repository: git also runs helpers named in a URL (`ext::sh -c …`). */
export function repoError(repo: string): string | null {
  if (!repo) return 'Give the repository\'s address.'
  if (CONTROL.test(repo) || /\s/.test(repo)) return 'A repository address has no spaces or line breaks.'
  if (repo.startsWith('-')) return 'A repository address does not start with a dash.'
  if (repo.includes('::')) return 'That kind of address is not allowed; use https, ssh or a path.'
  const url = /^([a-z][a-z0-9+.-]*):\/\/(.*)$/i.exec(repo)
  if (url) {
    if (!/^(https?|ssh|git|file)$/i.test(url[1]!)) return 'Use an https, ssh, git or file address, or a path.'
    return /^([^/@]*@)?-/.test(url[2]!) ? 'That is not a repository address.' : null
  }
  if (repo.startsWith('/') || repo.startsWith('~/')) return null
  // git@host:path
  if (/^([\w.-]+@)?[\w][\w.-]*:[^:]/.test(repo)) return null
  return 'Use an https or ssh address, git@host:path, or a full path.'
}

const oneLine = (p: string) => p.trim()

/** The real path of something that may not exist yet. */
function realish(p: string): string {
  try {
    return realpathSync(p)
  } catch {
    const up = dirname(p)
    return up === p ? p : join(realish(up), basename(p))
  }
}

/** By device and inode: spelling, case and symlinks do not matter. */
function sameFile(a: string, b: string): boolean {
  if (a === b) return true
  try {
    const [x, y] = [statSync(a), statSync(b)]
    return x.dev === y.dev && x.ino === y.ino
  } catch {
    return false
  }
}

/** `p`, or a folder it is in, is `root`. */
function within(p: string, root: string): boolean {
  for (let at = p; ; at = dirname(at)) {
    if (sameFile(at, root)) return true
    if (dirname(at) === at) return false
  }
}

async function otherBots(seeyouraiHome: string): Promise<{ name: string; dir: string; session: string }[]> {
  const declared = (await readDeclared(botsDirOf(seeyouraiHome), { sort: false, unreadable: 'empty' })) ?? []
  return declared.map(({ name, env }) => ({ name, dir: declaredBotDir(seeyouraiHome, name, env), session: sessionOf(name, env) }))
}

/** Everything that can be known without making or asking for anything. */
export async function planBot(r: NewBotRequest, d: NewBotDeps): Promise<NewBotPlan> {
  const home = d.home ?? homedir()
  const errors: NewBotPlan['errors'] = {}
  const warnings: string[] = []
  const name = oneLine(r.name ?? '')
  const id = r.id && BOT_ID_RE.test(r.id) ? r.id : newBotId()
  const others = await otherBots(d.seeyouraiHome)
  const envPath = botEnvPath(botsDirOf(d.seeyouraiHome), name)

  let retiredNo: string | null = null
  const badName = nameError(name, d.role === MAINTAINER_ROLE)
  if (badName) errors.name = badName
  else if ((retiredNo = d.reuseRetired ? null : await retiredProblem(d.seeyouraiHome, name))) errors.name = retiredNo
  else if (existsSync(envPath) || others.some(o => o.name.toLowerCase() === name.toLowerCase())) errors.name = `There is already an agent called ${name}.`
  else if (others.some(o => o.session === name) || (await (d.hasSession ?? hasSession)(name).catch(() => false))) errors.name = `A terminal session called ${name} already exists on this machine.`

  const shownName = checkDisplayName(r.displayName ?? null)
  if (!shownName.ok) errors.displayName = shownName.error

  // --- folder
  const typed = oneLine(r.dir ?? '')
  const inBrain = !typed && d.cwd && r.where === 'new' && !badName ? brainRepoAt(d.cwd) : null
  // The Host joins a one-repo brain as any agent there does, in a folder named after this computer, so computers sharing the brain each keep their own.
  const hostBrain = d.role === MAINTAINER_ROLE && !typed && r.where === 'new' ? hostBrainTop(d.seeyouraiHome) : null
  const takenInBrain = hostBrain ? await hostFolderTaken(hostBrain) : null
  const hostDir = hostBrain && takenInBrain ? hostFolderFor(hostBrain, (d.hostName ?? osHostname)(), p => takenInBrain(p) || others.some(o => sameFile(realish(o.dir), realish(p))), computerIdOf(d.seeyouraiHome)) : null
  const asked = expandTilde(typed || hostDir || (inBrain ? join(inBrain, name) : join(agentsDirOf(brainRoot(d.seeyouraiHome)), id)), home)
  const dir = isAbsolute(asked) ? resolve(asked) : asked
  let instructionsFile: string | null = null
  const folder = (): string | null => {
    if (CONTROL.test(asked)) return 'A folder name has no line breaks.'
    if (!isAbsolute(asked)) return 'Give the full path, starting with / or ~/.'
    const real = realish(dir)
    if (sameFile(real, home)) return 'Give it a folder of its own, not your home folder.'
    if (within(real, d.harnessDir)) return `That is inside the seeyourai program (${d.harnessDir}). An agent's folder must be somewhere else.`
    if (within(real, d.seeyouraiHome) && !within(real, realish(brainRoot(d.seeyouraiHome)))) return `That is inside ${d.seeyouraiHome}, where seeyourai keeps its own files.`
    if (within(realish(d.harnessDir), real) || within(realish(d.seeyouraiHome), real)) return 'That folder contains seeyourai itself. Choose a folder that is only the agent\'s.'
    const used = others.find(o => sameFile(realish(o.dir), real))
    if (used) return `${used.name} already lives there.`
    const st = lstatSync(dir, { throwIfNoEntry: false })
    if (r.where === 'existing') {
      if (!st) return 'There is no such folder.'
      if (!statSync(dir, { throwIfNoEntry: false })?.isDirectory()) return 'That is not a folder.'
      try {
        accessSync(dir, constants.W_OK | constants.X_OK)
      } catch {
        return 'You cannot write there.'
      }
    } else if (st) {
      if (inBrain) return `${dir} already exists; choose another name, or another folder with --dir.`
      const empty = !inBrain && r.where === 'new' && st.isDirectory() && readdirSync(dir).length === 0
      if (!empty) return r.where === 'new' ? 'That folder already exists. To use it, choose "A folder I already have".' : 'That folder already exists; the repository needs a new one.'
    }
    const parent = others.find(o => within(dirname(real), o.dir))
    if (parent) warnings.push(`That is inside ${parent.name}'s folder (${parent.dir}), so ${parent.name} can read and change it.`)
    return null
  }
  if (!['new', 'existing', 'repo'].includes(r.where)) errors.dir = 'Choose where it lives.'
  else {
    const bad = folder()
    if (bad) errors.dir = bad
    else if (r.where === 'existing') instructionsFile = instructionsFileIn(dir)
  }

  const repo = oneLine(r.repo ?? '')
  if (r.where === 'repo') {
    const bad = repoError(repo)
    if (bad) errors.repo = bad
  }

  if (r.template !== undefined) {
    const t = findTemplate(r.template)
    if (typeof t === 'string') errors.template = t
  }

  // --- what it is for
  const purpose = d.role === MAINTAINER_ROLE ? MAINTAINER_PURPOSE : cleanPurpose(r.purpose ?? '')
  if (purpose.length > PURPOSE_MAX) errors.purpose = `At most ${PURPOSE_MAX} characters; put the rest in files in its folder.`
  else if (!purpose && !instructionsFile && r.where !== 'repo') errors.purpose = 'Say what it is for; a sentence is enough.'

  // --- what it runs on
  const runsOn = runsOnOf(r)
  const ollama = runsOn === 'ollama'
  if (runsOn === 'codex') {
    if (r.model && !isModelId(r.model.trim())) errors.model = 'Choose a Codex model or use the default.'
    if (r.effort && !isCodexEffort(r.effort)) errors.effort = 'Choose a Codex reasoning effort or use the default.'
  }
  if (ollama) {
    if (!r.model) errors.model = 'Choose a model.'
    if (r.context !== undefined && r.context !== '' && !/^[1-9]\d{2,8}$/.test(r.context)) errors.context = 'The context size is a number of tokens, such as 32768.'
    if (r.replies !== undefined && !REPLIES.some(x => x === r.replies)) errors.replies = `One of: ${REPLIES.join(', ')}.`
  }

  if (existsSync(join(d.seeyouraiHome, 'channels', name, 'web', 'threads')) && !errors.name) warnings.push(`An earlier agent was called ${name}; its chat history is still here and will show up.`)

  // --- in words
  // Paths in the sentences are shown under the home as ~/…; the plan's own `dir` stays absolute.
  const shown = (p: string): string => tildeify(p, home)
  const will: string[] = []
  if (r.where === 'repo') will.push(`Clone ${repo ? hideCredentials(repo) : 'the repository'} into ${shown(dir)}`)
  else if (r.where === 'new') will.push(`Make the folder ${shown(dir)}`)
  else will.push(`Use the folder ${shown(dir)}; nothing in it is replaced`)
  will.push(gitSays(r))
  if (instructionsFile) will.push(`Keep its ${instructionsFile} as it is`)
  else if (purpose) will.push(r.where === 'repo' ? `Write ${INSTRUCTIONS_FILE} from what you said, unless the repository has an ${INSTRUCTIONS_FILE} or a CLAUDE.md` : `Write ${INSTRUCTIONS_FILE} there, from what you said`)
  if (runsOn === 'antigravity') will.push('Run it on Antigravity')
  else if (runsOn === 'grok') will.push('Run it on Grok Build')
  else if (runsOn === 'codex') will.push(r.model && !errors.model ? `Run it on Codex with ${r.model}` : 'Run it on Codex')
  else if (ollama && r.model) will.push(`Run it on ${r.model}${r.noThinking ? ', with thinking off' : ''}`)
  if (runsOn === 'antigravity' && d.trustAgy) will.push('Trust this folder in Antigravity')
  if (runsOn === 'codex') will.push(`Set up its Mail, Chat and Talk channels in its ${CODEX_CONFIG_FILE}`)
  else will.push(ollama || d.role === MAINTAINER_ROLE ? 'Set up the web chat channel in its .mcp.json' : 'Set up its Mail, Chat and Talk channels in its .mcp.json')
  will.push(`Declare it in ${shown(envPath)}`)
  will.push(r.board === 'shared' ? 'Put it on the shared board' : `Make a board of its own for it, named ${name}`)
  if (d.shortcut && !errors.name) {
    const taken = shadowed(name, d)
    will.push(taken ? `Make no '${name}' command: ${taken} is already one` : `Make a '${name}' command in ${shown(d.shortcut.bindir)}, to open its terminal`)
  }
  const service = r.service && !errors.name ? (d.serviceFile ?? (n => serviceTarget(n, { home })?.file ?? null))(name) : null
  if (service) will.push(`Write ${shown(service)}, so it starts at login`)
  const notSignedIn = runsOn === 'claude-code' ? await signedOut(d) : null
  will.push(notSignedIn ? 'Not start it yet: Claude is not signed in on this machine. Start it once you have signed in' : 'Start it, and wait until it can be reached')
  return { name, id, dir, errors, warnings, will, instructionsFile, ...(d.role === MAINTAINER_ROLE ? { hostBrain } : {}), ...(notSignedIn ? { notSignedIn } : {}) }
}

/** Only a plain "not signed in" holds a bot back; not knowing does not. */
async function signedOut(d: NewBotDeps): Promise<NotSignedIn | null> {
  const c = await d.signedIn?.().catch(() => null)
  return c?.state === 'fail' ? { detail: c.detail, fix: signInFix() } : null
}

/** GIT_SYNC for a new bot; undefined = leave it unset. */
function gitSyncFor(r: NewBotRequest): 'auto' | 'off' | undefined {
  if (r.gitSync !== undefined) return r.gitSync ? 'auto' : 'off'
  return r.where === 'new' ? undefined : 'off'
}

function gitSays(r: NewBotRequest): string {
  const sync = gitSyncFor(r)
  if (sync === 'off') return 'Commit and push nothing by itself (GIT_SYNC=off)'
  return r.where === 'new'
    ? 'If that folder is in a git repository, now or later: commit and push everything in it, every minute'
    : 'Commit and push everything in this folder, every minute (GIT_SYNC=auto)'
}

function shadowed(name: string, d: NewBotDeps): string | null {
  const hit = (d.which ?? (b => Bun.which(b)))(name)
  return hit && hit !== join(d.shortcut!.bindir, name) ? hit : null
}

/** Text a person typed: one kind of line end, no control characters. */
export function cleanPurpose(text: string): string {
  return text.replace(/\r\n?/g, '\n').replace(/[\x00-\x08\x0b-\x1f\x7f\u200b\u200e\u200f\u202a-\u202e\u2066-\u2069\ufeff]/g, '').trim()
}

/** Where the owner profile is, and whether it already says something: the first-conversation text follows. */
export interface OwnerProfile { known: boolean }

export function renderAgentsMd(name: string, purpose: string, template?: BotTemplate, owner?: OwnerProfile, sharedImport?: string | null): string {
  return `# ${name}

You are ${name}, an agent that runs on this machine and is reached from the See Your AI
dashboard.

## What you are for

${purpose || `(Not written yet. Ask the person who runs you what ${name} is for, and write it here.)`}

${RIGHT_HAND_SECTION}
${SCOPE_SECTION}
${RESUME_SECTION}
${template?.section ? `${template.section}\n` : ''}## Memory

Save durable facts to \`memory/\`, one fact per file, with one line each in
\`memory/MEMORY.md\`. Read that file when a session starts. Never store secrets there.

## Your board

The board is private to the brain. Its Backlog.md cards stay in the brain folder and show in your
owner's dashboard. seeyourai never publishes the board or shares cards between brains. To work
with others, save a GitHub or Linear issue link on the card with \`seeyourai board link <id> <url>\`
and collaborate on the issue.

Keep track of what you are doing and what is next on your board: one Markdown file per task, in
the Backlog.md format. Your board is your own. If you were not given one, you share the install's board
(the \`default\` space in the brain's \`boards/\` folder) with other agents, so leave their cards alone
unless you are asked. \`seeyourai board\` always finds your board; do not make a \`backlog/\` folder
yourself. It shows on your page in the dashboard (the Board
tab), so use it instead of a task list of your own. Prefer \`seeyourai board\` for changing cards (\`list\`,
\`add\`, \`start\`, \`note\`, \`done\`, \`move\`, \`edit\`): every change shows in the board's feed. Give
every piece of work a card before you start it. A card is In Progress only while you are working on it.
Add a short note as the work goes ("tests passing", "PR opened"). \`start\` the moment you begin
(\`--as WORKER\` for a worker), \`done\` the moment it is verified, and move it back to To Do if you pause:
your owner reads the board's Timeline to see what was done and when, and an unrecorded start or finish is
invisible. On your own, work from the queue.
The seeyourai skill has the details.

${owner?.known ? ownerKnownSection() : firstConversationSection()}${sharedImport ? `\n@memory/MEMORY.md\n${sharedImport}\n` : ''}`
}

function ownerKnownSection(): string {
  return `## Your owner

You already know your owner: the owner's profile is \`about-you.md\` at the root of your brain,
shared by every agent (a rule in your instructions may carry its text). Do NOT run a get-to-know-you interview and do not ask the first-time
questions again. Ask only about what the file is missing, when it matters. Facts about your owner
go into that file; facts only about you go into your own \`memory/\`.
`
}

function firstConversationSection(): string {
  const path = 'about-you.md'
  return `## First conversation

Skip this whole section if the brain's \`${path}\` (at the root of your brain; a rule in your instructions may give its full path) already says something: you know your owner already, so
ask only about what it is missing.

In your first chat with your owner, before other work, get to know them. If they ask for
something specific first, do that, then offer the interview afterward. Ask about five short
questions, ONE AT A TIME, friendly, in plain words that work by voice. Wait for each answer.
They can skip any question.

1. Who are you, and what should I call you?
2. What is your work, or what fills your days?
3. What do you want help with, and what are your goals?
4. What eats up your week or frustrates you?
5. What should I be for, and what should I be called (my name and my job)?

Then save what you learned about THEM in the brain's \`${path}\` (who they are, their work, goals and
frustrations): that one file is shared by every agent, so never put it in your own memory. Save
what is only about you (your name and job) as \`memory/my-job.md\`, with a one-line entry in
\`memory/MEMORY.md\`. Tell your owner in a sentence or two what you saved and where, so they can read
or fix it. If they agreed to a new name for you, you may run
\`seeyourai agent rename <id> "<Name - job>"\`.

When you are done, delete this "First conversation" section from this file so you never ask again.
To do it again, they can say "interview me again".
`
}

// --- clone ---------------------------------------------------------------------

/** git with nobody to answer it: no prompts, no transport helpers, and an end. */
export async function cloneQuietly(repo: string, dir: string, timeoutSec = 600, signal?: AbortSignal): Promise<boolean> {
  const r = await execGroup(['git', '-c', 'protocol.ext.allow=never', 'clone', '--quiet', '--', repo, dir], {
    env: {
      ...process.env,
      GIT_TERMINAL_PROMPT: '0',
      GIT_ASKPASS: '',
      SSH_ASKPASS: '',
      GIT_ALLOW_PROTOCOL: 'file:git:http:https:ssh',
      GIT_SSH_COMMAND: process.env.GIT_SSH_COMMAND || 'ssh -oBatchMode=yes -oConnectTimeout=20',
      GIT_HTTP_LOW_SPEED_LIMIT: '1',
      GIT_HTTP_LOW_SPEED_TIME: String(Math.min(60, timeoutSec)),
    },
    timeoutMs: timeoutSec * 1000,
    signal,
  })
  if (r.ended === 'timeout') throw new NewBotError(`could not clone the repository: not done after ${Math.round(timeoutSec / 60) || 1} minutes. Clone it yourself, then choose that folder.`, 400, 'repo')
  if (r.ended) throw new NewBotError('stopped; nothing was created', 400)
  if (r.code === 0) return true
  const why = r.stderr.split('\n').filter(l => l.trim()).slice(-3).join(' ')
  throw new NewBotError(`could not clone the repository: ${hideCredentials(why || `git exit ${r.code}`)}`, 400, 'repo')
}

export { hideCredentials }

// --- make ----------------------------------------------------------------------

export interface CreatedBot {
  name: string
  dir: string
  envPath: string
  /** The shortcut, or why there is none. */
  shortcut: { link: string } | { why: string }
  warnings: string[]
  /** Claude is not signed in: do not start it. */
  notSignedIn?: NotSignedIn
}

let making = false

/** Makes the bot, or throws with nothing left behind. Does not start it. */
export async function createBot(r: NewBotRequest, d: NewBotDeps): Promise<CreatedBot> {
  // One at a time: two requests for one name (a double tap) or one folder must not both pass the checks.
  if (making) throw new NewBotError('Another agent is being made right now. Wait for it to finish.', 409)
  making = true
  try {
    return await make(r, d)
  } finally {
    making = false
  }
}

async function make(r: NewBotRequest, d: NewBotDeps): Promise<CreatedBot> {
  const say = d.say ?? (() => {})
  const plan = await planBot(r, d)
  const [field, message] = Object.entries(plan.errors)[0] ?? []
  if (message) throw new NewBotError(message, field === 'name' && /already/.test(message) ? 409 : 400, field as NewBotField)
  const runsOn = runsOnOf(r)
  const ollama = runsOn === 'ollama'
  const consentKey = runsOn === 'claude-code' ? 'claude' : runsOn
  if (r.consent !== true) throw new NewBotError(`${CONSENT[consentKey]} Say yes to that first.`, 400, 'consent')

  const { name, id, dir } = plan
  const repo = r.where === 'repo' ? expandTilde(oneLine(r.repo ?? ''), d.home ?? homedir()) : undefined
  const clone = d.clone ?? cloneQuietly
  const maintainer = d.role === MAINTAINER_ROLE
  if (maintainer && (runsOn !== 'claude-code' || r.where !== 'new')) throw new NewBotError('the Host runs on Claude Code, in a new folder', 400)
  const purpose = maintainer ? MAINTAINER_PURPOSE : cleanPurpose(r.purpose ?? '')
  const template = maintainer ? maintainerTemplate(d.seeyouraiHome, d.home ?? homedir()) : findTemplate(r.template) as BotTemplate
  // The Host imports the shared memory of the one-repo brain it joined; any other agent, of the brain repo it was made from.
  const brainTop = maintainer ? plan.hostBrain ?? null : d.cwd ? brainRepoAt(d.cwd) : null
  const sharedImport = brainTop ? sharedMemoryImport(dir, brainTop) : null
  const agentsMd = plan.instructionsFile ? undefined : withSoulImport(renderAgentsMd(name, purpose, template, { known: !!(await readAboutYou(d.seeyouraiHome).catch(() => '')) }, sharedImport))
  // A new agent gets its personality file; a folder that already has instructions keeps what it has.
  // A Host in a brain repo (GIT_SYNC on) keeps its own state out of git (lib/bot/host-folder.ts).
  const files = plan.instructionsFile ? undefined : { ...template.files, [SOUL_FILE]: soulTemplate(name), ...(maintainer && plan.hostBrain ? { '.gitignore': HOST_GITIGNORE } : {}) }
  const botsDir = botsDirOf(d.seeyouraiHome)
  const envPath = botEnvPath(botsDir, name)

  const bin = runsOn === 'antigravity' ? 'agy' : runsOn === 'grok' ? 'grok' : runsOn === 'codex' ? 'codex' : 'claude'
  const missing = await missingProgram(bin, undefined, d.ready, { service: r.service })
  if (missing) throw new NewBotError(bin === 'claude' ? missingProgramSays(missing) : `'${missing}' is not installed, or not where agents look for it, so an agent could not run.`, 400)
  // The Host has the web chat only: no mail server, so no peer's mail reaches it (in a one-repo brain too).
  for (const channel of ollama || maintainer ? (['web'] as const) : (['mail', 'web'] as const)) {
    const why = missingChannelServer(channel, d.harnessDir)
    if (why) throw new NewBotError(`the ${channel} channel cannot start: ${why}`, 500)
  }

  if (ollama) {
    await addOllamaBot(name, {
      id, repo, dir, gitSync: gitSyncFor(r), model: r.model, context: r.context || undefined, url: r.ollamaUrl, replies: r.replies, noThinking: r.noThinking, agentsMd: agentsMd ?? '', files,
    }, { botsDir, seeyouraiHome: d.seeyouraiHome, harnessDir: d.harnessDir, say, clone, reuseRetired: d.reuseRetired }).catch(e => {
      throw e instanceof NewBotError ? e : new NewBotError(e instanceof Error ? e.message : String(e), 400)
    })
  } else {
    let env = renderBotEnvScaffold(name, { id, repo, dir, gitSync: maintainer ? (plan.hostBrain ? 'auto' : 'off') : gitSyncFor(r), remoteControl: r.remoteControl === true, channels: maintainer ? ['web'] : ['mail', 'web'] })
    if (maintainer) {
      env = setLiveEnvLine(env, ROLE_KEY, MAINTAINER_ROLE)
      // Its own explicit auto mode. The computer's default is never added, and bypass is never kept.
      env = setLiveEnvLine(env, 'BOT_CMD', maintainerLaunchCmd(parseEnvFile(env).BOT_CMD ?? 'claude'))
      // Never reachable from the Claude app, whatever the computer's setting is.
      env = setLiveEnvLine(env, 'BOT_REMOTE_CONTROL', 'off')
    }
    // Off for this agent alone, whatever the computer's setting is.
    if (r.remoteControl === false) env = setLiveEnvLine(env, 'BOT_REMOTE_CONTROL', 'off')
    if (runsOn === 'antigravity' || runsOn === 'grok' || runsOn === 'codex') env = applyHarnessToEnv(env, runsOn, { model: r.model, effort: r.effort, remember: false }).text
    const raw = parseEnvFile(env)
    assertWritable(raw, { BOT_DIR: dir, BOT_REPO: repo })
    await placeBot({
      botDir: dir, envPath, env, repo, agentsMd, files, say, clone,
      check: folder => {
        const mcp = mcpWith(join(folder, '.mcp.json'), maintainer ? [['web', webServerSpec(d.harnessDir)]] : [['mail', mailServerSpec(d.harnessDir)], ['web', webServerSpec(d.harnessDir)]], true)
        return { ...mcp, said: mcp.before === null ? 'created' : 'added the channels to' }
      },
    })
    // "All agents" in Buzz's setting covers one made later: it gets the Buzz channel too (lib/buzz).
    if (runsOn === 'claude-code') {
      const buzz = await buzzForNewAgent({ home: d.seeyouraiHome, botsDir, harnessDir: d.harnessDir }, name)
      if (buzz?.changed) say('Buzz is on for it, as set for all agents')
    }
    // Before the first launch, so Claude Code does not stop at "new MCP servers found".
    if (runsOn === 'claude-code') await approveOwnMcpServers(dir).catch(() => {})
    if (runsOn === 'antigravity' && d.trustAgy) {
      await trustAgyWorkspace(d.home ?? homedir(), dir).catch(err => {
        const warning = `Could not trust this folder. ${err instanceof Error ? err.message : String(err)} Fix the issue, then approve trust in the agent's terminal.`
        plan.warnings.push(warning)
        say(`warning: ${warning}`)
      })
    }
  }

  // Its working-files folder, made now so it is there before the first launch (also made on every launch).
  ensureAgentDataDir(d.seeyouraiHome, name)

  // Its display name goes where Settings > Name keeps it (commands/bot-rename.ts).
  if (r.displayName?.trim()) await renameBot(botsDir, name, r.displayName).catch(e => say(`warning: its display name was not saved: ${e instanceof Error ? e.message : e}`))

  // A board of its own unless the shared one was asked for; no boards folder, no board here (it keeps the old per-agent backlog/). A failure here is a warning: the bot is made.
  if (r.board !== 'shared' && getBoardsRoot()) await newSpace(name).then(b => say(`made its board "${b.space}" (prefix ${b.prefix})`), e => say(`warning: its own board was not made, it falls back to the shared one: ${e instanceof Error ? e.message : e}`))

  // The first bot on an install is the lead (lib/bot/lead-bot.ts) unless one was chosen: the agent that helps
  // set up the rest. Never with full scope; that stays the owner's to give.
  if (!maintainer && !leadNamed(d.seeyouraiHome) && declaredBots(botsDir).length === 1) await setLeadBot(d.seeyouraiHome, botsDir, name).catch(() => {})

  // It exists and works without a shortcut, so that is not worth failing for.
  const taken = d.shortcut && shadowed(name, d)
  const shortcut = !d.shortcut ? { why: 'none asked for' } : taken ? { why: `${taken} is already a command` } : await makeShortcut(d.shortcut.runner, d.shortcut.bindir, name)
  if ('link' in shortcut) await noteShortcut(d.seeyouraiHome, name, shortcut.link).catch(() => {})
  return { name, dir, envPath, shortcut, warnings: plan.warnings, ...(plan.notSignedIn ? { notSignedIn: plan.notSignedIn } : {}) }
}
