// A bot's Skills section in Settings: GET /api/bot/<bot>/skills lists the library and which of its
// skills this bot has on; POST {skill, on} switches one (BOT_SKILLS in the bot's declaration, the
// same line `seeyourai skills on|off` writes). Full access only, like the other bot settings. A
// change applies when the bot next starts.

import { readFile } from 'node:fs/promises'
import { botEnvPath, botsDirOf } from '../lib/bot/bot-roster.ts'
import { parseEnvFile } from '../lib/bot/env-file.ts'
import { librarySkillsDir, listLibrarySkills, parseSkillList, setBotSkill, SKILLS_KEY } from '../lib/bot/library-skills.ts'
import { APPLIES } from './skills-cli.ts'
import { botFromPath, failed, homeOf, no, nostore, requireFull, type RouteCtx } from './route-kit.ts'

export interface SkillsRouteOpts { seeyouraiHome: string; botsDir?: string }

export async function skillsRoutes(req: Request, url: URL, ctx: RouteCtx, o: SkillsRouteOpts): Promise<Response | null> {
  if (!url.pathname.startsWith('/api/bot/') || !url.pathname.endsWith('/skills')) return null
  const bot = botFromPath(url.pathname, 'skills')
  if (!bot) return no('invalid agent name', 400)
  const refused = requireFull(ctx.access)
  if (refused) return refused
  const home = homeOf(o)
  const botsDir = o.botsDir ?? botsDirOf(home)
  const text = await readFile(botEnvPath(botsDir, bot), 'utf8').catch(() => null)
  if (text === null) return no(`unknown agent: ${bot} (unknown bot)`, 404)
  try {
    if (req.method === 'GET') {
      const on = parseSkillList(parseEnvFile(text)[SKILLS_KEY])
      const library = (await listLibrarySkills(home)).map(s => ({ ...s, on: on.includes(s.name) }))
      return Response.json({ bot, dir: librarySkillsDir(home), library, applies: APPLIES }, nostore)
    }
    if (req.method === 'POST') {
      const b = (await req.json().catch(() => null)) as { skill?: unknown; on?: unknown } | null
      if (typeof b?.skill !== 'string' || typeof b.on !== 'boolean') return no('send { skill, on }', 400)
      if (b.on && !(await listLibrarySkills(home)).some(s => s.name === b.skill)) return no(`no skill '${b.skill}' in the library`, 404)
      const now = await setBotSkill(botsDir, bot, b.skill, b.on)
      return Response.json({ ok: true, on: now, applies: APPLIES }, nostore)
    }
    return no('GET or POST only', 405)
  } catch (err) {
    return failed(err)
  }
}
