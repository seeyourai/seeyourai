---
name: brain-tidy
description: Tidy an agent's brain so it starts small and stays accurate: shorten the memory index, move detail into fact files, mark stale handoffs, keep the start-of-session load small. Use when asked to tidy, audit or clean up a brain or memory, when the brain feels bloated, or when `seeyourai agent brain-check` warns about start-up size, the memory index or memory notes.
---

# Tidy a brain

An agent reads its instructions, every file they `@`-import, and the top of its memory index at the
start of every session. Everything there is paid for on every turn, so keep it small. Aim for about
20 KB in total; `brain-check` warns over 50 KB.

Know the limits: an `@`-import loads the **whole** file, however long. Only the auto-memory index
(`MEMORY.md`) is cut, after its first 200 lines or 25 KB. A long import is never trimmed for you.

## Steps

1. **Measure.** Run `seeyourai agent brain-check <agent>` and read each warning (start-up size,
   memory index, memory note, plus the skill and reference checks). Note the sizes: `wc -c` on the
   instructions file, each import, and `memory/MEMORY.md`. This is the "before".
2. **Shorten the index, never losing a fact.** The index is a table of contents: one line per fact,
   `- [Title](file.md) - one-line hook`, under 200 characters. For each longer line:
   - Open the note it links to (make one with frontmatter if the line links to nothing).
   - Move every detail from the line that is not already in the note into the note's body, with its date.
     Search for the idea, not the exact sentence; finding nothing means "open the note and read it".
   - Only then replace the line with the short form. A detail left only in the index is lost.
3. **Mark stale notes as stale.** A handoff or status note for work that is done: say so in the hook
   ("stale since 03-02, see the board"), or move it off the index if the owner agrees. Do not delete
   what git does not already hold.
4. **Fix the rest of the warnings.** Index lines that link to missing notes: delete the line or write
   the note. Notes missing from the index: add a line. Notes with no frontmatter: add `name`,
   `description` and `metadata.type` (user, feedback, project or reference).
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

## Rules

- Tidy your own agent. For another agent's brain, report the fixes to its owner instead.
- Never touch `.env`, MCP config, settings or launch commands, and never edit a generated file.
- Do not delete anything git does not already hold.
