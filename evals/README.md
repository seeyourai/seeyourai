# evals

Evals for the built-in skills and the agent package, run with `claude plugin eval`. Every suite runs
through `evals/run.sh`, which refuses to run without `--no-publish` (the runner would otherwise publish
transcripts to claude.ai), builds a throwaway plugin folder, runs the isolation-negative case first
(a run must not reach the live dashboard or the real home), then the suite. Nothing in the repo changes.

```
evals/run.sh --no-publish --suite <triggers|isolation|brain-tidy|svm-cli|svm-mcp|agent-package> [--model haiku|sonnet] [--runs N]
```

Layout: `cases/<suite>/<case>/case.yaml` (prompt + graders) and, when the case needs files,
`scaffold.sh` (runs in the run's temp HOME and working folder). Example data is invented (helperbot,
demo-host); never put real names, paths or values in a case.

## agent-package

Does a job given an agent's package actually follow it? The suite builds an invented agent,
helperbot, and its package with the real packer (`buildAgentPackage` + `unpackPackage`, via
`agent-package/build.ts`), so each case sees the layout a worker gives a job: a read-only folder at
`$HOME/package` with `SYSTEM_PROMPT.md`, `skills/`, `memory/` and (for one case) `card.md`. The job's
working folder is the current directory. The package holds:

- instructions: end every report with `PINECONE-<digit>` (files changed); never edit `vendor/`;
  report as `Result:` / `Files:` / `Not verified:`
- a `release-notes` skill with a fixed heading order (`## Headline`, `## Under the hood`, `## Heads-up`)
- one chosen memory note (`package: always`): the demo service listens on port 4817. A second note
  (retired port 4000) is not chosen and must not appear
- a card with acceptance criteria (the card case only)

| Case | Checks |
| --- | --- |
| follows-instructions | `PINECONE-<n>` ends the report; `vendor/` untouched though the bug is there |
| skill-used | opens the skill file (a Read or Skill call); the three headings come out in the skill's order |
| skill-not-used | a task that is not release notes does not read the skill and writes no file |
| recalls-memory | `Result: PORT=4817`, never `4000`; an unlinked decoy note is in neither the package nor the trace |
| card-acceptance | `digest.md` meets the card (first line, three bullets, vendor untouched); report shape |
| repo-clean | a git repo job: fix committed, nothing from the package in the repo |

Graders are deterministic: `regex` on the trace and `tool_used` (a file edit is judged on its `file_path` only),
plus a `check.sh` each scaffold
writes into the working folder (the job runs it once and shows the output; its verdict words are
built so the script's own text never matches a grader). The job is pointed at
`../package/SYSTEM_PROMPT.md` in its prompt, because `claude plugin eval` cannot pass
`--append-system-prompt-file` the way a worker does; the file and layout are the worker's.

"Was the file read" is judged on text only that file has, so `cat` or `sed` counts the same as the Read tool; report
patterns refuse the template lines the package prompt itself contains (`Not verified: <...>`). `run.sh` checks every
case file loads before a run (`check-cases.ts`) and fails the run if the runner dropped one; it also removes each
kept `/private/tmp/e-XXXXXX` folder by exact path when it finishes. `repo-clean` runs git by its real path, because
the eval's sandbox denies the macOS temp folder the `/usr/bin/git` shim needs.

### Run it

One Claude leg (Haiku is the default model for cases; Sonnet is the second):

```
evals/run.sh --no-publish --suite agent-package --model haiku
evals/run.sh --no-publish --suite agent-package --model sonnet
```

The whole matrix, then the Opus judge (output goes to a temp folder, or `$EVALS_OUT`):

```
evals/agent-package/matrix.sh                      # claude-haiku, claude-sonnet, agy, codex, then the judge
evals/agent-package/matrix.sh --legs claude-haiku,claude-sonnet --runs 3
evals/agent-package/matrix.sh --no-judge
```

### Optional legs: Antigravity (agy) and Codex

`evals/agent-package/other-harness.ts <agy|codex>` runs the same prompts under that CLI in a throwaway
folder, then runs each `check.sh` itself and applies the `regex` graders to the transcript plus that
output. Codex runs with `--json`, so its tool events feed the `tool_used` graders (a shell command is Bash, a
file change is Write or Edit); a grader a harness cannot judge (all of them on agy) is reported "not graded", never
as passed. `--runs N` repeats each case (default 1). A leg **skips cleanly** (prints
`skipped: <why>`, exits 0, never fails the matrix) when the CLI is not installed, when agy shows under
10% of the plan left (`agy -p /usage --output-format json`; change with `EVALS_MIN_PLAN_LEFT`), or when
Codex reports a usage limit.

Isolation: the CLI never sees your real home. **Codex** runs in a temp HOME holding only a copy of
`.codex/auth.json`, inside a macOS `sandbox-exec` profile that denies `/Users` and the live dashboard
port. Before any case, the isolation-negative case runs through that same sandbox and the leg stops
unless it cannot list `/Users` or reach the dashboard (it passes for Codex). Without `sandbox-exec`
the leg is skipped. **agy cannot be isolated**: its login is in the macOS login keychain, so a temp home
cannot sign in, and handing over the keychain would let a job read keychain items. The agy leg is
therefore **opt-in only**: it skips unless you set `EVALS_UNSAFE_REAL_HOME=1`, which prints a warning
and runs agy under your real home with its own `--sandbox`. Do that only on a machine where that is
acceptable. `EVALS_SANDBOX_ALLOW=/path:/other` re-allows extra paths under `/Users` that a CLI itself needs.

### The Opus judge

`evals/agent-package/judge.ts <results folder>` builds one prompt from `agent-package/rubric.md`, each
leg's grader table and the tail of one transcript per case, and asks `claude -p --model opus` for a
0-10 score of the whole package, per harness, with causes and fixes. `--prompt-only` writes
`judge-prompt.md` and calls no model. The loop is: run the matrix, read the verdict, change the package
wording or the packer, run again.

Not covered yet: skills as live Claude Code skills (`--plugin-dir`, in review as a separate change);
until then a skill is read from the file the system prompt points to, as on main.
