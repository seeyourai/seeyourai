// `seeyourai internal codex-hook <event> <botDir>` and `seeyourai internal codex-notify <botDir> <json>`:
// a Codex bot's lifecycle hooks and `notify` command. Never a failure: whatever goes wrong,
// codex gets `{}` (for hooks) or exit 0 (for notify), and messages stay in the inbox.

import { archivePending } from '../shared/agent-inbox.ts'
import { type HookKind, runHook } from '../shared/hook.ts'
import { mkdirSync, readFileSync } from 'node:fs'
import { join } from 'node:path'
import { writeFileAtomicSync } from '../../lib/core/atomic-write.ts'
import { CODEX_HANDS_OVER, CODEX_STATE, decideCodexHook, decideCodexNotify } from './program.ts'

const CODEX_HOOKS: HookKind = {
  decide: decideCodexHook, stateFile: CODEX_STATE, handsOver: CODEX_HANDS_OVER,
  deferArchive: (inbox, payload) => {
    const { turn_id: turn, session_id: session } = payload
    if (typeof turn !== 'string' || typeof session !== 'string') return
    const file = join(inbox, '.codex-handoff.json')
    // Codex passed the continuation to the agent if Stop runs again in that turn.
    // Until then the original files can be picked up after an interrupt or crash.
    if (payload.stop_hook_active === true) {
      let previous: { turn?: unknown; session?: unknown; names?: unknown } | undefined
      try { previous = JSON.parse(readFileSync(file, 'utf8')) } catch { /* first handoff in this turn */ }
      if (previous?.turn === turn && previous.session === session && Array.isArray(previous.names)) {
        archivePending(inbox, previous.names.filter((name): name is string =>
          typeof name === 'string' && /^[^./\\][^/\\]*\.json$/.test(name)))
      }
    }
    return names => writeFileAtomicSync(file, JSON.stringify({ turn, session, names }))
  },
}

export const runCodexHook = (event: string, botDir: string, stdin: string, now: number = Date.now()): string => runHook(CODEX_HOOKS, event, botDir, stdin, now)

export async function cmdCodexHook(args: string[]): Promise<void> {
  const [event, botDir] = args
  if (!event || !botDir) {
    process.stdout.write('{}\n')
    return
  }
  const stdin = await Bun.stdin.text().catch(() => '')
  process.stdout.write(`${runCodexHook(event, botDir, stdin)}\n`)
}

/** Record `idle` in `.watchdog/codex-state.json` from Codex's `notify` argv[1] JSON payload. */
export function runCodexNotify(botDir: string, jsonArg: string, now: number = Date.now()): boolean {
  try {
    let payload: Record<string, unknown> = {}
    try {
      const v = JSON.parse(jsonArg)
      if (v && typeof v === 'object') payload = v as Record<string, unknown>
    } catch {
      return false
    }
    const state = decideCodexNotify(payload, now)
    if (!state) return false
    const stateDir = join(botDir, '.watchdog')
    mkdirSync(stateDir, { recursive: true })
    writeFileAtomicSync(join(stateDir, CODEX_STATE), `${JSON.stringify(state)}\n`)
    return true
  } catch {
    return false
  }
}

export async function cmdCodexNotify(args: string[]): Promise<void> {
  const [botDir, jsonArg] = args
  if (!botDir || !jsonArg) return
  runCodexNotify(botDir, jsonArg)
}
