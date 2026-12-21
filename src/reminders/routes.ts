// What the note picker did for one agent, for the "Reminders from its notes" card on its Settings:
//   GET /api/bot/<name>/note-picker   { bot, mode, running, unavailable, warnings, week }
//     Read-only. `week` counts the last 7 days of the picks log and names the notes picked most; never a message's text.
//     `running` is the mode the agent's running session uses (null: not running, or not known); it follows `mode` at a restart.
//     Turning it on or off is the config route (NOTE_PICKER), not this one. Same access as the config read.

import { readFileSync } from 'node:fs'
import { resolveBotRef } from '../agents/index.ts'
import { botEnvPath, botsDirOf, declaredBotDir } from '../lib/core/declared.ts'
import { parseEnvFile } from '../lib/core/env-file.ts'
import { pickerView } from './week.ts'
import { runningPickerMode } from './running.ts'
import type { PickerMode } from './picker.ts'
import { botFromPath, homeOf, knownBots } from '../commands/route-kit.ts'
import type { RouteCtx } from '../access/index.ts'
import { no, nostore } from '../lib/core/refusal.ts'

const RE = /^\/api\/bot\/[^/]+\/note-picker$/

export async function notePickerRoutes(req: Request, url: URL, _ctx: RouteCtx, o: { botsDir?: string; seeyouraiHome?: string; now?: () => number; pickerRunning?: (agent: string, home: string) => Promise<PickerMode | null> }): Promise<Response | null> {
  if (!RE.test(url.pathname)) return null
  if (req.method !== 'GET') return no('GET only', 405)
  let name: string | null
  try { name = botFromPath(url.pathname, 'note-picker') } catch { name = null }
  if (!name) return no('invalid agent name', 400)
  const ref = await resolveBotRef(name, knownBots(o))
  if (!ref) return no(`unknown agent: ${name} (unknown bot)`, 404)
  const home = homeOf(o)
  let raw: Record<string, string> = {}
  try { raw = parseEnvFile(readFileSync(botEnvPath(o.botsDir ?? botsDirOf(home), name), 'utf8')) as Record<string, string> } catch { /* no declaration read */ }
  const running = await (o.pickerRunning ?? runningPickerMode)(name, home)
  return Response.json({ bot: name, running, ...pickerView(raw, declaredBotDir(home, name, raw), o.now?.() ?? Date.now()) }, nostore)
}
