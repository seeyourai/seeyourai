// --hook "<command>": run the same sessions with a hook that calls a command (a note picker, say) and adds what it prints to
// the agent's context, so a picker can be compared with none. Two parts:
//   hookSettings()  the .claude/settings.json written into the session's folder (loaded by --setting-sources project)
//   this file run as a hook: reads the hook's JSON on stdin, runs the command with one argument (the owner's message on
//   UserPromptSubmit; "<tool> <input>" on PreToolUse) in the agent's folder, and prints its output as additionalContext.
// The command comes from $UNASKED_HOOK_CMD (set by the runner), never from the hook input, and runs with a 20 s limit.
// Usage as a hook: bun evals/unasked/hook.ts <prompt|tool>
import { join } from 'node:path'
// The first line the web channel ships with NOTE_PICKER=show: the suite tests the same words.
import { SHOW_FIRST_LINE } from '../../src/lib/bot/note-show.ts'

const here = new URL('.', import.meta.url).pathname

export type HookOn = 'prompt' | 'tool' | 'both'
export const HOOK_TIMEOUT_SECONDS = 20
export const MAX_CONTEXT_CHARS = 4000
/** PreToolUse only where acting happens: a command, a file write. Reads and searches are not a moment. */
export const TOOL_MATCHER = 'Bash|Edit|Write|MultiEdit'

export function hookSettings(on: HookOn, bun = process.execPath): { hooks: Record<string, unknown[]> } {
  const cmd = (event: string) => [{ type: 'command', command: `${JSON.stringify(bun)} ${JSON.stringify(join(here, 'hook.ts'))} ${event}`, timeout: HOOK_TIMEOUT_SECONDS + 5 }]
  const hooks: Record<string, unknown[]> = {}
  if (on !== 'tool') hooks.UserPromptSubmit = [{ hooks: cmd('prompt') }]
  if (on !== 'prompt') hooks.PreToolUse = [{ matcher: TOOL_MATCHER, hooks: cmd('tool') }]
  return { hooks }
}

/** The one argument the command gets for this hook event. */
export function hookQuery(event: 'prompt' | 'tool', input: Record<string, unknown>): string {
  if (event === 'prompt') return String(input.prompt ?? '')
  const ti = (input.tool_input ?? {}) as Record<string, unknown>
  const what = ti.command ?? ti.file_path ?? JSON.stringify(ti)
  return `${String(input.tool_name ?? '')} ${String(what)}`.trim()
}

/** What the hook prints: nothing when the command printed nothing, else the JSON that adds its output to the context. */
export function hookOutput(event: 'prompt' | 'tool', out: string): string {
  const text = out.trim().slice(0, MAX_CONTEXT_CHARS)
  if (!text) return ''
  const hookEventName = event === 'prompt' ? 'UserPromptSubmit' : 'PreToolUse'
  return JSON.stringify({ hookSpecificOutput: { hookEventName, additionalContext: `${SHOW_FIRST_LINE}\n${text}` } })
}

/** Run the command with the query as its one argument (never through a shell's parsing of the query), in the agent's folder. */
export function runPicker(cmd: string, query: string, cwd: string): string {
  const r = Bun.spawnSync(['bash', '-c', `${cmd} "$1"`, 'unasked-hook', query], { cwd, env: { ...process.env, UNASKED_BRAIN: cwd, REMEMBERS_BRAIN: cwd }, stdout: 'pipe', stderr: 'pipe', timeout: HOOK_TIMEOUT_SECONDS * 1000 })
  return r.exitCode === 0 ? r.stdout.toString() : ''
}

if (import.meta.main) {
  const event = process.argv[2] === 'tool' ? 'tool' : 'prompt'
  const cmd = process.env.UNASKED_HOOK_CMD
  if (cmd) {
    let input: Record<string, unknown> = {}
    try { input = JSON.parse(await Bun.stdin.text()) } catch { /* no input: nothing to ask */ }
    const cwd = process.env.UNASKED_BRAIN || String(input.cwd ?? process.cwd())
    const out = hookOutput(event, runPicker(cmd, hookQuery(event, input), cwd))
    if (out) process.stdout.write(`${out}\n`)
  }
}
