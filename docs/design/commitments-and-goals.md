# Commitments and goals

Status: part 1 built: the card keys, `board commit | snooze | drop | quiet`, the owner check, and the card's Done,
Later and Drop on the dashboard ([USING](../USING.md#the-board-tab)). The owner check now goes by message: the harness has
no record of which message started a turn, so the agent names the message (`--from <id>`) and the harness accepts it
only if this agent's saved web chat holds it as the owner's own, from the last 7 days (lib/bot/commitment-owner.ts):
typed or spoken (the server marks a line a program made, `auto`), written in a session at the Owner level (`level`),
and naming the owner's person record once there is one. Its latest edit is quoted, and every edit passes the same
check. Changes to a commitment are the owner's signed-in session on the dashboard, and only the agent itself on the
command line; the writer decides on the card it found, inside the board's turn. Telegram messages are refused until one is saved with a sender the harness recorded. Not
built yet (part 2): the due check and nudges, the dream backstop and its store, the morning line, and Home's own
commitments line. All names are examples (`helperbot`, `owner@example.com`).

## The problem

The owner tells helperbot in chat: "the shed is built; next I have to book the
electrician." Three weeks later nobody has asked about it. The step lived in one message, and maybe a
`next:` line in a note. Nothing tracked it, so nothing brought it back.

A good colleague would have asked once, a few days later: "Did the electrician get booked?"
This design gives agents that habit, without making them nags and without making the owner approve
things.

## What the owner sees

- **When something new is tracked:** one line in the morning, "Keeping track of 2 things you said
  you'd do: book the electrician (Fri), renew the domain (Mon)". One line for all agents, and only on a
  morning when something changed. Tap one to change its date or drop it.
- **When one is due:** one message from the agent, in its own words: "Did the electrician get
  booked?" Reply "done", "next week", "drop it" or "stop asking", or tap the same on the card.
- **Nothing else.** No approval to start tracking, no reminder of the reminder, nothing in quiet hours.

## Three kinds of future action

| Kind | Example | Where it goes |
|---|---|---|
| At a time | "remind me Friday at 9 to call the bank" | a one-shot schedule (exists today) |
| A promise with a rough date | "next I have to book the electrician" | a **commitment card** (this design) |
| Toward a goal | "get the shed ready as a workshop" | `goals.md` (later) |

Taken from OpenClaw's standing intents, which split future actions the same way.

## 1. A commitment is a board card

A card with the label `commitment` and a `due:` date. The owner already reads the board, and the
dashboard and command line already work on cards, so snooze, done and drop are card changes with one
history. Taken from Hermes's board, whose cards can wait for a deadline.

```yaml
---
id: HELP-41
title: Book the electrician for the shed
status: To Do
assignee: [you]      # who owes it: you (the owner) or the agent
labels: [commitment]
due: 2030-03-14      # extra key; the Backlog.md format ignores it
source: "web chat, 2030-03-07"
nudges: []           # written by the harness: date, and whether it was delivered
---
Said on 2030-03-07 in chat: "next I have to book the electrician".
```

Dates follow Hermes's rules: an unreadable date is refused, and a date alone means the start of that
day, so the nudge goes out when quiet hours end. With no date said, the agent picks one it can defend
("this week": the coming Friday) and writes why on the card. On Home, commitments get their own line,
**You said you'd…**, not "Waiting on you", which stays a few real asks.

### How a card gets made (no approval step)

1. **In the turn.** The agent runs `seeyourai board commit "<what>" --who you|agent --due <date>` and
   says so in one line ("I'll check in Friday"), so the owner can say "don't".
2. **Overnight, from the day's conversations.** The nightly dream reads the day's messages
   ([Dreaming reads the day](dreaming-reads-the-day.md)). It also lists open steps, and the harness
   adds a card for each that no card covers, **at most 5 a night**. This is the backstop for what the
   agent missed in the moment. A step the agent suggested and the owner agreed to ("yes, next") counts
   as the owner's.

Both other projects ask before creating anything (Hermes's suggestions wait for a yes). We differ on
purpose: a commitment card only adds, it is dropped with one tap, and an owner who sends off a lot of
work should not have to approve each one.

### Who can make one: the owner only

A card aimed at the owner can only come from **the owner's own words**: a message from the signed-in
owner on the dashboard, or from the owner's allowlisted Telegram account. The harness checks this,
not the prompt:

- `board commit --who you` is refused unless the current turn started from such a message.
- The backstop uses only those messages. Mail never counts, because its sender is self-declared, and
  neither do other people (including other members of the household), peer agents or job reports.
- An agent-owed card ("I'll look up the form") follows the same rule, because a due card becomes a
  prompt to the agent later.

Taken from OpenClaw, where only an authenticated owner can create a standing intent.

**A dropped step stays dropped.** The harness keeps a small store of steps it added and their outcome,
keyed by the source message and the step, so a dropped one is never added again. Taken from Hermes's
suggestion store.

## 2. When one is due: one nudge

The harness checks commitment cards every minute. When one is due:

1. **Quiet hours.** Nothing goes out inside `ALERT_QUIET_HOURS` (in the `ALERT_TIMEZONE` time zone,
   both existing settings); it waits for the end. The default is `22:00-07:00`, and the owner can
   change it. Taken from OpenClaw's active hours.
2. **One prompt to the agent**, delivered like a schedule (queued until the agent is idle, never
   twice): "Commitment HELP-41 is due: … Ask the owner about it once, in your own words, where you last
   talked. Then wait." If the agent already knows the answer (the owner said it was done in another
   thread), it replies `NO_REPLY` and nothing is sent. `NO_REPLY` is OpenClaw's.
3. The harness records the nudge and whether it was **delivered**. One that failed is retried once
   when the channel is back, and dropped after a day.

The owner's reply becomes a card change: "done" closes it, "next week" moves `due:`, "drop it" closes
it as dropped, and "stop asking" keeps the card open with nudges off (like Hermes's `ack`). OpenClaw
only cancels on an explicit command. We read plain words, because the owner talks by voice, and every
change shows on the card, so a misread is one tap to undo.

**An agent-owed commitment** does not message the owner when due: the agent is prompted to do it. Only
if it cannot does it say so, once.

### Limits the harness enforces

- **One nudge per due date**, then one "still open?" 7 days later, then nothing more. The card stays on
  Home. Taken from Hermes's and OpenClaw's alert once, remind once, then quiet.
- **One commitments message per owner per day, across all agents.** The computer the owner's
  dashboard runs on keeps the count; when several are due, the first agent's message lists them all.
- **At most 5 nudges per commitment, ever**, however often it is snoozed.
- **No waking a stopped or asleep agent** to nag.
- **Off** on locked-down agents unless the owner turns it on, and off for any agent with
  `BOT_COMMITMENTS=off`.

## First slice

This needs the dream's day reader to send each chunk to a model. Today that reader only counts. So it
ships in this order:

1. **Dreaming, step 3:** the day reader's model call (already the next piece of that design).
2. **Commitments:**
   - the card keys: `due:`, `source:`, `nudges:`;
   - `board commit`, `board snooze`, `board drop` and "stop asking", with the owner-only check;
   - the per-minute due check and every limit above;
   - the backstop: the dream adds cards from the owner's own messages, at most 5 a night, with the
     store of dropped steps and the morning line;
   - one paragraph in the built-in agent instructions on adding commitments in the turn.

## Later

- **Event reminders** ("when the electrician comes up, ask me"), with OpenClaw's rules as they are: a
  24-hour cooldown, at most 3 fires, expiry after 90 days, created and cancelled only by the owner, and
  matched without a model call.
- **Goals** (`memory/goals.md`): a short list of what the owner wants, each with a next step (a
  commitment card) and a review date, looked at in the Sunday dream. This is not `/goal`, which in both
  other projects means one session's objective.

## Tests

- **Cards:** the keys round-trip byte for byte, an unreadable date is refused, and a date alone is the
  start of the day.
- **Owner-only:**
  - `board commit --who you` in a turn started by mail, a peer agent, a job report or another person is
    refused;
  - the same from the signed-in owner works.
- **Due check (fake clock):**
  - not due before `due:`, one nudge after;
  - nothing in quiet hours, one at their end, in `ALERT_TIMEZONE`;
  - one "still open?" after 7 days, then none, and a cap of five nudges in all;
  - one message per owner per day across three agents;
  - a stopped agent is not woken;
  - a failed delivery is retried once and expires after a day;
  - with `NO_REPLY`, nothing is delivered but the nudge is still recorded.
- **Backstop:**
  - an owner's "next I have to …" makes one card, and an agent suggestion the owner agreed to makes one;
  - the same line from mail, another person, a peer agent or a job report makes none;
  - a dropped step is not added again;
  - a sixth new step in one night waits for the next night.
