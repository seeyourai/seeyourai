# Registry check-in

An optional way for this computer to tell a registry service that it is there, so you can see all
your computers in one place.

**It is off by default.** Nothing is sent unless you turn it on. There is no default registry;
you choose one or run your own.

## Turn it on

Add two lines to `~/.seeyourai/config`:

```
REGISTRY_URL=https://registry.example
REGISTRY_KEY=<the key the registry gave you>
```

Optionally, `REGISTRY_DASHBOARD_URL=https://dash.registry.example` sets the address people open
to reach this computer's dashboard (for example when you serve it over https). It must be an
http(s) address with no user name, password, query or fragment; otherwise a line says so in the
daemon log and none is sent.

`REGISTRY_URL` and `REGISTRY_KEY` are both needed. Take either line out and it is off again. No restart is needed. The key is a
secret: it is only ever sent to the registry, as a bearer token, and is never logged or shown
(the settings views mask it, like any key).

The address must be `https://`. (`http://` is only accepted for `localhost`, for testing.)

## What is sent

About once a minute the daemon sends one small message, from this computer to the registry.

**Only the computer:** its name, its tailnet name (or nothing if it is not on a tailnet),
the address of its dashboard (`http://<tailnet name>:<port>` by default, or nothing), and the
seeyourai version. Your agents and their boards are not read.

`REGISTRY_SHARE=queue`, which used to add each agent's task titles, is retired: task titles are
never sent. If it is still in the config file it is ignored, and `seeyourai doctor` says so.
For a per-computer signed check-in with agent counts, see [Portal check-in](portal-checkin.md).

## What is not sent

Task descriptions, notes and comments, chat messages, memory, file paths, tokens, passwords, usage
and costs, and anything from the agents' sessions. The agents' transcripts are not read for this.

## What comes back: nothing

This is outbound only. Nothing can reach this computer through it.

The daemon reads only whether the check-in was **received**: an HTTP 2xx answer, no bigger than
4 KB, that is JSON with `"ok": true`. Everything else in the answer is thrown away: not stored,
not logged, not shown, never acted on. A redirect is never followed. A late, broken, oversized
or `ok: false` answer counts as "not received".

If it fails, the daemon keeps going, tries again at the next minute and waits longer between tries
if it keeps failing (up to 30 minutes).

## See that it works

`seeyourai doctor` has a line **Registry check-in**: on or off, "sharing this computer only", when the last check-in was
received, and the last problem in plain words.

## The contract

A registry is any service that implements this one endpoint.

```
POST <REGISTRY_URL>/api/checkin
Authorization: Bearer <REGISTRY_KEY>
Content-Type: application/json
```

```json
{ "v": 1,
  "computer": { "name": "examplebox", "address": "examplebox.tail1234.ts.net or null",
                "url": "http://examplebox.tail1234.ts.net:4300 or null", "version": "2026.12.1" } }
```

- The reply's only meaning is "received": an HTTP 2xx with the JSON body `{"ok":true}` (at most 4 KB).
  Anything else counts as not received, and nothing in a reply is ever read or acted on.
