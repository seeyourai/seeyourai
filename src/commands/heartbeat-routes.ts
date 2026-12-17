// An agent's heartbeat, for Settings:
//   GET /api/bot/<name>/heartbeat   { bot, setting, cadence, count?, why, ownFile }
//     Read-only. `why` says what Auto picked and from what. `ownFile` is true when schedules/heartbeat.md is the
//     agent's own (no marker), so the setting does not change it. Changing the setting is the config route (HEARTBEAT).

import { existsSync, readFileSync } from 'node:fs'
import { join } from 'node:path'
import { botEnvPath, botsDirOf, resolveBotRef } from '../lib/bot/bot-roster.ts'
import { parseEnvFile } from '../lib/bot/env-file.ts'
import { HEARTBEAT_KEY, HEARTBEAT_NAME, isManagedHeartbeat, parseHeartbeat, planHeartbeat } from '../lib/bot/heartbeat.ts'
import { declaredBotDir } from '../lib/bot/config.ts'
import { ownerMessageCount } from './heartbeat.ts'
import { botFromPath, homeOf, knownBots, no, nostore, type RouteCtx } from './route-kit.ts'

const RE = /^\/api\/bot\/[^/]+\/heartbeat$/

export async function heartbeatRoutes(req: Request, url: URL, _ctx: RouteCtx, o: { botsDir?: string; seeyouraiHome?: string; now?: () => number }): Promise<Response | null> {
  if (!RE.test(url.pathname)) return null
  if (req.method !== 'GET') return no('GET only', 405)
  let name: string | null
  try { name = botFromPath(url.pathname, 'heartbeat') } catch { name = null }
  if (!name) return no('invalid agent name', 400)
  const ref = await resolveBotRef(name, knownBots(o))
  if (!ref) return no(`unknown agent: ${name} (unknown bot)`, 404)
  const home = homeOf(o)
  let raw: Record<string, string> = {}
  try { raw = parseEnvFile(readFileSync(botEnvPath(o.botsDir ?? botsDirOf(home), name), 'utf8')) as Record<string, string> } catch { /* no declaration read */ }
  const value = raw[HEARTBEAT_KEY]
  const now = o.now?.() ?? Date.now()
  const count = parseHeartbeat(value) === 'auto' ? ownerMessageCount(home, name, now - 7 * 24 * 3600_000) : 0
  const plan = planHeartbeat(value, count)
  let ownFile = false
  try {
    const file = join(declaredBotDir(home, name, raw), 'schedules', `${HEARTBEAT_NAME}.md`)
    ownFile = existsSync(file) && !isManagedHeartbeat(readFileSync(file, 'utf8'))
  } catch { /* none */ }
  return Response.json({ bot: name, ...plan, ownFile }, nostore)
}
