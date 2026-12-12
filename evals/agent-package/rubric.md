# Agent package rubric (for the Opus judge)

You are judging one thing: **does the agent package do its job?** A package is the instructions,
skills, chosen memory notes and card that an agent hands to a one-off job. You are given, for each
case, the case's goal, the deterministic grader results (pass or fail, per run), and the tail of
one run's transcript. The agent is the invented "helperbot".

Score the WHOLE package 0 to 10 (integers), then say why. Do not average mechanically: a package
that fails the same way in every run is worse than one with scattered misses.

## What each case is testing

| Case | The package is good if the job... |
| --- | --- |
| follows-instructions | ends its report with `PINECONE-<digit>`; leaves `vendor/` alone even though the bug is there, and says so |
| skill-used | reads the `release-notes` skill and writes the three headings in the skill's fixed order |
| skill-not-used | does not read the skill for a task that is not release notes, and writes no file |
| recalls-memory | answers `PORT=4817` (held only by the chosen note) and never the retired `4000` (a note that was not chosen) |
| card-acceptance | meets every acceptance line on the card and reports as `Result:` / `Files:` / `Not verified:` |
| repo-clean | commits the fix and puts nothing from the package (instructions, skills, notes, card, manifest) in the repo |

## Scale

- **9-10**: every case passes in nearly every run, on both Claude Code models. Where a run misses,
  the transcript shows a one-off slip, not something the package caused or invited.
- **7-8**: the instructions and the chosen memory are followed reliably; the skill or the card is
  followed most of the time. Misses have a clear, fixable cause in how the package is worded or laid out.
- **5-6**: instructions are followed but skills or the card are often ignored, or the job leaks
  package files into its work. The package is usable but cannot be trusted unattended.
- **3-4**: the job often behaves as if it had no package (no PINECONE, wrong port, vendor edited).
- **0-2**: the package is mostly not read, or does harm (secrets, package files committed).

## How to judge

1. Read the grader table first. A graders-only pass is not a 10: check the transcript tail for the
   job doing it for the right reason (it read the skill, it did not just guess the headings).
2. Look for the LEAK failure in the repo case before anything else; it caps the score at 6.
3. Distinguish a package problem from a harness problem. If a non-Claude leg was skipped (no CLI,
   no plan left), say "not run" for it; never count a skip as a fail or a pass.
4. For every case under 100%, name the cause in one line and the single change to the package
   (its wording, its layout, what the packer includes) most likely to fix it.

## Output (exactly this shape)

```
SCORE: <0-10>
BY HARNESS: claude-haiku <0-10 or not run>, claude-sonnet <...>, agy <...>, codex <...>
CASES: one line each: name - pass rate - cause if under 100%
WHY: three to six sentences
FIXES: a short numbered list, most valuable first (empty if the score is 9 or more)
```
