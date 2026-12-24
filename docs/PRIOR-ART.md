# Prior art: how and why we build it this way

See Your AI is one of several self-hosted personal-agent projects. Two of them, [OpenClaw](https://github.com/openclaw/openclaw)
and [Hermes Agent](https://github.com/NousResearch/hermes-agent), are the closest to it, at least in that you run them
yourself. Where either has already solved something well, we adopt their convention on purpose, so people who know them feel
at home and we do not reinvent it. We differ only when we have a stated reason, and the reason is written down here. Thanks to
both projects: most of the table below is their work.

This page describes how we make design choices. It is not a comparison of the projects.

Both projects move quickly, so check their current docs. This page was written from their code and docs as read on
2026-12-15 and our side checked against `main` on 2026-12-16 (OpenClaw is TypeScript and MIT licensed, Hermes Agent is Python).

## Conventions we follow

Status is honest: **shipped** is in the code on `main`, **planned** has a design written and no code. The designs are
[Teach an agent](design/teach-an-agent.md) and `docs/design/commitments-and-goals.md` (commitments and goals, a draft on a
design branch). Shipped behaviour is described in [Your brain](BRAIN.md#reviewing-what-an-agent-wants-to-learn) and
[Dreaming](DREAMING.md).

| Convention | Where it comes from | How See Your AI uses it | Where we differ and why |
|---|---|---|---|
| `/learn <rule>` and `/learn undo <id>`; every change saves the previous version first, so undo works | OpenClaw's Skill Workshop | **Shipped.** The owner types `/learn <rule>` in dashboard chat (or `seeyourai learn`); `/learn undo <c-id>` and the card's Undo propose the reverse. Every change is in an append-only growth log. See [Brain](BRAIN.md#automatic-by-default-with-a-log-and-flag). | Only the signed-in owner's own `/learn` counts. See "Where we differ". |
| Learning from use: a review that suggests changes, with a log and a way to take one back; a "Learned" row with an Undo button | OpenClaw | **Shipped, in our own form.** The nightly [dream](DREAMING.md) reads the day (`BOT_DREAM_READ`, on by default) and, with `BOT_LEARN_AUTO` (on by default), saves what comes from the owner's own words. The **Memory & learning** tab shows a daily digest and **Day by day**, each saved line with a **Flag** to take it back and a **Restore** to undo the flag. | OpenClaw has a propose mode and an automatic mode. Ours is automatic but narrow, and always logged and flaggable. A `/learn drafts` review of agent-made drafts is **planned**, not built. |
| Protected instruction files: an agent's own edit to `CLAUDE.md`, `AGENTS.md` or `SOUL.md` needs the owner's yes every time, with no "always allow", and fails closed when nobody is there | Hermes Agent | **Partly shipped.** A rule an agent proposes goes through the change queue and waits for the owner's **Accept** (signed-in dashboard only; the agent and the command line are refused). **Planned:** blocking an agent's direct file edit; today brain-check can only report one. | Hermes asks yes or no on a write. We show a before/after diff to accept or decline. |
| Unattended passes are add-only: a nightly or background pass may add, and anything that changes or removes is held for approval | Hermes Agent | **Partly shipped.** Dreaming adds lines from the owner's own words on its own; lines from outside input (mail, other people, session activity) are held for review, and one dream saves at most 20 on its own. The strict add-only rule for changes and removals is **planned**. | None intended. |
| Skill frontmatter `user-invocable` and `disable-model-invocation`, and `/skill <name> [input]` as the generic way to run a skill | OpenClaw (also the Agent Skills convention) | **Partly shipped.** Both frontmatter keys are accepted in an agent package ([agent package](WORKERS-AGENT-PACKAGE.md)). Running a skill from the chat box with `/` is **planned** ([design](design/teach-an-agent.md)). | None intended. |
| For harnesses that cannot run a skill as a command, inject the full skill text with a fixed "the user has invoked this skill" header | Hermes Agent | **Planned** (same design), instead of asking the model to "run your skill", which it may ignore. | None intended. |
| A `/context` report: what loaded at session start, raw size against injected size, and whether anything was truncated or missing | OpenClaw (Hermes has a similar usage breakdown) | **Partly shipped:** `seeyourai agent brain-check` measures the start-up load. Showing it as `/context` in chat is **planned**. | None intended. |
| `SOUL.md` as the personality file, imported from the main instructions file | OpenClaw and Hermes Agent | **Planned** (same design) as a place for voice and tone. brain-check already treats `SOUL.md` as a known per-agent file. | Claude Code only auto-loads `CLAUDE.md`, so `SOUL.md` has to be imported with `@SOUL.md`, and brain-check has to verify the import. |
| A silence token: a scheduled check with nothing to say replies with a fixed word and nothing is delivered (`NO_REPLY` in OpenClaw, `[SILENT]` in Hermes) | OpenClaw and Hermes Agent | **Planned:** we will pick one and document it. Nothing in the code uses one yet. | None intended. |
| Standing intents in three kinds: by time, by event, and aspiration. Defaults for anything that fires again: 24 hour cooldown, at most 3 fires, 90 day expiry, cancelled only when the owner says so | OpenClaw | **Planned** (design: `docs/design/commitments-and-goals.md`). Time-based reminders come first. | We attach these to commitments the owner made, tracked as cards on the board. |
| A suggestion the owner declines is never offered again | Hermes Agent (suggested scheduled jobs) | **Planned** (same design), for suggestions from the dreaming pass. | None intended. |
| Channel plugins | OpenClaw | **Not released.** A messaging gateway is designed ([design](design/messaging-gateway.md)); it mentions running OpenClaw-style channel plugins in a small adapter process. | We would run the plugins in our own host, without OpenClaw's gateway, and each message would become mail to the agent. |

## Where we differ, and why

- **Automatic learning is on, but narrow, logged and reversible.** `BOT_LEARN_AUTO` is `on` unless the owner sets it `off`.
  Only what comes from the owner's **own words** is saved on its own: a line the nightly dream takes from the owner's own
  chat, a rule the owner types with `/learn`, and a rule an agent takes from a message of the owner that seeyourai itself found. One dream saves at most 20 lines. Mail, other people, jobs working on
  outside input and what an agent did in its own sessions are never saved on their own; they wait for review. Neither is a
  rule that is the agent's own idea, or a line that already exists or looks like it holds a secret. Every saved line is in
  **Day by day** with a **Flag** (a rule is undone; a note's file moves to the agent's data folder, nothing is deleted) and a
  **Restore**. Flag and Restore are the owner's signed-in dashboard session only. Both projects can also apply what an agent
  learned and report it; the difference is the limit on whose words count and the one-tap way back.
- **Changes to instruction files still need the owner, unless the owner said the rule.** An agent's own idea for
  `CLAUDE.md` or `AGENTS.md` waits for an Accept on a diff. The owner's own `/learn` is written at once, and so is a harmless
  rule the agent takes from the owner's own words ([the checks](BRAIN.md#a-rule-the-agent-takes-from-your-words)).
- **A fresh-session check that a rule changed behaviour.** Planned, not built: after a change is accepted, a new session is
  asked a question the rule should answer, and the result is shown as passed, missed or could not run. What ships today is the
  check that the file loads at session start. Neither project does the question per rule, as far as we found.
- **Commitments on the board.** Planned: things the owner promised to do are cards with a due date, shown where the owner
  already looks, with a cap on how often an agent may nudge.
- **Brains are plain files with their own backed-up history.** Memory is a folder of markdown, one fact per file, with its own
  backed-up history (a git repository works well, but is not required). Hermes keeps two small size-limited memory stores, and OpenClaw keeps workspace
  files plus daily notes. We keep many small files and load only an index at start-up.

## Names to avoid

- OpenClaw retired its `HEARTBEAT.md` file in favour of ordinary scheduled jobs. We work the same way (schedules), so we
  have no heartbeat file.
- In both projects `/goal` means a run-until-done objective for one session. If we ever add a `/goal` command it should
  mean that too, not a long-term ledger of the owner's goals.

## For contributors

Before designing an agent feature, check how OpenClaw and Hermes Agent do it. If one of them has a convention for it,
use it. If we differ, write the reason in the design and in this page.
