// An agent's context breakdown API:
//   GET /api/bot/<name>/context   what the agent sends to the model per turn, split by part

import { readFile } from 'node:fs/promises'
import { resolveBotRef } from '../agents/index.ts'
import { botEnvPath, botsDirOf } from '../lib/core/declared.ts'
import { measureBotContext } from '../lib/bot/context-breakdown.ts'
import { parseEnvFile } from '../lib/core/env-file.ts'
import { currentOf } from '../agent-settings/index.ts'
import { botFromPath, homeOf, knownBots } from './route-kit.ts'
import { requireFull, type RouteCtx } from '../access/index.ts'
import { no, nostore } from '../lib/core/refusal.ts'

export interface ContextRouteOpts {
  botsDir?: string
  seeyouraiHome?: string
  claudeProjectsDir?: string
  now?: Date
}

const CONTEXT_RE = /^\/api\/bot\/[^/]+\/context$/

export async function contextRoutes(req: Request, url: URL, ctx: RouteCtx, o: ContextRouteOpts): Promise<Response | null> {
  if (!CONTEXT_RE.test(url.pathname)) return null
  let name: string | null
  try { name = botFromPath(url.pathname, 'context') } catch { name = null }
  if (!name) return no('invalid agent name', 400)
  if (req.method !== 'GET') return no('GET only', 405)
  const refused = requireFull(ctx.access)
  if (refused) return refused

  const botsDir = o.botsDir ?? botsDirOf(homeOf(o))
  const ref = await resolveBotRef(name, knownBots(o))
  if (!ref) return no(`unknown agent: ${name} (unknown bot)`, 404)

  try {
    const rawText = await readFile(botEnvPath(botsDir, name), 'utf8').catch(() => '')
    const env = parseEnvFile(rawText)
    const harness = currentOf(env)
    const data = await measureBotContext({
      bot: name,
      botDir: ref.dir,
      harness,
      botCmd: env.BOT_CMD,
      claudeProjectsDir: o.claudeProjectsDir,
      now: o.now,
    })
    return Response.json(data, nostore)
  } catch {
    return no('failed to measure context', 500)
  }
}
