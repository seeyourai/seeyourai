// A bot on Google's Antigravity CLI (`agy`), the pure half: what goes into its folder, what its
// hooks answer, whether it is on a turn, and when to wake it. Experimental (docs/AGENT-TOOLS.md#antigravity).
//
// How a message reaches it. agy has no channel notifications, so the mail and web servers run in
// "hook" delivery (channels/agent-inbox.ts): each message becomes one file in the bot's agent
// inbox, `.watchdog/agent-inbox/`. agy's own lifecycle hooks take them from there:
//   PreInvocation  before every model call: any waiting message is added as a user message
//   Stop           when it is about to stop: a waiting message keeps it going (decision continue)
// So nothing typed into its screen carries a message. A message that lands while it is idle
// waits until something starts a turn: the watchdog types one fixed line (WAKE_LINE) when the
// hooks say it is idle and messages wait (decideWake), and PreInvocation then hands them over.
//
// Busy or idle comes from the same hooks, not the screen: PreInvocation writes `busy`, Stop
// writes `idle` (fullyIdle: no background task left) or `waiting` (one still runs).

export const PLUGIN = 'seeyourai'
/** Where the plugin lives in the bot's folder (agy finds `.agents/plugins/<name>/`). */
export const PLUGIN_DIR = `.agents/plugins/${PLUGIN}`
export const AGY_STATE = 'agy-state.json'
export const AGENT_INBOX = 'agent-inbox'
/** The one line the watchdog types to start a turn; the messages themselves come from the hook. */
export const WAKE_LINE = 'New messages are waiting. Read them and answer each one.'
/**
 * The line typed once after a launch. agy starts its plugin's MCP servers (the mail and web
 * servers, which put each message into the agent inbox) only on its first turn, so until
 * something starts one no message even reaches the inbox, and no hook has said idle yet. With no
 * message to answer, a vaguer line sets the model exploring the folder: this one asks for nothing.
 */
export const START_LINE = 'Your session has just started and no messages have arrived yet. Do nothing now: use no tools and answer with the single word ready.'

export type AgyStateName = 'busy' | 'idle' | 'waiting'
export interface AgyState {
  state: AgyStateName
  /** ms since epoch, when a hook wrote it. */
  at: number
  conversationId?: string
  transcriptPath?: string
  /** The model agy says it called, e.g. "gemini-4-hydrogen-medium". */
  model?: string
}

/** One waiting message, as the channel server wrote it. */
export interface Pending {
  /** Its file name in the agent inbox; sorted by name = in order of arrival. */
  name: string
  source: string
  content: string
  meta: Record<string, string>
}

export interface HookAnswer {
  /** What the hook prints for agy. */
  out: Record<string, unknown>
  /** The state to write, or none for an event that says nothing about it. */
  state?: AgyState
  /** Messages handed over: move them out of the inbox. */
  take: string[]
}

const attr = (v: string): string => v.replace(/[&"<>]/g, c => ({ '&': '&amp;', '"': '&quot;', '<': '&lt;', '>': '&gt;' })[c]!)

/** One message as the model sees it: the same envelope a Claude Code bot gets from its channels. */
export function envelope(p: Pending): string {
  const attrs = Object.entries(p.meta).filter(([k]) => /^[a-z_]+$/.test(k)).map(([k, v]) => ` ${k}="${attr(String(v))}"`).join('')
  return `<channel source="${attr(p.source)}"${attrs}>\n${p.content}\n</channel>`
}

const str = (v: unknown): string | undefined => (typeof v === 'string' && v ? v : undefined)

function stateOf(name: AgyStateName, payload: Record<string, unknown>, now: number): AgyState {
  const s: AgyState = { state: name, at: now }
  const conversationId = str(payload.conversationId)
  const transcriptPath = str(payload.transcriptPath)
  const model = str(payload.modelName)
  if (conversationId) s.conversationId = conversationId
  if (transcriptPath) s.transcriptPath = transcriptPath
  if (model) s.model = model
  return s
}

/** What one hook call answers, given what waits in the inbox. Pure. */
export function decideAgyHook(event: string, payload: Record<string, unknown>, pending: Pending[], now: number): HookAnswer {
  if (event === 'PreInvocation') {
    return {
      out: pending.length ? { injectSteps: pending.map(p => ({ userMessage: envelope(p) })) } : {},
      state: stateOf('busy', payload, now),
      take: pending.map(p => p.name),
    }
  }
  if (event === 'Stop') {
    if (pending.length) {
      return {
        out: { decision: 'continue', reason: pending.map(envelope).join('\n\n') },
        state: stateOf('busy', payload, now),
        take: pending.map(p => p.name),
      }
    }
    return { out: {}, state: stateOf(payload.fullyIdle === false ? 'waiting' : 'idle', payload, now), take: [] }
  }
  return { out: {}, take: [] }
}

/** A state file's text, or undefined when it is not one. */
export function parseAgyState(text: string | null): AgyState | undefined {
  if (!text) return undefined
  try {
    const v = JSON.parse(text) as AgyState
    return (v.state === 'busy' || v.state === 'idle' || v.state === 'waiting') && typeof v.at === 'number' ? v : undefined
  } catch {
    return undefined
  }
}

/** A busy state older than this is not believed: the hook that would have ended it may never have run (a crash). */
export const BUSY_BELIEVED_MS = 30 * 60_000

/** A missing completion hook can leave a busy state behind after the turn ends. */
export function atRest(s: AgyState, now: number): boolean {
  return s.state === 'idle' || (s.state === 'busy' && now - s.at > BUSY_BELIEVED_MS)
}

/** On a turn right now? true / false, or undefined when nothing says (no state yet, or a busy too old to trust). */
export function agyWorking(s: AgyState | undefined, now: number): boolean | undefined {
  if (!s) return undefined
  if (s.state === 'busy') return now - s.at <= BUSY_BELIEVED_MS ? true : undefined
  return s.state === 'waiting'
}

/** After a wake line, wait this long for a hook to say its turn started before typing it again. */
export const WAKE_EVERY_MS = 30_000

/** Wait this long after a launch before typing START_LINE: agy draws its first screen and reads its sign-in. */
export const START_AFTER_MS = 15_000
/** A start line typed before agy reads its input is lost: with no hook since, type it again after this long, at most START_TRIES times. */
export const START_RETRY_MS = 20_000
export const START_TRIES = 3

/**
 * agy's own screens that wait for a person: trusting the folder, its terms, signing in. A line
 * typed then answers the screen instead (Enter takes the highlighted choice, which on the trust
 * screen is "Yes, I trust this folder"), so nothing is typed while one shows. seeyourai never
 * answers them: the owner does, in its terminal. The text is agy's own (1.5.25).
 */
export type AgyScreen = 'trust' | 'terms' | 'login'
const AGY_SCREENS: Array<[AgyScreen, RegExp]> = [
  ['trust', /Do you trust the contents of this project\?/],
  ['terms', /Terms of Service & Data Use/],
  ['login', /Select login method:/],
]

/** Which of agy's own screens the bot's screen shows, if any. */
export function agyScreenOf(screen: string | null | undefined): AgyScreen | null {
  if (!screen) return null
  for (const [name, re] of AGY_SCREENS) if (re.test(screen)) return name
  return null
}

/** What each screen asks of the owner, in one sentence. */
export const AGY_SCREEN_SAYS: Record<AgyScreen, string> = {
  trust: 'Antigravity is asking whether to trust this agent\'s folder. Choose “Yes, I trust this folder” in its terminal.',
  terms: 'Antigravity is showing its Terms of Service & Data Use screen.',
  login: 'Antigravity is asking to sign in.',
}

/** Should the watchdog type START_LINE now? When no hook has run since the launch: once, then again while none follows, up to START_TRIES. */
export function decideStart(o: { state: AgyState | undefined; starts: number; lastStartAt: number | null; now: number; launchedAt: number; startAfterMs?: number }): boolean {
  // A hook ran in this launch: a turn has started already (the start line, one typed by somebody, or a schedule).
  if (o.state && o.state.at >= o.launchedAt) return false
  if (o.starts >= START_TRIES) return false
  if (o.lastStartAt === null) return o.now - o.launchedAt >= (o.startAfterMs ?? START_AFTER_MS)
  return o.now - o.lastStartAt >= START_RETRY_MS
}

/** Should the watchdog type WAKE_LINE now? Only at rest, with messages waiting, and not while its last wake line is still starting a turn. */
export function decideWake(o: { state: AgyState | undefined; pending: number; lastWakeAt: number | null; now: number; launchedAt: number }): boolean {
  if (!o.pending) return false
  if (!o.state) return false
  if (!atRest(o.state, o.now)) return false
  // A state from before this launch says nothing about the agent running now.
  if (o.state.at < o.launchedAt) return false
  if (o.lastWakeAt === null) return true
  // A hook ran since the last wake: that turn started and ended, so wake again at once (a live chat waits for nothing).
  if (o.state.at >= o.lastWakeAt) return true
  // None yet: the line may still be starting a turn; type it again only after a while.
  return o.now - o.lastWakeAt >= WAKE_EVERY_MS
}

/**
 * The harness skills an Antigravity bot gets, copied into its plugin's `skills/` at every launch.
 * Copied, not linked: agy skips a skill whose files are outside the bot's folder (a link out of it,
 * of the folder or of SKILL.md itself), without a word (checked on 1.5.25). `claude-plan-limits`
 * reads the Claude plan, so it is not one of them.
 */
export const AGY_SKILLS = ['seeyourai'] as const

/**
 * The links an Antigravity bot's folder needs so agy finds what a Claude Code bot has, as
 * [link, target] pairs relative to the folder. agy reads AGENTS.md and GEMINI.md, never CLAUDE.md,
 * and skills from `.agents/skills/`, never `.claude/skills/` (checked on 1.5.25). So:
 *   - instructions only in CLAUDE.md: AGENTS.md links to it. Claude Code still reads CLAUDE.md
 *     alone (it reads AGENTS.md only when there is no CLAUDE.md), so a Claude Code bot is unchanged.
 *   - skills only in a real `.claude/skills/` folder (a bot made before `.agents/skills/`):
 *     `.agents/skills` links to it.
 * `has` says which names exist in the folder (a link counts, even a broken one: not ours to write over).
 */
export function agyLinksNeeded(has: (rel: string) => boolean, claudeSkillsIsRealDir: boolean): Array<[string, string]> {
  const out: Array<[string, string]> = []
  if (has('CLAUDE.md') && !has('AGENTS.md') && !has('GEMINI.md')) out.push(['AGENTS.md', 'CLAUDE.md'])
  if (claudeSkillsIsRealDir && !has('.agents/skills')) out.push(['.agents/skills', '../.claude/skills'])
  return out
}

export interface McpServerEntry { command: string; args: string[]; env?: Record<string, string> }

/** The files of the bot's seeyourai plugin, relative to its folder: hooks, and the channel servers that reply. */
export function renderAgyPlugin(o: { launcher: string; botDir: string; servers: Record<string, McpServerEntry> }): Record<string, string> {
  const q = (s: string) => `'${s.replace(/'/g, `'\\''`)}'`
  const hook = (event: string) => ({ type: 'command', command: `${q(o.launcher)} internal agy-hook ${event} ${q(o.botDir)}`, timeout: 10 })
  const hooks = { [PLUGIN]: { PreInvocation: [hook('PreInvocation')], Stop: [hook('Stop')] } }
  return {
    [`${PLUGIN_DIR}/plugin.json`]: `${JSON.stringify({ name: PLUGIN }, null, 2)}\n`,
    [`${PLUGIN_DIR}/hooks.json`]: `${JSON.stringify(hooks, null, 2)}\n`,
    [`${PLUGIN_DIR}/mcp_config.json`]: `${JSON.stringify({ mcpServers: o.servers }, null, 2)}\n`,
  }
}

/** What agy is started with; its plugin's channel servers inherit it: hook delivery, and no self-update under a running bot. */
export function applyAgyEnv(env: Record<string, string>, stateDir: string): void {
  // agy updates itself in the background; a bot's tool changing under it is how a working bot breaks for no reason.
  env.AGY_CLI_DISABLE_AUTO_UPDATE = '1'
  env.BOT_CHANNEL_DELIVERY = 'hook'
  env.BOT_AGENT_INBOX = `${stateDir}/${AGENT_INBOX}`
  // Its channels are its plugin's servers; Telegram is not one of them yet.
  delete env.TELEGRAM_BOT_TOKEN
  delete env.TELEGRAM_CHAT_ID
}
