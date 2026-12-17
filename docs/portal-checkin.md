# Portal check-in

An optional way to pair this computer with a portal that lists your computers. Once paired, the
dashboard sends the portal a short, signed summary. It is outbound only: nothing reaches this
computer through it, and nothing in a reply is acted on.

**Nothing is sent until you pair.**

## Pair

1. Add the portal's address to `~/.seeyourai/config`:

   ```
   PORTAL_URL=https://portal.example.com
   ```

   It must be `https://` (`http://` is only accepted for `localhost`, for testing).
2. This computer's dashboard needs an `https://` address to give the portal: turn on HTTPS
   (`seeyourai tls setup`), or set `REGISTRY_DASHBOARD_URL` to an `https://` address with no path (just the host, and a port if needed; `https://demo-host.example.com` works, `https://demo-host.example.com/dash` is refused).
3. On the portal, get a pairing code (it looks like `ABCD-EFGH` and works once, for 10 minutes).
4. In a terminal on this computer, as its owner:

   ```
   seeyourai portal pair ABCD-EFGH
   ```

   It asks for this computer's PIN or password (whichever is set). An agent or a script cannot pair.

Pairing makes a new Ed25519 key pair. The private key is kept in `~/.seeyourai/portal/key`
(readable only by you) and never leaves this computer; the portal keeps the public key. The
portal's address, the key id and the request counter are kept beside it in `portal.json`.

## What is sent

Every 2 minutes, and at once (at most every 20 seconds) when the number of working agents changes:

- this computer's name, its kind (`mac`, `linux` or `other`), its dashboard address (exactly the
  one given at pairing), the seeyourai version, and whether it is locked;
- agent **counts**: total, working, idle and off.

With `PORTAL_SHARE_NAMES=1` in the config file it also sends each agent's name and state
(`working`, `idle` or `off`), at most 20.

Never sent: task titles or descriptions, chat, memory, file paths, tokens, usage or costs.

If this computer's dashboard address changes after pairing, nothing is sent: leave and pair again.

## Commands

```
seeyourai portal status         paired or not, the last check-in and its result
seeyourai portal leave          ask the portal to forget this computer, then delete the key here
seeyourai portal leave --local  delete the key here only (then remove the computer on the portal)
```

`seeyourai doctor` has a line **Portal check-in**: not paired, paired with the last check-in, or
removed.

## Removed on the portal

When the portal answers that it does not know this key (HTTP 410), for example after you pressed
Remove there, the dashboard stops sending and records "removed from the portal". Nothing else is
deleted. To pair again: `seeyourai portal leave`, then `seeyourai portal pair CODE`.

## The contract

Every request is signed with the computer's key:

- `X-Key-Id`: the first 32 hex characters of sha256 of the raw 32-byte public key.
- `X-Signature`: Ed25519, base64url without padding, over the UTF-8 string

  ```
  METHOD \n PATH \n ts \n seq \n sha256hex(body bytes)
  ```

  where `ts` (epoch ms) and `seq` are the body's own fields. `seq` starts at 1, rises by one on
  every request and is saved before the request is sent.

| Route | Body |
| --- | --- |
| `POST /api/v2/pair` | `{v:2, ts, code, name, kind, url, publicKey}`, signed with seq 0 by the new key; `publicKey` is the raw key, base64url. No `X-Key-Id`. |
| `POST /api/v2/checkin` | `{v:2, seq, ts, name, kind, url, version, locked, agents:{total, working, idle, off}, names?:[{name, state}]}` |
| `POST /api/v2/leave` | `{v:2, seq, ts}` |

```json
{ "v": 2, "seq": 12, "ts": 1765000000000, "name": "demo-host", "kind": "mac",
  "url": "https://demo-host.example.com", "version": "2026.12.1", "locked": true,
  "agents": { "total": 3, "working": 1, "idle": 1, "off": 1 } }
```

The reply is read for its status only: 200 with `{"ok":true}` is success; 410 stops sending; any
other answer is recorded in plain words and tried again at the next 2 minutes.
