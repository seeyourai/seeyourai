// An agent's About editor API:
//   GET  /api/bot/<name>/about   reads description (BOT_DESCRIPTION) + instruction file (AGENTS.md / CLAUDE.md)
//   POST /api/bot/<name>/about   updates description, a section (## Purpose / ## Personality), or full instructions
//                                (full access only; atomic write + SHA-256 conflict check + 256 KB cap)

import { readFile } from 'node:fs/promises'
import {
  ABOUT_SECTIONS,
  AboutEditError,
  checkDescription,
  DESCRIPTION_KEY,
  descriptionOf,
  readInstructions,
  writeInstructions,
  type AboutSectionKey,
} from '../lib/bot/about.ts'
import { resolveBotRef, configSet, configUnset } from '../agents/index.ts'
import { botEnvPath, botsDirOf } from '../lib/core/declared.ts'
import { parseEnvFile } from '../lib/core/env-file.ts'
import { botFromPath, errorText, failed, homeOf, knownBots } from './route-kit.ts'
import { hasFullAccess, requireFull, type RouteCtx } from '../access/index.ts'
import { no, nostore } from '../lib/core/refusal.ts'

export interface AboutRouteOpts {
  botsDir?: string
  seeyouraiHome?: string
}

const ABOUT_RE = /^\/api\/bot\/[^/]+\/about$/

async function readEnvDescription(botsDir: string, name: string): Promise<string> {
  const text = await readFile(botEnvPath(botsDir, name), 'utf8').catch(() => null)
  return text === null ? '' : descriptionOf(parseEnvFile(text))
}

export async function aboutRoutes(req: Request, url: URL, ctx: RouteCtx, o: AboutRouteOpts): Promise<Response | null> {
  if (!ABOUT_RE.test(url.pathname)) return null
  let name: string | null
  try { name = botFromPath(url.pathname, 'about') } catch { name = null }
  if (!name) return no('invalid agent name', 400)

  const botsDir = o.botsDir ?? botsDirOf(homeOf(o))
  const ref = await resolveBotRef(name, knownBots(o))
  if (!ref) return no(`unknown agent: ${name} (unknown bot)`, 404)

  if (req.method === 'GET') {
    try {
      const [description, instructions] = await Promise.all([
        readEnvDescription(botsDir, name),
        readInstructions(ref.dir),
      ])
      return Response.json({ bot: name, canEdit: hasFullAccess(ctx.access), description, instructions }, nostore)
    } catch (err) {
      return failed(err)
    }
  }

  if (req.method !== 'POST') return no('GET or POST only', 405)
  const refused = requireFull(ctx.access)
  if (refused) return refused

  const body = (await req.json().catch(() => null)) as Record<string, unknown> | null
  if (!body || typeof body !== 'object') return no('invalid request body', 400)

  try {
    if (body.kind === 'description') {
      if (!(await Bun.file(botEnvPath(botsDir, name)).exists())) {
        return no(`no declaration file for ${name}`, 404)
      }
      const checked = checkDescription(body.description ?? null)
      if (!checked.ok) return no(checked.error, 400)
      if (checked.description === null) await configUnset(botsDir, name, DESCRIPTION_KEY)
      else await configSet(botsDir, name, DESCRIPTION_KEY, checked.description)
      const instructions = await readInstructions(ref.dir)
      return Response.json({
        ok: true,
        bot: name,
        canEdit: true,
        description: checked.description ?? '',
        instructions,
      }, nostore)
    }

    if (body.kind === 'section') {
      const section = body.section
      if (typeof section !== 'string' || !(ABOUT_SECTIONS as readonly string[]).includes(section)) {
        return no('section must be purpose or personality', 400)
      }
      if (typeof body.value !== 'string' || typeof body.hash !== 'string') {
        return no('send { kind: "section", section, value, hash }', 400)
      }
      const instructions = await writeInstructions(ref.dir, body.hash, {
        kind: 'section',
        section: section as AboutSectionKey,
        value: body.value,
      })
      const description = await readEnvDescription(botsDir, name)
      return Response.json({ ok: true, bot: name, canEdit: true, description, instructions }, nostore)
    }

    if (body.kind === 'instructions') {
      if (typeof body.content !== 'string' || typeof body.hash !== 'string') {
        return no('send { kind: "instructions", content, hash }', 400)
      }
      const instructions = await writeInstructions(ref.dir, body.hash, {
        kind: 'full',
        content: body.content,
      })
      const description = await readEnvDescription(botsDir, name)
      return Response.json({ ok: true, bot: name, canEdit: true, description, instructions }, nostore)
    }

    return no('unknown edit kind', 400)
  } catch (err) {
    if (err instanceof AboutEditError) return no(errorText(err), err.status)
    return failed(err)
  }
}
