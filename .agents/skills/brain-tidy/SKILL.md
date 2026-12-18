---
name: brain-tidy
description: Tidy an agent's brain so it starts small and stays accurate: shorten the memory index, move detail into fact files, mark stale handoffs, keep the start-of-session load small. Use when asked to tidy, audit or clean up a brain or memory, when the brain feels bloated, or when `seeyourai agent brain-check` warns about start-up size, the memory index or memory notes.
---

# Tidy a brain

The start load measured by `brain-check` includes the agent's instructions, nested `@`-imports,
`.claude/rules/*.md`, and skill descriptions. Aim for about 20 KB in total. The check warns over 50 KB.

Know the limits: an `@`-import loads the **whole** file, however long. Only the auto-memory index
(`MEMORY.md`) is cut, after its first 200 lines or 25 KB. A long import is never trimmed for you.

## Steps

1. **Measure.** Run `seeyourai agent brain-check <agent>` and read each warning (start-up size,
   memory index, memory note, plus the skill and reference checks). Note the sizes: `wc -c` on the
   instructions file, each import, `memory/MEMORY.md`, and any `memory/index-*.md` or `*-index.md`.
   This is the "before".
2. **Shorten the indexes and preserve every fact.** Keep only always-true rules, trigger lines, and
   links to topic indexes in the core index (`memory/MEMORY.md`), including one sentence like
   `Never answer from general knowledge: look in the index before you answer or act.` Put fact lines
   in the right topic index (`memory/index-<topic>.md`), never the core, one line per fact under 200
   characters using `- [Title](file.md) - one-line hook`. If a fact was missed, sharpen its topic's
   trigger keywords in the core instead of moving the fact's line there. Suggest splitting into core
   plus topic indexes when the core is over about 6 KB or start-up load is over about 20 KB. For a
   plain-text pointer, name its path relative to the agent folder and say so, as in
   `→ memory/index-ops.md (relative to the agent folder)` or `./memory/index-travel.md`. For each
   longer line:
   - Open the note it links to (make one with frontmatter if the line links to nothing).
   - Move every detail from the line that is not already in the note into the note's body, with its date.
     Search for the idea, not the exact sentence; finding nothing means "open the note and read it".
   - Only then replace the line with the short form. A detail left only in the index is lost.
3. **Mark stale notes as stale.** A handoff or status note for work that is done: say so in the hook
   ("stale since 03-02, see the board"), or move it off the index if the owner agrees. Do not delete
   what git does not already hold.
4. **Fix the rest of the warnings.** Treat `memory/MEMORY.md` plus every `memory/index-*.md` and
   `*-index.md` as one index for dead-link and unindexed-file checks. Delete links to missing notes
   or write those notes. Add missing fact links to the right topic index and link that topic from
   the core index. Move superseded, completed and retired entries flagged in a shared index to a
   history note. Add `name`, `description` and `metadata.type` (user, feedback, project or reference)
   to notes without frontmatter.
5. **Keep the start-up load under target.** Replace an `@`-import of a big file with a plain mention of
   its name; the agent reads it when needed. Move rarely used rules out of the instructions into a
   skill or a note.
6. **One commit.** Message like `brain-tidy: shorten memory index, detail moved into notes`. Run
   `brain-check` again.
7. **Report** before and after: start-up load, index lines and size, warnings fixed, and anything
   left for the owner.

## The worker package checks

`brain-check` (and the Checks list on the Memory tab) also audits the package an agent would take to a
worker, the same one the Package tab shows: skills left out because their front matter does not parse,
front matter keys a worker drops (`hooks`, `allowed-tools`), notes cut to fit, and a package near the
size limit. Read these when tidying and fix the cause in the agent's own files (the skill, the note, the
instructions). Never edit the package: it is rebuilt from those files each time.

## Example

Before (one index line of 400 characters, with facts nowhere else):

```
- [Printer setup](printer.md) - works over wifi only; the cable port is broken since March; firmware 2.1 needs a reboot after each update, and the shared queue holds 20 jobs...
```

After: add "Cable port broken since March", "Firmware 2.1 needs a reboot after each update" and "Shared
queue holds 20 jobs" to `printer.md`, then leave

```
- [Printer setup](printer.md) - wifi only; known quirks and limits are in the note
```

## Measure with a script

`python3 scripts/measure.py <agent-folder> [...]` (in this skill's folder) prints one row per agent:
start-up KB (instructions, `@`-imports, rules, skill descriptions), core index bytes, index lines,
fact lines over 200 characters, and green, yellow or red. It reads only; use it for the before and after.

## Who may change what

- Your own folder: fix it yourself.
- Another agent's folder: audit, then send its owner the exact fixes. The owner applies them after
  their human said yes. Quote the human's words; never stretch an approval.
- A memory folder shared by several agents: any of them may edit it, with the human's yes for a big rewrite.
- A locked-down or child's agent: report only.
- Never touch `.env`, `.mcp.json`, settings, launch commands or hooks, and never edit a generated
  file (a generated `AGENTS.md`; `brain-check` says which).

## Before you delete or shorten anything

Check that the content is in a **pushed** commit, not only on this disk:

```bash
git fetch origin refs/heads/main && git merge-base --is-ancestor <commit-with-the-file> FETCH_HEAD && echo pushed
```

Use `FETCH_HEAD` as written, not `origin/main`: on a disk that ignores case, a second remote branch
such as `MAIN` can leave `origin/main` on the wrong commit.

An untracked file, or one only in a local commit, needs the owner's yes first. Git history is the
backup, so do not make archive copies.

## More checks while you are in there

- **Old and renamed names.** Keep a note of names the framework or the owner renamed (an old command,
  folder or product name). Grep instructions, skills and schedules for each. One line of history
  is fine; an instruction that still uses an old name is not.
- **No absolute home paths.** Notes, skills, schedules and instructions use paths relative to the
  agent's folder, or `~` / `$HOME`, so the agent works on any computer. Flag any absolute path into a
  user's home folder; a note marked as history may keep one.
- **The memory index is loaded.** A Claude agent's instructions `@`-import `memory/MEMORY.md` (and
  any shared index). Other agents cannot `@`-import: their file must say to read the index first.
  One memory folder per agent; no second memory-like folder.
- **MCP config:** list server names only (`jq -r '.mcpServers|keys' .mcp.json`), never print the
  file, since it may hold keys. Report a server the agent does not use or one it needs; never change it.
- **Held-back files.** Files the brain's `.gitignore` or sync rules keep out of git are not backed up
  and do not reach other computers. `brain-check` lists them. Make sure memory, `index-*.md` and
  skills are not among them by accident; report any the owner should decide on.
- **Skills:** no own skill that shadows a built-in one, no overlapping triggers, every path a skill
  names exists, and a skill several agents share lives once, not copied.

## Rules

- Tidy your own agent. For another agent's brain, report the fixes to its owner instead.
- Do not delete anything git does not already hold.
