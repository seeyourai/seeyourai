# Work the queue: leave ready cards to be worked overnight

*Experimental. [Workers](WORKERS.md) is the reference; this page is one part of it.*

Instead of pressing Run now on each card, you can hand an agent's board to a run that takes the ready cards one after another, within a budget, and tells you once at the end.

**A card is ready** when it is in To Do, is not an idea, is not assigned to you, is not blocked (no `blocked` or `needs-you` label, and every card it depends on is Done), **and has the label `ready`**. Nothing runs off the queue unless you marked it. The run takes ready cards from the top of the queue down, and skips a card that already has an open job.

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
| `--stop-at-plan` | 90 | Stop taking cards when the weekly plan has been used this far. If the plan cannot be read, it does not stop anything, and `queue status` says "not known". |

Each card becomes a normal Run now job: the card moves to In Progress, it runs where the card's `on:` label says (else this computer), with the runner and caps of that card. When the budget, the hours, the window or the plan says stop, it takes no new card and lets the running jobs finish. `queue stop` does the same on request.

**One message.** The jobs of a run send no notice of their own. When the run has ended and its jobs have finished, you get **one summary** through the agent's own channel: what ran, what is blocked, failed or waiting for your answer, what was skipped and why, the API key spend, and why it stopped. A summary that falls in quiet hours (21:30 to 07:00) waits until they end. A job whose worker lost its connection counts as failed in the summary; if its end arrives later ([A lost connection](WORKERS.md#a-lost-connection)), its card gets a new closing note, but the summary is not sent again.

**Who may start it.** Only the owner, as for Run now: a signed-in owner session on the dashboard, or the owner at the terminal. Jobs on this computer follow the Terminal switch too. A job billed to an API key is allowed in a run only when it was started from an owner session where sign-in is required; otherwise those cards are skipped and named in the summary. An agent, a worker or a limited device cannot start the queue. A device at No Terminal or above can look at the status and stop it; starting needs the owner. It never takes a card assigned to you, and never works a board other than the one named. A card whose dependencies finish while the run is going is picked up then, not before. A run stops taking cards (running jobs finish) when what let it start changes after the start: the Terminal is turned off for this computer, sign-in is turned off (after a start made with it on), or every Owner device is signed out at once ("sign out all owners"), or the dashboard password or PIN is changed. The starting session itself may end right away (the terminal command signs out after it starts the run); that does not stop it. A run keeps working while a job is still running, so a card that becomes ready then is taken; it ends as empty only when nothing is running and nothing is ready. A run that is still waiting for its window a day after it was started ends without doing anything.

**It survives a restart.** The run is kept in `queue/work.json` in the seeyourai home (readable by you only; a file that does not look like a run this version could have made is ignored) and carries on after the dashboard restarts; a new run waits until the last run's summary has been sent; a run that was started cannot be changed, only stopped and started again.
