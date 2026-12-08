---
name: claude-plan-limits
description: Check how much of the operator's Claude plan is left — the 5-hour, 7-day and per-model weekly windows — and what to do about it. Use when deciding which model to run sub-agents on, before a large fan-out, when the operator asks "how much have we used / are we near the limit / can I keep going", or when a rate limit is suspected. Also use to re-check after the session-start number has gone stale.
---

# How much plan is left?

Run this. It is one cheap authenticated GET, no inference spent:

```bash
.claude/skills/claude-plan-limits/limits.sh
```

(from the agent's own directory — that's the session's cwd. `--json` for a machine
-readable object, `--fresh` to bypass the 60-second cache.)

You get the three windows plus the same steer that gets injected at session
start, so asking mid-session and being told at session start never disagree.

## Reading it

- **5-hour** — the rolling burst window. Fills fast during heavy work, empties
  fast. A high number here is temporary; the reset time says how temporary.
- **7-day** — the one that actually ends a week. Treat 80%+ as a real budget.
- **7d `<model>`** — per-model weekly caps. **This is the useful part**, and the
  one no header-scraping tool can see. "7d 40% overall but 7d `<model>` 95%" does not
  mean stop working — it means *stop working on that model*.
- **extra** — whether overage billing is on. When it is `off`, hitting a cap
  stops work outright instead of costing money.

## What to actually do about it

The lever you hold turn to turn is **which model your sub-agents run on** (the
`model:` argument when you spawn one) and **how wide you fan out**. Numbers alone
change nothing, so act on them:

- **Headroom (<60%)** — spend normally.
- **Watch (60-80%)** — put mechanical sub-agent work on a cheap model.
- **Tight (80-95%)** — narrow the fan-out; reserve the expensive model for the
  step that genuinely needs it.
- **Critical (95%+)** — no speculative fan-out, cheapest model that can do the
  job, and if the task really needs the expensive path, **say so and let the
  operator decide** rather than silently burning the last of the window.

A model under its own weekly cap is the exception to all of the above: route
around that model specifically, whatever the overall numbers say.

## Reporting it to a human

Give the number *and* the consequence, not the number alone: "7d at 84%, resets
Sunday — I'd keep sub-agents on haiku until then" beats "usage is at 84%".

## Related

- `seeyourai limits` — same data for the operator (bars, no steer).
- `PLAN_LIMIT_CONTEXT` in an agent's env: `off` | `session` (default — baseline at
  every session start, including after `/clear`) | `on` (adds a per-turn
  advisory that stays silent while there's headroom).
