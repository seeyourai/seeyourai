---
name: severe-alert-scan
cron: "*/30 * * * *"
---
Check for active severe-weather alerts (watches/warnings) for the configured
location. Stay COMPLETELY silent unless something is active — only speak up to
report a new or escalating alert, with the type, severity, and timing. Do not
send an "all clear" every 30 minutes.
