# `links.json` — what an agent is serving

An agent that runs a dev server, a preview build, or a tunnel is the only thing on
the box that knows the URL. Before this file existed, that knowledge lived in the
agent's transcript and nowhere else: you had to ask the agent what port it was on.

An agent declares its links in **`links.json` at the root of its own folder**
(`BOT_DIR` — the same folder the file browser and inventory read). The dashboard
renders them on the agent's page.

Nothing writes this file for the agent. The agent writes it when it starts serving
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
| `image` | A screenshot: an `http(s)` URL, **or** a path inside the agent's own folder (`shots/app.png`), served back through `/api/bot-asset`. |
| `embed` | `true` to iframe the link, or a different URL to frame instead. |
| `height` | Iframe height in px (120–900, default 320). |

Everything except a destination is optional. A bare URL string is a valid link.

## Host shorthand — give a port, not an address

An agent knows its **port**. It does not know the address someone will reach it at,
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

- **`up 200` / `no response`** — an actual request, made when you open the agent's
  page, and only there: a list of agents would fire a request per link per poll
  for agents you aren't looking at.
- **A rejected entry is shown, not dropped.** Bad JSON, an unsupported scheme, an
  image path pointing outside the agent's folder — each comes back as a problem on
  the agent's page. A links file that silently rendered empty would leave the agent
  believing it had published something nobody can see.
- **`preview unavailable`** — the embed target refuses to be framed
  (`X-Frame-Options`, or a CSP `frame-ancestors`). Grafana does this, for
  example. The browser gives a page no way to detect that, so the daemon checks
  the headers during the probe and says so instead of drawing a dead frame.

## Links from the other computers

The Links page (Settings, then Links) lists every agent's links on this computer and on the other
seeyourai computers on your network. It asks each one for its agents' links, the way the agent list
asks for their agents, so each computer works out its own links and nothing is guessed here.

- A port-shorthand link from another computer opens at the address this computer reached that
  one on, not the hostname you used for this dashboard (that would be the wrong machine).
  A link with a full URL is left as declared.
- A computer that does not answer in a few seconds, or runs a version without this, is named in
  one line above the list and left out. Nothing else on the page waits for it.
- An image kept in the other agent's folder is not shown here; use an `http(s)` image URL.
- The other computer has to list this one for mail (`seeyourai auth hosts add`), as for the agent list.

## Security notes

- Images resolve through the same containment as the file browser
  (`src/lib/bot/botfiles.ts`): realpath'd and proven to be inside the agent's folder,
  the secret denylist (`vault/`, `.env`, keys, `.git`) applied first, an image
  extension allowlist, and an 8 MB cap. `../` and symlinks out are 403.
- Embeds are sandboxed, and their referrer is withheld.
- The daemon only ever fetches URLs that came out of an agent's own file on this
  disk — never a URL from an HTTP request.

## API

| route | what |
| --- | --- |
| `GET /api/links` | Every local agent's declared links. |
| `GET /api/links?bot=<name>` | One agent's. |
| `&probe=1` | Also check reachability (cached ~20s). |
| `&fleet=1` | Also ask the other computers: their agents come back as `remote` (each with `host`), and `hosts` says which did not answer. |
| `?local=1` | What another computer asks: this computer's agents only. |
| `GET /api/bot-asset?bot=<name>&path=<rel>` | An image from inside that agent's folder. |
