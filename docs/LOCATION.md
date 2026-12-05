# Phone location sharing

A phone can send its location to your dashboard, which keeps it and shows it on a map.
The fixes stay on your machine, in `~/.seeyourai/location/`. Nothing is sent anywhere
else, and a bot can read them like any other file there.

**Off unless you turn it on.** Until then `/api/location` and `/location` do not exist
(they answer like any unknown path), there is no Location entry in the dashboard, and a
location token opens nothing.

## Turn it on

In `~/.seeyourai/config` (create the file if it is not there):

```bash
SEEYOURAI_LOCATION=on
LOCATION_TOKEN=a-long-random-string     # e.g. the output of: openssl rand -hex 24
```

No restart: the dashboard reads the file on every request, so it takes effect at once,
and deleting the line (or `SEEYOURAI_LOCATION=off`) turns it off again. Your stored fixes
are kept either way.

Then put the same token in the phone app, and point it at the dashboard's HTTPS address
on port 4301, such as `https://mymac.example.ts.net:4301`. The phone reaches it over
Tailscale; never forward the port to the internet.

With `seeyourai auth require on`, the token is the only way a phone gets in, and only to
post a fix. Without sign-in, whatever the network lets in can reach the dashboard, and
a set `LOCATION_TOKEN` is still required to post. Set one either way.

## The map

**Location** in the dashboard's menu (only while it is on) opens `/location`: one line
per phone, a dot on the newest fix, and a range of **24h**, **7d**, **30d** or **All**.
Changing the range zooms out until every point in it is in view. A long range shows a
sample: **30d** and **All** one fix per phone per hour; shorter ranges show every fix.
With no fixes yet, the page says so and points here instead of showing an empty map. The page loads Leaflet from unpkg.com and the map tiles from
openstreetmap.org, in your browser.

## What a phone sends

`POST /api/location` with a JSON body:

```json
{
  "lat": 40.7128,
  "lng": -74.006,
  "accuracy": 12.5,
  "ts": 1764700000000,
  "battery": 81,
  "source": "interval",
  "device": "Example Phone 7",
  "deviceId": "18c9d2f4a10-3f2a9b7c-1d4e",
  "name": "optional label",
  "token": "the LOCATION_TOKEN"
}
```

and the token in an `x-location-token` header too (or `?token=`). Only `lat` and `lng` are
required. `ts` is when the fix was taken, in epoch milliseconds (default: when it
arrived); `accuracy` is in metres; `battery` is 0 to 100; `source`, `device`, `name` and
`deviceId` are labels (a `deviceId` per install tells two phones of the same model
apart). Other fields are dropped, and so is the token. The answer is `{"ok":true}`, or
401 for a bad or missing token, 400 for a body that is not a fix.

The See Your AI Android companion app sends exactly this, queues fixes while it is
offline and sends them when it is back, so fixes can arrive out of order.

## Reading it back

With full access to the dashboard (signed in, or from this machine), never with the
location token:

| Path | Gives |
| --- | --- |
| `GET /api/location` | the newest fix by `ts` (when it was taken, not when it arrived); `?deviceId=` or `?name=` for one phone or person |
| `GET /api/location/history` | fixes in the order they were taken (by `ts`, not arrival) |
| `GET /api/location/devices` | every phone that has reported, newest first: `deviceId`, `name`, `device`, `count`, `lastTs` (its newest `ts`) |

`/api/location/history` takes:

- `since`, `until`: a window on `ts`, both ends included, as epoch milliseconds or an
  ISO date (`2026-12-01T00:00:00Z`).
- `sample=day|hour|none`: one fix per phone per UTC day or hour, the one with the best
  (lowest) `accuracy`; a fix with no accuracy counts as worst, and a tie goes to the
  earliest. Each phone's newest fix is kept as well. Default `none`.
- `limit`: only the newest N in the window. `max`: thin to about N points, keeping each
  phone's first and newest fix.
- `deviceId`, `name`: one phone or person.

With none of `since`, `until`, `sample` and `max`, it returns the newest 1000. The answer
is `{ count, total, sample, thinned, fixes }`: `total` is how many fixes are in the
window before sampling and thinning.

## Where it is stored

`~/.seeyourai/location/latest.json` holds the latest fix to arrive, and `history.jsonl`
one fix per line, forever, unencrypted. Delete either file to forget. The format is the
one earlier versions wrote, so files from an older install can be copied over as they
are.

## Bots

Every bot gets a `location` skill: it reads these endpoints from this machine, always
states how old the fix is, and says it does not know rather than guessing when the
data is old or missing.

More on what the dashboard lets in: [SECURITY](SECURITY.md).
