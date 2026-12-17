// `seeyourai app create|list|revoke` — manage the app talk API's tokens
// (lib/access/app-tokens). The token is printed ONCE, by create; only its digest is
// stored, so a lost token is replaced, not recovered.

import { authDir } from '../lib/access/auth-store.ts'
import { addBotToApp, createAppToken, loadAppTokens, removeBotFromApp, revokeAppToken } from '../lib/access/app-tokens.ts'
import { APP_API_BASE, appApiPortFromEnv } from '../commands/app-api.ts'
import { resolveBotRef, type RosterOpts } from '../lib/bot/bot-roster.ts'

export interface AppCliDeps {
  seeyouraiHome: string
  /** For warning about bots that do not exist here (yet). */
  gather?: RosterOpts
}

export async function appCreate(name: string, bots: string[], deps: AppCliDeps): Promise<{ ok: boolean; text: string }> {
  const r = await createAppToken(authDir(deps.seeyouraiHome), name, bots)
  if (!r.ok) return { ok: false, text: `app: ${r.error}\n` }
  const warn: string[] = []
  if (deps.gather) {
    for (const b of r.app.bots) {
      if (!(await resolveBotRef(b, deps.gather).catch(() => null))) warn.push(`  warning: no agent '${b}' on this computer yet — calls for it answer 404 until it exists`)
    }
  }
  const port = appApiPortFromEnv()
  return {
    ok: true,
    text: [
      `app '${r.app.name}' created for agent(s): ${r.app.bots.join(', ')}`,
      ...warn,
      '',
      'TOKEN (shown once — store it in the app\'s secret config now):',
      '',
      `  ${r.token}`,
      '',
      port === null
        ? 'note: the app API is OFF on this computer (SEEYOURAI_APP_PORT=off).'
        : `use: curl -H "Authorization: Bearer $TOKEN" http://127.0.0.1:${port}${APP_API_BASE}/health`,
      '',
    ].join('\n'),
  }
}

export async function appList(deps: AppCliDeps): Promise<string> {
  const { apps } = await loadAppTokens(authDir(deps.seeyouraiHome))
  if (!apps.length) return 'no app tokens (create one: seeyourai app create <name> --bots <bot>[,<bot>…])\n'
  const w = Math.max(4, ...apps.map(a => a.name.length))
  const lines = apps.map(a => `${a.name.padEnd(w)}  ${a.createdAt ? new Date(a.createdAt).toISOString().slice(0, 10) : '?'.padEnd(10)}  ${a.bots.join(', ')}`)
  return [`${'NAME'.padEnd(w)}  CREATED     BOTS`, ...lines, ''].join('\n')
}

export async function appRevoke(name: string, deps: AppCliDeps): Promise<{ ok: boolean; text: string }> {
  const removed = await revokeAppToken(authDir(deps.seeyouraiHome), name)
  return removed
    ? { ok: true, text: `app '${name}' revoked — its token stops working on the next request\n` }
    : { ok: false, text: `app: no app named '${name}'\n` }
}

/** `app add-bot <app> <bot>` — widen an app's allowlist. Never touches or reprints the token. */
export async function appAddBot(name: string, bot: string, deps: AppCliDeps): Promise<{ ok: boolean; text: string }> {
  const r = await addBotToApp(authDir(deps.seeyouraiHome), name, bot)
  if (!r.ok) return { ok: false, text: `app: ${r.error}\n` }
  const warn = deps.gather && !(await resolveBotRef(bot, deps.gather).catch(() => null))
    ? `  warning: no agent '${bot}' on this computer yet — calls for it answer 404 until it exists\n`
    : ''
  return {
    ok: true,
    text: `${r.changed ? `added '${bot}' to app '${name}'` : `app '${name}' already lists '${bot}'`} — agents: ${r.app.bots.join(', ')} (token unchanged)\n${warn}`,
  }
}

/** `app remove-bot <app> <bot>` — narrow an app's allowlist. Never touches the token. */
export async function appRemoveBot(name: string, bot: string, deps: AppCliDeps): Promise<{ ok: boolean; text: string }> {
  const r = await removeBotFromApp(authDir(deps.seeyouraiHome), name, bot)
  if (!r.ok) return { ok: false, text: `app: ${r.error}\n` }
  return {
    ok: true,
    text: `${r.changed ? `removed '${bot}' from app '${name}'` : `app '${name}' did not list '${bot}'`} — agents: ${r.app.bots.join(', ') || '(none: the token now authorizes nothing)'} (token unchanged)\n`,
  }
}
