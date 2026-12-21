// Asking GitHub's API as this computer's owner, when a token is around.

import { execCapture } from './proc.ts'

type Exec = (cmd: string[], o?: { timeoutMs?: number }) => Promise<{ code: number; stdout: string; stderr: string }>
const defaultExec: Exec = (cmd, o) => execCapture(cmd, { timeoutMs: o?.timeoutMs ?? 30_000 })

/** GH_TOKEN, GITHUB_TOKEN, else `gh auth token` when gh is installed and signed in; null = none. */
export async function githubToken(env: Record<string, string | undefined> = process.env, exec: Exec = defaultExec, which: (bin: string) => string | null = b => Bun.which(b, { PATH: env.PATH ?? '' })): Promise<{ token: string; from: string } | null> {
  for (const name of ['GH_TOKEN', 'GITHUB_TOKEN']) {
    const t = env[name]?.trim()
    if (t) return { token: t, from: name }
  }
  const gh = which('gh')
  if (!gh) return null
  const r = await exec([gh, 'auth', 'token'], { timeoutMs: 10_000 }).catch(() => null)
  const t = r?.code === 0 ? r.stdout.trim() : ''
  return t && !/\s/.test(t) ? { token: t, from: '`gh auth token`' } : null
}

/** What GitHub's API wants of every request; the token, when there is one. */
export const apiHeaders = (token: string | null, accept: string): Record<string, string> => ({
  accept,
  'user-agent': 'seeyourai-update',
  'x-github-api-version': '2022-11-28',
  ...(token ? { authorization: `Bearer ${token}` } : {}),
})
