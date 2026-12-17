# Agent package and workers: latest score

**Scored on:** main at `b49e313c` (after v2026.12.129), 2026-12-17, by an Opus judge, working from code, docs, tests and a live job.
**Previous:** 7.9/10 on v2026.12.84 (reliability 7.5, clarity 8.5, safety 9, ergonomics 8, docs 8.5, package 7).
**The bar:** 9/10.

## Overall: 8.1 / 10 (up from 7.9)

| Dimension | Score | Was | Evidence (one line) |
| --- | --- | --- | --- |
| Reliability | 8 | 7.5 | All four gaps from last time are closed: a big brain is no longer refused (#834; a live job got a 1 MB package with about 160 notes), the worker self-check runs a real sandboxed command and a paused worker still takes updates (#738, #716), the job keeps its manifest (7/7 tests), and links to skills are followed safely. 208/208 package, eval and self-check tests pass. It stays at 8 because no model leg has run since v2026.12.84, so actual behaviour is unmeasured. |
| Clarity | 8.5 | 8.5 | The job header (short-lived copy, read-only snapshot, `ask`/`propose`/`done`, "a plain-text question ends the job") is clear, and `WORKER.md` standing rules arrive. Two things work against it: the packaged `memory/MEMORY.md` is a flat alphabetical list of every note, and imports that were left out show as "(an import was left out …)" while the prose still points at paths the job cannot open. |
| Safety | 9 | 9 | Unchanged and strong: a read-only package outside the job folder, skill front matter rebuilt from an allowlist, inline shell lines made inert, hooks off, `Skill(agent-skills:*)` only, a secret scan that refuses the job, `mcp.json` listing names only. It is not a 10 because Codex, Grok and Antigravity jobs get none of the agent's standing rules, the no-leak rule included (gap 3). |
| Ergonomics | 8.5 | 8 | `job package --check`, `agent brain-check` ("would carry N of M reachable notes") and the `WARNING:` for a package that carries little or nothing all make a thin package visible. The package now brings recent messages, `state.md` and named cards. |
| Docs | 8 | 8.5 | `docs/WORKERS-AGENT-PACKAGE.md` is complete but dense, and it has drifted from the code: it says the package's memory list puts "the most relevant to the job first", but `agent-package.ts` sorts the written index by name. `evals/README.md` still calls live skills (`--plugin-dir`) "in review", though production has had them for days. |
| Package | 7.5 | 7 | On Claude Code the package works: this job got its instructions as system prompt, 11 skills live as `agent-skills:<name>`, about 160 notes, 4 message threads and the card, and used them. The eval does not test that path (it loads the package through a prompt pointer, with skills as text and a single note), and a Codex, Grok or Antigravity job gets the prompt alone (`worker-agent.ts`: "Skills, notes and instructions are not sent to <harness> jobs"). |

Overall is a judgement, not a mean. Claude Code jobs are near the bar. The two things holding the score at 8 are that the package does not reach other harnesses at all, and that no model run has measured how jobs behave since v2026.12.84.

## What was run, and what could not be

Run inside the job (sandbox, no network, no `claude` or `codex` CLI):

- `bun test` on every job, package, worker and eval test file (58 files, 1019 tests): 893 pass, 126 fail. **Every failure is the sandbox:** `EADDRINUSE`/"Failed to start server" (63, tests that bind a local port), `posix_spawn 'ps'` EPERM, nested `sandbox-exec` refused, and sweeps that cannot signal processes. They are spread over 7 files: `workers` 43, `worker-e2e` 34, `job-setup-phase` 25, `job-bundle` 15, `job-sweep` 6, `local-jobs` 2, `job-runner` 1.
- Package and eval tests, file by file, all green: `agent-package` 96, `talk-sdk-package` 36, `worker-auto-update` 19, `worker-self-check` 18, `package-messages` 17, `package-plain` 8, `job-package-manifest` 7, `evals-ledger` 7, `package-checks` 6, `package-related-cards` 6, `package-view` 6, `evals-recall` 6, `evals-session-start` 6, `evals-dreaming` 3 (241 pass, 0 fail).
- `bun evals/check-cases.ts evals/cases/agent-package`: 6 case files load.
- `bun evals/agent-package/build.ts <tmp> card`: the real packer builds helperbot's package (7 files, the expected header, skill listed as text, one note, the card).
- The live sample: this job is itself a Claude Code job with a real agent package. Its layout, header, live skills and memory index were inspected (findings above, with no private content copied).

Not run (no CLI and no network here; the agy leg also needs an opt-in real home):

- the model legs `claude-haiku`, `claude-sonnet`, `agy` and `codex`, and the Opus judge. Their scores are **not run**, neither pass nor fail.
- `judge.ts --prompt-only` stops with "no transcripts found" when there are no results, so it was not useful without a run.

### Run the model legs (on a computer that has the CLIs and network)

```
evals/run.sh --no-publish --suite agent-package --model haiku  --runs 3 --record
evals/run.sh --no-publish --suite agent-package --model sonnet --runs 3 --record
evals/agent-package/matrix.sh --legs claude-haiku,claude-sonnet,codex --runs 3          # then the Opus judge
EVALS_UNSAFE_REAL_HOME=1 evals/agent-package/matrix.sh --legs agy --runs 3              # agy only where a real home is acceptable
```

Any leg whose CLI is missing or whose plan is nearly used up prints `skipped:` and the matrix carries on. Record both Claude legs so `--compare last` has a baseline.

## Top 5 gaps, ranked by score gain per effort

1. **Write the packaged memory index in priority order, not by name.** (+0.2, a few lines.) In `buildAgentPackage`, `notes` is sorted with `localeCompare` before `indexText`, so the job sees 160 notes A to Z and none of the relevance work reaches it. *Done:* `memory/MEMORY.md` in the package lists `package: always` and card-linked notes first, then the queue order by relevance. A test packs three notes whose names sort against their relevance and asserts the order. The docs sentence then becomes true.

2. **No dangling pointers into what was left out.** (+0.2, small.) When the agent's instructions name a path the package does not carry (a shared-tier note such as `../shared/memory/<slug>.md`, or an `@import` that was made inert), the job is told to read a file it cannot open. *Done:* the packer finds those paths in the merged instructions. Shared notes named that way go in as `shared:<slug>` (same limits and exclusions); anything else is rewritten to "(not in this package: ask for it)". `job package --check` lists them, and a test covers both cases.

3. **Give Codex, Grok and Antigravity jobs the agent's instructions and standing rules.** (+0.5, medium; the largest single gain.) Today these jobs get the prompt alone, so an agent's rules (the public-repo no-leak rule among them) are lost whenever the work-horse tier routes to them. *Done:* for those harnesses the worker unpacks the same read-only package and puts `SYSTEM_PROMPT.md` (instructions, `WORKER.md`, the paths of skills and notes as text) at the head of the prompt, or as `AGENTS.md` for Codex, with the same read-only and secret rules. The job log says "package given as text". The agy and codex eval legs then test what production does.

4. **Make the eval load the package the way a worker does.** (+0.3, medium.) The suite loads the package through a prompt pointer, with skills as text, so the live-skill path production uses (`--append-system-prompt-file` plus `--plugin-dir`, `Skill(agent-skills:*)`) is never measured. *Done:* a `claude -p` runner (modelled on `evals/session-start/run.ts`) runs the six cases with the worker's flags. `skill-used` passes only on a `Skill` call to `agent-skills:release-notes`, and `skill-not-used` fails on one. README drops "in review".

5. **A big-brain recall case.** (+0.2, small, after gap 1.) Every case packs one note, but real packages carry about 150. *Done:* a `recalls-memory-big` case packs about 150 invented helperbot notes through two topic indexes, with the answer in one note whose description matches the task and a decoy that sorts first by name. It passes 3/3 on Haiku, and fails on main today if gap 1 is real.

Gaps 1, 2 and 5 are small and land together. Gap 3 is where most of the gain is. The bar should be in reach after gaps 1 to 4 and one recorded matrix run with the Claude legs at or above 90%.
