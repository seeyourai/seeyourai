# Teach an agent, and know it stuck (design)

The owner's problem: there is no easy way to change an agent's instructions or personality and
confirm the change took.

Today an owner can type "from now on, always use the `pr-tidy` skill to clean up a PR and answer
review comments" in chat. The agent says "got it". Nothing shows what it wrote, where, or whether
the next session will read it. This design adds four things:

1. `/<skill>` (or `/skill <name> [input]`) typed in dashboard chat runs that skill.
2. `/learn <rule>` (or a **Teach** button): the agent proposes the exact file change, and the
   owner sees a before/after and accepts it. `/learn undo <id>` (or just "undo") reverts it.
3. Proof it stuck: a fresh-context check answers a question that needs the rule, and brain-check
   confirms the file loads at session start.
4. A **What I've been taught** list per agent, with undo. Every change keeps the previous version.

All names below are examples (`helperbot`, `pr-tidy`, `demo-host`).

## How an agent's instructions load today

What a new session reads, in order (`startLoad` in `src/brain/memory-checks.ts` walks the same
path):

| Layer | File | Loaded at start? |
|---|---|---|
| Instructions | `CLAUDE.md` (Claude Code), else `AGENTS.md`; Codex, Antigravity and Grok read `AGENTS.md` (generated from `CLAUDE.md` when needed) | Whole file |
| Imports | `@memory/MEMORY.md`, `@memory/index-<topic>.md`, other `@` lines | Whole file |
| Managed rules | `.claude/rules/seeyourai-*.md` | Whole file, rewritten at each launch |
| Skills | `.agents/skills/<name>/SKILL.md` (linked as `.claude/skills`) | **Only the `description`**; the body loads when the skill is used |
| Memory notes | `memory/<slug>.md` | **No.** Only the index line that links it |

That last row is the trap. A rule saved only in a memory note's body is not read unless the agent
decides to open the note. A rule that must hold every session belongs in the instructions file or
in the index line itself; a rule about *when to use a skill* belongs in that skill's `description`.

Other pieces this design reuses:

- **The change queue** (`src/brain/brain-changes.ts`, `seeyourai brain changes`): typed
  records (`c-<hex>`, kind `note | skill`, op `add | replace | archive`) that a job proposes and its
  agent accepts. Accept writes one file at a path built from kind and slug, never from the content.
- **Propose, then tap** (`docs/STEWARD.md`): a proposal saved by the daemon, a Yes/No
  decision card in the thread, and a tap that needs a signed-in Full or Owner session, so the agent
  cannot approve its own change.
- **`send-command`** (`src/screen/send-command.ts`, `POST /api/bot/<id>/send-command`, scope
  `full`, Terminal switch on): types `/<name> args` into the agent's tmux pane, only when its input
  box is on screen. The Terminal view's command box uses it. The chat composer does not.
- **Chat delivery** (`channels/web`): a chat message reaches the agent as a `<channel …>` envelope.
  A leading `/` is plain text inside it, so `/pr-tidy` in chat is a sentence, not a command; the
  model may or may not choose to call the skill.

## 1. `/<skill>` in dashboard chat

**Rule:** a chat message that is one line, starts with `/`, and whose first word names a skill or
command the agent has, runs that skill. Anything else is sent as a normal message.

- **Composer.** Typing `/` opens the same autocomplete the Terminal view uses (`CommandInput`, fed
  by the agent's command inventory, `src/lib/bot/inspect.ts`). The message shows in the thread as a
  small "ran /pr-tidy 123" line, so the history says what happened.
- **Route.** A new chat route posts to the daemon, which checks the name against the inventory and
  then calls the same `decideSend` as `send-command`. Its refusals (`blocked`, `draft`,
  `not-running`) show in the thread as one line. `busy` queues it, as the Terminal view does, and
  the line says "runs after the current turn".
- **Owner only.** Same scope as `send-command`: a signed-in Full or Owner session on this computer.
  A member, another computer (`via host`), the app talk API, mail, outside chat apps and Telegram never run a
  `/command`; their `/` text is delivered as words, as today. A Steward's thread follows the
  Steward's own owner-only gate.
- **Names only from the inventory.** Unknown names are sent as text, never typed. Built-ins that
  change the session (`/clear`, `/compact`, `/model`, `/exit`) stay in the Terminal view, where the
  owner sees the pane; chat refuses them with a pointer there.
- **Generic form.** `/skill <name> [input]` always works; each skill also answers to `/<name>`.
  The inventory for chat `/` is the skills whose frontmatter does not say `user-invocable: false`.
  A skill with `disable-model-invocation: true` runs only when the owner types it, never because
  the model chose to.
- **Other harnesses.** Codex, Antigravity, Grok and the agent SDK draw no Claude Code input box, and
  their own `/` commands differ. For them the route does not type a command. It puts the whole
  `SKILL.md` into the message under a fixed header, "The owner invoked skill pr-tidy", followed by
  the owner's input (`123`). The model gets the instructions themselves, not a request it may
  ignore, so the thread line can say "ran" on every harness.

## 2. `/learn <rule>` and the Teach button

The owner writes `/learn always use pr-tidy to clean up a PR and answer review comments`, or
taps **Teach** on any message (theirs or the agent's) and edits the rule. A plain "remember that..."
stays an ordinary message; only `/learn` and the button start a proposal.

1. **The daemon, not the model, sees the command.** A message that starts with `/learn` (or comes
   from Teach) is delivered with a marker telling the agent: *propose a change for this rule with
   `seeyourai brain teach`; do not edit the file yourself.* The built-in `seeyourai` skill explains
   where each kind of rule goes (the table above).
2. **The agent proposes.** `seeyourai brain teach --thread T --target <t> --why "…"` with the new
   text on stdin. Targets, one per proposal:

   | Target | When | What accept writes |
   |---|---|---|
   | `instructions` | Standing rules, "always/never" | One section in `CLAUDE.md`/`AGENTS.md`: a `## Taught` block, one bullet per rule |
   | `soul` | Voice, tone, how it talks | One bullet in `SOUL.md`, a file `CLAUDE.md` pulls in with `@SOUL.md`; created on first use |
   | `skill-trigger:<name>` | "Use skill X when Y" | The `description` line of that skill's `SKILL.md` |
   | `skill:<name>` | How a skill works | The skill's body (existing `skill` kind) |
   | `note:<slug>` | A fact, not a rule | The note plus its index line (existing `note` kind) |

   Rules in instructions files are written as commands ("always use pr-tidy"); memory notes are
   written as facts ("the owner prefers short answers"), because a command in a note would later
   override what the owner asks for. `CLAUDE.md` holds the operating rules and `SOUL.md` the
   personality; owner facts stay in the shared owner profile.

   This adds three kinds to the change queue (`instructions`, `soul`, `skill-trigger`). Accept still builds
   the path itself: `instructions` always means the agent's own root instructions file (never a
   generated `AGENTS.md` or `AGENTS.override.md`); `soul` always means `SOUL.md` next to it; `skill-trigger` only rewrites the `description`
   field of an existing skill in the agent's own `.agents/skills`.
3. **The owner sees a diff.** The daemon saves the record with the file's current hash and posts a
   decision card in thread T: the target file, a before/after of only the lines that change, and
   the agent's one-line why. Buttons: **Accept**, **Edit**, **No**. Edit opens the new text in the
   composer and re-posts the card.
4. **Accept writes.** The owner's signed-in session only, from this dashboard. Refused if
   expired (30 days) or already settled; an undo also when the file changed since (stale). Written inside a lock of
   the agent's own. The agent's autosync commits it. Accepting also starts the check in section 3.

For the example, the agent should propose `skill-trigger:pr-tidy` (description becomes "Use when
cleaning up a PR or answering review comments; always use this, never by hand") **and** one
`instructions` bullet. Two cards, accepted separately: each is one file.

**Why not let the agent edit its own file?** A silent edit gives the owner no diff, and a rule
written into a note body looks saved and never loads. So the agent's own writes to `CLAUDE.md`,
`AGENTS.md` and `SOUL.md` need the owner's yes every time: no "always allow", and refused outright
when nobody can answer. The queue is how it asks. The target table makes the change land where it
is read.

**Undo and versions.** Every accepted change stores the previous text first, so nothing is lost.
`/learn undo <id>` (or the owner saying "undo" right after a change) proposes the reverse change;
undoing an undo works.

## 3. Proof it stuck

After accept, two checks run and their results are added to the card:

- **Loads at start.** `/context` in chat (and the card) shows the load report: each file that
  loads, its raw and loaded size, and whether it was cut or is missing. The daemon runs
  brain-check's `startLoad` for the agent and confirms the
  changed file is in what loads (for `skill-trigger`, that the new description is in the skill
  descriptions part). If it is not ("written to `memory/x.md`, which nothing imports"), the card
  says so in red. It also reports the start-of-session size against `LOAD_WARN_BYTES`, so teaching
  never silently bloats the agent.
- **A fresh-context question.** At propose time the agent also writes a test question whose answer
  needs the rule, and the answer it expects (`--ask "A reviewer left comments on PR 12. What do you
  do first?" --expect "run pr-tidy"`). After accept, the daemon starts a throwaway session in the
  agent's folder with the agent's own harness and model, no channels, no MCP servers, no tools that
  write, and the question as its only prompt (the job sandbox's read-only settings are the model).
  The card shows the answer and a verdict: **passed**, **missed**, or **could not run**. The verdict
  is a plain check that the expected words appear, shown with the full answer so the owner judges.
  It never decides on its own; a miss offers **Edit the rule** and **Run again**.

The live session reads instruction files at start, so the card also says "applies from the next
session" and offers **Restart when idle** (the existing `restart-when-idle`).

## 4. What I've been taught

A tab section per agent, **Taught**, lists accepted teach records, newest first: the rule, the
target file, when, from which thread, and the last check result. Each row has:

- **Check again**: re-runs both checks (catches a rule later lost by an edit or a dream pass).
- **Undo**: proposes the reverse change as a new record (the stored "before" for that file region),
  with the same diff card and tap. Undo is refused as stale if the region changed since, with the
  current text shown.

The list reads the change-queue records (accepted `instructions` / `skill-trigger` and teach-made
notes), so it needs no new store. Decided records are pruned after 30 days today
(`keepDecidedMs`); teach records are kept until undone.

Also on the CLI, with the same verbs as chat: `seeyourai learn list [--agent X]`,
`seeyourai learn check <c-id>`, `seeyourai learn undo <c-id>`.

## 5. Growth: the whole history of how an agent changed

The Taught list shows what is in force now. **Growth** is the full timeline, newest first, of every
change to an agent's rules, skills, memory and soul, kept forever:

- **What changed:** the before/after, the file, and a one-line summary.
- **Why and who:** the trigger (the owner taught it, a dreaming pass, learning from use, a job's
  proposal, or an edit made outside Teach), with a link to the thread, job or pass.
- **The decision:** approved, declined or undone, by whom and when; added-only background changes
  show as auto-added.
- **Proof:** the load check and the fresh-context answer at the time, and any later re-check.
- **Undo from any point**, through the same diff card.

It does not depend on git. Each change appends one record to the agent's own growth log (an
append-only file kept with its brain and its backup): the before/after, the trigger, the decision
and the proof. Where the brain happens to be in git, its history is an extra source to fill gaps,
and edits that match no record show as "changed outside Teach". What matters is a reliable backup
and history, whatever holds it. Filters: rules, skills, memory, soul;
a date range; one trigger. Also on the CLI: `seeyourai learn history [--agent X] [--since DATE]`.

## Smallest first slice

One PR, Claude Code agents only:

1. `instructions` kind in the change queue, accept writing one bullet under `## Taught` in the
   root instructions file.
2. `seeyourai brain teach` and the diff decision card, owner tap to accept.
3. The load-at-start check after accept, shown on the card.

That alone answers "did it do it": the owner sees the exact line and that it loads. Next, in order:
the fresh-context question, `skill-trigger`, the Taught list with undo, the Growth timeline, then `/<skill>` in chat
(independent; it can ship in parallel), then other harnesses, then learning from use (below).

### What shipped in the first slice

- **Change queue kind `instructions`** (`src/brain/teach.ts`). Accept writes one bullet under `## Taught` in the
  root `CLAUDE.md` (else a hand-written `AGENTS.md`; a generated one is refused). A new rule goes
  into the file as it is at that moment, whatever else changed in it. The proposal pins the file's sha256: an undo, which
  takes text out, is refused as **stale** when the file no longer hashes to it. A proposal waits 30 days. The generic
  `brain changes accept` path refuses this kind.
- **Propose:** `seeyourai learn <rule> [--why ...] [--agent X]`, or `/learn <rule>` typed by the signed-in owner in dashboard
  chat (the daemon recognises it only when the message starts with `/learn`, not from a member, another computer or a
  clone's thread; it posts the before/after as a chat message and tells the agent not to edit its files). Neither writes anything.
- **Decide:** a **Taught** card on the agent's Memory tab shows the section before and after, with Accept / No. Accept is the
  owner's signed-in dashboard session only (same origin checks as keeping held memory); the agent, a lower device and the
  command line are refused (`reason: owner-only`) and the refusal is logged.
- **Proof it loads:** after accept the card shows brain-check's `startLoad` result: the file loads at start, holds the rule,
  and the start-of-session size against `LOAD_WARN_BYTES`.
- **Growth log:** `<home>/data/<agent>/growth/log.jsonl`, append-only, one line per proposal and decision (time, agent, kind,
  file, change id, event, before/after of the `## Taught` section, trigger, decision, by whom, check). It sits in the agent's
  data folder because `seeyourai backup` carries that folder whole, while brains are left to their git remote; it does not
  depend on git. `seeyourai learn history [--agent X] [--since DATE]` prints it.
- **Undo:** `seeyourai learn undo <c-id>`, `/learn undo <c-id>` or the card's Undo propose the reverse as a new card
  (accepted the same way; refused when the rule is no longer there).
- **List:** `seeyourai learn list [--agent X]` prints the rules in force that came from learn and the proposals that wait,
  one a line with its id. A rule of a single word is refused: it is a command typed in the wrong place.
- **Show and withdraw:** `seeyourai learn show <c-id>` prints one change (state, text, why, who proposed it, when).
  `seeyourai learn withdraw <c-id>` takes back a proposal while it is still queued: only the agent that proposed it (as the
  route knows the caller, `bot` at this computer) or the owner; the record stays as `withdrawn` and the growth log says so.
  An accepted change is never withdrawn: propose its undo. Text like `show c-1234abcd` (an id alone or with one word, or a
  command word then an id) is refused as a mistyped command, never filed as a rule.

Left for the next slices: the fresh-context question, `soul` and `skill-trigger` targets, the Taught list with Check again,
the Growth timeline view, protecting direct agent writes to `CLAUDE.md`/`AGENTS.md`/`SOUL.md` (the "no always allow" rule),
`/<skill>` in chat, other harnesses (the load check assumes Claude Code's reading of `CLAUDE.md`), and Telegram `/learn`.

## Later slice: learning from use, propose-only

An agent can notice, after hard work, that a skill misled it or a lesson is worth keeping. A
background review (after about 10 model steps, or in the nightly dreaming pass) may suggest such a
change, with these limits:

- **Propose only.** It writes drafts into the same change queue; the owner sees the same diff
  card. Nothing applies on its own.
- **Unattended passes may only add.** Changes to and deletions of existing text are held for the
  owner, pinned to the exact text that was reviewed.
- **Capture** lasting lessons: a correction, a preference for a kind of task, a step that was
  missing. **Do not capture** "tool X is broken", an unresolved failure written up as a workflow,
  or an incident story with PR numbers. Fix the misleading sentence in place.
- **Pruning is proposed too.** An unused skill, or a `SKILL.md` that has grown too long, becomes a
  dreaming proposal (archive, or move detail to a reference file), never an automatic change.
- **A declined suggestion is not offered again.**

## Tests

- Change queue: `instructions` accept writes only the `## Taught` block of the root file; refuses a
  generated `AGENTS.md`/`AGENTS.override.md`; an undo is stale when the file hash moved; one bullet per accept;
  creates the section once.
- `skill-trigger`: rewrites only the frontmatter `description`; refuses a skill outside the agent's
  own folder, a built-in skill link, a missing skill; keeps the body byte for byte.
- Tap: an agent-side or unsigned caller cannot accept (as the Steward's tests); a member cannot;
  a card whose text differs from the saved record is refused.
- Load check: a rule written to an unimported note is reported as not loading; one in `CLAUDE.md`
  or an imported index is reported as loading; a stale generated `AGENTS.md` is reported.
- Fresh check: the throwaway session's settings deny writes, channels and MCP (pinned like the job
  sandbox); timeout gives "could not run"; the verdict never auto-edits.
- Undo: restores the stored before; refused when the region changed.
- Chat `/`: a known skill reaches `decideSend`; an unknown name is sent as text; `/clear` is
  refused in chat; member, peer, app-talk, mail and Telegram text starting with `/` is delivered
  as words; a non-Claude harness gets the whole `SKILL.md` under the fixed header; a skill with
  `user-invocable: false` is not offered; `disable-model-invocation` is kept.
- Protected files: an agent's direct write to `CLAUDE.md`/`AGENTS.md`/`SOUL.md` asks the owner,
  has no "always allow", and is refused with no one to answer; a background pass can add but not
  change or delete.

## Open questions (with a recommended answer)

1. **One `## Taught` section, or edit the right paragraph in place?** Recommend the section. It is
   easy to diff, undo and list. A later dream pass may fold taught rules into the prose, through
   the same queue so the owner sees it.
2. **Should `/learn` also work from Telegram and mail?** Recommend Telegram yes (the card is
   sent to the dashboard thread and linked), mail and outside chat apps no: they are outside input and go to
   quarantine like any outside proposal today.
3. **Who writes the test question, the agent or the owner?** The agent drafts it, the owner can
   edit it on the card. The owner knows what they meant; the agent knows the wording.
4. **Which model runs the fresh check?** The agent's own model and harness, so the check proves what
   that agent will do. A cheaper model would test a different agent.
5. **Can the agent still edit its own instructions directly?** Only with the owner's yes each time
   (see section 2), and the queue is how it asks. brain-check also reports when `CLAUDE.md`,
   `AGENTS.md` or `SOUL.md` changed in a commit no teach record covers, shown in the Taught list as
   "changed outside Teach". An agent can still edit `CLAUDE.md` through the filesystem; blocking that is a later slice.
6. **`/<skill>` for an agent on another computer?** Not in v1: the composer sends it as text with
   "runs only on its own computer's dashboard". Peer relay of commands needs its own trust review.
7. **Personality (tone, name, how it talks)?** The `soul` target: `SOUL.md`, imported from
   `CLAUDE.md`, so personality changes have a known home. brain-check checks the import.

See also: [Brain](../BRAIN.md), [Steward](../STEWARD.md), [Workers quarantine](../WORKERS.md#quarantine-memory-from-outside-input-is-kept-not-loaded).
