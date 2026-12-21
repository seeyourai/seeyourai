// Which speech-to-text model a bot's audio is heard with: `SPEECH_MODEL=` in its .env. A CLOSED
// SET, never a path: `default`, or `alt` (SEEYOURAI_WHISPER_MODEL_ALT, normally larger and
// slower). Read per request.

import { readFile } from 'node:fs/promises'
import { BOT_NAME_RE } from '../agents/view.ts'
import { parseEnvFile } from '../lib/core/env-file.ts'
import { botEnvPath, botsDirOf } from '../lib/core/declared.ts'

export const SPEECH_MODELS = ['default', 'alt'] as const
export type SpeechModel = (typeof SPEECH_MODELS)[number]
export const ENV_SPEECH_MODEL = 'SPEECH_MODEL'

/** Exactly one of SPEECH_MODELS, or null. */
export function parseSpeechModel(raw: string): SpeechModel | null {
  return (SPEECH_MODELS as readonly string[]).includes(raw) ? (raw as SpeechModel) : null
}

/**
 * A bot's setting. No such bot, no key, or an unreadable file = `default`. An
 * unknown value is also `default`, and is logged (without echoing it).
 */
export async function readBotSpeechModel(
  seeyouraiHome: string,
  bot: string | null | undefined,
  log: (line: string) => void = l => process.stderr.write(`voice: ${l}\n`),
): Promise<SpeechModel> {
  if (!bot || !BOT_NAME_RE.test(bot)) return 'default' // the name becomes a file name
  const text = await readFile(botEnvPath(botsDirOf(seeyouraiHome), bot), 'utf8').catch(() => null)
  if (text === null) return 'default'
  const raw = parseEnvFile(text)[ENV_SPEECH_MODEL]
  if (raw === undefined || raw === '') return 'default'
  const m = parseSpeechModel(raw)
  if (!m) log(`${bot}: ${ENV_SPEECH_MODEL} must be ${SPEECH_MODELS.join(' or ')} — using default`)
  return m ?? 'default'
}
