// Scoped device sessions: what a paired device may do once signed in.
//
// Four levels (named after GitHub's roles in the UI):
//   - 'owner'       : Admin. Everything, including who gets in: approve/deny/revoke devices, change
//                     levels, the profile, Terminal switch, remote sign-in, HTTPS-only, bypass mode,
//                     add workers, local jobs, Bill to. Only a PIN, password, passkey or recovery-code
//                     sign-in on this computer makes one. Granted to an approved device only by the grant flow (a fresh proof, HTTPS, 30 days).
//   - 'full'        : Maintain. Terminal, launch command, secrets, answering permission prompts; NOT
//                     the owner-only list above.
//   - 'no-terminal' : everything except Terminal (and owner-only trust changes)
//   - 'chat'        : view the dashboard and chat with agents; no settings, no restarts,
//                     no config/BOT_CMD/schedules/file writes, no Terminal
//   - 'member'      : a person the owner approved a device for (lib/access/people): their own chats with
//                     their own agents and nothing else. DERIVED by the gate from the person, never
//                     stored on a session and never accepted from disk. Its allowlist is not this file's
//                     but lib/access/member-policy; scopeAllows() here refuses a member everything.
//
// Limited scopes ('no-terminal' and 'chat') are enforced with an ALLOWLIST:
// any route not explicitly classified here is DENIED by default.

export type SessionScope = 'owner' | 'full' | 'no-terminal' | 'chat' | 'member'

/** The levels a session can be stored with. 'member' is deliberately not here: it is only ever derived from a person. */
export const SESSION_SCOPES: readonly SessionScope[] = ['owner', 'full', 'no-terminal', 'chat']
/** What a plain level change may set. Owner is not here: a device becomes Owner only through the grant flow (lib/access/owner-grant), which asks for a fresh proof. */
export const GRANTABLE_SCOPES: readonly SessionScope[] = ['full', 'no-terminal', 'chat']
export const DEFAULT_DEVICE_SCOPE: SessionScope = 'no-terminal'

export const SCOPE_LABELS: Record<SessionScope, string> = {
  owner: 'Owner',
  full: 'Full',
  'no-terminal': 'No Terminal',
  chat: 'Chat only',
  member: 'Member',
}

/** GitHub's name for each level, shown in grey beside ours. */
export const SCOPE_GITHUB_NAMES: Record<SessionScope, string> = {
  owner: 'Admin',
  full: 'Maintain',
  'no-terminal': 'Write',
  chat: 'Read',
  member: 'Triage',
}

/** One line on what each level means, for the Access page and wherever a level is picked. */
export const SCOPE_MEANINGS: Record<SessionScope, string> = {
  owner: 'Decides who gets in: approves devices, changes levels and the profile, adds computers',
  full: 'Everything an agent can do: Terminal, launch command, secrets, permission prompts',
  'no-terminal': 'Runs agents and changes settings, but has no Terminal',
  chat: 'Talks to agents and reads the dashboard, nothing else',
  member: 'Talks with the agents the owner chose, in their own chats, and nothing else',
}

/** A level a session may be stored with. NOT 'member': that is derived from a person, and a stored 'member' is refused (it reads as the lowest level). */
export function isSessionScope(v: unknown): v is Exclude<SessionScope, 'member'> {
  return v === 'owner' || v === 'full' || v === 'no-terminal' || v === 'chat'
}

export function isGrantableScope(v: unknown): v is SessionScope {
  return v === 'full' || v === 'no-terminal' || v === 'chat'
}

/** How long Owner lasts: a sign-in session, and a device raised to Owner, then it signs in again. */
export const OWNER_SESSION_MS = 30 * 24 * 60 * 60 * 1000
/** How old a PIN, password or passkey sign-in may be and still count as a fresh proof that it is the owner. */
export const FRESH_PROOF_MS = 5 * 60 * 1000
/**
 * How old a localhost Owner sign-in, used at the computer itself, may be for the EVERYDAY owner routes below
 * (EVERYDAY_OWNER_RULES) in the Locked profile. In Home there is no limit but the session's own. The dangerous
 * routes (requireFreshProof) still ask for a sign-in under FRESH_PROOF_MS, in every profile.
 */
export const LOCAL_EVERYDAY_MS = 12 * 60 * 60 * 1000

/**
 * The everyday owner routes: what an Owner at this computer does all day (start and stop a clone here, read the
 * settings pages and an agent's page). Reads, and the clone actions; never Terminal, the agent browser, MCP, an agent's
 * secrets or launch command (GET config with reveal), or any change to who gets in. A localhost Owner session at the computer keeps its Owner level for these past FRESH_PROOF_MS
 * (lib/access/gate stamps `everyday`, commands/route-kit isOwnerSession counts it). Nothing here grants Owner,
 * Terminal, secrets, bypass, or changes who gets in: those keep the 5-minute rule. An ALLOWLIST: a route not
 * named here is strict. A route here that can also do something dangerous checks for it itself
 * (POST /api/instances with `on` or an API-key runner, a restart of a clone on a worker).
 */
export const EVERYDAY_OWNER_RULES: readonly { methods: readonly string[]; match: RegExp; label: string }[] = [
  { methods: ['GET'], match: /^\/api\/access$/, label: 'the Access page (whether this browser is the owner)' },
  { methods: ['GET'], match: /^\/api\/setup$/, label: 'Set up this computer' },
  { methods: ['GET'], match: /^\/api\/(?:install-defaults|channels-check|own-responsibility|ai-setup|daemon-service)$/, label: 'settings pages, read' },
  { methods: ['GET'], match: /^\/api\/bot-states$/, label: 'agent states, read' },
  { methods: ['GET'], match: /^\/api\/bot\/[A-Za-z0-9._-]+\/(?:state|permission-mode|inheritance|helpers|context)$/, label: 'agent page and Settings, read' },
  { methods: ['GET'], match: /^\/api\/bot-groups$/, label: 'how the sidebar groups agents, read' },
  { methods: ['GET'], match: /^\/api\/bot\/[A-Za-z0-9._-]+\/permissions$/, label: 'permission prompts waiting on an agent, read (answering stays fresh-proof)' },
  { methods: ['GET'], match: /^\/api\/(?:people|access\/hosts|brain-changes\/held)$/, label: 'who is let in and memory held for the owner, read' },
  { methods: ['GET'], match: /^\/api\/instances$/, label: 'clones list' },
  { methods: ['POST'], match: /^\/api\/instances$/, label: 'start a clone on this computer' },
  { methods: ['POST'], match: /^\/api\/instances\/i-[a-f0-9]{8}\/(?:end|say|interrupt|restart)$/, label: 'stop, steer or restart a clone' },
]

/** Is this one of the everyday owner routes (EVERYDAY_OWNER_RULES)? */
export function isEverydayOwnerRoute(method: string, pathname: string): boolean {
  const m = method.toUpperCase()
  return EVERYDAY_OWNER_RULES.some(r => r.methods.includes(m) && r.match.test(pathname))
}

/**
 * When this session last proved it is the owner: its sign-in time, or a later fingerprint proof (device key). An
 * approved device (`kind: 'device'`) has no sign-in of its own, so only a fingerprint proof counts for it.
 * Undefined = never. This is the one place that reads a session's age as proof.
 */
export function lastProofAt(rec: { createdAt: number; proofAt?: number; kind?: unknown }): number | undefined {
  const fromSignIn = rec.kind !== 'device' ? rec.createdAt : undefined
  const fromKey = typeof rec.proofAt === 'number' ? rec.proofAt : undefined
  if (fromSignIn === undefined) return fromKey
  return fromKey === undefined ? fromSignIn : Math.max(fromSignIn, fromKey)
}

/**
 * A session's level. MIGRATION: a stored session with no scope is a browser that signed in with the
 * PIN, password, a passkey or the recovery code, and those are Owner. An approved device always
 * stored its scope, so one at Full stays Full (it can no longer approve others). An approved device
 * record with no scope (older) is Full, never Owner.
 */
export function sessionScope(s: { scope?: unknown; kind?: unknown; ownerUntil?: unknown; person?: unknown } | null | undefined, now: number = Date.now()): SessionScope {
  // A person's session (read from personSessions, lib/access/auth-store) is always a member, whatever else it says.
  if (s?.person === true) return 'member'
  // A device raised to Owner is Owner for 30 days, then Full until it signs in again.
  if (s?.scope === 'owner' && typeof s.ownerUntil === 'number' && now >= s.ownerUntil) return 'full'
  if (isSessionScope(s?.scope)) return s.scope
  // Only a MISSING scope is the old sign-in shape. A value we do not know is the lowest level.
  if (s?.scope !== undefined && s?.scope !== null) return 'chat'
  return s?.kind === 'device' ? 'full' : 'owner'
}

export type RouteScopeRule = {
  /** Minimum scope required to access this route. */
  minScope: SessionScope
  /** HTTP methods allowed, or '*' for any method. */
  methods: readonly string[] | '*'
  /** Path matcher. */
  match: RegExp
  /** Human-readable description for audits and tests. */
  label: string
}

const BOT = '[A-Za-z0-9._-]+'
const BOT_OR_REMOTE = '[^/]+'

/**
 * Explicit allowlist for every route in the daemon.
 * Evaluated in order; first match wins. Anything unmatched is DENIED to limited scopes.
 */
export const ROUTE_SCOPE_RULES: readonly RouteScopeRule[] = [
  // ---- Terminal & shell-like routes: 'full' only ----
  { minScope: 'full', methods: '*', match: /^\/api\/terminal(?:\/.*)?$/, label: 'terminal API' },
  { minScope: 'full', methods: '*', match: /^\/api\/terminal-access$/, label: 'terminal access check' },
  { minScope: 'full', methods: '*', match: /^\/ws\/terminal\/.+$/, label: 'terminal websocket' },
  { minScope: 'full', methods: '*', match: new RegExp(`^/api/bot/${BOT}/send-command$`), label: 'agent send-command (tmux)' },

  // Instances (copies of an agent that run a process): looking at them is Full, ending one is the owner's.
  { minScope: 'full', methods: ['GET'], match: /^\/api\/instances$/, label: 'instances list' },
  { minScope: 'owner', methods: ['POST'], match: /^\/api\/instances\/i-[a-f0-9]{8}\/end$/, label: 'end an instance' },

  // ---- Owner-only trust / device routes: 'owner' only. MCP and the agent browser stay at 'full'. ----
  { minScope: 'owner', methods: ['GET', 'POST', 'DELETE'], match: /^\/api\/access\/hosts(?:\/[^/]+)?$/, label: 'computers let in' },
  { minScope: 'owner', methods: ['POST'], match: /^\/api\/access\/(?:profile|terminal|remote-signin|https-only|require-signin|pin|logout-all|recovery-code)$/, label: 'access trust settings' },
  { minScope: 'owner', methods: ['GET', 'POST'], match: /^\/api\/people(?:\/per_[a-z2-7]{26}(?:\/remove)?)?$/, label: 'people the owner lets in' },
  { minScope: 'owner', methods: ['POST'], match: /^\/api\/devices\/(?:approve|deny|revoke|revoke-owners|grant-owner|remove-local-passkey|capability|scope|rename|short-signin\/(?:add|remove|init))$/, label: 'device management' },
  // The fingerprint key of an Owner session on a phone. Removing one is also the key's own session's (the route checks), so that rule is open to every signed-in level; a member is refused by member-policy.
  { minScope: 'owner', methods: ['GET'], match: /^\/api\/devices\/key\/status$/, label: 'fingerprint key status' },
  { minScope: 'owner', methods: ['POST'], match: /^\/api\/devices\/key\/(?:enroll\/(?:begin|finish)|proof\/(?:begin|finish))$/, label: 'fingerprint key enrol and proof' },
  { minScope: 'chat', methods: ['POST'], match: /^\/api\/devices\/key\/remove$/, label: 'remove a fingerprint key' },
  { minScope: 'owner', methods: ['POST'], match: /^\/api\/brain-changes\/c-[0-9a-f]{8}\/(?:accept|decline|promote)$/, label: 'the agent\'s brain changes' },
  { minScope: 'owner', methods: ['GET'], match: /^\/api\/brain-changes\/held$/, label: 'memory held for the owner' },
  { minScope: 'owner', methods: ['POST'], match: /^\/auth\/register\/(?:begin|finish)$/, label: 'passkey enrolment' },
  { minScope: 'full', methods: '*', match: /^\/mcp(?:\/.*)?$/, label: 'MCP endpoint' },
  { minScope: 'full', methods: '*', match: /^\/ws\/browser\/.+$/, label: 'agent browser live view websocket' },
  { minScope: 'full', methods: '*', match: new RegExp(`^/api/bot/${BOT}/browser(?:/.*)?$`), label: 'agent browser routes' },
  { minScope: 'full', methods: ['GET'], match: new RegExp(`^/api/bot/${BOT}/context$`), label: 'agent context breakdown' },
  { minScope: 'full', methods: ['GET'], match: new RegExp(`^/api/bot/${BOT}/history$`), label: 'agent full history (chat, channels and work sessions)' },

  // ---- Health, auth state, logout, login-surface device endpoints: 'chat' ----
  { minScope: 'chat', methods: ['GET', 'HEAD'], match: /^\/healthz$/, label: 'healthz' },
  { minScope: 'chat', methods: ['GET'], match: /^\/auth\/state$/, label: 'auth state' },
  { minScope: 'chat', methods: ['POST'], match: /^\/auth\/logout$/, label: 'logout' },
  // Credential checks that mint a FRESH session: a Full device signs in here to become Owner.
  { minScope: 'chat', methods: ['POST'], match: /^\/auth\/(?:pin|password|login\/begin|login\/finish)$/, label: 'sign-in credential checks' },
  { minScope: 'chat', methods: ['POST'], match: /^\/api\/devices\/(?:request|status)$/, label: 'device pairing request/status' },
  { minScope: 'chat', methods: ['POST'], match: /^\/api\/devices\/app-version$/, label: 'device app version report' },
  { minScope: 'chat', methods: ['POST'], match: /^\/api\/applog$/, label: 'client error log' },

  // ---- Chat & Voice & Talk: 'chat' ----
  { minScope: 'chat', methods: ['GET', 'POST', 'DELETE'], match: /^\/api\/chat\/.+$/, label: 'chat API' },
  { minScope: 'chat', methods: ['GET'], match: /^\/ws\/chat\/.+$/, label: 'chat websocket' },
  { minScope: 'chat', methods: ['GET', 'POST'], match: /^\/api\/voice(?:\/.*)?$/, label: 'voice API' },
  { minScope: 'chat', methods: ['GET'], match: /^\/api\/speech$/, label: 'speech setup status' },
  { minScope: 'chat', methods: ['GET'], match: new RegExp(`^/api/bot/${BOT}/canvas$`), label: 'agent canvas state' },
  { minScope: 'chat', methods: ['POST'], match: new RegExp(`^/api/bot/${BOT}/canvas/action$`), label: 'agent canvas tap' },

  // ---- Read-only dashboard & agent views: 'chat' ----
  { minScope: 'chat', methods: ['GET'], match: /^\/api\/access$/, label: 'access summary' },
  { minScope: 'chat', methods: ['GET'], match: /^\/api\/me$/, label: 'who I am and my agents' },
  { minScope: 'chat', methods: ['GET'], match: /^\/api\/(?:bots|fleet|identity|machine|ai-setup|bot-inventory|bot-skill-sources)$/, label: 'fleet and machine info' },
  { minScope: 'chat', methods: ['GET'], match: /^\/api\/(?:activity|usage|usage\/window|plan-meter|telemetry|capacity|capacity\/plan|links)$/, label: 'dashboard telemetry' },
  { minScope: 'chat', methods: ['GET'], match: /^\/api\/(?:harness\/releases|harness\/update|android\/latest|android\/apk)$/, label: 'release and app info' },
  { minScope: 'chat', methods: ['GET'], match: /^\/api\/(?:bot-files|bot-file|bot-asset)$/, label: 'read-only agent files' },
  { minScope: 'chat', methods: ['GET'], match: /^\/api\/(?:schedules|calendar|schedules\/runs|schedules\/detail)$/, label: 'read-only schedules' },
  { minScope: 'chat', methods: ['GET'], match: /^\/api\/(?:board\/waiting|board\/work|board\/usage|board\/feed|boards|boards\/[^/]+\/board)$/, label: 'read-only boards' },
  { minScope: 'chat', methods: ['GET'], match: /^\/api\/(?:mail|inbox|peers|mailgraph)$/, label: 'read-only mail and peers' },
  { minScope: 'chat', methods: ['GET'], match: /^\/api\/(?:push\/key|notify\/settings|notify\/feed)$/, label: 'read-only notifications' },
  { minScope: 'chat', methods: ['GET'], match: /^\/api\/(?:avatar-stills|eyebot|avatar\/eyebot\.vrm|avatar\/eyebot-stills\.webp)$/, label: 'avatar assets' },
  { minScope: 'chat', methods: ['GET'], match: new RegExp(`^/api/bot/${BOT_OR_REMOTE}/(?:activity|board|board/feed)$`), label: 'read-only agent activity and board' },
  { minScope: 'chat', methods: ['GET', 'HEAD'], match: new RegExp(`^/api/bot/${BOT}/picture-image$`), label: 'agent image picture' },
  { minScope: 'chat', methods: ['GET'], match: /^\/api\/bot-states$/, label: 'read-only agent states, many at once' },
  { minScope: 'chat', methods: ['GET'], match: new RegExp(`^/api/bot/${BOT}/(?:state|status|about|avatar|avatar-still|picture|skills|provider|provider/models|model|harness|telegram|permission-mode|permissions|idle-fit|schedules.*)$`), label: 'read-only agent details' },

  // ---- Config / restarts / mutations / admin: 'no-terminal' ----
  { minScope: 'no-terminal', methods: ['GET'], match: /^\/api\/computer\/insights$/, label: 'computer specs, disk and what seeyourai takes' },
  { minScope: 'no-terminal', methods: ['POST'], match: /^\/api\/computer\/insights\/refresh$/, label: 'measure sizes again' },
  { minScope: 'no-terminal', methods: ['GET'], match: /^\/api\/devices(?:\/names|\/requests\/.+)?$/, label: 'devices list' },
  { minScope: 'no-terminal', methods: ['GET'], match: new RegExp(`^/api/bot/${BOT}/(?:config|data-folder)$`), label: 'agent config read' },
  // What each helper is doing: task text, file names, search patterns, command descriptions. More than a chat-only device sees (the plain count is in /api/fleet).
  { minScope: 'no-terminal', methods: ['GET'], match: new RegExp(`^/api/bot/${BOT}/helpers$`), label: 'helpers list and steps' },
  { minScope: 'no-terminal', methods: ['GET'], match: /^\/api\/(?:brain-folder|daemon-service|channels-check|install-defaults|model-tiers|own-responsibility|new-bot\/models|setup\/.+|fleet\/requests.*)$/, label: 'setup and fleet reads' },
  { minScope: 'owner', methods: ['POST'], match: new RegExp(`^/api/bot/${BOT}/service$`), label: 'agent login service' },
  { minScope: 'owner', methods: ['POST'], match: /^\/api\/daemon-service$/, label: 'dashboard login service' },
  { minScope: 'no-terminal', methods: ['GET'], match: /^\/api\/background$/, label: 'is background running alive' },
  { minScope: 'owner', methods: ['POST'], match: /^\/api\/background\/fix$/, label: 'start background running again' },
  { minScope: 'owner', methods: ['POST'], match: /^\/api\/channels-check$/, label: 'channels check and delivery default' },
  { minScope: 'full', methods: ['GET'], match: new RegExp(`^/api/bot/${BOT}/inheritance$`), label: 'what an agent follows from the computer' },
  { minScope: 'full', methods: ['PUT'], match: /^\/api\/install-defaults$/, label: 'settings every agent follows' },
  { minScope: 'no-terminal', methods: ['GET'], match: /^\/api\/maintainer$/, label: 'this computer\'s Maintainer' },
  { minScope: 'full', methods: ['POST'], match: /^\/api\/maintainer\/propose$/, label: 'a settings change for the owner to answer' },
  { minScope: 'full', methods: ['PUT'], match: /^\/api\/model-tiers$/, label: 'what each model tier is good at' },
  { minScope: 'owner', methods: ['POST'], match: /^\/api\/own-responsibility$/, label: 'agents answer for themselves in macOS warnings' },
  { minScope: 'no-terminal', methods: ['POST'], match: new RegExp(`^/api/bot/${BOT}/(?:restart|restart-when-idle|start|wake|stop|remove|config|model|use-default|harness|provider|telegram|permission-mode|about|avatar|avatar/reset|picture|picture-image|lead|skills|permissions(?:/.*)?)$`), label: 'agent admin mutations' },
  { minScope: 'no-terminal', methods: ['POST'], match: /^\/api\/(?:bots\/restart-stale-when-idle|new-bot|new-bot\/plan)$/, label: 'agent lifecycle' },
  { minScope: 'no-terminal', methods: ['POST', 'PUT', 'PATCH', 'DELETE'], match: new RegExp(`^/api/bot/${BOT_OR_REMOTE}/board(?:\/.*)?$`), label: 'board mutations' },
  { minScope: 'no-terminal', methods: ['POST', 'PUT', 'PATCH', 'DELETE'], match: /^\/api\/(?:boards(?:\/.*)?|schedules(?:\/.*)?|bot\/[^/]+\/schedules(?:\/.*)?)$/, label: 'boards and schedules mutations' },
  { minScope: 'no-terminal', methods: ['POST'], match: /^\/api\/(?:mail|mailgraph\/send|peers\/(?:forget|hide|unhide)|brain-folder|setup\/.+|harness\/update|speech(?:\/(?:cancel|setup))?|notify\/settings|push\/(?:subscribe|unsubscribe)|fleet\/requests(?:\/.*)?)$/, label: 'dashboard mutations' },
  { minScope: 'no-terminal', methods: ['GET', 'POST', 'DELETE'], match: /^\/api\/(?:jobs|workers|worker|worker-service)(?:\/.*)?$/, label: 'worker and job routes' },
  { minScope: 'no-terminal', methods: ['GET'], match: /^\/api\/queue$/, label: 'work the queue, status' },
  { minScope: 'no-terminal', methods: ['POST'], match: /^\/api\/queue\/stop$/, label: 'work the queue, stop' },
  // Starting it is an owner action (jobs on this computer are a shell here, and it may bill a key).
  { minScope: 'owner', methods: ['POST'], match: /^\/api\/queue\/work$/, label: 'work the queue, start' },
  // Reading whether this computer runs jobs is fine; turning it on is a shell here: full scope (and the route wants the owner).
  { minScope: 'no-terminal', methods: ['GET'], match: /^\/api\/local-jobs$/, label: 'jobs on this computer, read' },
  { minScope: 'full', methods: ['POST'], match: /^\/api\/local-jobs$/, label: 'jobs on this computer, change' },
  // Buzz, the chat app: who it may reach and where each agent stands. Changing it writes agents' launch commands and an app token.
  { minScope: 'no-terminal', methods: ['GET'], match: /^\/api\/buzz$/, label: 'Buzz setting, read' },
  { minScope: 'owner', methods: ['POST'], match: /^\/api\/buzz$/, label: 'Buzz setting, change' },

  // ---- Static assets and SPA shell: 'chat' (never matches /api/, /ws/, /auth/, /mcp) ----
  { minScope: 'chat', methods: ['GET', 'HEAD'], match: /^\/(?!api\/|ws\/|auth\/|mcp(?:\/|$)).*$/, label: 'static assets and SPA pages' },
]

const SCOPE_RANK: Record<SessionScope, number> = {
  member: -1,
  chat: 0,
  'no-terminal': 1,
  full: 2,
  owner: 3,
}

/** Is this scope below the given one (a member counts as below everything)? */
export const scopeBelow = (scope: SessionScope, min: SessionScope): boolean => SCOPE_RANK[scope] < SCOPE_RANK[min]

export function classifyRoute(method: string, pathname: string): SessionScope | null {
  const m = method.toUpperCase()
  for (const rule of ROUTE_SCOPE_RULES) {
    if (rule.methods !== '*' && !rule.methods.includes(m)) continue
    if (rule.match.test(pathname)) return rule.minScope
  }
  return null
}

export function scopeAllows(scope: SessionScope, method: string, pathname: string): boolean {
  if (scope === 'owner') return true
  // A member's allowlist is lib/access/member-policy (it names the agent in every path). Nothing here is theirs.
  if (scope === 'member') return false
  const required = classifyRoute(method, pathname)
  if (!required) return false // default-deny
  return SCOPE_RANK[scope] >= SCOPE_RANK[required]
}

/**
 * The 403 for a level that does not allow a route. When the route needs Owner, it says so (reason
 * `owner-only`, which the page answers with its sign-in sheet); otherwise `scope-denied`.
 */
export function scopeDeniedResponse(scope: SessionScope, method: string, pathname: string, signIn?: unknown): Response {
  const headers = { 'cache-control': 'no-store' }
  if (classifyRoute(method, pathname) === 'owner') {
    return Response.json({ error: `this needs Owner: this device is ${SCOPE_LABELS[scope]}. Sign in with the PIN, password or a passkey to do it.`, reason: 'owner-only', scope, ...(signIn ? { signIn } : {}) }, { status: 403, headers })
  }
  return Response.json({ error: "this device's access scope does not allow this", reason: 'scope-denied', scope }, { status: 403, headers })
}
