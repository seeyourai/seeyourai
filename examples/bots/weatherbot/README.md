# weatherbot — an example bot brain

An example bot that watches the forecast. Like every brain here it's just **a
folder on disk** (no git required) — a personality (`AGENTS.md`), schedules, and
a memory folder. The harness keeps a Claude Code session of it alive and fires
its schedules.

```
weatherbot/
├── AGENTS.md
├── .agents/skills/
│   └── weather/SKILL.md        # how to fetch forecasts and alerts (no API key)
├── schedules/
│   ├── morning-forecast.md     # 0 7 * * *      (daily 07:00)
│   ├── severe-alert-scan.md    # */30 * * * *   (every 30 min)
│   └── weekly-outlook.md       # 0 18 * * 0     (Sundays 18:00)
└── memory/MEMORY.md
```

**Skills.** A bot's own skills go in `.agents/skills/<name>/SKILL.md` and are kept with
its brain (`.claude/skills` links there, which is where Claude Code looks). Every bot
also gets seeyourai's own skills (`seeyourai`, `claude-plan-limits`), linked in by the
watchdog at each launch and left out of the bot's git history. A bot's own skill with
the same name wins.

Run it the same way as `examples/bots/samplebot` (see that README). It's used here mainly
to populate the schedule dashboard (`seeyourai dashboard`) with a realistic
mix of cron cadences.

> ⚠️ Like all harness bots, this runs Claude Code unattended (auto mode by default:
> a check blocks risky actions, nothing else asks; startup prompts auto-accepted). See the
> Security section of the repo's top-level `README.md`.
