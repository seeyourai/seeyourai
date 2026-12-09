# Agent browser live view

Each agent can run an on-demand headless Chromium (`chrome-headless-shell`) owned by the daemon, so the owner can watch what the agent is doing live in the dashboard's side panel (desktop) or bottom sheet (phone).

View-only in v1: the dashboard displays the current page title, URL, a **Live** indicator, and live JPEG frames (`~2–5 fps`) over an owner-only WebSocket.

## How an agent uses it

1. Get the agent's CDP WebSocket endpoint (starts `chrome-headless-shell` on demand on `127.0.0.1` with a per-agent profile under `~/.seeyourai/data/<agent>/browser/`):

   ```sh
   WS=$(seeyourai browser endpoint)
   ```

2. Point Playwright or a Playwright MCP server at that endpoint instead of launching a separate browser:

   - **Playwright (`connectOverCDP`)**:

     ```ts
     import { chromium } from 'playwright-core'

     const browser = await chromium.connectOverCDP(wsEndpoint)
     const context = browser.contexts()[0] ?? await browser.newContext()
     const page = context.pages()[0] ?? await context.newPage()
     await page.goto('http://127.0.0.1:8080/example.html')
     ```

   - **Playwright MCP**:

     Pass `--cdp-endpoint "$WS"` when starting `@playwright/mcp` so its browser actions drive the daemon-owned instance.

3. Put the live view in the human's side panel with the `canvas` tool:

   ```json
   { "action": "show", "view": "browser", "title": "Browser" }
   ```

4. When finished, the agent can stop it with `seeyourai browser stop` (or let the daemon stop it automatically after 10 minutes idle with no live viewers or CDP clients attached to a target).
   Running `seeyourai browser endpoint` again refreshes the idle timer.
   If a daemon crash leaves the normal profile reserved, the next browser starts with a fresh profile.

## Security model

- The headless browser binds its remote debugging port to `127.0.0.1` only.
- `POST /api/bot/<name>/browser/endpoint` is restricted to direct loopback connections with a loopback `Host` and no forwarding headers.
- Any program on this computer (including other local agents or processes) can reach an agent's browser via `POST /api/bot/<name>/browser/endpoint` or its local `127.0.0.1` CDP port.
- `GET /api/bot/<name>/browser` and `/ws/browser/<name>` are **owner-only** (`requireOwner`): they require a signed-in full-access owner session and a same-origin dashboard request. Loopback alone and limited-scope sessions are refused.
