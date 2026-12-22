# Work the queue: leave ready cards to be worked overnight

*Experimental. [Workers](WORKERS.md) is the reference; this page is one part of it.*

Instead of pressing Run now on each card, you can hand an agent's board to a run that takes the ready cards one after another, within a budget, and tells you once at the end.

**A card is ready** when it is in To Do, is not an idea, is not assigned to you, is not blocked (no `blocked` or `needs-you` label, and every card it depends on is Done), **and has the label `ready`**. Nothing runs off the queue unless you marked it. The run takes ready cards from the top of the queue down, and skips a card that already has an open job.

**What a card may say** about its job, with labels (`seeyourai board edit <id> --labels ...`, or on the card's page). They mean what the same words mean to `seeyourai job run`, for the queue, for **Run now** and for `job run --card`:

| Label | Meaning |
|---|---|
| `repo:<owner/name>` or `repo:<https URL>` | The repo to build in; `owner/name` is on GitHub. Its commits come back as with `job run --repo`. |
| `ref:<branch>` | The branch, tag or commit to start from. Needs a `repo:` label. |
| `tier:<level>` | `frontier`, `flagship`, `workhorse`, `small` or `local`. A queued card that says nothing is a `workhorse` job. |
| `model:<name>` | An exact model, for example `model:opus`. If a card has both, `model:` wins over `tier:`. |
| `on:<computer>` | The computer to run on. Without it, the dashboard picks one. |
| `runner:agent-sdk`, `budget:<USD>`, `turns:<n>` | Bill an API key, and lower that job's caps. |

A complete card that the queue can build:

```
seeyourai board add "Fix the call button on a phone" \
  --why "The owner: the call button does nothing on my phone" \
  --description "Tapping Call on a phone does nothing. Make it start the call, add a test that fails without the fix, run the tests and commit." \
  --labels "ready,bug,repo:example-org/demo-app,ref:main,model:opus,on:demo-linux"
```

Before you press it, the Run now box says what the labels build ("Builds <repo> at <ref>"), and a card changed since then is not started. A `repo:`, `ref:` or `model:` label that is wrong or given twice with different values, or a `tier:` label that names no level, is never guessed at: the queue skips the card and names the reason in the summary, and Run now says it. What a `job run --card` command says itself wins: `--repo` sets aside both `repo:` and `ref:`, and `--tier`, `--model` or `--harness` sets aside `model:` and `tier:`. A label cannot hold a sign-in; the computer that runs the job uses its own git sign-in.

**A label is never a permission.** An agent can write the labels of its own cards, so a repo named by a label gives a job no more than the agent could start itself with `job run`:

- The job counts as the agent's own work, even in a run you started or when you press Run now: what it proposes for the agent's memory waits for you.
- On this computer, the queue runs such a card only if you marked this computer [trusted](WORKERS.md#trusted-computers). Otherwise it goes to a worker, or is skipped with that reason. Run now, your own press on one card, still may.
- It never gets a setup command (`--setup`), web search (`--web`) or a network host that is not on your allowed list, even when a `job run --card` asks for one: name the repo with `--repo` for that. No label can ask for any of them. The repo's own `.seeyourai/job.json` follows the same rules as for any job.

**Start it** on the agent's Board page (the Work the queue box above the lanes) or at your terminal:

```
seeyourai queue work [--bot NAME] [--slots 2] [--window overnight] [--max-jobs 10] [--max-hours H] [--max-usd 10] [--stop-at-plan 90]
seeyourai queue status
seeyourai queue stop
```

| Choice | Default | Meaning |
|---|---|---|
| `--bot` | the main agent | Whose board to work. Only that agent's own board, as for Run now. |
| `--slots` | 2 (1 to 6) | Jobs at once. When one ends, the next ready card is taken. |
| `--window` | `overnight` | `now`, `overnight` (22:00 to 07:00, this computer's local time), or `HH:MM-HH:MM`. A window that has not opened yet waits for it. |
| `--max-jobs` | 10 | Most cards taken in the run. |
| `--max-hours` | the window; 8 for `now` | Most hours of taking cards, from when it starts. |
| `--max-usd` | 10 | Most the API-key jobs of the run may spend in all. A key job is taken only if its cap (the card's `budget:` label, the agent's setting, else $5, never above your own ceiling for key jobs) fits in what is left, and the job is refused again when it is made if its real cap would not fit; `0` means no key job at all. |
| `--stop-at-plan` | 90 | Take no card for a computer once the week of the Claude account its jobs use has been used this far. A worker's number is the one it last reported (at most 15 minutes old). The run goes on with cards for other computers, and stops when only cards for a full one are left. A plan that is not known does not stop anything, and `queue status` says "not known". Cards that run on an API key or another AI tool do not use that plan and are not held. |

Each card becomes a normal Run now job: the card moves to In Progress, it runs where the card's `on:` label says (else where the dashboard picks), with the runner and caps of that card. When the budget, the hours, the window or the plan says stop, it takes no new card and lets the running jobs finish. `queue stop` does the same on request.

**One message.** The jobs of a run send you no notice of their own. The card's agent gets the same "job ended" mail as for any job, as each one ends, so it can look at the work. When the run has ended and its jobs have finished, you get **one summary** through the agent's own channel: what ran, what is blocked, failed or waiting for your answer, what was skipped and why, the API key spend, and why it stopped. A summary that falls in quiet hours (21:30 to 07:00) waits until they end. A job whose worker lost its connection counts as failed in the summary; if its end arrives later ([A lost connection](WORKERS.md#a-lost-connection)), its card gets a new closing note, but the summary is not sent again.

**Who may start it.** Only the owner, as for Run now: a signed-in owner session on the dashboard, or the owner at the terminal. Jobs on this computer follow the Terminal switch too. A job billed to an API key is allowed in a run only when it was started from an owner session where sign-in is required; otherwise those cards are skipped and named in the summary. An agent, a worker or a limited device cannot start the queue. A device at No Terminal or above can look at the status and stop it; starting needs the owner. It never takes a card assigned to you, and never works a board other than the one named. A card whose dependencies finish while the run is going is picked up then, not before. A run stops taking cards (running jobs finish) when what let it start changes after the start: the Terminal is turned off for this computer, sign-in is turned off (after a start made with it on), or every Owner device is signed out at once ("sign out all owners"), or the dashboard password or PIN is changed. The starting session itself may end right away (the terminal command signs out after it starts the run); that does not stop it. A run keeps working while a job is still running, so a card that becomes ready then is taken; it ends as empty only when nothing is running and nothing is ready. A run that is still waiting for its window a day after it was started ends without doing anything.

**It survives a restart.** The run is kept in `queue/work.json` in the seeyourai home (readable by you only; a file that does not look like a run this version could have made is ignored) and carries on after the dashboard restarts; a new run waits until the last run's summary has been sent; a run that was started cannot be changed, only stopped and started again.
