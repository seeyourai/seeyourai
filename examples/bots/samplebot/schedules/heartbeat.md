---
name: heartbeat
cron: "*/5 * * * *"
---
Heartbeat. Append exactly one line to `memory/heartbeat.log` (create it if it
doesn't exist) in the form:

    <ISO-8601 timestamp> — samplebot alive

Use the real current time. Do nothing else — no tools beyond writing that one
line, no channel messages. This schedule exists only to prove the harness's
scheduler → session pipeline fires end to end.
