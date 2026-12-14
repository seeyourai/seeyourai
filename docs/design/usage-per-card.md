# LLM usage on every card

Goal: every card shows what it cost in tokens and dollars (its jobs plus its agent's own turns),
and an agent can ask for averages and outliers by agent, kind of task and model. Design only;
nothing here is built yet.

## 1. What is recorded today

| Where | What | Notes |
| --- | --- | --- |
| Job record (`Job` in `lib/jobs/job-store.ts`, `finish()`) | `tokens` {input, output, cacheRead, cacheCreation}, `costUsd`, `modelUsed`, `model`, `tier`, `runner`, `billing`, `agent`, `card {bot,id}` | Set once when the job ends, from the runner's final `result` line (`stream-events.ts`, `usageOf` in `job-runner.ts`). `costUsd` is the runner's own number, never a guess; dropped for local models. Runners that report nothing (Antigravity) leave both absent. |
| Agent transcripts (`~/.claude/projects/<cwd>/*.jsonl`) | Per assistant message: model, `usage` block, timestamp | Read by `commands/usage.ts` and `lib/claude/telemetry.ts`; priced by `lib/claude/pricing.ts` at list prices (by message timestamp). Sub-agent files are summed per 5-minute bucket in `lib/claude/agent-scan.ts` (`Tokens`, `BUCKET_MS`). |

So jobs already carry usage keyed to a card. An agent's own turns carry usage keyed only to a time and a session; nothing ties them to a card.

## 2. Attribution to a card

- **Jobs:** exact. A job started with `--card` has `card {bot,id}`; its `tokens`/`costUsd` belong to that card. Jobs without a card count toward their `agent` only.
- **Clones:** a clone is a job on the same rails (`docs/design/clones-on-job-rails.md`), so its usage is a job's usage. It goes to the card the clone was started for (`card` on the clone's job, or `startedByClone` for jobs it spawns, which roll up to the clone's card).
- **Agent turns:** the board feed already logs `start`/`move`/`done` with a time. Build **work intervals** per agent: `[started, left In Progress)` for each card. A turn at time *t* is attributed to the cards whose interval contains *t*:
  - none: "unattributed" (chat, maintenance), counted for the agent only;
  - one: that card;
  - several: **split the turn equally** among them. Simple, explainable, and totals always add up. (Better later: a card named in the turn's tool calls, e.g. `board note SYA-12`, takes the whole turn.)
- Attribution is computed from the feed and transcripts, never by asking the model to tag its turns.

## 3. Where the total lives

A **separate ledger, not the card file**. Card files are hand-editable Backlog.md markdown that sync and merge; a number rewritten every turn would churn them and conflict.

`<board dir>/usage.jsonl` (append-only, one line per *closed slice*):
`{key, card, agent, kind:"job"|"turns", at, model, tokens:{input,output,cacheRead,cacheWrite}, costUsd}`

- **No double counting:** `key` is unique per source: `job:<jobId>` or `turns:<agent>:<sessionId>:<bucketStart>:<card>`. Writing a key that exists replaces nothing. Turn slices are written per closed 5-minute bucket (reuse the `agent-scan` cache), so a re-scan only adds buckets after its offset.
- A card's total = sum of its lines. A job's turns are inside the job's own `costUsd`, and a job's transcript is not in the agent's, so the two sources never overlap.
- Cost for turns is computed from tokens with `pricing.ts`; for jobs use the reported `costUsd`, else price the tokens, else leave it `null` (shown as "n/a", not $0).
- Plan-billed work has no real bill; every number is **equivalent API cost at list prices**, labelled as the Usage page already labels it.
- The card file gets only a one-line `usage:` summary in the *show* output, derived, never stored.
- The ledger is rebuildable from jobs and transcripts, so a lost or wrong file is repaired by one rescan.

## 4. Averages and outliers

Group by **agent**, **label** (the card's kind of task: `bug`, `docs`, `design`…; a card with several labels counts once under each, a card with none under `unlabeled`) and **model**.

For each group: cards, mean, median, p90, total (tokens and USD). An **outlier** is a card whose cost is above the p90 of its label group, with at least 10 cards in the group (otherwise no outliers are flagged, to avoid noise), and above a floor of $0.50 so cheap cards never show. Output also states the ratio to the group median ("6.2x").

## 5. How an agent reads it

One CLI command, same style as `board summary`:

```
seeyourai board usage [<id>] [--by agent|label|model] [--since 7d] [--outliers] [--json]
```

- `board usage SYA-12`: one card: tokens, cost, split jobs vs own turns vs model.
- `--by` gives the grouped table; `--outliers` lists only flagged cards; `--json` is the machine form.

### Card ids, prefix renames, and rebuilding turn lines

A feed line or ledger line may carry an id under an earlier prefix of the board (`OLD-12` after `seeyourai board prefix HB`). Everything that matches ids to cards (work intervals, `board usage <id>`, the report's label lookup) first maps the id to its canonical form with the board's prefix and `prefix_aliases` (`canonicalId`, the same resolver the board uses), so `OLD-12` and `HB-12` are one card. A card still open at the end of the feed is closed at its last feed line when the board's current status for it is not In Progress, or the card is gone; only a card that is still In Progress runs to now.

The turn lines in `usage.jsonl` are append-only by key, so lines written under a wrong attribution stay. To redo them:

```
seeyourai board usage --rebuild-turns [--bot NAME]
```

This rewrites that agent's `kind: "turns"` lines from its transcripts with the current attribution. Job lines and other agents' lines are untouched. The file is written to a temp file and renamed, and it is idempotent. It prints the unattributed total and the top cards before and after. Turn lines that cannot be made again (their transcript is gone, or their bucket is older than the kept feed) are kept as they were. The owner may rebuild any agent; an agent only its own.

One API/MCP shape, the same data: `GET /api/board/usage?by=label&since=7d&outliers=1` and an MCP tool `board_usage` taking `{id?, by?, since?, outliers?}`, returning:

```json
{ "since": "7d", "by": "label", "unattributed": {"costUsd": 3.1},
  "groups": [{ "key": "docs", "cards": 14, "meanUsd": 0.42, "medianUsd": 0.31, "p90Usd": 0.95, "totalUsd": 5.9, "tokens": {"input": 0, "output": 0, "cacheRead": 0, "cacheWrite": 0} }],
  "outliers": [{ "id": "SYA-12", "agent": "helperbot", "label": "docs", "costUsd": 4.8, "xMedian": 15.5 }] }
```

Cards are read only for their own board (existing `mayUse` access check); a steward agent uses the fleet-wide variant the same way `board summary` does.

## 6. Dashboard

- **Card:** a small `$0.42 · 38k tok` chip on the card and its detail view, with the jobs/own-turns split on hover. Outliers get a mark. No chip when there is no data.
- **Usage page:** a table "By kind of task" and "By agent" (cards, median, p90, total) beside `CostTimeline`, with the outliers list under it; rows link to the cards.

## 7. Slices, in order

1. **Ledger + job slices.** Write `job:` lines when a job with a card finishes; reader function `cardUsage(id)`. Tests: finish a job twice, one line; job without card is not on any card; absent cost stays `null`.
2. **`board usage <id>` CLI and card chip** (jobs only). Tests: text and `--json` output; chip hidden with no data.
3. **Work intervals + turn slices.** Intervals from the feed; split among simultaneous cards. Tests: 0, 1, 2 open cards; a card left and re-entered; re-scan adds nothing; clone jobs roll up.
4. **Grouping + outliers** (`--by`, `--outliers`, the API route and MCP tool). Tests: percentiles on fixed data, the 10-card and $0.50 floors, multi-label cards.
5. **Usage page tables.** Component tests with invented data (helperbot, gardenbot).
6. **Backfill** from existing jobs and transcripts, run once; idempotent by key.

## Decided by the owner (2026-12-13)

The defaults above are accepted as they stand:
1. Time is split evenly between cards that are In Progress at the same time.
2. Plan-billed work is shown as equivalent API cost at list price, labelled.
3. Outliers are cards above the p90 of their label, with at least 10 cards in the group and over $0.50.
4. A steward agent can read every board's usage.
5. Unattributed turns (chat, upkeep) are shown as their own line for each agent.

## No-card spend by kind, and clones (SYA-723)

- Each turn is tagged by what started it, read from the user message before it in the transcript: `[scheduled-tick` is `schedule`, a `<channel source="mail"` envelope is `mail`, any other message is `chat`. Tool results do not start a kind. A ledger line carries this as `source`; lines written earlier have none and show as `other`. `seeyourai board usage` and the Usage page show the no-card spend split by it; a source with tokens but no cost (a model with no list price) reads "n/a (N tokens)", never $0.
- Turns with no card In Progress are written as no-card lines (card ''), one per bucket and kind. Buckets before the board feed's first line are not written, since nothing is known about the board then.
- A local clone runs as its own Claude Code session in the agent's folder. Its Stop hook sends the session id (the transcript's file name) with each reply, and the service stores it as `clone.sessionId` on the clone's job record. Usage reads that session as the clone's: all of it goes on the clone's card (no card: the agent only) with source `clone`, from the clone's start (a forked clone's copied history is not counted), and it is not shared out over the agent's own open cards. A clone that has not replied yet has no known session, so its spend is still counted as the agent's own until it does (run `--rebuild-turns` after).
- A clone on a worker counts what its job record says (`costUsd`, or its tokens priced); when the runner reported neither it is one line with no cost (n/a), never an estimate.

## Where the work ran (SYA-741)

The primary view of spend is **where the work ran**, with exact totals; a card says which places worked on it.

- Every new ledger line carries `where: { kind: 'session' | 'clone' | 'job', host, clone?, worker? }`:
  - `session`: the agent's own session; `host` is the computer it runs on.
  - `clone`: a clone's turns; `clone` is its `i-` id, `host` the computer it runs on (for a clone on a worker, `worker` too).
  - `job`: a job; `worker` is the job's worker (`this-computer` for this computer), `host` that computer's name.
- Lines written earlier have no `where` and are read (`whereOf` in `lib/bot/usage-where.ts`) as a session on this computer; an old job line is a job on a worker that was not recorded ("an unrecorded computer"); an old clone line is a clone with no id. The field is plain JSON, so older readers ignore it.
- **Turns are no longer split across cards.** Each closed 5-minute slice of the agent's session is written once with its full cost. It goes on a card only when that is unambiguous: exactly one card was In Progress in that slice. With several (or none) it is written on no card (`card: ""`, "not on one card"). This replaces the even split described in section 2. (Naming a card from the turn's own tool calls is not built yet.)
- **Only new lines.** Lines already written under the even split stay as they were, so they still show the same dollars on each card. `recordTurnUsage` skips any bucket that already has a line for the same agent, session and bucket (whatever its card), so a re-run, or the migration 005 backfill, never counts a bucket twice. `seeyourai board usage --rebuild-turns` rewrites an agent's turn lines under the new rule.
- **Report.** `seeyourai board usage --by where [--since 7d] [--json]` (and `GET /api/board/usage?by=where`) gives, per agent, its total and each place (session, each clone, each worker or this computer) with cost and tokens, dearest first. Every line counts, on a card or not, so the totals are exact. The owner sees every agent; an agent sees its own, as for the other groupings.
- **Card.** `board usage <id>` prints `where: session on demo-host $1.20 · clone i-3f9a on demo-host $0.40 · job on demo-linux $2.10`; the board read carries `usage.places`, shown in the card's chip tooltip and under the title on the card page.
- **Dashboard.** The Usage page's "By where it ran" section: one block per agent, listing its places with cost.

## Sub-agents are part of their session (SYA-757)

Claude Code writes each sub-agent's transcript to `<session>/subagents/agent-<id>.jsonl`. A sub-agent is an extension of the agent that started it, so its spend counts as that session's.

- `readSessions` also scans every `agent-*.jsonl` under each session's `subagents` folder (and any folders below it, in case they are nested). Each file is priced by the model that answered in that file, not the lead's. A message id repeated inside a file counts once (the scan's existing dedupe).
- Lines are recorded under the parent session: same agent, same `where` (a clone's sub-agents are the clone's), same card rule (a card only when exactly one was In Progress in the slice, else no card; a clone's go on the clone's card). `source` is `subagent`, and the key is `turns:<agent>:<sessionId>:sub:<agentFileId>:<bucketStart>:<card>`, so a re-scan writes nothing twice and the lead's lines keep their keys.
- Reports: every total (`--by where`, a card's places, the by-agent and by-label views) includes sub-agent lines. Where a report splits by source, sub-agents are their own part ("sub-agents $X"); a place also shows "incl. sub-agents $X" (`subagentUsd`, already inside its cost).
- `seeyourai board usage --rebuild-turns` backfills sub-agent spend from past transcripts. Normal recording skips a bucket that already has a line for the same session, sub-agent file and bucket.

## Usage by session (SYA-756)

One row per session, so a dollar can be pinned to the session that spent it and the cards that session worked on.

- **A session is** an agent's own session (its session id, read from the turn line's key), a clone (its `i-` id), or a job (its `j-` id). Sub-agent lines count under their parent session; they are not rows of their own.
- **Report.** `seeyourai board usage --by session [--since 7d] [--json]` and `GET /api/board/usage?by=session` (`sessions` in the JSON, dearest first). Each row: agent, `where` (kind and computer), `started` (first slice), `lastActive` (last slice), `costUsd`, tokens, `costPerDayUsd` (total over the days between first and last slice, at least one day), `subagentUsd` (already inside the total), `cards` (each card's cost and `share` of the session's total) and `offCardUsd`, the part spent on no single card, shown as "not on one card". A session with no costed line has no cost (n/a), never $0.
- **Exact.** Every line counts, on a card or not, so a session's cards plus its remainder add up to its total. The owner sees every agent; an agent sees its own, as for the other groupings.
- **Card.** The board read carries `usage.sessions` (id, label, cost), and the card page lists them under the title ("Sessions: s1 $3.00 · j-aaa111 $2.00") with a link to the Usage page. `board usage <id>` prints a `sessions:` line.
- **Dashboard.** The Usage page's "By session" section: one block per session with its card breakdown.

## 7. Kind of work

Every piece of work can carry a **kind** from a short fixed list (`lib/bot/work-kind.ts`): feature, bug, ui, design, review, upkeep, docs, chat. Aliases are accepted (`bugfix`/`fix` = bug, `frontend` = ui, `research` = design, `release`/`ops`/`tests` = upkeep), with case and plurals ignored. No kind is always allowed and is never guessed: it reads as **unlabeled**.

- **Cards:** a kind is an ordinary card label; the first label that is a kind is the card's kind and topic labels stay. `board add|edit --kind K` sets it (replacing an earlier kind, keeping the other labels); `board add` without one prints a quiet line listing the kinds. The card page has a Kind choice, and the new-card form offers the kinds.
- **Jobs and clones:** a job started with `--card` takes the card's kind; `job run --kind K` and `instance start --kind K` set it for work with no card, or to differ from the card. It is stored on the job record (`workKind`) and on the usage line (`work`) when the work is made.
- **Sub-agents:** Claude Code writes `agent-<id>.meta.json` beside each sub-agent transcript. When its `description` names exactly one card of this board, optionally starting with the id and a kind (`ABC-12 review: check the diff`), all of that sub-agent's spend goes to that card and kind instead of the cards open at the time. Only an id that exists on the board (prefix aliases included) counts; otherwise nothing changes. The files are read once and cached by size and time, and only the id and kind are kept: the description text never reaches the ledger or an API answer. Ledger keys keep their shape, so a re-scan counts nothing twice; `board usage --rebuild-turns` re-attributes history.
- **Report:** `board usage --by kind` (and `GET /api/board/usage?by=kind`, the Usage page's "By kind of work") gives each kind with its cost and share, split into main session, sub-agents, clones and jobs. Every costed line counts once, under the line's own kind, else its card's kind, else `unlabeled` (a card with no kind) or `no-card` (no card, no kind): those two are rows of their own.
