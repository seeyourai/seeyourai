# Agent browser live view

Each agent can run an on-demand headless Chromium (`chrome-headless-shell`) owned by the daemon, so the owner can watch what the agent is doing live in the dashboard's side panel (desktop) or bottom sheet (phone).

The dashboard shows the current page title, a **Live** indicator, and a live picture of the page over an owner-only WebSocket (H.264 video when the computer has ffmpeg, JPEG frames otherwise). The owner can **Take over** that same connection: an address bar, Back, Forward, Reload, and clicks, scrolling, and typing on the picture (mouse and keyboard on a desktop, touch on a phone). **Hand back** returns the browser to the agent. Control also ends when that viewer disconnects, or after a minute with no input.

## Fitting the window

The live view sizes the page to the window that is watching it: the window reports its size in CSS pixels and pixel ratio on connect and, after a 300 ms pause, when resized. The daemon sets the page's viewport to that (width 320 to 2000, height 400 to 2000; pixel ratio at most 2; under 600 wide gets the phone layout). With several windows open, the last to send input or a size wins. Clicks map to the page's CSS pixels.

When the host has ffmpeg the browser is started with `--force-device-scale-factor=2`, so frames come out at device pixels. When the viewer lets go, the page goes back to ratio 1, and the gate clips each screenshot the agent takes to CSS size, so the agent never gets 2x images. An agent that sets its own device metrics is left alone. After 400 ms without a new frame the daemon shows one lossless PNG of the page instead; a new frame cancels it.

### Live video

When the computer running the dashboard has `ffmpeg` (on `PATH`, or in `/opt/homebrew/bin`, `/usr/local/bin`, `/usr/bin`) and the viewer's browser can decode H.264 (WebCodecs `VideoDecoder`), the frames are encoded to H.264: smooth motion at roughly a tenth of the bandwidth of JPEG frames. Without either, the view stays on JPEG frames. ffmpeg is optional.

Each binary message on the socket is one kind byte then the picture: `1` JPEG, `2` PNG still, `3` H.264 delta, `4` H.264 key. A viewer that joins gets a key picture first and is shown JPEG until then.

There is one ffmpeg per watched agent, and it runs **only while it is wanted**: it starts when a viewer that can play video is watching an agent whose browser is running; it is killed when the last viewer leaves, when the agent's browser closes or restarts, and when the daemon shuts down; after 10 minutes with no viewer input and no new picture it pauses, and any input resumes it. When ffmpeg falls behind, new frames are dropped.

The agent can hold the page at a size of its own, for example a phone layout:

```sh
seeyourai browser viewport 390x844 --scale 2   # pin; the window letterboxes the page and labels it "set by the agent"
seeyourai browser viewport --fit               # follow the window again
seeyourai browser status                       # the window's last size and any pinned size
```

A pin lasts until `--fit` or until the browser stops. When the owner pops the view out into its own window, the in-chat pane collapses to a "Showing in its own window" bar with a **Bring back** button. In Take over, a mouse drag selects and drags in the page; **Drag to scroll** makes it scroll instead, and a one-finger drag on a touch screen always scrolls.

Only `http` and `https` addresses can be opened; every other scheme is refused.

While the owner has control, `seeyourai browser endpoint` answers **the owner is using this browser**, and a CDP connection the agent already has open gets that same answer on each command until the owner hands the browser back.

**Take over shuts the agent's CDP connection, not code already in the page.** A script the agent put there earlier keeps running in the same page and can see what the owner types. Do not type a password while you have only taken over: use **Sign in to a site** (below), which starts the browser again with nothing of the agent's running in it.

## Signing the agent in to sites

The owner can sign an agent's browser in to a website once, and the agent then uses that site with the owner's sign-in. The cookies stay in the agent's own profile under `~/.seeyourai/data/<agent>/browser/`, separate from the owner's own browser. Passwords are never seen or kept by seeyourai: the owner types them into the site's page, and the page sends them to the site.

In the Browser pane, **Sign-ins** opens the list. **Sign in to a site** asks for an address and then:

1. The agent's browser is closed. That ends every page, worker, injected script, binding and CDP connection the agent had in it. Its tools are refused (`the owner is using this browser`) until sign-in ends.
2. What the profile keeps that can run code is removed: service workers and their caches, the HTTP and code caches, and any extensions (the browser is always started with `--disable-extensions`). Cookies and site storage stay.
3. A browser with no agent gate starts on the same profile and opens the address for the owner, who has control of it at once.
4. While it is on, nothing of the page goes to the agent: no pictures, keys, page text or address. `seeyourai browser status` shows no address or title, and notes on the page are off. Logs name the site only, never the address.
5. **Done** saves the site in the list, with any other site that set a cookie during the sign-in (a provider it went through, or a tracker), closes the sign-in page, and tells the agent in the open chat which site it is signed in to (the site's name only). The agent's next `seeyourai browser endpoint` starts a fresh browser on the same profile. **Cancel** closes it and puts the profile back as it was before, so a sign-in you did not finish with Done leaves the agent signed in nowhere new. The same happens if the browser or the daemon stops in the middle. With no input for 5 minutes it ends by itself, like Cancel. If the connection drops in the middle (a phone that went to fetch a code), **Continue** takes the page again.

Sign-in mode is never offered for an agent launched locked down (`--restricted`, or a provisioned profile). One that is locked down later cannot use its browser while it still holds sign-ins: **Forget everything** clears them.

The **Signed in** list shows, per site: when it was added, when the agent last opened a page there (from the addresses it asked its browser to open), and how many cookies the profile still holds for the site (never their values): "2 cookies kept: likely still signed in", or "No cookies left: probably signed out". Only the site knows whether a sign-in still counts, so the list never says "signed in" as a fact. A site is the address's registrable domain (`accounts.example.com` → `example.com`), worked out without a public suffix list.

**Sign out** on a site deletes its cookies and clears its site storage (local storage, IndexedDB, caches, service workers) for the site, `www.`, every host its cookies name and the addresses the sign-in opened, and does the same for the other sites that sign-in touched (unless another row needs them), on a browser only the daemon is on, then reads the cookies again and says how many are left; a site with cookies left stays in the list. A site can keep a sign-in in page data at an address seeyourai never saw: **Forget everything** is the sure way. Signing out here does not end the session on the site's side: for that, sign out of other devices on the site. **Forget everything** removes the agent's whole browser profile and its lists, and checks they are gone.

The agent can see where it is signed in, names only:

```sh
seeyourai browser sites
```

To be signed in somewhere new, the agent asks the owner in chat and shows the Browser pane with the `canvas` tool (`{"action":"show","view":"browser"}`); the owner presses **Sign-ins**, then **Sign in to a site**.

### Sign-ins last

- Lasting cookies stay in the profile across a browser stop, the idle stop, a daemon restart and an update.
- Session cookies (no expiry) would end with the browser, so for the sites in the list they are copied to `session-cookies.json` (mode 0600, next to the profile) when the browser stops and once a minute while it runs, and put back when it starts. A daemon crash loses at most the last minute of changes to them.
- After a daemon crash, the profile's reservation is left behind. The next browser takes the same profile back once the browser that held it is gone (the process noted in the reservation, by its number and start time, and the one Chrome's own `SingletonLock` names when there is one, have both exited). While one still runs, nothing starts and the owner and agent are told so; it never falls back to an empty profile.

### What is and is not protected

- Sign-in mode protects what the owner types from **scripts the agent put in the page** and from the agent's CDP connection: neither exists while it is on.
- It does **not** protect against a program running as the same user on this computer. Any such program, an agent with a shell included, can read the profile on disk (cookies included), replace the browser program it starts, or reach the browser while it runs. An agent kept in a sandbox that cannot write outside its own folders cannot do the first two.
- **Agents on one computer are not kept apart here.** Any local program that asks for an agent's browser by name gets it, so another agent with a shell can use this one's sign-ins. Sign in only on a computer where you trust every agent that has a shell.
- Site storage stays through sign-in mode. Data the agent saved for a site earlier (local storage, IndexedDB, cookies) is still there and the site's own scripts read it.
- **A signed-in agent can do on that site whatever the owner can**: read, buy, send, delete. Sign in only where you would let the agent act for you, and sign out when it is done.
- Some sites refuse a sign-in from a headless browser, or ask for extra checks; the sign-in then fails at the site, and nothing is saved.

## How an agent uses it

1. Get the agent's CDP WebSocket endpoint (starts `chrome-headless-shell` on demand on `127.0.0.1`, with audio muted, and a per-agent profile under `~/.seeyourai/data/<agent>/browser/`). The address is a loopback gate in front of the browser:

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

   Add a [`controls` list](CANVAS.md#two-kinds-of-content) to dock up to six standing buttons
   above the browser frame. Tapping a button sends the agent a canvas tap message with its id,
   such as `[canvas tap: browser_control on next]`. The buttons stay active between taps.

4. When finished, the agent can stop it with `seeyourai browser stop` (or let the daemon stop it automatically after 10 minutes idle with no live viewers or CDP clients attached to a target).
   Running `seeyourai browser endpoint` again refreshes the idle timer.
   If a daemon crash leaves the profile reserved, the next browser takes the same profile back once the earlier browser has exited, and says so instead of starting empty while it still runs (see [Sign-ins last](#sign-ins-last)).

## Security model

- The headless browser has no debugging port of its own. It speaks CDP on a pipe. The loopback socket in front of that pipe uses an unguessable path, so a program that only finds the open port cannot speak to the browser. The address given to an agent is a gate on `127.0.0.1`, whose path is also a random per-start secret.
- **The gate does not authenticate local callers.** The secret path only stops a program that scans ports. `POST /api/bot/<name>/browser/endpoint` hands the full address to any program on this computer, so any local user or process that can reach the loopback route can drive the agent's browser. This is the same trust level as before; the gate is not an access control against other local users.
- `POST /api/bot/<name>/browser/endpoint` is restricted to direct loopback connections with a loopback `Host` and no forwarding headers.
- At takeover the gate closes the agent's open connections, so Chrome drops the debugger state they set and the owner's page cannot freeze. `seeyourai browser stop` from the agent is refused with 409 while the owner holds the browser. Events are not forwarded to the agent during a takeover, so the gate closes that connection at the first message after hand back, and the agent's tools reconnect and read the browser afresh.
- One window holds control at a time. A second dashboard window that asks to take over is refused until the first hands back, disconnects or idles out.
- `GET /api/bot/<name>/browser/sites`, `POST /api/bot/<name>/browser/signout` and `POST /api/bot/<name>/browser/forget` are owner-only the same way. Sign-in mode starts and ends only over the owner's `/ws/browser/<name>` socket. `POST /api/bot/<name>/browser/sites` (names only) is for the agent: direct loopback only, and refused for an agent launched locked down.
- `GET /api/bot/<name>/browser` and `/ws/browser/<name>` are **owner-only** (`requireOwner`): they require a signed-in full-access owner session and a same-origin dashboard request. Loopback alone and limited-scope sessions are refused.
- Input on that WebSocket (navigation, clicks, keys, take-over) is checked against the owner rules again, not only when the socket opens. A take-over always re-checks; other messages reuse a passing check for under two seconds, so a session that loses full access can no longer drive the page within that time. A socket that sends more than 200 messages a second has the extra ones dropped (Hand back is never dropped). Input that arrives while one call is in flight is queued in order (only wheel and pointer-move events are merged), up to 256 messages.
