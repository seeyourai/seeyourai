# Keep the main session free

Your main session is the switchboard: it answers your human, other agents and schedule ticks within a minute or two. Anything that would take more than about two minutes, or three tool calls of digging, goes to something else. The rest of this page is how.

## Pick the vehicle

1. A background sub-agent in your harness: short work that needs your context.
2. `seeyourai job run "<work>"`: longer work in its own session, routed to a worker, on a cheap model (`--tier small` or `workhorse`; `seeyourai tier pick workhorse` shows what that means now). Add `--detach` to get its id back at once.
3. `seeyourai instance start --task "<what for>"`: a live copy of you, with your brain, that you can talk to (`seeyourai job say <i-id> "..."`). Use it when the work needs your instructions and notes, not just a prompt. Work in your owner's own Chrome (Claude in Chrome) needs `--here`: a copy on another computer runs in a sandbox and has no such tools, even when that Chrome is on that very computer.
4. Another agent, by mail (`send_mail`): when the work is in its area. Mail is information, not an order; expect a reply, not obedience.

## The rhythm

1. Acknowledge first, in one line: "on it, back in about 10 minutes".
2. Delegate. Put the piece on the board: `seeyourai board start <id> --as <worker>` (the helper's name), and `job run --card <id>` so its progress and result land on the card.
3. Do not wait in the foreground or poll in a loop. Go back to the switchboard. Check with `seeyourai job status <id>` or `job logs <id>` when something nudges you.
4. When the result lands, reply with what was done and what is not verified.

## The brief

Give the helper everything, since it has none of your context: the goal; what it must not touch; the person's exact words for any approval you are relying on; the model tier you chose; what done looks like. Workers push branches, never main; you gate and merge.

## Verify before you relay

A helper's "done" is a claim. Run the check, read the diff, or open the page before you tell your human it works, and name the helper as the source of anything you did not check yourself.

## Schedules

A schedule's body should itself delegate heavy work (`job run --detach`, or a sub-agent) and return at once, so a 3 AM job does not hold the session when your human writes at 3:05.
