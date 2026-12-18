---
name: work-session
description: Keep working on one goal for hours without the owner, in repeated passes that each make one checked improvement. Use when asked to keep working, work overnight, work while they are away, or keep improving something until a set time.
---

# Work session: one goal, many passes, a stop time

Your session can end, restart or lose its context, so a long effort cannot live in your head. A schedule wakes you,
and one notes file carries the work from pass to pass.

## Set it up (before the owner leaves)

1. **Say it back in one line:** the goal, when you stop, and what they will find at the end. If something
   is unknown, ask only when a wrong guess would waste the whole session; else pick the likeliest, write it under
   Assumptions and go on. "Keep working" gives you no new permissions.
2. **Write the notes file** in your folder, for example `work/cake-menu.md`:

   ```markdown
   # Cake menu: work session, ends 2026-12-11 07:00
   **Schedules:** cake-menu-session, cake-menu-summary
   **Asked:** "Make the cake menu fit a phone, with every price, by the morning." (Alex, 21:55)
   **Goal:** a one-page menu that fits a phone and has every price.
   **Good enough when:** every cake has a price, and it reads well at phone width.
   **Not allowed:** sending it to anyone, changing prices.
   **Assumptions:** prices from the November note still hold.
   **Best version so far:** work/cake-menu-v3.html
   ## Passes
   - 1 (22:10) better: listed 14 cakes from the price note. Checked: 14 of 14 have a price.
   - 2 (22:40) no gain: tried two columns. Checked at phone width: names cut off. Kept v3.
   ## Next question
   - Do the long names wrap on a phone?
   ```

3. **Make two schedules:** the passes, with an end, and one wake-up for the summary (nothing else wakes you then):

   ```sh
   seeyourai schedules add <you> --title "Cake menu session" --cron "*/30 * * * *" --ends "2026-12-11 07:00" \
     --prompt "Work session: cake menu. Read work/cake-menu.md first, then do one pass as the work-session skill says."
   seeyourai schedules add <you> --title "Cake menu summary" --at "2026-12-11 07:00" \
     --prompt "The cake menu work session is over. Read work/cake-menu.md and send Alex the summary as the work-session skill says."
   ```

   Every 25 to 30 minutes suits most work. Leave more time when a pass waits on something slow.
4. **Start the first pass now.** Do not wait for the schedule.

## Each pass

1. Read the notes file first. Trust it over your memory of the last pass.
2. Is a line marked `running` and something of yours (a job, a helper) still at it? Leave it and stop here. If nothing
   is, that pass died: take it over.
3. Pick the one next step that helps the goal most, and add its line as `running`.
4. Do it in a new file beside the best version (`-v4`), never on top of it. Then **check it** against "Good enough when":
   run it, open it, count it, add it up. Not checked is not done.
5. Finish the line: `better` (it is now the best version) or `no gain` (keep the old one, say why), how you checked it and
   what came out. Then write the next question.

## Stop early

Remove the passes' schedule (`seeyourai schedules remove <you> <name>`) when:

- the goal is met, or
- the last three passes say `no gain`, or
- everything left needs the owner.

Never invent work to fill the time. If the owner is awake, send the summary now and remove its schedule too; at night
leave it, and it goes out at the stop time.

## At the end

When the summary schedule wakes you (or on stopping early), send one message: what they have now and where it is, what
you checked, what you did not, and the one decision you need, if any. Say which assumptions you made. Save only what will matter again (a fact, a
method that worked) to your memory; the rest stays in the notes file.
