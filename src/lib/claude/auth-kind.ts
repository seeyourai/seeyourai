// How an agent's Claude Code pays: with an API key ("API key") or with the signed-in subscription
// ("Plan"). Worked out without reading a secret's value: only whether a key or a key helper is
// NAMED, in the places Claude Code looks (the agent's env file, the launch command, `--settings`,
// the agent's and the user's settings files). Nothing but the label leaves here.
//
// Claude Code's order: an API key wins over the sign-in. No key and a sign-in on this machine
// (a saved plan name) = Plan. No evidence either way, or a cloud provider (Bedrock, Vertex,
// Foundry), = unknown: say nothing. No imports: the dashboard's bundle uses it too.

export type AuthKind = 'plan' | 'api-key'

export interface AuthInfo {
  kind: AuthKind
  /** "Ultra" for a plan, when known. Never anything from the key. */
  plan?: string
}

const KEY_VARS = ['ANTHROPIC_API_KEY', 'ANTHROPIC_AUTH_TOKEN'] as const
const CLOUD_VARS = ['CLAUDE_CODE_USE_BEDROCK', 'CLAUDE_CODE_USE_VERTEX', 'CLAUDE_CODE_USE_FOUNDRY'] as const

const filled = (v: unknown): boolean => typeof v === 'string' && v.trim() !== ''
const truthy = (v: unknown): boolean => filled(v) && !/^(0|false|no|off)$/i.test((v as string).trim())

interface Seen { key: boolean; cloud: boolean; token: boolean }

function parse(text: string | null | undefined): Record<string, unknown> | null {
  if (!text) return null
  try {
    const o = JSON.parse(text)
    return o && typeof o === 'object' ? o as Record<string, unknown> : null
  } catch {
    return null
  }
}

/** What one settings file says: a key (or helper) named, a cloud provider on, a subscription token. */
function fromSettings(text: string | null | undefined): Seen {
  const o = parse(text)
  const env = (o?.env && typeof o.env === 'object' ? o.env : {}) as Record<string, unknown>
  return {
    key: filled(o?.apiKeyHelper) || KEY_VARS.some(k => filled(env[k])),
    cloud: CLOUD_VARS.some(k => truthy(env[k])),
    token: filled(env.CLAUDE_CODE_OAUTH_TOKEN),
  }
}

/** `NAME=value` words in the launch command (`ANTHROPIC_API_KEY=… claude`): only that a value is there. */
function fromCommand(botCmd: string): Seen {
  const has = (n: string): boolean => new RegExp(`(?:^|[\\s;&|(])(?:export\\s+)?${n}=(?!\\s|$|["']{2}(?:\\s|$))`).test(botCmd)
  return { key: KEY_VARS.some(has), cloud: CLOUD_VARS.some(has), token: has('CLAUDE_CODE_OAUTH_TOKEN') }
}

export interface AuthInput {
  /** The agent's declaration (.env) as a record. */
  env?: Record<string, string | undefined>
  botCmd?: string | null
  /** Text of the `--settings` file or inline JSON, the agent's settings.local.json and settings.json, and the user's settings.json. */
  settingsTexts?: (string | null | undefined)[]
  /** The plan name saved at the last sign-in read (plan-limits cachedPlan); null = none saved. */
  signedInPlan?: string | null
}

export function authKind(i: AuthInput): AuthInfo | null {
  const env = i.env ?? {}
  const parts: Seen[] = [
    { key: KEY_VARS.some(k => filled(env[k])), cloud: CLOUD_VARS.some(k => truthy(env[k])), token: filled(env.CLAUDE_CODE_OAUTH_TOKEN) },
    fromCommand(i.botCmd ?? ''),
    ...(i.settingsTexts ?? []).map(fromSettings),
  ]
  if (parts.some(p => p.cloud)) return null
  if (parts.some(p => p.key)) return { kind: 'api-key' }
  if (parts.some(p => p.token) || i.signedInPlan) return { kind: 'plan', ...(i.signedInPlan ? { plan: i.signedInPlan } : {}) }
  return null
}

/** "Plan" / "Ultra plan" / "API key" for the line. */
export function authWords(a: AuthInfo | undefined | null): string | null {
  if (!a) return null
  if (a.kind === 'api-key') return 'API key'
  return a.plan && /^[A-Za-z0-9 .+-]{1,24}$/.test(a.plan) ? `${a.plan} plan` : 'Plan'
}

export function authTitle(a: AuthInfo | undefined | null): string {
  if (!a) return ''
  return a.kind === 'api-key'
    ? 'Claude Code bills this agent to an API key (usage-based).'
    : 'Claude Code runs this agent on the signed-in Claude plan.'
}
