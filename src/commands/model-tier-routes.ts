// /api/model-tiers: the five model tiers, each with its one line on what it is good at. The lines are install-wide
// (kept in ~/.seeyourai/config, like the other settings every agent follows); a reader with no-terminal access sees
// them, Full access changes them. The tier-to-model table itself is code (lib/jobs/model-tiers.ts).

import { existsSync } from 'node:fs'
import { chmod, mkdir, readFile, writeFile } from 'node:fs/promises'
import { join } from 'node:path'
import { setLiveEnvLine } from '../lib/bot/env-file.ts'
import { globalConfigPath, loadGlobalConfig } from '../lib/channels/operator.ts'
import { parseTierNotesPatch, readTierNotes, tierInfos, TIER_NOTE_KEYS, type Tier } from '../lib/jobs/model-tiers.ts'
import { errorText, no, nostore, requireFull, requireFullScope, type RouteCtx } from './route-kit.ts'

export async function writeTierNotes(seeyouraiHome: string, patch: Partial<Record<Tier, string | null>>): Promise<void> {
  const p = globalConfigPath(seeyouraiHome)
  let text = existsSync(p) ? await readFile(p, 'utf8') : ''
  for (const [tier, v] of Object.entries(patch) as [Tier, string | null][]) text = setLiveEnvLine(text, TIER_NOTE_KEYS[tier], v)
  await mkdir(join(p, '..'), { recursive: true })
  await writeFile(p, text, { mode: 0o600 })
  await chmod(p, 0o600).catch(() => {})
}

export async function modelTierRoute(req: Request, url: URL, ctx: RouteCtx, o: { seeyouraiHome: string }): Promise<Response | null> {
  if (url.pathname !== '/api/model-tiers') return null
  const refused = requireFull(ctx.access)
  if (refused) return refused
  try {
    if (req.method === 'PUT') {
      const lowScope = requireFullScope(ctx)
      if (lowScope) return lowScope
      const parsed = parseTierNotesPatch(await req.json().catch(() => null))
      if ('error' in parsed) return no(parsed.error, 400)
      await writeTierNotes(o.seeyouraiHome, parsed.patch)
    } else if (req.method !== 'GET') return no('GET or PUT only', 405)
    return Response.json({ tiers: tierInfos(readTierNotes(loadGlobalConfig(o.seeyouraiHome))) }, nostore)
  } catch (e) {
    return no(errorText(e), 500)
  }
}
