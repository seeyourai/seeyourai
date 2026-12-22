# The AI program interface

seeyourai runs an agent in one of several AI programs: Claude Code, the Claude Agent SDK, Antigravity, Grok Build,
Codex and Pi. Code outside `src/harness` never tests which one it is. It asks the agent's program a question, and
each program answers in its own folder. Adding a program means adding a folder.

## How it fits together

- `src/harness/adapter.ts` is the interface. `Harness` is the light part: facts only, no files read, so the
  dashboard page can use it. `HarnessAdapter` adds what needs files or programs: its environment, its status,
  its screen, its models, its folder trust, its job command.
- Each program is a folder: `about.ts` (its facts), `index.ts` (the adapter), and what it needs privately.
- `which.ts` (light): `harnessOf(raw)` for a declaration, `aboutOf(kind)` for a kind, `aboutOfJob(name)` and
  `jobNameOf(id)` between kinds and the names jobs use, `kindUnlessDefault(kind)` for code that writes the kind
  down only when it is not the default. `view.ts` gives the page the same. `index.ts`: `harnessNamed(kind)`.
- Ollama is not a program. It is a model server that Claude Code runs on (`BOT_PROVIDER`), so Ollama checks stay
  where they are, as `'ollama'`.

```ts
const program = harnessOf(raw).harness
if (program.drawsInputBox) await waitForTheBox()
if (program.account === 'claude-plan') checkThePlan()
const tool = harnessNamed(program.kind)
await tool.folderTrust?.grant({ userHome, dir, stateDir, now })
```

## The questions

Each group of checks asked one question. Each question is now one fact or one method.

| Question | Fact or method | Asked by |
|---|---|---|
| Does its screen have Claude Code's input box, which we read before typing? | `drawsInputBox` | schedules, idle clear, reconcile, interrupt, send command, readiness, chores |
| How do messages reach it? | `messages`: `channels`, `runner`, `hooks`, `none` | mail doctor, channel activity, Buzz, permission relay, channel watch, switch note |
| Does it take Claude Code's launch settings? | `takesClaudeSettings` | launch (config.ts), install defaults, permission mode, memory inbox, MCP approval |
| Who pays for it? | `account`: `claude-plan`, `api-key`, `own` | billing, plan alerts, fleet sign-in, switch checks, note picker, option labels |
| Which plan windows count for a job's model? | `usageWindows` | plan capacity, placement |
| Does it write Claude Code's transcript? | `writesClaudeTranscript` | history, context measure |
| What does it read of the brain? | `reads`: instructions file, skill folders, Claude's skills, rules, imports, filled AGENTS.md | skill sources, skill tidy and usage, rules cleanup, imports note |
| What is its command called? | `bin` (null: seeyourai runs it itself) | Runs on list, new agent, readiness, terminal list, workers |
| What is it called in jobs and copies? | `jobName` | placement, credit, workers, AI setup rows, copies |
| Whose launch command does it keep? | `sharesCmdWith` | the Runs on switch |
| Can it be given a trust answer, and how? | `trust` (fact), `folderTrust.check` and `.grant` (methods) | switch checklist, trust route, new agent, screen watcher |
| Does its stock command skip approvals? | `stockSkipsApprovals` | owner-only switch gate |
| What do its own permissions say? | `ownPermissions` | permissions page, copy start |
| Which models may it use? | `models.list(refresh)`, `models.fresh` | model routes, new agent form |
| Where is its model set, and with which flags? | `model.of`, `model.with`, `model.setting`, `modelFlags` | model routes, fleet, switch, copies |
| Which effort does it take? | `effort.of`, `.with`, `.valid`; `page.effort` | model routes, switch, new agent |
| How is one job run made? | `job.command`, `job.copyEnv` | workers/job-command.ts, copies |
| What words does the page show? | `page`: name, title, no-model entry, notes, how it is joined, what it lacks, consent, reach, run label | Settings, new agent form, run label, CLI |

Facts are data where data does. A method is used only where files or programs are involved
(trust, model lists, job commands).

## Checks that stay outside src/harness

`tests/harness-checks.test.ts` counts the lines outside `src/harness` that name a program, and holds the exact list
of files allowed with their reason. Before this change there were 212 such lines in 64 files; there are 22 now.

| File | Why it stays |
|---|---|
| `lib/core/harness-kinds.ts` | the list of kinds itself |
| `brain/memory-checks.ts` (2) | `src/brain` may import only `lib/core`, so it cannot ask the program |
| `cli/sdk-config.ts`, `commands/sdk-routes.ts` (2) | the Agent SDK's own settings command and route |
| `new-agent/make.ts` | the Steward is made on Claude Code by rule |
| `workers/worker-run-job.ts` (2) | a Grok job's own Grok home and sandbox profile |
| `ai-setup/local.ts` (2) | the AI setup's reader per tool: Claude Code's sign-in and channel policy |
| `ai-setup/types.ts`, `agent-settings/runs-on.ts` (3), `run-record.ts`, `job-store.ts`, `model-tiers.ts`, `instance-tool.ts` | vocabularies of their own: the AI setup's tools, the Runs on list (with Ollama), job runners, job names, a copy's --tool names |
| `instances/instance-routes.ts` (2), `plan/job-costs.ts` | a job's runner (`claude-code` or `agent-sdk`) is how a Claude job is paid for, not a program |

## Oddities kept as they were

These looked wrong and were kept, so nothing changed for anyone. Each is a fact in the program's `about.ts` now,
so a fix is one line.

- A copy of a Pi agent runs Claude Code (`pi/about.ts` `jobName: null`, `workers/instance-tool.ts` `agentTool`).
- The permissions page tells an SDK or Pi agent "This agent runs Antigravity" (`ownPermissions` in `claude-sdk/about.ts`, `pi/about.ts`).
- Pi's stock `pi --no-approve` skips approvals, but writing `BOT_HARNESS=pi` is not treated as turning checks off (`pi/about.ts` `stockSkipsApprovals`).
- The model route offers Claude's models to a Pi agent, and asks Pi for a list it cannot give (`commands/insight-routes.ts`, `page.modelList`).
- Codex's model list is always asked fresh when offered for a switch or a new agent; the others use their cache (`codex/index.ts` `models.fresh`).
- Grok: the memory check counts it as not loading the filled-in AGENTS.md, but the switch checklist warns that seeyourai writes one for it (`reads.filled`, `reads.imports`).
- The SDK gets the "does not follow @imports" warning and no `.claude/rules` cleanup, though it reads CLAUDE.md (`claude-sdk/about.ts` `reads`).
- The Runs on list gives Pi no lacks, though its `page.lacks` names three; the switch checklist reads Ollama's meter for Pi (`agent-settings/runs-on.ts` `TOOL_OF`).
- Only Antigravity is offered folder trust when a new agent is made; Codex can be trusted at a switch but not then (`trust.whenMade`).
- Antigravity is "agy" in "Asking … which models it has", "Antigravity" elsewhere (`page.asked`).
- The Settings page shows an SDK agent's model id as it is, the fleet badge shortens it.
