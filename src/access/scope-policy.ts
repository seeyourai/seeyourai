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
//   - 'member'      : a person the owner approved a device for (access/people): their own chats with
//                     their own agents and nothing else. DERIVED by the gate from the person, never
//                     stored on a session and never accepted from disk. Its allowlist is not this file's
//                     but access/member-policy; scopeAllows() here refuses a member everything.
//
// Limited scopes ('no-terminal' and 'chat') are enforced with an ALLOWLIST:
// any route not explicitly classified here is DENIED by default.

export type SessionScope = 'owner' | 'full' | 'no-terminal' | 'chat' | 'member'

/** The levels a session can be stored with. 'member' is deliberately not here: it is only ever derived from a person. */
export const SESSION_SCOPES: readonly SessionScope[] = ['owner', 'full', 'no-terminal', 'chat']
/** What a plain level change may set. Owner is not here: a device becomes Owner only through the grant flow (access/owner-grant), which asks for a fresh proof. */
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
 * The window at the computer: how long an Owner sign-in made at this computer's own browser (a localhost session, used
 * from the computer itself) counts as freshly proven, for EVERY route and every fresh-proof check, in the Locked
 * profile. Counted from the last proof (lastProofAt). In Home it lasts as long as the session. Only the routes in
 * FRESH_PROOF_ALWAYS_RULES still ask for a sign-in under FRESH_PROOF_MS old. From anywhere else (another computer,
 * a phone, Tailscale) there is no window: FRESH_PROOF_MS applies as it always did.
 */
export const LOCAL_WINDOW_MS = 12 * 60 * 60 * 1000

/** The things that ask for a sign-in under FRESH_PROOF_MS old even inside the window at the computer: who gets in, and permission checks. */
export type AlwaysAsk = 'sign-in-secret' | 'sign-in-method' | 'sign-in-setting' | 'new-device' | 'let-in' | 'device-access' | 'worker-invite' | 'worker-terminal' | 'terminal-https' | 'sign-out-everywhere' | 'bypass'

export type FreshAlwaysRule = {
  id: AlwaysAsk
  label: string
  /** The routes that are strict as a whole (the gate gives them no window). Absent: the route asks for itself, for the one case that matters (requireFreshProof with this id). */
  routes?: readonly { methods: readonly string[]; match: RegExp }[]
}

export const FRESH_PROOF_ALWAYS_RULES: readonly FreshAlwaysRule[] = [
  { id: 'sign-in-secret', label: 'change or remove the PIN or password, and recovery codes', routes: [{ methods: ['POST'], match: /^\/api\/access\/(?:pin|recovery-code)$/ }] },
  { id: 'sign-in-method', label: 'add or remove a passkey or a fingerprint key', routes: [
    { methods: ['POST'], match: /^\/auth\/register\/(?:begin|finish)$/ },
    // Proving with a fingerprint key already enrolled (proof/begin, proof/finish) is how the owner confirms: it never asks for a fresh proof itself.
    { methods: ['POST'], match: /^\/api\/devices\/key\/(?:enroll\/(?:begin|finish)|remove)$/ },
    { methods: ['POST'], match: /^\/api\/devices\/remove-local-passkey$/ },
    // Adding a passkey at the computer (the page's own link or the dashboard): begin and finish.
    { methods: ['POST'], match: /^\/auth\/local\/passkey\/(?:begin|finish)$/ },
  ] },
  { id: 'sign-in-setting', label: 'turn sign-in off, or change the access profile (Locked or Home)', routes: [{ methods: ['POST'], match: /^\/api\/access\/(?:profile|require-signin|remote-signin)$/ }] },
  { id: 'new-device', label: 'approve a new device, or raise a device or person to Owner', routes: [{ methods: ['POST'], match: /^\/api\/devices\/(?:approve|grant-owner)$/ }] },
  { id: 'let-in', label: 'let another computer in or take one off the list, or add a person or change what a person can reach', routes: [
    { methods: ['POST', 'DELETE'], match: /^\/api\/access\/hosts(?:\/[^/]+)?$/ },
    { methods: ['POST'], match: /^\/api\/people(?:\/[^/]+)?$/ },
  ] },
  { id: 'device-access', label: 'change what a device can do, or which devices get short sign-ins', routes: [
    { methods: ['POST'], match: /^\/api\/devices\/(?:scope|capability|short-signin\/(?:add|remove|init))$/ },
  ] },
  { id: 'worker-invite', label: 'invite a new worker computer', routes: [{ methods: ['POST'], match: /^\/api\/workers\/invite$/ }] },
  { id: 'worker-terminal', label: 'open a terminal on a worker computer', routes: [{ methods: ['POST'], match: /^\/api\/workers\/[^/]+\/terminal$/ }] },
  { id: 'terminal-https', label: 'switch the Terminal on or off, or change HTTPS-only', routes: [{ methods: ['POST'], match: /^\/api\/access\/(?:terminal|https-only)$/ }] },
  { id: 'sign-out-everywhere', label: 'sign out everywhere', routes: [{ methods: ['POST'], match: /^\/api\/(?:access\/logout-all|devices\/revoke-owners)$/ }] },
  { id: 'bypass', label: 'switch an agent, or every agent, to skip all permission checks' },
]

/** Is this route strict as a whole (FRESH_PROOF_ALWAYS_RULES)? The gate gives it no window. */
export function isFreshAlwaysRoute(method: string, pathname: string): boolean {
  const m = method.toUpperCase()
  return FRESH_PROOF_ALWAYS_RULES.some(r => r.routes?.some(x => x.methods.includes(m) && x.match.test(pathname)))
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
  // A person's session (read from personSessions, access/auth-store) is always a member, whatever else it says.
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
  // A terminal on another computer: the owner's alone. Ending one (.../terminal/end) only stops something, so it stays with the other worker routes.
  { minScope: 'owner', methods: '*', match: /^\/api\/workers\/[^/]+\/terminal$/, label: 'open a terminal on a worker' },
  // A Claude sign-in on another computer: the owner's alone; the route also asks that sign-in is required here.
  { minScope: 'owner', methods: '*', match: /^\/api\/workers\/[^/]+\/claude-login$/, label: 'sign in a Claude account on a worker' },
  // As the computer's own figures (GET /api/workers sends them to an Owner session only); the route asks for that too.
  { minScope: 'owner', methods: '*', match: /^\/api\/workers\/[^/]+\/busy$/, label: 'how busy a computer is' },
  { minScope: 'owner', methods: '*', match: /^\/ws\/worker-terminal\/.+$/, label: 'worker terminal websocket' },
  // Takes back a change to jobs at once that an agent made on the owner's words (the route asks for an Owner session too).
  { minScope: 'owner', methods: ['POST'], match: /^\/api\/workers\/slots-asked\/s-[0-9a-f]{8}\/undo$/, label: 'undo an agent\'s change to jobs at once' },
  { minScope: 'full', methods: '*', match: new RegExp(`^/api/bot/${BOT}/send-command$`), label: 'agent send-command (tmux)' },

  // Instances (clones of an agent that run a process): the list (id, agent, task, title, card, state, where) is what a
  // No Terminal device already sees of helpers' tasks; liveness and unread marks are the owner's (instance-routes). Starting,
  // steering, ending one and its pane are the owner's (no rule here). A member is refused it (member-policy).
  { minScope: 'no-terminal', methods: ['GET'], match: /^\/api\/instances$/, label: 'instances list' },
  { minScope: 'owner', methods: ['POST'], match: /^\/api\/instances\/i-[a-f0-9]{8}\/end$/, label: 'end an instance' },

  // ---- Owner-only trust / device routes: 'owner' only. MCP and the agent browser stay at 'full'. ----
  // The owner's API keys (the route asks for the owner's own session as well, for reading too).
  { minScope: 'owner', methods: ['GET', 'POST'], match: /^\/api\/api-keys$/, label: 'API keys' },
  { minScope: 'owner', methods: ['GET', 'POST', 'DELETE'], match: /^\/api\/access\/hosts(?:\/[^/]+)?$/, label: 'computers let in' },
  { minScope: 'owner', methods: ['POST'], match: /^\/api\/access\/(?:profile|terminal|remote-signin|https-only|require-signin|pin|logout-all|recovery-code)$/, label: 'access trust settings' },
  { minScope: 'owner', methods: ['GET', 'POST'], match: /^\/api\/people(?:\/per_[a-z2-7]{26}(?:\/remove)?)?$/, label: 'people the owner lets in' },
  { minScope: 'owner', methods: ['POST'], match: /^\/api\/devices\/(?:approve|deny|revoke|revoke-owners|grant-owner|remove-local-passkey|capability|scope|rename|short-signin\/(?:add|remove|init))$/, label: 'device management' },
  // The fingerprint key of an Owner session on a phone. Removing one is also the key's own session's (the route checks), so that rule is open to every signed-in level; a member is refused by member-policy.
  { minScope: 'owner', methods: ['GET'], match: /^\/api\/devices\/key\/status$/, label: 'fingerprint key status' },
  { minScope: 'owner', methods: ['POST'], match: /^\/api\/devices\/key\/(?:enroll\/(?:begin|finish)|proof\/(?:begin|finish))$/, label: 'fingerprint key enrol and proof' },
  { minScope: 'chat', methods: ['POST'], match: /^\/api\/devices\/key\/remove$/, label: 'remove a fingerprint key' },
  { minScope: 'owner', methods: ['POST'], match: /^\/api\/brain-changes\/c-[0-9a-f]{8}\/(?:accept|decline|promote|keep)$/, label: 'the agent\'s brain changes' },
  { minScope: 'owner', methods: ['GET'], match: /^\/api\/brain-changes\/held$/, label: 'memory held for the owner' },
  // The owner's view of every agent's brain, private notes included: a lower device is asked to sign in as the owner.
  { minScope: 'owner', methods: ['GET', 'POST'], match: /^\/api\/brain-view\/[a-z]+$/, label: 'the owner\'s view of the brain' },
  // An agent takes back its own queued rule from this computer; from a signed-in device only the owner may (the route checks who proposed it).
  { minScope: 'owner', methods: ['POST'], match: /^\/api\/brain-changes\/c-[0-9a-f]{8}\/withdraw$/, label: 'withdraw a proposed rule' },
  // The agent's main session sends a new text for its waiting proposal from this computer. No device may (the route refuses a browser); the rule keeps lower ones from reaching it.
  { minScope: 'owner', methods: ['POST'], match: /^\/api\/brain-changes\/c-[0-9a-f]{8}\/replace$/, label: 'a new version of a proposal' },
  // A schedule's when: check runs as a shell command here once approved: approving or declining it is the owner's (the route also wants a signed-in Owner session).
  { minScope: 'owner', methods: ['POST'], match: /^\/api\/schedules\/check-approval$/, label: 'approve a schedule\'s check' },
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
  { minScope: 'chat', methods: ['GET'], match: /^\/api\/(?:schedules|calendar|schedules\/runs|schedules\/detail|schedules\/preview|schedules\/checks-waiting)$/, label: 'read-only schedules' },
  // The folders the agent list is sorted into (names and which agents are in each): whoever sees the list. Changing them has no rule: the owner's.
  { minScope: 'chat', methods: ['GET'], match: /^\/api\/bot-groups$/, label: 'agent folders' },
  // "This computer was off from ... to ...", with the schedules it skipped (names and times, as /api/schedules). Hiding it has no rule: the owner's.
  { minScope: 'chat', methods: ['GET'], match: /^\/api\/gap-notice$/, label: 'computer was off notice' },
  { minScope: 'chat', methods: ['GET'], match: /^\/api\/(?:board\/waiting|board\/work|board\/usage|board\/feed|boards|boards\/[^/]+\/board)$/, label: 'read-only boards' },
  { minScope: 'chat', methods: ['GET'], match: /^\/api\/(?:mail|inbox|peers|computer-names|mailgraph)$/, label: 'read-only mail and peers' },
  { minScope: 'chat', methods: ['GET'], match: /^\/api\/(?:push\/key|notify\/settings|notify\/feed)$/, label: 'read-only notifications' },
  // Whoever reads the chats says how far they read them; it moves nothing but their own notifications.
  { minScope: 'chat', methods: ['POST'], match: /^\/api\/notify\/read$/, label: 'what this person has read' },
  { minScope: 'chat', methods: ['GET'], match: /^\/api\/(?:avatar-stills|eyebot|avatar\/eyebot\.vrm|avatar\/eyebot-stills\.webp)$/, label: 'avatar assets' },
  { minScope: 'chat', methods: ['GET'], match: new RegExp(`^/api/bot/${BOT_OR_REMOTE}/(?:activity|board|board/feed)$`), label: 'read-only agent activity and board' },
  { minScope: 'chat', methods: ['GET', 'HEAD'], match: new RegExp(`^/api/bot/${BOT}/picture-image$`), label: 'agent image picture' },
  // Agents' written reports, as their chats are read; a member and another computer are refused (reports/index.ts).
  { minScope: 'chat', methods: ['GET'], match: /^\/api\/reports(?:\/[^/]+\/[^/]+)?$/, label: 'agent reports' },
  { minScope: 'chat', methods: ['GET'], match: /^\/api\/bot-states$/, label: 'read-only agent states, many at once' },
  { minScope: 'chat', methods: ['GET'], match: new RegExp(`^/api/bot/${BOT}/(?:state|status|about|avatar|avatar-still|picture|skills|provider|provider/models|model|harness|telegram|permission-mode|permissions|idle-fit|schedules.*)$`), label: 'read-only agent details' },

  // ---- Config / restarts / mutations / admin: 'no-terminal' ----
  { minScope: 'no-terminal', methods: ['GET'], match: /^\/api\/computer\/insights$/, label: 'computer specs, disk and what seeyourai takes' },
  { minScope: 'no-terminal', methods: ['POST'], match: /^\/api\/bot-why-sources$/, label: 'check the sources under a /why answer' },
  { minScope: 'no-terminal', methods: ['POST'], match: /^\/api\/computer\/insights\/refresh$/, label: 'measure sizes again' },
  { minScope: 'no-terminal', methods: ['GET'], match: /^\/api\/devices(?:\/names|\/requests\/.+)?$/, label: 'devices list' },
  { minScope: 'no-terminal', methods: ['GET'], match: new RegExp(`^/api/bot/${BOT}/(?:config|data-folder|heartbeat|note-picker)$`), label: 'agent config read' },
  // What the Settings tab reads beside its config: Bill to and the API key state (never the key), the brain checks, the
  // checklist before a switch of tool and how the last switch went. Changing any of them stays where it was.
  { minScope: 'no-terminal', methods: ['GET'], match: new RegExp(`^/api/bot/${BOT}/(?:billing|sdk|checks|harness/preflight|harness/switch)$`), label: 'agent settings reads' },
  // The Agent SDK runner's transcript: tool calls and what they returned, like the full history.
  { minScope: 'full', methods: ['GET'], match: new RegExp(`^/api/bot/${BOT}/sdk-transcript$`), label: 'agent SDK transcript' },
  // A schedule's file as written (for its editor) and the output of a check that found work.
  { minScope: 'no-terminal', methods: ['GET'], match: /^\/api\/schedules\/(?:source|payload)$/, label: 'schedule source and check output' },
  // Old builds that could go: a count and sizes, like the computer's disk. Removing them has no rule: the owner's.
  { minScope: 'no-terminal', methods: ['GET'], match: /^\/api\/runtime\/old-builds$/, label: 'old builds that could go' },
  // What each agent on this computer can reach: the route itself asks for a Full device.
  { minScope: 'full', methods: ['GET'], match: /^\/api\/exposure$/, label: 'what each agent can reach' },
  // What each helper is doing: task text, file names, search patterns, command descriptions. More than a chat-only device sees (the plain count is in /api/fleet).
  { minScope: 'no-terminal', methods: ['GET'], match: new RegExp(`^/api/bot/${BOT}/helpers$`), label: 'helpers list and steps' },
  { minScope: 'no-terminal', methods: ['GET'], match: /^\/api\/(?:brain-folder|daemon-service|channels-check|install-defaults|model-tiers|own-responsibility|keep-tailscale|new-bot|new-bot\/models|setup|setup\/.+|fleet\/requests.*)$/, label: 'setup and fleet reads' },
  { minScope: 'owner', methods: ['POST'], match: new RegExp(`^/api/bot/${BOT}/service$`), label: 'agent login service' },
  { minScope: 'owner', methods: ['POST'], match: /^\/api\/daemon-service$/, label: 'dashboard login service' },
  { minScope: 'no-terminal', methods: ['GET'], match: /^\/api\/background$/, label: 'is background running alive' },
  { minScope: 'owner', methods: ['POST'], match: /^\/api\/background\/fix$/, label: 'start background running again' },
  { minScope: 'owner', methods: ['POST'], match: /^\/api\/channels-check$/, label: 'channels check and delivery default' },
  { minScope: 'full', methods: ['GET'], match: new RegExp(`^/api/bot/${BOT}/inheritance$`), label: 'what an agent follows from the computer' },
  { minScope: 'full', methods: ['PUT'], match: /^\/api\/install-defaults$/, label: 'settings every agent follows' },
  { minScope: 'no-terminal', methods: ['GET'], match: /^\/api\/maintainer$/, label: 'this computer\'s Steward' },
  { minScope: 'full', methods: ['POST'], match: /^\/api\/maintainer\/propose$/, label: 'a settings change for the owner to answer' },
  { minScope: 'full', methods: ['POST'], match: /^\/api\/maintainer\/switch$/, label: 'turn the Steward on or off' },
  // Makes the one built-in agent, as making an agent does (new-bot).
  { minScope: 'no-terminal', methods: ['POST'], match: /^\/api\/maintainer\/hello$/, label: 'say hello to a new computer\'s Steward' },
  { minScope: 'no-terminal', methods: ['GET'], match: /^\/api\/maintainer\/primary$/, label: 'who may talk to the Steward from the primary' },
  { minScope: 'full', methods: ['POST'], match: /^\/api\/maintainer\/primary$/, label: 'let the primary talk to the Steward' },
  { minScope: 'full', methods: ['POST'], match: /^\/api\/maintainer\/do$/, label: 'a change the Steward makes and the owner can undo' },
  { minScope: 'full', methods: ['PUT'], match: /^\/api\/model-tiers$/, label: 'what each model tier is good at' },
  { minScope: 'owner', methods: ['POST'], match: /^\/api\/own-responsibility$/, label: 'agents answer for themselves in macOS warnings' },
  { minScope: 'owner', methods: ['POST'], match: /^\/api\/keep-tailscale$/, label: 'keep Tailscale connected' },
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
  // A member's allowlist is access/member-policy (it names the agent in every path). Nothing here is theirs.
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
