// An agent's working-files folder, for Settings:
//   GET /api/bot/<name>/data-folder   { bot, path: "data/<name>", exists, bytes, partial }
//     Read-only. The size is walked server-side with a cap on entries and time (partial = "at least"),
//     and remembered for 30 seconds. Same access as the config read.

import { existsSync } from 'node:fs'
import { resolveBotRef } from '../agents/index.ts'
import { agentDataDir, cachedDataSize } from '../lib/core/data-dir.ts'
import { botFromPath, homeOf, knownBots } from './route-kit.ts'
import type { RouteCtx } from '../access/index.ts'
import { no, nostore } from '../lib/core/refusal.ts'

const RE = /^\/api\/bot\/[^/]+\/data-folder$/

export async function dataFolderRoutes(req: Request, url: URL, _ctx: RouteCtx, o: { botsDir?: string; seeyouraiHome?: string; now?: () => number }): Promise<Response | null> {
  if (!RE.test(url.pathname)) return null
  if (req.method !== 'GET') return no('GET only', 405)
  let name: string | null
  try { name = botFromPath(url.pathname, 'data-folder') } catch { name = null }
  if (!name) return no('invalid agent name', 400)
  const ref = await resolveBotRef(name, knownBots(o))
  if (!ref) return no(`unknown agent: ${name} (unknown bot)`, 404)
  const dir = agentDataDir(homeOf(o), name)
  const exists = existsSync(dir)
  const size = exists ? cachedDataSize(dir, o.now) : { bytes: 0, partial: false }
  return Response.json({ bot: name, path: `data/${name}`, exists, ...size }, nostore)
}
