// An agent's brain checks API (the same findings as `seeyourai agent brain-check`):
//   GET /api/bot/<name>/checks   own skills that clash with built-in ones, and notes that name things that are gone

import { readFile } from 'node:fs/promises'
import { isDisabled, resolveBotRef } from '../agents/index.ts'
import { botEnvPath, botsDirOf } from '../lib/core/declared.ts'
import { parseEnvFile } from '../lib/core/env-file.ts'
import { agentChecks, builtInSkills } from './checks.ts'
import { type KnowsCommand } from '../brain/checks.ts'
import { harnessSkillsDir } from '../brain/skills-dir.ts'
import { stableHarnessDir } from '../lib/core/runtime-current.ts'
import { botFromPath, homeOf, knownBots } from '../commands/route-kit.ts'
import { requireFull, type RouteCtx } from '../access/index.ts'
import { no, nostore } from '../lib/core/refusal.ts'
import { harnessOf } from '../harness/which.ts'

export interface ChecksRouteOpts {
  botsDir?: string
  seeyouraiHome?: string
  harnessDir: string
  /** For tests: the CLI table's answer. Default: the real one. */
  knows?: KnowsCommand
}

const CHECKS_RE = /^\/api\/bot\/[^/]+\/checks$/

export async function checksRoutes(req: Request, url: URL, ctx: RouteCtx, o: ChecksRouteOpts): Promise<Response | null> {
  if (!CHECKS_RE.test(url.pathname)) return null
  let name: string | null
  try { name = botFromPath(url.pathname, 'checks') } catch { name = null }
  if (!name) return no('invalid agent name', 400)
  if (req.method !== 'GET') return no('GET only', 405)
  const refused = requireFull(ctx.access)
  if (refused) return refused
  const ref = await resolveBotRef(name, knownBots(o))
  if (!ref) return no(`unknown agent: ${name} (unknown bot)`, 404)
  try {
    const home = homeOf(o)
    // The agent's own GIT_SYNC (default auto), as its sync reads it: the unpushed-commits check runs only when sync is on.
    const env = parseEnvFile(await readFile(botEnvPath(botsDirOf(home), ref.name), 'utf8').catch(() => ''))
    const gitSync = env.GIT_SYNC || 'auto'
    const knows = o.knows ?? (await import('../cli.ts')).cliKnows
    const builtIn = await builtInSkills(await harnessSkillsDir(stableHarnessDir(home, o.harnessDir)))
    const harness = harnessOf(env).harness.kind
    return Response.json({ agent: ref.name, findings: (await agentChecks({ home, botDir: ref.dir, harness, builtIn, knows, gitSync, off: isDisabled(env) })).filter(f => !f.note) }, nostore)
  } catch {
    return no('failed to run the checks', 500)
  }
}
