---
name: location
description: Find where the owner (or one of their phones) is right now, from seeyourai's phone location sharing, and say how old that fix is. Use when asked "where am I / where is <someone> / how far from home / are they back yet", or when a task needs a current position. Only works when location sharing is turned on; never guess a position.
---

# Where is the phone?

seeyourai can keep the locations a phone sends it (docs/LOCATION.md). It is **off unless the
owner turned it on**. When it is on, ask the dashboard on this machine:

```bash
port="${SEEYOURAI_PORT:-4300}"
curl -s "http://127.0.0.1:$port/api/location/devices"              # who reports: deviceId, name, device, count, lastTs
curl -s "http://127.0.0.1:$port/api/location?deviceId=<deviceId>"  # newest fix of that phone (or ?name=<label>)
curl -s "http://127.0.0.1:$port/api/location"                      # newest fix of any phone
```

"Newest" is by `ts`, when the fix was **taken**: a phone that was offline sends old fixes
late, so the last one to arrive is not always the latest. For a trip or a day, use
`/api/location/history?since=<epoch ms>` (in `ts` order; `sample=hour` for a long range).

If the dashboard answers 401 (this machine is set to sign in too), read the files instead:
`~/.seeyourai/location/history.jsonl`, one JSON fix per line, and take the line with the
largest `ts`. Do not trust the order of the lines.

## What the answers mean

- **404 on every location path**: sharing is off (or there is no such path on this
  version). Say location sharing is not turned on; do not look for another way.
- **404 "no location fix recorded yet"** or an empty roster: on, but no phone has sent
  anything.
- A fix: `lat`, `lng`, `accuracy` (metres, radius), `ts` (epoch ms, when taken),
  `battery`, `source`, `device`, `name`, `deviceId`.

## Reporting it

- **Always give the age of the fix**, worked out from `ts` against the current time
  (`date +%s`), not from memory: "as of 40 minutes ago, near …". Give `accuracy` when it
  is large (over a few hundred metres).
- **Stale or missing data is the answer, not a gap to fill.** If the newest fix is old
  (more than an hour or so for "where are they now"), say exactly that: "the last fix is
  from 9 hours ago; I don't know where they are now". **Never infer, extrapolate or
  guess a position** from an old fix, a calendar, a habit or an earlier conversation, and
  never present an old fix as current.
- Name what you looked at ("the phone's last fix") so the reader knows where it came from.
- A location is personal: share it only with the person who asked, on the channel they
  asked on.
