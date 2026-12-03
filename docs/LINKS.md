# `links.json` — what a bot is serving

A bot that runs a dev server, a preview build, or a tunnel is the only thing on
the box that knows the URL. Before this file existed, that knowledge lived in the
bot's transcript and nowhere else: you had to ask the bot what port it was on.

A bot declares its links in **`links.json` at the root of its own folder**
(`BOT_DIR` — the same folder the file browser and inventory read). The dashboard
renders them on the bot's page, and as chips on its fleet card.

Nothing writes this file for the bot. The bot writes it when it starts serving
something, and the file rides along with its memory on the next autosync.

## Shape

Either form is accepted:

```json
[ "http://localhost:5173", { "label": "docs", "url": "https://seeyour.ai" } ]
```

```json
{
  "links": [
    { "label": "demo app", "port": 5173, "path": "/app/demo" }
  ]
}
```

| field | meaning |
| --- | --- |
| `url` | Full `http(s)` URL. Other schemes are refused — a `javascript:` URL in an anchor on an admin page is a scripting primitive. |
| `port` + `path` | **Host shorthand** — see below. Use this for anything on this machine. |
| `label` | Display name. Defaults to the URL. |
| `note` | One line of context under the link. |
| `group` | Optional heading; links with the same group render together. |
| `image` | A screenshot: an `http(s)` URL, **or** a path inside the bot's own folder (`shots/app.png`), served back through `/api/bot-asset`. |
| `embed` | `true` to iframe the link, or a different URL to frame instead. |
| `height` | Iframe height in px (120–900, default 320). |

Everything except a destination is optional. A bare URL string is a valid link.

## Host shorthand — give a port, not an address

A bot knows its **port**. It does not know the address someone will reach it at,
and a tailnet IP hardcoded into a memory file rots the first time anything moves.
So prefer:

```json
{ "label": "dev server", "port": 5173, "path": "/app/demo" }
```

- The daemon expands it against the host it is running on (its tailnet DNS name).
- The dashboard then re-points it at **whatever hostname you loaded the dashboard
  from** — open the dashboard over the tailnet and the link is a tailnet link;
  open it at `localhost` and it is a localhost link.
- Reachability is checked over **loopback**, since the daemon is on the same
  machine as the port.

The string forms `"5173"`, `":5173"` and `":5173/app/demo"` mean the same thing.
Add `"https": true` for a TLS listener — and a **self-signed cert on loopback is
accepted**, since that is the normal case for a local dev server (`vite preview
--mode https`, the harness's own `:4301`). Rejecting it would paint a running
server red. A bad cert on a *remote* host is still reported as down.

## What the dashboard tells you

- **`up 200` / `no response`** — an actual request, made when you open the bot's
  page. On the fleet page links are *not* probed (it would fire a request per
  link per poll for bots you aren't looking at), so chips there are neutral:
  grey means "not checked", never "down".
- **A rejected entry is shown, not dropped.** Bad JSON, an unsupported scheme, an
  image path pointing outside the bot's folder — each comes back as a problem on
  the bot's page. A links file that silently rendered empty would leave the bot
  believing it had published something nobody can see.
- **`preview unavailable`** — the embed target refuses to be framed
  (`X-Frame-Options`, or a CSP `frame-ancestors`). Grafana does this, for
  example. The browser gives a page no way to detect that, so the daemon checks
  the headers during the probe and says so instead of drawing a dead frame.

## Security notes

- Images resolve through the same containment as the file browser
  (`src/lib/bot/botfiles.ts`): realpath'd and proven to be inside the bot's folder,
  the secret denylist (`vault/`, `.env`, keys, `.git`) applied first, an image
  extension allowlist, and an 8 MB cap. `../` and symlinks out are 403.
- Embeds are sandboxed, and their referrer is withheld.
- The daemon only ever fetches URLs that came out of a bot's own file on this
  disk — never a URL from an HTTP request.

## API

| route | what |
| --- | --- |
| `GET /api/links` | Every local bot's declared links. |
| `GET /api/links?bot=<name>` | One bot's. |
| `&probe=1` | Also check reachability (cached ~20s). |
| `GET /api/bot-asset?bot=<name>&path=<rel>` | An image from inside that bot's folder. |
