import { join } from 'node:path'
import type { TrustReader } from '../adapter.ts'
import type { PreflightItem } from '../preflight-types.ts'
import { asksAtStart, trusted } from '../shared/trust-check.ts'

/** Codex keeps trust in ~/.codex/config.toml, by the repository when the folder is inside one: a key for the folder alone does not count there. */
export function codexTrustCheck(dir: string, label: string, d: TrustReader): PreflightItem {
  const real = d.real(dir)
  const repo = d.repoRoot(real)
  const byRepo = !!repo && repo !== real
  const text = d.read(join(d.userHome, '.codex', 'config.toml'))
  if (text !== null) {
    const keys = new Set([byRepo ? repo : real])
    let section: string | null = null
    for (const line of text.split('\n')) {
      const head = /^\s*\[projects\.(?:"((?:[^"\\]|\\.)*)"|'([^']*)')\]\s*$/.exec(line)
      if (head) { section = (head[1] ?? head[2] ?? '').replace(/\\(.)/g, '$1'); continue }
      if (/^\s*\[/.test(line)) { section = null; continue }
      if (section !== null && keys.has(section) && /^\s*trust_level\s*=\s*["']trusted["']/.test(line)) return trusted(label)
    }
  }
  if (!byRepo) return asksAtStart(label)
  return { key: 'trust', level: 'warn', text: `${label} trusts by repository, and this folder is inside one: it may still ask on its first start, even after this folder is trusted.`, fix: "Answer yes in the agent's terminal." }
}
