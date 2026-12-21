// Code outside src/harness asks the agent's program (src/harness/adapter.ts) instead of testing which program it is
// (docs/design/harness-interface.md). These are the places still allowed to name one, each with its reason; a new check
// anywhere else fails here, and so does a check that is gone from a listed file (the list stays exact).

import { expect, test } from 'bun:test'
import { readdirSync, readFileSync, statSync } from 'node:fs'
import { join, relative } from 'node:path'

const ROOT = join(import.meta.dir, '..')
const KIND = `'(?:claude-code|claude-agent-sdk|antigravity|grok|codex|pi)'`
/** A comparison with a program's kind, a `case` on one, the old helpers, or a list of two or more kinds. */
const CHECK = new RegExp([
  `[!=]==\\s*${KIND}`,
  `${KIND}\\s*[!=]==`,
  `\\bcase\\s+${KIND}`,
  `\\brunsClaudeCode\\(`,
  `\\bisClaude[A-Za-z]*\\(`,
  `${KIND}\\s*,\\s*${KIND}`,
].join('|'))

const ALLOWED: Record<string, { checks: number; why: string }> = {
  'src/lib/core/harness-kinds.ts': { checks: 1, why: 'HARNESS_KINDS, the list of kinds itself' },
  'src/brain/memory-checks.ts': { checks: 2, why: 'src/brain may import only lib/core (tests/layers.test.ts), so it cannot ask the program; its callers and tests pass a kind' },
  'src/cli/sdk-config.ts': { checks: 1, why: "the Agent SDK's own settings command says whether this agent is on it" },
  'src/commands/sdk-routes.ts': { checks: 2, why: "the Agent SDK's own settings route: whether the agent is on it, and its queue retry, which only it has" },
  'src/new-agent/make.ts': { checks: 1, why: 'the Host is made on Claude Code by rule (host/), whatever the programs can do' },
  'src/workers/worker-run-job.ts': { checks: 2, why: "a Grok job's own Grok home and sandbox profile (workers/grok-home.ts), made and removed by the worker" },
  'src/ai-setup/local.ts': { checks: 2, why: "the AI setup's reader per tool: Claude Code's sign-in and plan come from its auth and plan reader, and only its channels can be turned off by policy" },
  'src/ai-setup/types.ts': { checks: 1, why: "AI_TOOLS, the AI setup's own five tools (Ollama is one)" },
  'src/agent-settings/runs-on.ts': { checks: 3, why: "the Runs on list's choices (RUNS_ON, PICKS) with Ollama among them, and TOOL_OF, each choice's AI setup tool" },
  'src/instances/instance-routes.ts': { checks: 2, why: "a job's runner (claude-code or agent-sdk) is how a Claude job is paid for, a vocabulary of its own" },
  'src/plan/job-costs.ts': { checks: 1, why: "a job's runner, as above" },
  'src/workers/run-record.ts': { checks: 1, why: 'JOB_RUNNERS, the runners a job record may name' },
  'src/workers/job-store.ts': { checks: 1, why: 'JOB_HARNESSES, the names jobs use (claude, ollama and the job names of harness/adapter.ts jobName)' },
  'src/workers/model-tiers.ts': { checks: 1, why: "the tier routes' order of job names" },
  'src/workers/instance-tool.ts': { checks: 1, why: "INSTANCE_TOOL_NAMES, a copy's --tool names" },
}

function walk(dir: string): string[] {
  const out: string[] = []
  for (const name of readdirSync(join(ROOT, dir))) {
    const rel = join(dir, name)
    if (statSync(join(ROOT, rel)).isDirectory()) out.push(...walk(rel))
    else if (/\.(ts|tsx)$/.test(name)) out.push(rel)
  }
  return out
}

/** Every line outside src/harness that tests which program it is, by file. */
function checksOutsideHarness(): Record<string, string[]> {
  const found: Record<string, string[]> = {}
  for (const file of walk('src').filter(f => !f.startsWith(join('src', 'harness') + '/'))) {
    readFileSync(join(ROOT, file), 'utf8').split('\n').forEach((line, i) => {
      if (CHECK.test(line)) (found[relative(ROOT, join(ROOT, file))] ??= []).push(`${i + 1}: ${line.trim().slice(0, 120)}`)
    })
  }
  return found
}

test('the pattern finds the ways a program used to be named', () => {
  for (const line of ["if (kind === 'claude-code')", "x !== 'grok'", "'codex' === h", "case 'antigravity':", 'runsClaudeCode(ctx)', 'isClaudeAgent(raw)', "['grok', 'codex']"]) expect(CHECK.test(line), line).toBe(true)
  for (const line of ["harness: 'claude'", "if (runner === 'agent-sdk')", "page.modelIds === 'with-effort'", "provider === 'ollama'"]) expect(CHECK.test(line), line).toBe(false)
})

test('only the listed files outside src/harness name a program, each as often as listed', () => {
  const found = checksOutsideHarness()
  const counts = Object.fromEntries(Object.entries(found).map(([f, lines]) => [f, lines.length]))
  const allowed = Object.fromEntries(Object.entries(ALLOWED).map(([f, a]) => [f, a.checks]))
  // A file here and not allowed: ask the program (src/harness/adapter.ts), or add it to ALLOWED with the reason.
  expect(counts, JSON.stringify(found, null, 2)).toEqual(allowed)
})

test('fewer than 30 checks are left outside src/harness, each with a reason', () => {
  expect(Object.values(ALLOWED).reduce((n, a) => n + a.checks, 0)).toBeLessThan(30)
  for (const [file, a] of Object.entries(ALLOWED)) expect(a.why.length, file).toBeGreaterThan(20)
})
