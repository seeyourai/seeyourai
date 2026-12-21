// An agent's heartbeat, for Settings:
//   GET /api/bot/<name>/heartbeat   { bot, setting, cadence, count?, why, ownFile, agenda, warnings, next }
//     Read-only. `why` says what Auto picked and from what. `ownFile` is true when schedules/heartbeat.md is the
//     agent's own (no marker), so the setting does not change it. `agenda` is the lines of the agent's
//     schedules/heartbeat-agenda.md, `next` its next beats. Read-only: the agent edits its own agenda (`seeyourai heartbeat`). Changing the setting is the config route (HEARTBEAT).

import { readFileSync } from 'node:fs'
import { resolveBotRef } from '../agents/index.ts'
import { botEnvPath, botsDirOf, declaredBotDir } from '../lib/core/declared.ts'
import { parseEnvFile } from '../lib/core/env-file.ts'
import { heartbeatView } from './heartbeat-run.ts'
import { botFromPath, homeOf, knownBots } from '../commands/route-kit.ts'
import type { RouteCtx } from '../access/index.ts'
import { no, nostore } from '../lib/core/refusal.ts'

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
  const now = new Date(o.now?.() ?? Date.now())
  return Response.json({ bot: name, ...heartbeatView(home, name, declaredBotDir(home, name, raw), raw, now) }, nostore)
}
