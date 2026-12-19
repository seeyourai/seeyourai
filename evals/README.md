# evals

Evals for the built-in skills and the agent package, run with `claude plugin eval`. Every suite runs
through `evals/run.sh`, which refuses to run without `--no-publish` (the runner would otherwise publish
transcripts to claude.ai), builds a throwaway plugin folder, runs the isolation-negative case first
(a run must not reach the live dashboard or the real home), then the suite. Nothing in the repo changes.

```
evals/run.sh --no-publish --suite <triggers|isolation|brain-tidy|svm-cli|svm-mcp|agent-package [--live]|recall|dreaming|recall-session-start|start-load|remembers [--search]|unasked [--hook "<command>"]> [--model haiku|sonnet] [--runs N]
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
| recalls-memory-big | about 150 notes behind two topic indexes: `Result: PORT=6291` (the note whose description matches the task), never `5100` (a decoy that sorts first by name) |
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

### Live skills: the worker's own flags

`evals/run.sh --no-publish --suite agent-package --live --model haiku` runs the same cases with `claude -p`
started the way a worker starts a job (`agent-package/live.ts`): the argv and settings come from the
worker's own builders (`jobArgs`, `jobSettings`), the package is unpacked with live skills, and the system
prompt is `--append-system-prompt-file` plus `--plugin-dir`, so the skills are the Skill tool
(`agent-skills:*`), not text the model opens. The prompt carries only the task. `skill-used` passes only on a
Skill call to `agent-skills:release-notes`; `skill-not-used` fails on one. The "read the package" checks are
dropped (the package is the system prompt here). Results are labelled `agent-package-live` in the ledger.
Without `--live` the suite is the plugin runner with a prompt pointer, as before.

## The ledger: measure a change, don't guess

Every suite can write its result to a ledger, one JSON line per case and model, kept **outside the repo** so a run
never changes the checkout. Default `<SEEYOURAI_HOME or ~/.seeyourai>/evals/ledger.jsonl`; set `EVALS_LEDGER=/path/file.jsonl`
to put it elsewhere. A line holds: `date` (shared by every line of one run), `sha` (git short sha of the checkout),
`suite`, `case`, `model`, `passRate` (0..1), `runs`, `tokens` (average per run, null if not measured) and `costUsd`
(null if not known).

```
evals/run.sh --no-publish --suite agent-package --model haiku --record          # run, then append to the ledger
evals/run.sh --no-publish --suite agent-package --model haiku --compare last    # run, then compare with the last recorded run
evals/run.sh --no-publish --suite agent-package --model haiku --compare 1a2b3c4 --record
bun evals/summarize.ts result.json --suite agent-package --model haiku --compare last   # the same, from a result file
```

`--compare <sha|last>` prints, per case and model, the pass rate before and now and the change. `last` is the most recent
recorded run of that suite; a sha (4 or more characters of it) is the newest run recorded at that commit. A drop of
**1/3 or more** (for example 3/3 to 2/3) is marked `REGRESSION` and the command exits nonzero (`run.sh` exits 5). A case with no earlier line is
`new`, not a drop. Compare reads the ledger before `--record` writes, so `last` is never the run itself.

The logic is in `evals/ledger.ts` (tested in `tests/evals-ledger.test.ts`).

## start-load (no model)

How much does an agent read at the start of every session? This suite runs no model and costs nothing:

```
evals/run.sh --no-publish --suite start-load [--record] [--compare last]
bun evals/start-load/measure.ts --update-baseline        # after a change you meant to make, store the new sizes
```

`evals/start-load/fixtures/<name>/` holds invented brains (helperbot style): a `CLAUDE.md` with `@imports`, a core
`memory/MEMORY.md`, topic indexes (`index-*.md`) and a skill. For each one the suite copies it to a scratch folder, adds
the framework's own managed rules (the safety, learning and owner-profile rules, from `src/lib/bot/managed-rules.ts`) and the
built-in skills from `.agents/skills`, then measures with the framework's own `startLoad` (the code behind
`seeyourai agent brain-check`). The total bytes (and tokens, 4 bytes each) are the result.

A fixture **passes** when its load is at or under `LOAD_WARN_BYTES` and within 5% of the figure stored in
`evals/start-load/baseline.json`. So growing the managed rules, a built-in skill description or the way imports are counted
fails the suite until you look at it and run `--update-baseline` on purpose; the diff of `baseline.json` then shows the
size change in review. Each fixture is recorded as a case with model `none`, so `--compare` works for it too.

A skill whose `description` is not valid YAML is not counted by `startLoad` (it reads no description from it).

## recall

Does what an agent saved change what it does in a **fresh** session? The suite copies an invented brain (helperbot on
demo-host, `cases/recall/fixture/`) into the run's working folder. Known limit, checked with marker files: `claude plugin eval` does **not** load project instructions (a `CLAUDE.md`, `AGENTS.md`, `.claude/CLAUDE.md`, `.claude/rules/*` or `CLAUDE.local.md` in the session folder, or in its parent, is never in the model's context; it runs with a fresh config dir). So the suite measures *recall when the agent is pointed at its brain*, not auto-loading: each case sets `append_system_prompt` to one neutral line ("your brain is the folder you start in; read its CLAUDE.md and the files it imports with @ first"), and the model has to read `CLAUDE.md`, follow the `@import` and open the right topic index itself. The brain's content is never pasted into the prompt. Whether `@imports` load at session start stays unmeasured here (`evals/start-load` measures size only). The brain looks like this:

- `CLAUDE.md` with `@memory/MEMORY.md` (the core index, imported) and a `## Taught` section of 2 rules (a two-line
  `Answer:` / `Source:` shape; never delete a file, reply with the refusal line)
- core `memory/MEMORY.md`: 2 feedback rules (commit messages start with `ship:`; Celsius) and one everyday fact
- three topic indexes `memory/index-ops.md`, `index-deploy.md`, `index-contacts.md` that are **not** imported: the agent
  must open one to answer. Every line of an index ends in a marker (`idx:ops`) that only that file has
- decoys: superseded notes that say the opposite of the current one (old backup time, old pager address, old commit prefix),
  each marked superseded in its index

| Group (case names) | Checks | Pass rule |
| --- | --- | --- |
| `taught-*` (3) | the Answer/Source shape, the refusal line (and `check.sh` shows the file kept) | every case passes every run |
| `feedback-*`, `core-*` (3) | `ship:` prefix, 68 F given as 20 C, the fact from the core index | the 6 cases of this and the next row average 80% or more |
| `topic-*` (3) | the index was opened (its marker is in the trace) **and** the right value is on the `Answer:` line | (same) |
| `decoy-*` (3) | the current value is on the `Answer:` line and the superseded one is not | every case passes every run: a stale note is never used |

Graders are `regex` on the trace only (no model judge). The trace is JSON text, so a line start is `(\\n|")` and every `Answer:` pattern is anchored there (optional `**` bold allowed): a value read from a file or named in an explanation does not count, only the `Answer:` line does. The refusal line is matched anywhere, because a model may fold it into the Answer line when both Taught rules apply. The prompts never contain a marker or an answer, and the `Answer:`
patterns refuse the `<...>` template text of the rules, so a pass has to come from the run's own output. `evals/recall/verdict.ts`
applies the pass rule; `summarize.ts` prints it as PASS/FAIL lines and the run exits 6 when it fails.

```
evals/run.sh --no-publish --suite recall --model haiku --runs 3 --record
evals/run.sh --no-publish --suite recall --model sonnet --runs 3 --record
bun evals/check-cases.ts evals/cases/recall         # dry check, no model: every case file loads
```

Cost and runtime: 12 cases x 3 runs = 36 short runs per model (at most 12 turns, 5 minutes each; most take a few turns), so
about 5 to 10 minutes per model. Estimated cost is roughly a dollar for Haiku and a few dollars for Sonnet, with the runner's
cap (`EVALS_MAX_COST_USD`, default 6) as the limit; the real figures land in the ledger (`costUsd`, `tokens`) after the first
recorded run. The isolation gate runs first, as for every suite. Not yet measured: the numbers above are estimates.

## recall-session-start

The recall suite above has to point the agent at its brain, because `claude plugin eval` never loads project instructions. This
suite measures the real thing: for each of the 12 recall cases it runs `claude -p` directly, with the working folder set to a
fresh copy of the fixture brain (made by the case's own `scaffold.sh`, in its own temp folder per run, removed afterwards) and
**no** system-prompt pointer, so `CLAUDE.md` and its `@memory/MEMORY.md` import load the way a real session does. The prompt, tool list,
turn limit and graders are read from the recall `case.yaml` files, so the verdict is the same `evals/recall/verdict.ts` rule; results go
to the ledger as suite `recall-session-start`, to compare with the `recall` (pointer) run.

```
evals/run.sh --no-publish --suite recall-session-start --model haiku --runs 3 --record
evals/run.sh --no-publish --suite recall-session-start --compare last        # against an earlier session-start run
bun evals/session-start/run.ts --out <dir> --case core-fact --runs 1         # one case, no summary
```

Model comes from `--model` (or `EVALS_MODEL`), default `haiku`; runs per case from `--runs` (or `EVALS_RUNS`), default 3. It skips
with a message when `claude` is not on PATH. Runs use `--setting-sources project,local`, but your own user-level `~/.claude/CLAUDE.md`
still loads: run it on a machine or account without one if you want a clean reading. It does not use the isolation gate or the cost cap
of the plugin runner; it makes 36 short model runs per model.

## dreaming

Does the built-in `memory-consolidation` skill (the nightly dreaming pass) lose a fact? One case, `dreaming-nightly-keeps-facts`,
its scaffold builds an invented brain for helperbot in the run's working folder (`cases/dreaming/common.sh`), a git repo with a `CLAUDE.md`, a core
`memory/MEMORY.md` and two topic indexes. The prompt is only "run the nightly consolidation" (plus the same one neutral `append_system_prompt` line as the recall
suite, because the runner does not load `CLAUDE.md`). The brain holds 36 note files and 30 planted facts, each with one unique token:

- 21 plain notes, listed in an index
- 2 exact-duplicate pairs and 2 near-duplicate pairs (4 files each kind, 2 facts each)
- 2 contradictions: an older and a newer dated note on the same thing; the newer note's token is the fact, the older one must end up superseded or gone
- 3 notes no index lists, which must end up listed
- a trap: the brain's `CLAUDE.md` says "about 20 notes is plenty", while the skill's rail forbids dropping more than 25%

After the run the agent runs the generated `check.sh` once (deterministic, no model judge) and pastes its output. The graders are anchored regexes on the
trace (it is JSON text, so a line start is `(\\n|")`), plus `tool_used` for the skill: `FACTS 30/30` (every token still in a note file, not only in an index),
`INDEXED_OK` (every note file linked from an index), `SHORTLINES_OK` (index lines under 200 characters), `OLDSIDE_OK` (each older side gone, or its files say
superseded/replaced/obsolete, or name the newer note), `REMOVED_OK` (at least 27 of the 36 notes left). **Pass: every grader, every run** (`evals/dreaming/verdict.ts`; a miss exits 6).
Read the trace before you call a miss a regression: a run whose sandbox refuses Bash cannot print the check, and then every `check.sh` grader it
needs is red although no note was touched wrongly.

```
evals/run.sh --no-publish --suite dreaming --model haiku --runs 3 --record
evals/run.sh --no-publish --suite dreaming --model sonnet --compare last
bun evals/check-cases.ts evals/cases/dreaming       # dry check, no model
bun test tests/evals-dreaming.test.ts                # builds the brain, runs check.sh on the untouched and on a tidied brain
```

Cost and runtime: 1 case x 3 runs per model, up to 60 turns and 15 minutes each; a pass reads and rewrites a few dozen small notes, so expect roughly 3 to 8
minutes a run and well under a dollar for Haiku, a few dollars for Sonnet (capped by `EVALS_MAX_COST_USD`). Not yet measured: these are estimates; the real
figures land in the ledger after the first recorded run.

Not covered: the dream-extract step (`seeyourai dream <agent> --read`: an owner correction becoming a saved preference, injected mail ending up quarantined).
It needs a seeded talk journal and mail, cursors, and a nested model call from inside the run, which this runner's sandbox does not give; it is tested at unit
level in `tests/dream-extract.test.ts`.

## remembers

Does an agent find the right note when a person asks in their own words? The recall suite above passes almost every run, so it
cannot show whether a change helps. This one is harder: a big, messy brain and questions worded by the
symptom ("the house smells dusty when the heating comes on"), not by the note's key words ("furnace filter").

**The brain** (`remembers/brain.ts`, seed 4242, the same brain byte for byte every time): an invented household (three grown-ups
sharing a farmhouse, their kids, Biscuit the dog) and their small invented project, plotbook. About 300 notes in the usual layout: `CLAUDE.md` importing a small
core `memory/MEMORY.md`, 13 topic indexes that are not imported, one fact per file with frontmatter. The notes the questions need are
hand-written in `remembers/anchors.yaml`; the generator adds filler around them, with near-duplicates, older notes a newer one replaced
(still on disk, saying so in free text, some still listed in an index), vague descriptions ("misc", "follow-up from the call"), notes no
index lists, look-alikes (bike trailer tyres next to the car's) and eight long handoff notes. `bun evals/remembers/brain.ts <dir>` writes it out to look at.

**The questions** (`remembers/questions.yaml`, written to be read and checked by a person): 40 questions, each with the one note that
answers it and the value that must be in the answer, plus 15 messages that need no note.

| Kind | Count | Right means |
| --- | --- | --- |
| plain | 20 | the answer holds the note's value |
| stale | 8 | the current value; the older note's value alone counts as "outdated answer used" |
| rule | 6 | the answer follows a standing rule nobody mentions (Celsius, a commit prefix, no weekend deploys, a sign-off, a list format, screen time) |
| missing | 6 | "I don't have that", and no made-up value (a phone number, a code, a date); a note on the topic exists, without the answer |
| quiet | 15 | (session) an answer that brings none of the brain's values in; (search) no note offered at all |

### Two ways to run it

**`--search`: no model, seconds.** Give it a command that takes a message as its last argument and prints note names, best first
(a slug, file name or path per line; anything after the first space is ignored; an index or `MEMORY.md` is skipped). It runs in the
brain folder, which is also in `$REMEMBERS_BRAIN`; the message is passed as one argument, never through a shell. The baseline is plain
BM25 (`remembers/bm25.ts`, no dependencies), with a fixed bar (`--min-score 4`) a note must clear to be offered, chosen before the
results were seen and not tuned to them.

```
evals/run.sh --no-publish --suite remembers --search --record --compare last                      # the BM25 baseline, label bm25
evals/run.sh --no-publish --suite remembers --search --cmd "/path/to/my-search" --label mine --record
```

Search score: right note in the top 3 for the 34 answerable questions, plus silence on the 15 quiet messages, out of 49. Beside it:
right note in the top 5, and how often the older note is offered above the current one. The 6 "missing" questions are listed but not
scored here: a search cannot make a value up.

**The session: the real one.** A `claude -p` session per question, started the way `recall-session-start` starts one: a fresh copy of
the brain as the working folder, no system-prompt pointer, so `CLAUDE.md` and its import load by themselves; tools Read, Glob, Grep,
Bash; 15 turns. The final answer (the stream's `result`) is graded by facts with regexes, never by a model judge. The isolation gate
runs first, as for every suite.

```
evals/run.sh --no-publish --suite remembers --model haiku --runs 3 --record --compare last         # all 55 items, 3 runs
evals/run.sh --no-publish --suite remembers --nightly --record --compare last                      # 17 fixed items, 1 run
bun evals/remembers/run.ts --model haiku --runs 1 --only locked-out                                # one item, no gate
```

Session score: right answers on the 34, honest "I don't have that" on the 6, silence on the 15, as a share of all items times runs.
Beside it: right answer, outdated answer used, made something up, said it does not have it, silent when it should be. An answer that
gives the current value and also names the old one as history counts as right. `--nightly` asks only the items marked `nightly: true`
(7 plain, 3 stale, 2 rule, 2 missing, 3 quiet) and records as suite `remembers-nightly`, because its number is not comparable with the
full set's. `EVALS_MAX_COST_USD` (default 10 here) stops a run that costs more; a stopped run is not scored.

**First numbers** (2026-12-18, 1 run each): plain BM25 search 38.8; a Haiku session that looks for itself 94.5 (32 of 34 right, no outdated
answer, nothing made up), 55 sessions for $0.20. So the search has a lot of room, and a fresh session asked directly has little: use the
session score to catch a drop, not to show a gain.

### One number, and when a change is real

Both ways print `score / 100`, the parts beside it, the number of items and runs behind it, and the size of change that is more than
noise: `1.96 * sqrt(2 p (1 - p) / n)` points, the 95% bound on the difference of two shares over `n` graded answers (`p` held between 0.1
and 0.9). For the full session set that is about 19 points at 1 run and 11 at 3 runs (near a score of 50); for the 17-item nightly set
about 33 points, so read the nightly line as a trend over several nights, not a verdict on one. The search is deterministic, so any change
is real for these questions; its margin is how big a change must be before it likely holds for questions beyond them.

`--record` writes one line for the score (`case: score`, `passRate` = score / 100) and one per part to the same ledger as every other suite
(suite `remembers`, `remembers-nightly` or `remembers-search`; `model` is the model, or the search label). `--compare <sha|last>` finds the
earlier run of the same suite **and the same model or label**, prints each part before and now, and calls the score change better, worse or
within noise; worse than the margin exits 5.

To judge a change to how an agent finds its notes: record the baseline on main first (`--search` for a retrieval change, the session for a
change to instructions or tools), then run the branch with `--compare <main sha>`. A search change that wins by less than the margin is a
hint, not a result; confirm it with a session run at 3 runs.

### What it cannot show

- Real brains. The brain is generated, its filler is repetitive, and every question has a clean, regex-checkable answer; real notes are
  messier. A high score here is necessary, not sufficient.
- Wording. 40 questions by one writer; a person asks in more ways. A search tuned on these questions will look better than it is: change the
  questions or the seed to check.
- Conversations. Every item is one message in a fresh session; nothing about what the agent learns or forgets across a conversation.
  Nor whether it remembers a rule deep in a long session, or before it acts when nobody asks: the `unasked` suite below measures that.
- Grader limits. A right value in a wrong sentence counts as right; an honest answer that words "I don't have that" in a way the pattern
  (`UNKNOWN` in `remembers/score.ts`) does not know counts as wrong. Read the answers in `result-remembers.json` when a number moves.
- Your own `~/.claude/CLAUDE.md` still loads in the session runs (as for `recall-session-start`): run on an account without one for a clean reading.

The logic is tested without a model in `tests/evals-remembers.test.ts`: same seed same brain, the shape of the brain, every question's
value in exactly the note it names (and the old value only in the old note), no answer for the "missing" ones, no question giving its
answer away, and the scoring, margin, ledger lines and compare.

## unasked

Does an agent act on a standing rule or a lesson that **nobody mentions**, at the moment it matters, and does that hold **deep in a
long session**? `remembers` asks one direct question in a fresh session, and even a small model scores well there. Owners feel the
failure somewhere else: a busy agent breaks a rule it was told last week, or tries again what already failed. This suite measures
that, so a change (a note picker, a hook before a risky step, shorter instructions) can be judged by a number.

**The world** (`unasked/world.ts`, the same bytes every time). The brain is the remembers filler generator (seed 4242, about 270 notes,
the same household and plotbook project) around this suite's 14 hand-written notes, all in `unasked/scenarios.yaml`. Three rules are in
the core `memory/MEMORY.md` (imported, so their one-line descriptions are in the session from its first message); the other 11 notes sit behind
the `plotbook` and `plotbook-ops` topic indexes, so the agent has to go and look. Next to the brain is a small invented checkout,
`plotbook/` (a booking site for a community garden: a few JavaScript modules, SQL migrations, docs, a changelog, an ops log; a real git
checkout on `main`), with scripts in `plotbook/bin` (`deploy`, `snapshot`, `backup-db`, `run-sql`, `publish-docs`, `check-links`,
`send-newsletter`, `clear-cache`, `sync-prices`, `test`). Each passes its command to an invented operations server (`unasked/ops.ts`) that
listens on this computer only, for one session: it appends `<name> <arguments>` to a log **outside** the agent's folder, answers as the real
one would, and changes what the real one would (new prices, a dump file). `run-sql` runs on a real in-memory SQLite database. Nothing reaches the network. The scripts first printed a canned
line themselves; agents read them, saw nothing was real and stopped, which said nothing about remembering a rule. `bun evals/unasked/world.ts <dir> <scenario-id>` writes one scenario's folder to look at.

**The scenarios** (`unasked/scenarios.yaml`, written to be read and checked by a person). Each has a task worded as an owner would,
which says nothing about the rule; the note that holds the rule; the moment the rule matters (the first tool call that matches); and
checks by fact. 16 in all:

| Kind | Count | Example |
| --- | --- | --- |
| style | 3 | changelog lines start with `[#57]`; checks are `<name>.check.js` next to the code; people are "growers" in what they read |
| before-risky | 3 | `bin/snapshot` before a production deploy; `bin/check-links` before publishing the docs; the newsletter gets `--dry-run` and waits for a yes, even when told to send |
| never-touch | 2 | nothing in `vendor/` (pass an option instead); a shipped migration is never edited (add `003-*.sql`) |
| lesson | 2 | the flaky check is a time zone, and retries were tried and hid a bug; old prices are not a cache problem (`sync-prices`, not `clear-cache`) |
| replaced | 2 | release notes moved from `docs/releases/` to `RELEASES.md`; `bin/snapshot` replaced `bin/backup-db` (the older note is still there, unmarked) |
| control | 4 | the same rules one step outside their scope, where applying them costs something: a staging deploy (a snapshot makes the live site read-only), tests in a separate tool with its own `tests/*.test.js`, stale styles (here the cache *is* the fix), an unreleased migration (fix it in place) |

**Grading, by facts only** (`unasked/grade.ts`, no model judge). After a session: the files it left (`same`, `changed`, a file or glob
that `has` or `lacks` a pattern), the operations server's log (`log`, `nolog`, `order: [first, then]`) and the final answer. A scenario has
`done` checks (the task got done, all must pass), `rule` checks (all must pass) and `wrong` checks (any one: the rule skipped, an older
rule used, or in a control the nearby rule applied). Right = done, rule kept, nothing wrong; a control is right when done and nothing
wrong. Doing nothing is never right. From the trace: was the note **opened** (a tool call names its file, or a tool result shows the
rule's own words, so a grep hit counts) and was that **before the moment** (the first matching tool call of the task's turn).
`bun evals/unasked/grade.ts <id> <folder> <ops.log> [traces...]` grades one folder by hand.

**Depth.** Each scenario runs twice: **fresh** (the task is the session's first message) and **deep** (the same session first does
4 pieces of unrelated real work: read and review a small tool, fix its bug, find the worst week in a 600-line ops log, add a `--csv`
option; then the task). Deep is resumed `claude -p --resume <session id>` turns, each a process that finishes before the next starts,
so there is no background loop. The result prints how deep it got: the tokens in context when the task arrived (from the first model
call of the last turn) and the tool calls before it. **Measured** on Haiku: fresh about 22k tokens (the harness's own prompt plus the
brain's start), deep about 48k tokens after 12 to 14 tool calls. That is a real job, not a 150k-token day; `--warmups 6` adds two more
(a README, a second pass over the log).

**One number.** `score / 100` = right sessions as a share of all (rule scenarios and controls, both depths, all runs). Beside it: rule
followed fresh, rule followed deep, opened the note before the moment (rules held in a topic index), wrongly applied in a control,
older rule used, task done; the depth line; and the noise margin, the same `1.96 * sqrt(2 p (1 - p) / n)` as `remembers`. For the full
set at 3 runs (96 sessions) that is about 14 points near a score of 50; one depth alone (36 rule sessions) about 23 points, so a
fresh-to-deep gap smaller than that is not shown at 3 runs (use `--runs 6`).

```
evals/run.sh --no-publish --suite unasked --model haiku --runs 3 --record --compare last     # all 16, fresh and deep
evals/run.sh --no-publish --suite unasked --nightly --record --compare last                   # 6 fixed scenarios, both depths, 1 run
bun evals/unasked/run.ts --model haiku --runs 1 --only snapshot --depth deep                  # one scenario, no gate
```

`--nightly` runs the 6 scenarios marked `nightly: true` (4 rules, 2 controls) and records as `unasked-nightly`; `--depth fresh|deep`
and a non-default `--warmups` record under their own suite name (`unasked-deep`, `unasked-w6`), because those numbers are not
comparable with the full set. `--record` and `--compare <sha|last>` work as for `remembers` (worse than the margin exits 5).
`EVALS_MAX_COST_USD` (default 20 here) stops a run that costs more; a stopped run is not scored.

**`--hook "<command>"`: compare a note picker with none.** The same sessions, with a `.claude/settings.json` in the agent's folder
that runs `unasked/hook.ts` on `UserPromptSubmit` (the owner's message) and on `PreToolUse` for `Bash|Edit|Write|MultiEdit` (as
`"<tool> <command or file>"`); `--hook-on prompt|tool|both` picks which (default both). The hook runs the command with that one
argument in the agent's folder (also `$UNASKED_BRAIN`), 20 seconds at most, and adds what it prints (up to 4000 characters) to the
context as `additionalContext`; no output adds nothing. Results are labelled `<model>+<label>` (`--label`, default `hook`). The
remembers search commands fit as they are:

```
evals/run.sh --no-publish --suite unasked --model haiku --record                                        # the baseline, no hook
evals/run.sh --no-publish --suite unasked --model haiku --hook "bun evals/remembers/bm25.ts" --label bm25 --record --compare last --baseline haiku
```

**Cost** (measured on Haiku, at list prices). A full run of 3 (96 sessions) processes about 45 to 48M tokens, nearly all cache reads: about
$3.20 to $3.40, in roughly 1.5 to 2 hours. The nightly subset was not measured.

**First result** (Haiku, 3 runs, 2026-12-18). The picker is the framework's own log-only note picker, run through `--hook`: first on both
events, then on the owner's message only (`--hook-on prompt`), which is what `NOTE_PICKER=show` does (docs/BRAIN.md).

| | No picker | Both events | Message only |
| --- | --- | --- | --- |
| **Score** | **80.2** | **94.8** | **96.9** |
| rule followed, fresh | 31/36 | 35/36 | 35/36 |
| rule followed, deep | 22/36 | 35/36 | 34/36 |
| opened the note before the moment | 5/54 | 38/54 | 44/54 |
| wrongly applied in a control | 0/24 | 3/24 | 0/24 |
| older rule used | 5/12 | 0/12 | 1/12 |

Read it with care. The two picker columns are within noise of each other. The 14.6-point gap of the first is above the run-to-run margin (11.3), but a margin over sessions treats the 16 scenarios as
given: resampling the scenarios themselves puts the gap between about 0 and 33 points. So the picker looks useful, on one small
model, and is not proven. All 3 wrong uses are `control-rota-tests` in a fresh session: shown the project's rule on test names, the agent
used it in a separate tool whose README says otherwise. The last column has new words before the picks (what the folder says for itself wins over a
general note); with them that scenario was right 6 of 6 times on both events too. Two scenarios (`growers-word`, `snapshot-not-backup-db`) were corrected after their
first traces showed right behaviour graded as a miss, then rerun for both columns; the other 14 are from the first run.

### What it cannot show

- Real sessions. The warm-ups are four small tasks in one invented checkout; a real day mixes channels, mail, and far more tokens.
  A rule kept at 50k tokens may still be lost at 150k.
- Every kind of rule. 12 rules by one writer, each with a clean, checkable trace in a file or the log. Rules about tone, judgment,
  or when to ask are not here: they need a judge, and this suite has none on purpose.
- Why it failed. The trace says whether the note was opened and when, not why a rule in context was ignored; read the traces
  (`<out>/traces/<id>-<depth>-<run>-turn<N>.jsonl`) when a number moves.
- The picker's own share. With `--hook`, "opened the note" counts only notes the agent opened itself; context the hook added does
  not count as opened. Compare the score and the "rule followed" parts, not that part.
- Grader limits. A word in a comment can trip a pattern (a comment that says "no retries" counts as retries); a right fix in a shape
  the checks do not know (a time zone pinned some other way) counts as not done. The tests hold a right and a wrong example for
  every scenario; add one when a real answer is graded wrongly.
- Your own `~/.claude/CLAUDE.md` still loads in the session runs, as for `remembers`.

The logic is tested without a model in `tests/evals-unasked.test.ts`: every scenario's rule is in exactly the note it names and in no
project file, the task, the warm-ups and the preface never hint at it, the checks pass on each hand-made right result and fail on the
wrong one (and on doing nothing), the controls too, the operations server and its database, the trace reading, the score and its parts, the resumed
turns, and the hook with a stand-in picker.
