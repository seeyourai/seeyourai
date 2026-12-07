# jokebot — an example bot brain

An example bot that tells jokes on a schedule. Like every brain here it's just
**a folder on disk** (no git required) — a personality (`AGENTS.md`), schedules,
and a memory folder. The harness keeps a Claude Code session of it alive and
fires its schedules.

```
jokebot/
├── AGENTS.md
├── schedules/
│   ├── daily-joke.md       # 0 9 * * *       (daily 09:00)
│   ├── lunch-pun.md        # 30 12 * * 1-5   (weekdays 12:30)
│   └── friday-standup.md   # 0 16 * * 5      (Fridays 16:00)
└── memory/MEMORY.md
```

Run it the same way as `examples/bots/samplebot` (see that README). It's used here mainly
to populate the schedule dashboard (`seeyourai dashboard`) with a realistic
mix of cron cadences.

> ⚠️ Like all harness bots, this runs Claude Code unattended (auto mode by default:
> a check blocks risky actions, nothing else asks; startup prompts auto-accepted). See the
> Security section of the repo's top-level `README.md`.
