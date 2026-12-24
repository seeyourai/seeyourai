// `seeyourai picture show | options | set`: an agent chooses its own picture, or the owner sets one at a terminal.
//
//   picture show [--bot NAME]                          what it wears now
//   picture options                                    the avatar ids installed, the colours, the image types and the limits
//   picture set --emoji E --color C                    one emoji on a colour
//   picture set --letters AB --color C                 one or two letters or digits on a colour
//   picture set --avatar ID                            an installed 3D avatar (ids: picture options)
//   picture set --file PATH                            a still JPG, PNG or WebP, copied beside the agent
//
// Who may set: an agent (BOT_NAME is set) only its OWN picture, whatever it passes; a clone or a job
// (SEEYOURAI_INSTANCE, SEEYOURAI_JOB) not at all; an agent launched locked down (isRestrictedBot) not at
// all; the owner at a terminal (no BOT_NAME) names one with --bot. The check and the save are
// applyPicture's (set.ts), the dashboard's own; a --file is stored by the upload's own code. No URL.

import { readFile } from 'node:fs/promises'
import { parseArgs } from '../lib/core/args.ts'
import { MAX_PICTURE_IMAGE_BYTES, parsePicture, PICTURE_COLORS } from './view.ts'
import { botEnvPath } from '../lib/core/declared.ts'
import { declaredBotDir } from '../lib/core/declared.ts'
import { parseEnvFile } from '../lib/core/env-file.ts'
import { isRestrictedBot } from '../lib/core/restricted.ts'
import { applyPicture, applyPictureFile, avatarChoices, avatarPicture, currentPicture, PictureError } from './set.ts'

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
  '       seeyourai picture set --emoji E --color C | --letters AB --color C | --avatar ID | --file PATH   [--bot NAME: the owner only]',
]

const flags = { valueFlags: ['bot', 'emoji', 'letters', 'color', 'avatar', 'file'] }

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
    const words = parsePicture(kept)?.kind === 'image' ? 'image (a still picture kept beside the agent)' : kept
    out(`${t.name}: ${words || 'no picture chosen (its letters, on a colour from its name)'}`)
    return 0
  }
  if (verb === 'options') {
    out('Avatars (--avatar ID):')
    for (const c of await avatarChoices(botDir)) out(`  ${c.id}: ${c.about}`)
    out(`Colours (--color C): ${PICTURE_COLORS.map(c => c.id).join(', ')}`)
    out('Emoji (--emoji E): exactly one emoji, with --color')
    out('Letters (--letters AB): one or two letters or digits, with --color')
    out(`Image (--file PATH): a still JPG, PNG or WebP of up to ${MAX_PICTURE_IMAGE_BYTES / (1024 * 1024)} MB. A square one is best: it is cropped from the centre to a circle (a rounded square on the Talk page's large card).`)
    return 0
  }

  if (isRestrictedBot(raw, raw.BOT_CMD || 'claude') && d.env.BOT_NAME) { out("refused: this agent is launched locked down, and its settings do not allow it to change its own picture; your owner can, on the dashboard."); return 1 }
  const { emoji, letters, color, avatar, file } = p.values
  if (file !== undefined && [emoji, letters, color, avatar].some(v => v !== undefined)) { out('--file takes no --emoji, --letters, --avatar or --color'); return 2 }
  const forms = [emoji !== undefined, letters !== undefined, avatar !== undefined].filter(Boolean).length
  if (file === undefined && forms !== 1) { out('give exactly one of --emoji, --letters, --avatar or --file'); PICTURE_USAGE.forEach(out); return 2 }
  if (avatar !== undefined && color !== undefined) { out('--avatar takes no --color'); return 2 }
  try {
    if (file !== undefined) {
      await applyPictureFile(d.botsDir, t.name, botDir, file)
      out(`${t.name} now wears image`)
      return 0
    }
    const body = avatar !== undefined ? await avatarPicture(botDir, avatar)
      : emoji !== undefined ? { kind: 'emoji', emoji, color }
      : { kind: 'text', text: letters, color }
    const kept = await applyPicture(d.botsDir, t.name, body)
    out(`${t.name} now wears ${kept}`)
    return 0
  } catch (e) {
    out(`refused: ${e instanceof Error ? e.message : String(e)}`)
    // A file that would not do, or did not take, is exit 1; a bad word on the line is 2.
    return e instanceof PictureError && file === undefined ? 2 : 1
  }
}
