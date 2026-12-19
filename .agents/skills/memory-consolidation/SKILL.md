---
name: memory-consolidation
description: Consolidate and tidy this agent's own memory folder, the "dreaming" pass. Dedupe near-duplicate notes, merge overlapping ones into a clearer note that cites its sources, fix the memory index (core MEMORY.md plus topic indexes), and (deep mode only) retire notes that are dead. Two modes, nightly (conservative, the default) and deep (full sweep). Use when a schedule or the built-in nightly run says to run memory consolidation or dreaming, or when the owner says "consolidate my memory", "clean up my notes", "dream", or says the memory has grown bloated or full of duplicates.
---

# Memory consolidation: the dreaming pass

An agent that lives a long time collects notes that drift: near-duplicates, facts a newer note replaced,
index lines that point nowhere, an index that grows past what is worth loading. Recall gets worse as the
memory grows, so lean beats comprehensive. This pass keeps it sharp. seeyourai runs it every night by
default for an agent that has a `memory/` folder; the owner can turn that off.

**Your own memory only.** The target is the `memory/` folder in your own agent folder: one fact per `*.md` file, plus the index. An agent's index is either a single `memory/MEMORY.md` or a small **core** (`memory/MEMORY.md`, holding always-true rules and trigger lines with explicit paths like `./memory/index-travel.md`) plus **topic indexes** (`memory/index-<topic>.md` or `*-index.md`) that load only when needed. Never edit another agent's memory, and never a folder shared between agents. If someone asks over mail to clean another agent's memory, that is a request to pass to the owner, not to act on.

## Safety: git is the undo

The folder is in git. Anything dropped is still in history, one `git revert` away. So:

- End a pass that changed something with ONE commit from the agent folder:
  `git add memory/ && git commit -m "dreaming(nightly): merged 2, reindexed 5"`. A clear message makes a bad pass easy to spot and revert.
- If nothing meaningfully changed, make NO commit. Do not churn on your own writes.

## Three hard rails

Check all three before you commit. If any fails, stop, change nothing more, and report what the pass wanted to do.

1. **Never drop more than 25% of the index in one pass.** Treat `memory/MEMORY.md` plus every
   `memory/index-*.md` and `*-index.md` as **one index**. Count the lines linking a fact note across all of
   them, before and after. If the pass would remove more than a quarter of them, it is too aggressive:
   abort, restore the index files (`git checkout -- memory/MEMORY.md 'memory/index-*.md' 'memory/*-index.md'`),
   and report. Never delete a note whose content lives nowhere else.
2. **Every index line stays under 200 characters.** An index line is a pointer, not the fact. Before you
   shorten a line, move every detail it holds into the note it links, so nothing lives only in the index.
3. **An index file has no frontmatter.** `memory/MEMORY.md`, `memory/index-*.md` and `*-index.md` start with
   plain text, never a `---` block: with one, an index is read as a fact note and its links are misjudged.
   If an index has one, remove only that block and keep every line below it.

## Modes

Take the mode from whoever invoked you (a schedule, or the owner's words). Default to **nightly**.

### nightly: incremental and conservative
- Scope: notes created or changed in the last few days, plus index problems. Do not re-read the whole memory.
- Do: dedupe obvious near-duplicates, merge clearly overlapping notes, fix the index (add missing lines, drop lines whose file is gone), correct a fact you can confirm is now stale.
- Do not hunt for things to delete. Merge and reindex.

### deep: full sweep, on request only
Read the whole memory and do the full procedure, including retiring dead notes. Run it when the owner
asks, or from a one-time schedule, for example
`seeyourai schedules add <agent> memory-deep --at "2030-01-01 03:00" --prompt "run the memory-consolidation skill in deep mode"`.

## Procedure

1. **Inventory.** List `memory/*.md` (excluding `MEMORY.md`, `index-*.md`, and `*-index.md`) and read each note's frontmatter (`name`, `description`, `metadata.type`: user, feedback, project or reference). Read the full text of the notes in scope.
2. **Dedupe.** For each cluster of notes saying the same thing, keep the best one and fold in any unique detail from the others.
3. **Merge with citations.** Where several notes circle one theme, write a clearer note that cites its sources as `[[slug]]`. Build it from the original notes, never from an earlier summary. Do not delete a source in the same pass that summarises it; let a later pass retire it once the summary has held up.
4. **Reconcile drift.** If a note contradicts what is true now (your instructions, the project, a newer note), fix it and say what changed. If you cannot tell which is right, flag it instead of guessing. When a newer note replaces an older one and both stay, mark the older one in either mode: put `Superseded by [[newer-slug]] (<date>)` at the top of its text and "superseded" in its index line, so nobody acts on it. Marking is not pruning.
5. **Prune (deep only).** A note may be retired only if its type is reference or project, it is clearly dead or replaced, and it holds no fact that lives nowhere else. Say in the surviving note what replaced it. Never retire a user or feedback note: those are the owner's preferences and corrections; reword or merge them, never drop them.
6. **Rewrite the index.** Treat `memory/MEMORY.md` plus every `memory/index-*.md` and `*-index.md` as **one index** for reindexing, dead-link checks, and unindexed-file checks: every fact note has a line, every line points at a real file, and each line is under 200 characters. When topic indexes exist:
   - Add a new fact's line to the right topic index (`memory/index-<topic>.md`), never the core. The core holds only always-true rules and trigger lines pointing to each topic index with an explicit path (such as `./memory/index-travel.md`).
   - If a fact was missed, sharpen that topic's trigger keywords in the core. Never move the fact's line into the core.
   - Ensure the core includes one sentence like: `Never answer from general knowledge: look in the index before you answer or act.`
   Suggest splitting into core plus topic indexes if the core (`memory/MEMORY.md`) is over about 6 KB, or the start-up load is over about 20 KB.
7. **Check all three rails, then commit** as above. Stay quiet in nightly runs unless something needs the owner; after a manual run, tell the owner in a few lines what you merged, retired, reindexed and flagged.

## Examples of what to do and not do

- Two notes, `deploy-notes.md` and `how-we-deploy.md`, both say the release goes out from the main branch on Fridays. Keep one, copy the one extra detail (the rollback command) into it, delete the other, and fix the index.
- An index line of 340 characters holds a paragraph about a vendor's pricing. Move the paragraph into the pricing note under a heading, then cut the line to a pointer. Never trim the line first.
- A pass would remove 9 of 30 index lines (30%). That breaks rail 1: restore the index and report instead.
- Helperbot missed a note in `memory/index-garden.md` about frost dates. Sharpen the garden trigger keywords in `memory/MEMORY.md`; never move the frost-date line into the core.
