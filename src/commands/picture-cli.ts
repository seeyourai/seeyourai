// `seeyourai picture show | options | set`: an agent chooses its own picture, or the owner sets one at a terminal.
//
//   picture show [--bot NAME]                          what it wears now
//   picture options                                    the avatar ids installed, the colours and the limits
//   picture set --emoji E --color C                    one emoji on a colour
//   picture set --letters AB --color C                 one or two letters or digits on a colour
//   picture set --avatar ID                            an installed 3D avatar (ids: picture options)
//
// Who may set: an agent (BOT_NAME is set) only its OWN picture, whatever it passes; a clone or a job
// (SEEYOURAI_INSTANCE, SEEYOURAI_JOB) not at all; an agent launched locked down (isRestrictedBot) not at
// all; the owner at a terminal (no BOT_NAME) names one with --bot. The check and the save are
// applyPicture's (picture-set.ts), the dashboard's own. No upload, no path, no URL.

import { readFile } from 'node:fs/promises'
import { parseArgs } from '../lib/core/args.ts'
import { PICTURE_COLORS } from '../lib/bot/picture.ts'
import { botEnvPath } from '../lib/bot/bot-roster.ts'
import { declaredBotDir } from '../lib/bot/config.ts'
import { parseEnvFile } from '../lib/bot/env-file.ts'
import { isRestrictedBot } from '../lib/bot/restricted.ts'
import { applyPicture, avatarChoices, avatarPicture, currentPicture, PictureError } from './picture-set.ts'

export interface PictureCliDeps {
  args: string[]
  env: Readonly<Record<string, string | undefined>>
  home: string
  botsDir: string
  write: (s: string) => void
}

export const PICTURE_USAGE = [
  'usage: seeyourai picture show [--bot NAME]',
  '       seeyourai picture options',
  '       seeyourai picture set --emoji E --color C | --letters AB --color C | --avatar ID   [--bot NAME: the owner only]',
]

const flags = { valueFlags: ['bot', 'emoji', 'letters', 'color', 'avatar'] }

/** Which agent this call is about, or why not. Pure. */
export function pictureTarget(env: Readonly<Record<string, string | undefined>>, bot: string | undefined, changing: boolean): { name: string } | { refusal: string } {
  if (changing && (env.SEEYOURAI_INSTANCE || env.SEEYOURAI_JOB)) return { refusal: "A clone or a job may not change an agent's picture; ask the agent it works for." }
  if (env.BOT_NAME) {
    if (bot && bot !== env.BOT_NAME) return changing ? { refusal: `An agent changes only its own picture (${env.BOT_NAME}), not ${bot}'s.` } : { name: bot }
    return { name: env.BOT_NAME }
  }
  if (changing && (env.CLAUDECODE || env.CLAUDE_CODE_ENTRYPOINT || env.CODEX_SANDBOX || env.GEMINI_CLI)) return { refusal: "This runs inside an agent's session, but not which agent. Run it from the agent's own session." }
  if (!bot) return { refusal: 'Name the agent: --bot NAME.' }
  return { name: bot }
}

export async function runPictureCli(d: PictureCliDeps): Promise<number> {
  const out = (s: string) => d.write(`${s}\n`)
  const [verb, ...rest] = d.args
  if (verb !== 'show' && verb !== 'options' && verb !== 'set') { PICTURE_USAGE.forEach(out); return verb ? 2 : 0 }
  let p
  try { p = parseArgs(rest, flags) } catch (e) { out(e instanceof Error ? e.message : String(e)); return 2 }
  if (p.positionals.length) { out(`unexpected '${p.positionals[0]}'`); PICTURE_USAGE.forEach(out); return 2 }
  const t = pictureTarget(d.env, p.values.bot, verb === 'set')
  if ('refusal' in t) { out(`refused: ${t.refusal}`); return 1 }
  let raw: Record<string, string>
  try { raw = parseEnvFile(await readFile(botEnvPath(d.botsDir, t.name), 'utf8')) } catch { out(`unknown agent: ${t.name}`); return 1 }
  const botDir = declaredBotDir(d.home, t.name, raw)

  if (verb === 'show') {
    const { raw: kept } = await currentPicture(d.botsDir, t.name)
    out(`${t.name}: ${kept || 'no picture chosen (its letters, on a colour from its name)'}`)
    return 0
  }
  if (verb === 'options') {
    out('Avatars (--avatar ID):')
    for (const c of await avatarChoices(botDir)) out(`  ${c.id}: ${c.about}`)
    out(`Colours (--color C): ${PICTURE_COLORS.map(c => c.id).join(', ')}`)
    out('Emoji (--emoji E): exactly one emoji, with --color')
    out('Letters (--letters AB): one or two letters or digits, with --color')
    return 0
  }

  if (isRestrictedBot(raw, raw.BOT_CMD || 'claude') && d.env.BOT_NAME) { out("refused: this agent is launched locked down, and its settings do not allow it to change its own picture; your owner can, on the dashboard."); return 1 }
  const { emoji, letters, color, avatar } = p.values
  const forms = [emoji !== undefined, letters !== undefined, avatar !== undefined].filter(Boolean).length
  if (forms !== 1) { out('give exactly one of --emoji, --letters or --avatar'); PICTURE_USAGE.forEach(out); return 2 }
  if (avatar !== undefined && color !== undefined) { out('--avatar takes no --color'); return 2 }
  try {
    const body = avatar !== undefined ? await avatarPicture(botDir, avatar)
      : emoji !== undefined ? { kind: 'emoji', emoji, color }
      : { kind: 'text', text: letters, color }
    const kept = await applyPicture(d.botsDir, t.name, body)
    out(`${t.name} now wears ${kept}`)
    return 0
  } catch (e) {
    out(`refused: ${e instanceof Error ? e.message : String(e)}`)
    return e instanceof PictureError ? 2 : 1
  }
}
