// /api/model-tiers: the five model tiers, each with its one line on what it is good at. The lines are install-wide
// (kept in ~/.seeyourai/config, like the other settings every agent follows); a reader with no-terminal access sees
// them, Full access changes them. The tier-to-model table itself is code (workers/model-tiers.ts).

import { errorText } from '../commands/route-kit.ts'
import { existsSync } from 'node:fs'
import { chmod, mkdir, readFile, writeFile } from 'node:fs/promises'
import { join } from 'node:path'
import { setLiveEnvLine } from '../lib/core/env-file.ts'
import { globalConfigPath, loadGlobalConfig } from '../lib/core/global-config.ts'
import { requireFull, requireFullScope, type RouteCtx } from '../access/index.ts'
import { no, nostore } from '../lib/core/refusal.ts'
import { parseTierNotesPatch, parseTierRoutesPatch, readTierNotes, readTierRoutes, tierInfos, TIER_NOTE_KEYS, TIER_ROUTE_KEYS, type Tier } from './model-tiers.ts'

export async function writeTierNotes(seeyouraiHome: string, patch: Partial<Record<Tier, string | null>>): Promise<void> {
  const p = globalConfigPath(seeyouraiHome)
  let text = existsSync(p) ? await readFile(p, 'utf8') : ''
  for (const [tier, v] of Object.entries(patch) as [Tier, string | null][]) text = setLiveEnvLine(text, TIER_NOTE_KEYS[tier], v)
  await mkdir(join(p, '..'), { recursive: true })
  await writeFile(p, text, { mode: 0o600 })
  await chmod(p, 0o600).catch(() => {})
}

/** Routes are kept as lines like the notes: `TIER_ROUTES_SMALL=grok, codex, claude:haiku`; null puts the default back. */
export async function writeTierRoutes(seeyouraiHome: string, patch: Partial<Record<Tier, string | null>>): Promise<void> {
  const p = globalConfigPath(seeyouraiHome)
  let text = existsSync(p) ? await readFile(p, 'utf8') : ''
  for (const [tier, v] of Object.entries(patch) as [Tier, string | null][]) text = setLiveEnvLine(text, TIER_ROUTE_KEYS[tier], v)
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
      // `{routes: {small: "grok, codex"}}` changes the order tried; any other key is a tier's note.
      const body = await req.json().catch(() => null)
      if (!body || typeof body !== 'object' || Array.isArray(body)) return no('send an object with the notes or routes to change', 400)
      const { routes, ...notes } = body as Record<string, unknown>
      const np = Object.keys(notes).length || routes === undefined ? parseTierNotesPatch(notes) : null
      if (np && 'error' in np) return no(np.error, 400)
      const rp = routes !== undefined ? parseTierRoutesPatch(routes) : null
      if (rp && 'error' in rp) return no(rp.error, 400)
      if (np) await writeTierNotes(o.seeyouraiHome, np.patch)
      if (rp) await writeTierRoutes(o.seeyouraiHome, rp.patch)
    } else if (req.method !== 'GET') return no('GET or PUT only', 405)
    const cfg = loadGlobalConfig(o.seeyouraiHome)
    return Response.json({ tiers: tierInfos(readTierNotes(cfg), readTierRoutes(cfg)) }, nostore)
  } catch (e) {
    return no(errorText(e), 500)
  }
}
