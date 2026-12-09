// Scoped device sessions: what a paired device may do once signed in.
//
// Three scopes, chosen by the owner when approving a pairing request:
//   - 'full'        : everything (subject to normal owner/terminal checks)
//   - 'no-terminal' : everything except Terminal (and owner-only trust changes)
//   - 'chat'        : view the dashboard and chat with agents; no settings, no restarts,
//                     no config/BOT_CMD/schedules/file writes, no Terminal
//
// Limited scopes ('no-terminal' and 'chat') are enforced with an ALLOWLIST:
// any route not explicitly classified here is DENIED by default.

export type SessionScope = 'full' | 'no-terminal' | 'chat'

export const SESSION_SCOPES: readonly SessionScope[] = ['full', 'no-terminal', 'chat']
export const DEFAULT_DEVICE_SCOPE: SessionScope = 'no-terminal'

export const SCOPE_LABELS: Record<SessionScope, string> = {
  full: 'Full',
  'no-terminal': 'No Terminal',
  chat: 'Chat only',
}

export function isSessionScope(v: unknown): v is SessionScope {
  return v === 'full' || v === 'no-terminal' || v === 'chat'
}

export function sessionScope(s: { scope?: unknown } | null | undefined): SessionScope {
  return isSessionScope(s?.scope) ? s.scope : 'full'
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
  { minScope: 'full', methods: '*', match: new RegExp(`^/api/bot/${BOT}/send-command$`), label: 'bot send-command (tmux)' },

  // ---- Owner-only trust / auth / device / MCP / browser routes: 'full' only ----
  { minScope: 'full', methods: ['POST'], match: /^\/api\/access\/(?:profile|terminal|remote-signin|https-only)$/, label: 'access trust settings' },
  { minScope: 'full', methods: ['POST'], match: /^\/api\/devices\/(?:approve|deny|revoke|capability|scope|rename|short-signin\/(?:add|remove|init))$/, label: 'device management' },
  { minScope: 'full', methods: ['POST'], match: /^\/auth\/(?:pin|password|login\/begin|login\/finish|register\/begin|register\/finish)$/, label: 'auth credentials' },
  { minScope: 'full', methods: '*', match: /^\/mcp(?:\/.*)?$/, label: 'MCP endpoint' },
  { minScope: 'full', methods: '*', match: /^\/ws\/browser\/.+$/, label: 'agent browser live view websocket' },
  { minScope: 'full', methods: '*', match: new RegExp(`^/api/bot/${BOT}/browser(?:/.*)?$`), label: 'agent browser routes' },
  { minScope: 'full', methods: ['GET'], match: new RegExp(`^/api/bot/${BOT}/context$`), label: 'agent context breakdown' },

  // ---- Health, auth state, logout, login-surface device endpoints: 'chat' ----
  { minScope: 'chat', methods: ['GET', 'HEAD'], match: /^\/healthz$/, label: 'healthz' },
  { minScope: 'chat', methods: ['GET'], match: /^\/auth\/state$/, label: 'auth state' },
  { minScope: 'chat', methods: ['POST'], match: /^\/auth\/logout$/, label: 'logout' },
  { minScope: 'chat', methods: ['POST'], match: /^\/api\/devices\/(?:request|status)$/, label: 'device pairing request/status' },
  { minScope: 'chat', methods: ['POST'], match: /^\/api\/applog$/, label: 'client error log' },

  // ---- Chat & Voice & Talk: 'chat' ----
  { minScope: 'chat', methods: ['GET', 'POST', 'DELETE'], match: /^\/api\/chat\/.+$/, label: 'chat API' },
  { minScope: 'chat', methods: ['GET'], match: /^\/ws\/chat\/.+$/, label: 'chat websocket' },
  { minScope: 'chat', methods: ['GET', 'POST'], match: /^\/api\/voice(?:\/.*)?$/, label: 'voice API' },
  { minScope: 'chat', methods: ['GET'], match: /^\/api\/speech$/, label: 'speech setup status' },

  // ---- Read-only dashboard & agent views: 'chat' ----
  { minScope: 'chat', methods: ['GET'], match: /^\/api\/access$/, label: 'access summary' },
  { minScope: 'chat', methods: ['GET'], match: /^\/api\/(?:bots|fleet|identity|machine|bot-inventory)$/, label: 'fleet and machine info' },
  { minScope: 'chat', methods: ['GET'], match: /^\/api\/(?:activity|usage|telemetry|capacity|capacity\/plan|links)$/, label: 'dashboard telemetry' },
  { minScope: 'chat', methods: ['GET'], match: /^\/api\/(?:harness\/releases|harness\/update|android\/latest|android\/apk)$/, label: 'release and app info' },
  { minScope: 'chat', methods: ['GET'], match: /^\/api\/(?:bot-files|bot-file|bot-asset)$/, label: 'read-only bot files' },
  { minScope: 'chat', methods: ['GET'], match: /^\/api\/(?:schedules|calendar|schedules\/runs|schedules\/detail)$/, label: 'read-only schedules' },
  { minScope: 'chat', methods: ['GET'], match: /^\/api\/(?:board\/waiting|board\/work|board\/feed|boards|boards\/[^/]+\/board)$/, label: 'read-only boards' },
  { minScope: 'chat', methods: ['GET'], match: /^\/api\/(?:mail|inbox|peers|mailgraph)$/, label: 'read-only mail and peers' },
  { minScope: 'chat', methods: ['GET'], match: /^\/api\/(?:push\/key|notify\/settings|notify\/feed)$/, label: 'read-only notifications' },
  { minScope: 'chat', methods: ['GET'], match: /^\/api\/(?:avatar-stills|eyebot|avatar\/eyebot\.vrm|avatar\/eyebot-stills\.webp)$/, label: 'avatar assets' },
  { minScope: 'chat', methods: ['GET'], match: new RegExp(`^/api/bot/${BOT_OR_REMOTE}/(?:activity|board|board/feed)$`), label: 'read-only bot activity and board' },
  { minScope: 'chat', methods: ['GET', 'HEAD'], match: new RegExp(`^/api/bot/${BOT}/picture-image$`), label: 'agent image picture' },
  { minScope: 'chat', methods: ['GET'], match: new RegExp(`^/api/bot/${BOT}/(?:state|status|about|avatar|avatar-still|picture|skills|provider|provider/models|model|harness|telegram|permission-mode|permissions|schedules.*)$`), label: 'read-only bot details' },
  { minScope: 'chat', methods: ['GET'], match: /^\/api\/canvas(?:\/.*)?$/, label: 'read-only canvas' },

  // ---- Config / restarts / mutations / admin: 'no-terminal' ----
  { minScope: 'no-terminal', methods: ['GET'], match: /^\/api\/devices(?:\/names|\/requests\/.+)?$/, label: 'devices list' },
  { minScope: 'no-terminal', methods: ['GET'], match: new RegExp(`^/api/bot/${BOT}/config$`), label: 'bot config read' },
  { minScope: 'no-terminal', methods: ['GET'], match: /^\/api\/(?:brain-folder|new-bot\/models|setup\/.+|fleet\/requests.*)$/, label: 'setup and fleet reads' },
  { minScope: 'no-terminal', methods: ['POST'], match: new RegExp(`^/api/bot/${BOT}/(?:restart|restart-when-idle|start|stop|remove|config|model|harness|provider|telegram|permission-mode|about|avatar|avatar/reset|picture|picture-image|lead|skills|permissions(?:/.*)?)$`), label: 'bot admin mutations' },
  { minScope: 'no-terminal', methods: ['POST'], match: /^\/api\/(?:bots\/restart-stale-when-idle|new-bot|new-bot\/plan)$/, label: 'bot lifecycle' },
  { minScope: 'no-terminal', methods: ['POST', 'PUT', 'PATCH', 'DELETE'], match: new RegExp(`^/api/bot/${BOT_OR_REMOTE}/board(?:\/.*)?$`), label: 'board mutations' },
  { minScope: 'no-terminal', methods: ['POST', 'PUT', 'PATCH', 'DELETE'], match: /^\/api\/(?:boards(?:\/.*)?|schedules(?:\/.*)?|bot\/[^/]+\/schedules(?:\/.*)?)$/, label: 'boards and schedules mutations' },
  { minScope: 'no-terminal', methods: ['POST', 'DELETE'], match: /^\/api\/canvas(?:\/.*)?$/, label: 'canvas mutations' },
  { minScope: 'no-terminal', methods: ['POST'], match: /^\/api\/(?:mail|mailgraph\/send|peers\/(?:forget|hide|unhide)|brain-folder|setup\/.+|harness\/update|speech(?:\/(?:cancel|setup))?|notify\/settings|push\/(?:subscribe|unsubscribe)|fleet\/requests(?:\/.*)?)$/, label: 'dashboard mutations' },
  { minScope: 'no-terminal', methods: ['GET', 'POST', 'DELETE'], match: /^\/api\/(?:jobs|workers|worker|worker-service)(?:\/.*)?$/, label: 'worker and job routes' },
  // Reading whether this computer runs jobs is fine; turning it on is a shell here: full scope (and the route wants the owner).
  { minScope: 'no-terminal', methods: ['GET'], match: /^\/api\/local-jobs$/, label: 'jobs on this computer, read' },
  { minScope: 'full', methods: ['POST'], match: /^\/api\/local-jobs$/, label: 'jobs on this computer, change' },

  // ---- Static assets and SPA shell: 'chat' (never matches /api/, /ws/, /auth/, /mcp) ----
  { minScope: 'chat', methods: ['GET', 'HEAD'], match: /^\/(?!api\/|ws\/|auth\/|mcp(?:\/|$)).*$/, label: 'static assets and SPA pages' },
]

const SCOPE_RANK: Record<SessionScope, number> = {
  chat: 0,
  'no-terminal': 1,
  full: 2,
}

export function classifyRoute(method: string, pathname: string): SessionScope | null {
  const m = method.toUpperCase()
  for (const rule of ROUTE_SCOPE_RULES) {
    if (rule.methods !== '*' && !rule.methods.includes(m)) continue
    if (rule.match.test(pathname)) return rule.minScope
  }
  return null
}

export function scopeAllows(scope: SessionScope, method: string, pathname: string): boolean {
  if (scope === 'full') return true
  const required = classifyRoute(method, pathname)
  if (!required) return false // default-deny
  return SCOPE_RANK[scope] >= SCOPE_RANK[required]
}
