// Running an AI provider's own command to ask it something, without this program's keys in its environment.


export const DEFAULT_LIMITS_TIMEOUT_MS = 10_000

const SCRUB_ENV_KEYS = [
  'TMUX',
  'TMUX_PANE',
  'TMUX_TMPDIR',
  'TELEGRAM_BOT_TOKEN',
  'TELEGRAM_CHAT_ID',
  'TELEGRAM_STATE_DIR',
  'NOTIFY_CMD',
] as const

/** Build a child environment scrubbed of TMUX and Telegram/notify vars. */
export function scrubUsageEnv(
  ambient: Record<string, string | undefined> = process.env,
  pathEnv?: string,
  extra: Record<string, string> = {},
): Record<string, string> {
  const env: Record<string, string> = {}
  for (const [k, v] of Object.entries(ambient)) {
    if (v !== undefined) env[k] = v
  }
  for (const k of SCRUB_ENV_KEYS) delete env[k]
  if (pathEnv !== undefined) env.PATH = pathEnv
  return { ...env, ...extra }
}

/** Run a provider CLI command with a hard timeout and clean process teardown. */
export async function runProviderCommand(
  bin: string,
  args: string[],
  opts: { label: string; timeoutMs?: number; env?: Record<string, string> },
): Promise<string> {
  const timeoutMs = opts.timeoutMs ?? DEFAULT_LIMITS_TIMEOUT_MS
  const child = Bun.spawn([bin, ...args], {
    stdin: 'ignore',
    stdout: 'pipe',
    stderr: 'pipe',
    env: opts.env,
  })
  let timedOut = false
  const timer = setTimeout(() => {
    timedOut = true
    try { child.kill() } catch {}
  }, timeoutMs)
  try {
    const [stdout, stderr, code] = await Promise.all([
      new Response(child.stdout).text(),
      new Response(child.stderr).text(),
      child.exited,
    ])
    if (timedOut) throw new Error(`${opts.label} timed out after ${timeoutMs}ms`)
    if (code !== 0) {
      const detail = stderr.trim() || stdout.trim()
      throw new Error(`${opts.label} exited ${code}${detail ? `: ${detail.slice(0, 200)}` : ''}`)
    }
    return stdout
  } finally {
    clearTimeout(timer)
  }
}
