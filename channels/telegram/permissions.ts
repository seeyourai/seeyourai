/**
 * PATCH(seeyourai): who gets permission prompts, and what a prompt says.
 *
 * Upstream sends every permission prompt to EVERYONE on the allowlist, and any of them can
 * approve it. On a bot that family or friends can message, that hands a stranger to the
 * session a button that runs commands. Here prompts go to the admin chats only, and only
 * they can answer (buttons or "yes abcde").
 *
 * Who is an admin, first match wins, always narrowed to chats on the allowlist (paired):
 *   1. access.json `permissionChats`: the setting. `[]` = nobody gets prompts.
 *   2. a `permission-chats` file in the state dir (ids split by commas or whitespace): the
 *      hand patch some installs carried on the plugin, still read so a switch keeps it.
 *   3. the bot's own chat (TELEGRAM_CHAT_ID), then the operator (TELEGRAM_ADMIN_CHAT_ID).
 *   4. the only person on the allowlist, when there is exactly one.
 * Nothing matched = no prompts on Telegram; they still show in the session's terminal.
 *
 * Upstream's first message says only "Permission: Bash", and its details hide behind
 * "See more". A blind approval is useless, so the prompt itself now says which bot asks,
 * why (the description), and the exact command or target.
 */
import { readFileSync } from 'fs'
import { join } from 'path'

export interface PermissionRequest {
  request_id: string
  tool_name: string
  description: string
  input_preview: string
}

/** The admin chats that get and may answer permission prompts. */
export function permissionChats(
  access: { allowFrom: string[]; permissionChats?: unknown },
  stateDir: string,
  env: Record<string, string | undefined>,
): string[] {
  const allowed = (ids: string[]) => [...new Set(ids.map(String).filter(id => access.allowFrom.includes(id)))]
  if (Array.isArray(access.permissionChats)) return allowed(access.permissionChats as string[])
  try {
    const fromFile = readFileSync(join(stateDir, 'permission-chats'), 'utf8').split(/[\s,]+/).filter(Boolean)
    if (fromFile.length) return allowed(fromFile)
  } catch {}
  const admins = allowed([env.TELEGRAM_CHAT_ID, env.TELEGRAM_ADMIN_CHAT_ID].filter((x): x is string => Boolean(x)))
  if (admins.length) return admins
  return access.allowFrom.length === 1 ? [String(access.allowFrom[0])] : []
}

/** Telegram allows 4096 characters; the prompt leaves room for the rest. */
const MAX_SHOWN = 3000

function clip(s: string, max: number): string {
  return s.length <= max ? s : `${s.slice(0, max)}… (${s.length - max} more characters: tap See more)`
}

/** The tool's input as an object, when the preview is JSON (Claude Code may cut a long one short). */
function parseInput(preview: string): Record<string, unknown> | null {
  try {
    const v = JSON.parse(preview)
    return v && typeof v === 'object' && !Array.isArray(v) ? v : null
  } catch {
    return null
  }
}

/** The one thing that says exactly what will happen: the command, the file, the URL, … */
function targetOf(input: Record<string, unknown> | null, preview: string): { label: string; value: string } {
  if (input) {
    for (const [key, label] of [['command', 'Command'], ['file_path', 'File'], ['notebook_path', 'File'], ['path', 'Path'], ['url', 'URL'], ['pattern', 'Pattern'], ['query', 'Query']] as const) {
      const v = input[key]
      if (typeof v === 'string' && v) return { label, value: v }
    }
    return { label: 'Input', value: JSON.stringify(input, null, 2) }
  }
  // A preview cut short is not JSON; the command is still readable in it.
  const m = /"command"\s*:\s*"((?:[^"\\]|\\.)*)/.exec(preview)
  if (m) return { label: 'Command', value: m[1]!.replace(/\\n/g, '\n').replace(/\\"/g, '"').replace(/\\\\/g, '\\') }
  return { label: 'Input', value: preview }
}

/** The text of a permission prompt: who asks, why, and exactly what. */
export function formatPermissionPrompt(req: PermissionRequest, botName: string | undefined): string {
  const input = parseInput(req.input_preview)
  const why = [req.description, typeof input?.description === 'string' ? input.description : '']
    .map(s => s.trim())
    .filter((s, i, all) => s && all.indexOf(s) === i)
  const target = targetOf(input, req.input_preview)
  return [
    `🔐 ${botName ? `${botName} asks` : 'Asking'} to use ${req.tool_name}`,
    ...why.map(w => `Why: ${clip(w, 500)}`),
    '',
    `${target.label}:`,
    clip(target.value, MAX_SHOWN),
    '',
    `Or reply "yes ${req.request_id}" / "no ${req.request_id}".`,
  ].join('\n')
}
