# Channel status — data contract

Per agent, per channel: **is it actually connected right now?**

This exists because `list` only ever answers "is the agent running". An agent can
read RUNNING while inbound Telegram is dead, with nowhere else to look
that would say otherwise. So the one rule here
is that **declared** and **connected** are never the same field.

## Producing it

```bash
seeyourai agent status               # whole fleet, human-readable
seeyourai agent status <agent>         # one agent
seeyourai agent status --json        # the contract below
```

```
alphabot          agent: up (pid 1200, 02:00)
  telegram  ✓ connected (live process pid 1212)
  mail  ✓ connected (live process pid 1210)
  web       ✓ connected (live process pid 1211)

all declared channels connected
```

In code: `collectBotStatus()` in `src/commands/status.ts`, over
`botChannelStatus()` in `src/lib/channels/channel-status.ts`.

## Shape

```jsonc
{
  "bots": [
    {
      "bot": "alphabot",
      "agent": { "up": true, "pid": 1200, "uptime": "02:00" },
      "claudeVersion": "2.0.0",
      "lastGoodClaudeVersion": "2.0.0",
      "versionDrifted": false,          // claude moved since the last healthy launch
      "note": "no tmux session 'x'",    // only when we could not inspect
      "lastExit": {                     // only when its session runs and Claude Code does not
        "code": "1",
        "said": "Not logged in · Please run /login"   // its last words on screen; null = none
      },
      "delivery": {                     // how messages reach the session (docs/USING.md)
        "mode": "typed",                // "channels" | "typed"
        "text": "delivery: typed — channels off for your organization (set channelsEnabled: true in managed settings)",
        "error": true                   // only when messages are lost or the launch command is wrong
      },
      "channels": [
        {
          "spec": "plugin:telegram@claude-plugins-official",  // verbatim from BOT_CMD
          "kind": "plugin",                                   // "plugin" | "server"
          "name": "telegram",
          "marker": "/plugins/cache/claude-plugins-official/telegram/",
          "health": "connected",        // "connected" | "not-connected" | "unknown"
          "detail": "live process pid 1212",                 // always present
          "pid": 1212                                        // only when connected
        }
      ]
    }
  ]
}
```

`channels` lists what BOT_CMD **declares**; `health` is what was **observed**. An agent on
a local model (docs/OLLAMA.md) loads its web server from `.mcp.json` instead; it is listed
as `web` with the spec `mcp-config:web`. A
channel absent from the array is not configured at all (deltabot has no
`telegram` entry) — which is different from configured-and-down, and should look
different in the UI.

## How `health` is decided

A channel is `connected` only when a live process matching its `marker` was
found **inside that agent's own tmux subtree** (`panePids` → descendants). The
scoping is load-bearing: two agents run the same Telegram plugin out of the same
cache directory, so an unscoped match would show a dead channel as healthy.

`unknown` means the process table could not be read. It is deliberately not
folded into `not-connected` — "we couldn't check" and "we checked and it's down"
should not look alike, in the UI or anywhere else.

Verification is process-level. It confirms the channel's server is running under
this agent; it does not by itself prove the far end is reachable (no `getMe` call,
no round-trip probe). Worth knowing before the UI promises more than that.

## Rendering notes

- `not-connected` is the state this whole feature exists to surface — make it
  loud, not a muted grey dot.
- `versionDrifted: true` is the first thing to suspect when a channel is down:
  claude moved since the last launch whose channels were healthy. Surfacing it
  next to a down channel turns a mystery into a one-line lead.
- `agent.up === false` makes every channel `not-connected` with a detail saying
  the agent itself is down; don't report those as N separate channel outages.
- `lastExit.said` is why it is down, in Claude Code's own words (the last lines on its
  screen when it exited, from the watchdog's log). Quote it rather than "see its log".

The dashboard should consume this endpoint rather than re-deriving channel state
from BOT_CMD — parsing config tells you the intention, and the intention
can be right while the channel is down.
