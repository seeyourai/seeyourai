// `seeyourai bot provider`: what a bot runs on, as on its page in the dashboard.

import { readFileSync } from 'node:fs'
import { deniesReply } from '../harness/index.ts'
import { parseEnvFile } from '../lib/core/env-file.ts'
import { plain } from '../lib/core/plain.ts'
import { DEFAULT_REPLIES, readProviderState, saveProvider, type ProviderPaths } from '../agent-settings/index.ts'
import { listProviderModels } from '../ai-setup/index.ts'

export const PROVIDER_USAGE = 'usage: seeyourai agent provider <agent> [claude | ollama [--model NAME] [--context N] [--replies tool|fallback|text]] [--fix-cmd] | <agent> models'

export interface ProviderFlags {
  model?: string
  context?: string
  replies?: string
  fixCmd?: boolean
}

export async function showProvider(p: ProviderPaths): Promise<string[]> {
  const s = await readProviderState(p)
  const out = [s.provider === 'claude' ? `${p.bot} runs on Claude` : `${p.bot} runs on Ollama: ${s.model || 'no model'}${s.context ? `, context ${s.context}` : ''}, replies ${s.replies ?? 'none'}${s.url ? `, at ${s.url}` : ''}`]
  if (s.refused) out.push(`It would not start: ${s.refused}`)
  if (s.provider === 'ollama') out.push(...s.notes)
  else if (s.blocker) out.push(`For Ollama it needs a change first: ${s.blocker}`)
  return out
}

export async function showModels(p: ProviderPaths): Promise<{ ok: boolean; lines: string[] }> {
  const r = await listProviderModels(p.envPath)
  if (!r.ok) return { ok: false, lines: [r.reason] }
  if (!r.models.length) return { ok: true, lines: [`no models at ${r.url}`] }
  return { ok: true, lines: r.models.map(m => `${plain(m.name)}${m.size ? `  ${(m.size / 1e9).toFixed(1)} GB` : ''}${m.tools === false ? '  cannot use tools' : ''}${m.cloud ? '  not on this machine' : ''}`) }
}

/** Throws ProviderSaveError when refused; nothing was written then. */
export async function setProvider(p: ProviderPaths, to: 'claude' | 'ollama', f: ProviderFlags): Promise<string[]> {
  if (to === 'claude') {
    const only = (['model', 'context', 'replies'] as const).find(k => f[k] !== undefined)
    if (only) throw new Error(`--${only} is for ollama`)
  }
  const was = await readProviderState(p)
  // Anything in front of the command can be a key.
  const shown = (cmd: string) => cmd.replace(/^(?:[A-Za-z_]\w*=\S*\s+)+/, s => s.replace(/=\S*/g, '=…'))
  const cmdBefore = parseEnvFile(readFileSync(p.envPath, 'utf8')).BOT_CMD || 'claude'
  const save = () => saveProvider(p, {
    provider: to,
    model: f.model ?? was.model,
    context: f.context ?? was.context,
    // What is left out stays as it is. A bot that never chose reads as the fallback.
    replies: f.replies ?? was.replies ?? DEFAULT_REPLIES,
    applySuggestedCmd: f.fixCmd ?? false,
    rev: was.rev,
  })
  let r: ReturnType<typeof save>
  try {
    r = save()
  } catch (e) {
    const helps = !f.fixCmd && (to === 'claude' ? was.mute?.cmd : was.suggestedCmd ?? was.suggestedTextCmd)
    const why = (e instanceof Error ? e.message : String(e)).replace('tick the BOT_CMD change', 'add --fix-cmd')
    throw new Error(helps && /BOT_CMD/.test(why) && !why.includes('--fix-cmd') ? `${why}\n(--fix-cmd changes BOT_CMD for you; nothing was written)` : why)
  }
  if (!r.changed) return ['nothing to change']
  const now = parseEnvFile(readFileSync(p.envPath, 'utf8')).BOT_CMD || 'claude'
  return [
    `set in ${p.envPath}: ${r.keys.join(', ')}`,
    ...(now !== cmdBefore ? [`BOT_CMD was: ${shown(cmdBefore)}`, `BOT_CMD is now: ${shown(now)}`] : []),
    ...(to === 'ollama' && now !== cmdBefore ? ['Keep the first one: switching back to Claude does not bring back what was taken off (Telegram and other channels, Remote Control, the model, the permission mode).'] : []),
    ...(to === 'claude' && was.provider === 'ollama' ? [`BOT_CMD is as it was on Ollama: ${shown(now)}. Channels, Remote Control and the like are not put back; the agent's config (seeyourai agent config ${p.bot} set BOT_CMD=…) is where to.`] : []),
    ...(to === 'claude' && deniesReply(now) ? ['BOT_CMD takes its reply tool away, so on Claude it cannot answer web chat. The same command with --fix-cmd changes that.'] : []),
    `It takes effect when it is restarted:  seeyourai agent restart ${p.bot}`,
  ]
}
