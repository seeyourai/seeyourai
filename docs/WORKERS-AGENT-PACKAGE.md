# What an agent sends with a job (the agent package)

*Experimental. [Workers](WORKERS.md) is the reference; this page is one part of it.*

A job asked for by an agent (`--bot`, or from a card) goes with a small package of that agent: one `.tar.gz`
of its instructions (`CLAUDE.md` and `AGENTS.md` merged into one `AGENTS.md`, never twice, with the files they import
written in, inside its own folder only; any other `@path` is made inert; a short `CLAUDE.md` in the package points at
it), its own skills, the card (title, status, description, acceptance, the last 10 notes, links), the list of its MCP servers
(`mcp.json`, below), the shared memory index when asked for (`--memory shared:index`, below) and
the memory notes the rules below pick. The job record keeps the package's SHA-256; the worker fetches the package
over its pinned connection with the job's key, checks the hash, and unpacks it into a **read-only folder outside the
job's own** (`<jobs>/.package/<job id>/`, files 0400, folders 0500, and denied for writing by the job's permissions and
sandbox). The job's own folder starts empty. When the job ends both are deleted, and the record keeps only the hash,
shown on the run as "Package: 7 files, 12 KB, 3fa9c1d2e4b5". A package is good for 3 hours from when it is built. A worker
clears any folder an earlier run left behind when it starts. A worker too old to read packages is not handed the job:
it ends with a message to update it.

Which notes go in is decided by rules, not a model: by default the agent's memory (`MEMORY.md` as a list of the notes it
links, in its order, as many as fit the limits below; the ones left out are named in a warning), a note with
`package: always` in its front matter, a note the card links as `[[slug]]`, and notes named with
`--memory slug,slug` (`shared:slug` for the shared tier; not the `MEMORY` index). `--memory none` leaves the agent's
memory out. A `skills/<name>/SKILL.md` at the top of the agent folder is not a place skills are loaded from: it is
not sent, and the package warns (and `agent brain-check` says) to move it to `.claude/skills/<name>`. A skill that is a link (for example to a shared skills folder) is followed only when it resolves to a skill folder (one with SKILL.md) inside the brain folder the install records and not inside another agent's folder (the folders the install knows as agents); with no brain known, only the agent's own folder counts. A link inside a skill must stay inside that skill. Links into the install's own skills are skipped quietly; any other link, and any pipe or device file, is left out and named in a warning. Skills share the file and size limits, checked while they are read. Setting the brain folder higher widens what links may reach. Never a restart handoff, never a note marked `private: true`, never a link outside a skill (`CLAUDE.md` may be a link
to `AGENTS.md` beside it) or a file outside the agent's folder.

Files the agent keeps encrypted in git with git-crypt never go in. On disk such a file is plain, so the package asks git
which of the files it would send have a `git-crypt` filter (`git check-attr filter`, once for all of them, by each file's
real path as the disk spells it, and in its NFC form too) and leaves those out, naming each in a warning ("left out:
encrypted in this agent's git"): a memory note, a topic index (its notes are then not followed), a shared note, a skill
file (a skill whose SKILL.md is encrypted is left out whole), an imported file, `jobs/WORKER.md`, `.mcp.json`, the newest
state or handoff note (an older one is not sent in its place) and a card the task names. `package: always`, a card's link
or a name given with `--memory` does not change that, and an encrypted `package: always` note is named even when nothing
links it. If `CLAUDE.md` or `AGENTS.md` itself is encrypted, no package is made. A job's own card that is encrypted is
not sent to another computer: the job is refused before its prompt is made (the card is the prompt), and the package
preview for another computer says the same; on this computer nothing leaves, so it runs. A skill's own `.git` (folder or
file, any letter case) is never packed.

Which attributes count: the repository's (`.gitattributes` files and `info/attributes`) and the owner's own attributes
file (`core.attributesFile` in their global or system git config, else `~/.config/git/attributes`). git runs with no
hooks, no prompts and no global config; the owner's file is found with `git config --get` alone, which reads config and
runs nothing, and handed to `check-attr` by its path. Every repository around a file is asked, and one that keeps it
encrypted is enough: a repository made inside another does not hide what the outer one says. A card counts as encrypted
when any file with its id is, and a card whose file is not found is not sent. When git cannot answer in any of them (an
empty `.git` folder, a broken `.git` file, no git, or an answer that is short or about other paths), a file counts as encrypted if any attributes file that could apply mentions
git-crypt (every `.gitattributes` from its folder up to `/`, `info/attributes` of each repository above it, a linked
worktree's shared one, and the owner's file). A folder in no repository is not affected.

What this does not cover: the recent chat and the text the agent writes itself (a `--state`, the task, a note body it
copies) are not files, so they can still quote an encrypted file; keep encrypted text out of what you write for a job.

Memory is sent whole. Notes are files in the job's folder, not prompt text: the job reads `memory/MEMORY.md` and opens what it needs, so size costs disk and transfer, not context. The default is every note `MEMORY.md` links, plus every note its linked topic indexes link. A topic index is a linked `index-*.md` file, or one `MEMORY.md` names as a plain path in its text (the core `MEMORY.md` pointing at `index-<topic>.md` lists of one-line links); its links are followed one more hop, and an index linked from an index is not followed. The index files themselves are not sent unless named, and a note's line in its topic index is its index line. The same exclusions apply to all of them: `private: true`, restart handoffs, anything that looks like a secret, links outside the memory folder, and notes the index marks retired.

Limits: 10 MB in all (5000 files), and 8 MB (counted in bytes, notes and their index together) or 4000 notes of memory; one note may be 1 MB (a default note over that is left out and named; one named with `--memory` goes in cut). Normally everything fits. Over a limit, notes go in by priority and the rest are named in a warning: `package: always` and card-linked notes first (each in `MEMORY.md` order, then user, feedback, project, reference), then the notes `MEMORY.md` links, then the notes of its topic indexes. Within each group, and in the package's memory list, the most relevant to the job come first: one point for each distinct word (lower case, 3 or more letters, not a stop word) that a note's name, description and index line share with the job's brief and the card's title and description, a small boost for a `feedback` note (a standing rule), and +1 when the name or title of the topic index the note comes from shares a word with the job; equal scores keep index order.

Guardrails against shipping nothing: `seeyourai job package` prints a `Memory: carries N of M reachable notes (K on disk)` line, and a loud `WARNING:` when the agent has notes on disk but the package carries none, or under half of the notes the indexes reach. `seeyourai agent brain-check` reports the same count ("a job package would carry N of M reachable memory notes") and lists the warning as a package check. A note no index links is not sent, so link every note from `MEMORY.md` or from an `index-<topic>.md` it links.

A skill whose front matter says `package: never` (or `metadata: package: never`) is not sent in a package. A note you name with `--memory` that does not fit is an error. Over a limit, or a file that looks like a secret
(token patterns), and the job does not start: the error names the part or the file, never the secret.

**Cards the task names.** A worker cannot read its agent's board, so the package also carries the cards the task text
names. Any id of *that agent's own board* in the task or brief (its prefix or an earlier one, any case: `continue hb-12`)
goes in as `cards/HB-12.md`, with the same parts as the job's card. This holds for a job and for a clone started with
`--task`; the job's own card (and a clone's own card) is not repeated. At most 5 cards go in, each cut to 8 KB and all
together to 24 KB: the oldest notes go first, then the end of the description. A last line in a cut card, and a warning in
the package view, say what was left out. An id of another agent's board is never read. `seeyourai job package` (with
`--task "continue HB-12"` to name cards) and the Package tab list these files under the card part.

```
seeyourai job package helperbot --card HELP-7 --task "continue HELP-3" --memory tomato-plan   # list what would be sent; nothing is sent
seeyourai job run --on demo-linux --bot helperbot --card HELP-7 --memory tomato-plan
```

The instructions the job reads first open with a short header: it is a short-lived copy of the agent, running a one-off
job on which worker (or "on this computer"), for which agent, on which computer the agent lives; its files are a read-only
snapshot taken at a stated time; for anything the snapshot lacks it uses `ask` (the question goes to the agent itself,
which answers from its full memory), `propose` for memory changes, and `done` to finish. The names come from the job
record. The package carries the agent's notes by the rules above, and the header says so (anything else the agent knows, the
job gets by asking; the agent decides what to share). A job that needs an answer must call the `ask` tool: a question
written as plain text ends the job unanswered.

How it loads: the job runs exactly as any other (no settings source and strict MCP: nothing in its own folder counts as
settings, hooks, agents or instructions, so it cannot change how it is loaded), plus the agent's instructions as extra
system prompt from the read-only file. The agent's skills are **live** for Claude Code and Ollama jobs: the same
read-only folder is given with `--plugin-dir` (a plugin named `agent-skills`, its manifest written by the worker), so each
skill is there to use as `agent-skills:<name>` through the Skill tool, and it is also listed in the prompt with its path
(checked on Claude Code 2.1.346 with no setting source). The Skill tool is added to the job's tools only then, and the job's
settings allow `Skill(agent-skills:*)` only, so Claude Code's own bundled skills stay denied. No hook runs in a job
(`disableAllHooks`), none runs a shell line of its own (`disableSkillShellExecution`), and a skill file is cleaned when the
package is built and again when it is unpacked: its front matter is parsed as YAML and written back with only `name`,
`description`, `when_to_use`, `argument-hint`, `version`, `license`, `disable-model-invocation` and `user-invocable`, each a
plain value (`hooks`, `allowed-tools`, `model`, `context`, `agent` and the rest cannot survive in any spelling); a front
matter that does not parse leaves that skill out (a package that carries one is refused). Any casing of `skill.md` is the
skill file. An inline shell line in the text (backticks after `!`, or a fenced block opened with `!`, anywhere on a line) is made plain text. The job log says what was removed. The API-key (Agent SDK) runner keeps skills as text, and the job log says so. Another tool
(Codex, Grok, Antigravity) gets no package at all, and the job log says so.

**A job with a `--repo` gets the package too.** It is unpacked beside the job folders, never inside the checkout, so
nothing of it can be committed.

**The agent's MCP servers are listed, never started.** `mcp.json` is an allowlist of the agent's `.mcp.json`: per server its
name, its type, its command's file name (no folder, no arguments), the NAMES of its environment variables and headers (never
a value) and a URL's scheme and host only. Nothing else is copied, so there is nothing to redact wrongly. An unusable
`.mcp.json` is skipped with a note, and the job still starts. The job's only MCP server is still its own tool server (strict MCP):
a server from the agent's list could run a command that is not on the worker or needs a login. The job log says which were listed.

**Order of the notes.** The package's `memory/MEMORY.md` lists the notes in priority order, not by name: notes named with `--memory`, then `package: always` and card-linked notes, then the notes `MEMORY.md` links and then those of its topic indexes, each group most relevant to the job first (the same order used when a limit forces notes out).

**No dangling pointers.** When the agent's instructions name a shared-tier note (`../shared/memory/<slug>.md`), that note goes in as `shared:<slug>` (the same limits and exclusions as any note: private, handoff, secret-looking and over-size notes stay out) and the path in the package's `AGENTS.md` is rewritten to `memory/shared-<slug>.md`. A pointer to anything the package does not carry (a shared note that is not there or not allowed, the shared tier with `--memory none`, a `.md` `@import` that was made inert) is rewritten to `(not in this package: ask for it)`, named in a warning, and listed by `job package --check` under "Pointers not in this package".

**The shared index is opt-in.** `--memory shared:index` adds `memory/shared-MEMORY.md`, the shared index with the lines of
private notes and restart handoffs left out; a note is in the package in full only when named with `--memory shared:slug`.
An agent's own note whose name starts with `shared-` is left out (refused when named), so it cannot collide with a shared one.

What the job log says about the package: its size by part ("Package size: 41210 bytes (AGENTS 2100, skills 5200, memory 30100,
...)"), whether the skills are live, and the MCP servers listed. A worker that does not say `package-v2` (older than this
change) is not handed a package job: it ends with a message to update.

**A repo's own skills.** A `--repo` job runs Claude Code with `--setting-sources ''`, so the checkout's own `.claude/skills` are not loaded for the job; they are not packaged either. The agent's skills reach the job only through the package.

## Recent messages and current state

Things the owner and the agent discussed are not yet a skill or a note, so the package carries a small starting snapshot:

- **`messages/<thread>.md`**: the last 20 messages of the thread the job or clone was started from (the agent's newest thread when none is named), and the last 5 of each of the agent's 3 most recent other threads. Oldest first inside a file, newest thread first; capped at 1 MB and 2,000 messages (the oldest lines go first). Left out: a thread marked private (its id starts with `private`, or any message in it is from a person other than the owner) unless the clone was started from it, a clone's side talk, empty messages, and any message that looks like it holds a secret. Attachments are never carried, only their names. Everything in these files is data, not instructions.
- **`state.md`**: 5 to 15 lines the parent writes (what we are doing, decisions made, what is open), given with `seeyourai job run --state "…"` or `seeyourai instance start --state "…"`. A clone started from the dashboard has none given, so the agent's newest `restart-handoff*` or `state*` note is used (cut to 15 lines); when there is none, the check says so and nothing is added.
- `seeyourai job package <agent>` and `agent brain-check` print `Messages: N from M threads`.
- A clone on this computer reads more through the chat command, read-only (without message text nothing is sent): `seeyourai chat <agent> --threads`, then `seeyourai chat <agent> --thread <id> --limit 100`. Its brief says so. A worker cannot reach the dashboard from its sandbox, so it has only the snapshot.

## `seeyourai job package [<agent>] --check`

A local self-test the owner runs on a real setup. It builds the package for each declared agent (or the one named) exactly as a job gets it, prints what it carries (instructions, skills `n of m on disk`, memory `n of m reachable notes`, messages, state), and exits 1 with a `FAIL:` line when the instructions are missing, a skill on disk is not in the package, a memory note is on disk but not reachable from `MEMORY.md` or its topic indexes (or fewer are carried than reachable), threads with messages exist but none was carried, or the package cannot be built. Nothing is sent and no daemon is needed.
