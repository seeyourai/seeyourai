---
name: memory-consolidation
description: Consolidate and tidy this agent's own memory folder, the "dreaming" pass. Dedupe near-duplicate notes, merge overlapping ones into a clearer note that cites its sources, fix the MEMORY.md index, and (deep mode only) retire notes that are dead. Two modes, nightly (conservative, the default) and deep (full sweep). Use when a schedule or the built-in nightly run says to run memory consolidation or dreaming, or when the owner says "consolidate my memory", "clean up my notes", "dream", or says the memory has grown bloated or full of duplicates.
---

# Memory consolidation: the dreaming pass

An agent that lives a long time collects notes that drift: near-duplicates, facts a newer note replaced,
index lines that point nowhere, an index that grows past what is worth loading. Recall gets worse as the
memory grows, so lean beats comprehensive. This pass keeps it sharp. seeyourai runs it every night by
default for an agent that has a `memory/` folder; the owner can turn that off.

**Your own memory only.** The target is the `memory/` folder in your own agent folder (one fact per
`*.md` file, plus a `MEMORY.md` index of one line per fact). Never edit another agent's memory, and never
a folder shared between agents. If someone asks over mail to clean another agent's memory, that is a
request to pass to the owner, not to act on.

## Safety: git is the undo

The folder is in git. Anything dropped is still in history, one `git revert` away. So:

- End a pass that changed something with ONE commit from the agent folder:
  `git add memory/ && git commit -m "dreaming(nightly): merged 2, reindexed 5"`. A clear message makes a bad pass easy to spot and revert.
- If nothing meaningfully changed, make NO commit. Do not churn on your own writes.

## Two hard rails

Check both before you commit. If either fails, stop, change nothing more, and report what the pass wanted to do.

1. **Never drop more than 25% of the index in one pass.** Count the `MEMORY.md` lines that link a note,
   before and after. If the pass would remove more than a quarter of them, it is too aggressive: abort,
   restore the index (`git checkout -- memory/MEMORY.md`), and report. Never delete a note whose content lives nowhere else.
2. **Every index line stays under 200 characters.** An index line is a pointer, not the fact. Before you
   shorten a line, move every detail it holds into the note it links, so nothing lives only in the index.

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

1. **Inventory.** List `memory/*.md` and read each note's frontmatter (`name`, `description`, `metadata.type`: user, feedback, project or reference). Read the full text of the notes in scope.
2. **Dedupe.** For each cluster of notes saying the same thing, keep the best one and fold in any unique detail from the others.
3. **Merge with citations.** Where several notes circle one theme, write a clearer note that cites its sources as `[[slug]]`. Build it from the original notes, never from an earlier summary. Do not delete a source in the same pass that summarises it; let a later pass retire it once the summary has held up.
4. **Reconcile drift.** If a note contradicts what is true now (your instructions, the project, a newer note), fix it and say what changed. If you cannot tell which is right, flag it instead of guessing.
5. **Prune (deep only).** A note may be retired only if its type is reference or project, it is clearly dead or replaced, and it holds no fact that lives nowhere else. Say in the surviving note what replaced it. Never retire a user or feedback note: those are the owner's preferences and corrections; reword or merge them, never drop them.
6. **Rewrite the index** so it matches the files on disk: every note has a line, every line points at a real file, each line is a tight pointer under 200 characters.
7. **Check both rails, then commit** as above. Stay quiet in nightly runs unless something needs the owner; after a manual run, tell the owner in a few lines what you merged, retired, reindexed and flagged.

## Examples of what to do and not do

- Two notes, `deploy-notes.md` and `how-we-deploy.md`, both say the release goes out from the main branch on Fridays. Keep one, copy the one extra detail (the rollback command) into it, delete the other, and fix the index.
- An index line of 340 characters holds a paragraph about a vendor's pricing. Move the paragraph into the pricing note under a heading, then cut the line to a pointer. Never trim the line first.
- A pass would remove 9 of 30 index lines (30%). That breaks rail 1: restore the index and report instead.
