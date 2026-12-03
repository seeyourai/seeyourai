# Restart the session (via the watchdog)

This bot runs Claude Code under the seeyourai watchdog. When the `claude`
process exits, the watchdog commits + pushes local changes, rebases onto origin
(picking up edits from other machines), and relaunches. So a restart = pull
latest + fresh context.

## How to restart

1. Do any quick cleanup the user asked for (finish in-flight memory writes).
2. **Commit with a descriptive message.** Summarize what actually changed this
   session — new skills, memory entries, config edits — and commit under that
   subject. This replaces the watchdog's generic fallback commit and keeps
   `git log` browsable.

   ```bash
   git status --porcelain
   # If there are changes:
   git add -A
   git commit -m "$(cat <<'EOF'
   <short imperative subject — e.g. "Add trip-planner skill; save profile">

   <optional 1-3 bullet body, only if the subject needs context>
   EOF
   )"
   ```

   Guidelines: subject ≤ 72 chars, imperative, no trailing period. Group related
   changes. Don't push — the watchdog handles push + pull on relaunch.

3. Tell the user in one short sentence what you're doing, including the commit
   subject.
4. Terminate the Claude Code process so the watchdog fires:

   ```bash
   kill $PPID
   ```

   `exit` alone only ends the Bash subshell, not the CLI — `kill $PPID` takes
   down the parent so the watchdog loop relaunches.

## When to use

- User asks to restart / reload / reboot, or says new skills/config were pushed.
- Context is heavy and `/compact` isn't enough — a fresh pull-latest restart is
  cleaner.

## When NOT to use

- Mid-task with unsaved work. Finish or persist first.
- User only wants to free context — try `/compact` first.
- You're unsure the watchdog is running. If in doubt, ask.
