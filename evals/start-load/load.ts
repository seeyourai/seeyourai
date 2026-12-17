// The start-load suite's logic: how many bytes an agent reads at the start of every session, for invented
// fixture brains, computed with the framework's own code (startLoad, the managed rules, the skill reader).
import { cpSync, mkdirSync, mkdtempSync, rmSync, writeFileSync, existsSync, readdirSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { LOAD_WARN_BYTES, startLoad } from '../../src/lib/bot/memory-checks.ts'
import { brainSkills } from '../../src/lib/bot/skills-dir.ts'
import { aboutYouRuleText, LEARNING_RULE_TEXT, SAFETY_RULE_TEXT } from '../../src/lib/bot/managed-rules.ts'
import type { BotContext } from '../../src/lib/bot/config.ts'

/** How far a load may drift from the stored baseline before the suite fails. */
export const BASELINE_TOLERANCE = 0.05
export const BYTES_PER_TOKEN = 4

export interface Measured { name: string; bytes: number; tokens: number; parts: { rel: string; bytes: number }[] }

/** Copy a fixture brain into a scratch folder, add the framework's own rules and skills, and measure. */
export async function measureFixture(fixtureDir: string, name: string, repoRoot: string): Promise<Measured> {
  const root = mkdtempSync(join(tmpdir(), 'sya-start-load-'))
  try {
    const botDir = join(root, 'agents', name)
    cpSync(fixtureDir, botDir, { recursive: true })
    const home = join(root, 'home')
    mkdirSync(home, { recursive: true })
    // The managed rules, from the framework's own text. The owner-profile rule is the "no profile yet" one.
    mkdirSync(join(botDir, '.claude', 'rules'), { recursive: true })
    const ctx = { provider: undefined, restricted: false, raw: {}, seeyouraiHome: home } as unknown as BotContext
    writeFileSync(join(botDir, '.claude', 'rules', 'safety.md'), SAFETY_RULE_TEXT)
    writeFileSync(join(botDir, '.claude', 'rules', 'learning.md'), LEARNING_RULE_TEXT)
    const about = await aboutYouRuleText(ctx)
    if (about) writeFileSync(join(botDir, '.claude', 'rules', 'about-you.md'), about)
    // The framework's built-in skills: their descriptions load in every session.
    const builtIn = join(repoRoot, '.agents', 'skills')
    if (existsSync(builtIn)) {
      for (const skill of readdirSync(builtIn)) {
        if (!existsSync(join(botDir, '.agents', 'skills', skill))) cpSync(join(builtIn, skill), join(botDir, '.agents', 'skills', skill), { recursive: true })
      }
    }
    const opts = { home, botDir, builtIn: [], knows: () => false, userHome: home }
    const { parts } = await startLoad(opts, await brainSkills(botDir, home))
    const bytes = parts.reduce((n, p) => n + p.bytes, 0)
    return { name, bytes, tokens: Math.ceil(bytes / BYTES_PER_TOKEN), parts }
  } finally {
    rmSync(root, { recursive: true, force: true })
  }
}

export interface Verdict { pass: boolean; reasons: string[] }

/** Pass: under the framework's warning size, and within 5% of the stored baseline (no baseline = fail). */
export function judgeLoad(bytes: number, baseline: number | undefined): Verdict {
  const reasons: string[] = []
  if (bytes > LOAD_WARN_BYTES) reasons.push(`${bytes} bytes is over the ${LOAD_WARN_BYTES} byte warning size`)
  if (baseline === undefined) reasons.push('no baseline stored (run with --update-baseline)')
  else if (Math.abs(bytes - baseline) / baseline > BASELINE_TOLERANCE) reasons.push(`${bytes} bytes is more than ${BASELINE_TOLERANCE * 100}% from the baseline ${baseline}`)
  return { pass: reasons.length === 0, reasons }
}
