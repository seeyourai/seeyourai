# Agent browser live view

Each agent can run an on-demand headless Chromium (`chrome-headless-shell`) owned by the daemon, so the owner can watch what the agent is doing live in the dashboard's side panel (desktop) or bottom sheet (phone).

The dashboard shows the current page title, a **Live** indicator, and a live picture of the page over an owner-only WebSocket (H.264 video when the computer has ffmpeg, JPEG frames otherwise). The owner can **Take over** that same connection: an address bar, Back, Forward, Reload, and clicks, scrolling, and typing on the picture (mouse and keyboard on a desktop, touch on a phone). **Hand back** returns the browser to the agent. Control also ends when that viewer disconnects, or after a minute with no input.

## Fitting the window

The live view sizes the page to the window that is watching it. The window (the in-chat pane or the pop-out) reports its size in CSS pixels and its pixel ratio when it connects and, after a 300 ms pause, when it is resized. The daemon sets the page's viewport to that size (width 320 to 2000, height 400 to 2000 CSS pixels; pixel ratio at most 2; a viewport under 600 wide gets the phone layout) so the page is laid out, and sharp, at the size you see. With several windows open, the last one to send input or a size wins. The picture is drawn from the page's CSS size, so a page rendered at 2x is not drawn small, and clicks map to the page's CSS pixels.

Chrome's screencast frames are JPEG at quality 92, up to 2880 × 2880. When the host has ffmpeg (video is in use) the browser is started with `--force-device-scale-factor=2`, so a frame comes out at device pixels (a 1400 × 900 pane at ratio 2 gets 2800 × 1800); without that flag Chrome sends CSS-pixel frames whatever ratio is emulated. When the viewer lets go, the page is put back to ratio 1, and the gate clips each screenshot the agent takes to CSS size (scale 1 / ratio, the ratio read from Chrome's layout metrics, never from the page), so the agent never gets 2x images. That rewrite runs on every host, with or without ffmpeg; the 2x flag itself is only passed when ffmpeg exists. An agent that sets its own device metrics is left alone, and its commands wait behind a screenshot being rewritten so their order is kept. After 400 ms without a new frame the daemon takes one lossless PNG of the page and shows that instead; a new frame cancels it.

### Live video

When the computer running the dashboard has `ffmpeg` (on `PATH`, or in `/opt/homebrew/bin`, `/usr/local/bin`, `/usr/bin`) and the viewer's browser can decode H.264 (WebCodecs `VideoDecoder`), the frames are encoded to H.264 and the view is real video: smooth motion at roughly a tenth of the bandwidth of JPEG frames (measured scrolling a text page: about 0.3 MB/s against 2.5 MB/s). The viewer says on connect whether it can play video. Without ffmpeg, or in a browser without WebCodecs, nothing changes: the view stays on JPEG frames (the daemon logs one line when ffmpeg is missing). ffmpeg is optional.

Each binary message on the socket is one kind byte then the picture: `1` JPEG, `2` PNG still, `3` H.264 delta, `4` H.264 key. The still PNG replaces the video picture when the page settles, as it replaces a JPEG. A viewer that joins gets a key picture first and is shown JPEG until then.

The encoder is one ffmpeg per watched agent (libx264, `veryfast`, High profile, CRF 16; a picture over 2.5 million pixels uses `ultrafast`, CRF 22, to keep the CPU down; no B-frames, one slice, a key picture every 120). It runs **only while it is wanted**:

- it starts when a viewer that can play video is watching an agent whose browser is running;
- it is killed (and the screencast stopped) when the last viewer leaves, when the agent's browser closes, stops or restarts, when the browser's connection drops, and when the daemon shuts down; ffmpeg also exits by itself if the daemon dies, and an exit hook kills any left over;
- after 10 minutes with no viewer input and no new picture it pauses (the last picture stays on screen) and any input resumes it.

When ffmpeg falls behind, new frames are dropped so the picture never lags further and further behind.

The agent can hold the page at a size of its own, for example a phone layout:

```sh
seeyourai browser viewport 390x844 --scale 2   # pin; the window letterboxes the page and labels it "set by the agent"
seeyourai browser viewport --fit               # follow the window again
seeyourai browser status                       # the window's last size and any pinned size
```

A pin lasts until `--fit` or until the browser stops, and takes effect while a window is watching. `seeyourai browser status` also says whether anyone is watching.

When the owner pops the view out into its own window, the in-chat pane collapses to a small "Showing in its own window" bar with a **Bring back** button, so only one copy streams. It returns when the pop-out closes. In Take over, a mouse drag selects and drags in the page like any browser; **Drag to scroll** makes a mouse drag scroll instead, and a one-finger drag on a touch screen always scrolls.

Only `http` and `https` addresses can be opened. `file:`, `javascript:`, `chrome:`, `data:`, and every other scheme are refused.

While the owner has control, `seeyourai browser endpoint` answers **the owner is using this browser**. A CDP connection the agent already has open gets that same answer on each command, and the command is not sent to the page, until the owner hands the browser back. Events on that connection are not delivered either, and a reply to a command sent before the takeover is replaced by the same answer.

**This shuts the agent's CDP connection, not code already in the page.** A script the agent put there earlier (an injected script, a pending evaluation, a listener) keeps running in the same page and profile, and can see what the owner types. Do not type passwords or other secrets into an agent's browser. The gate and the pipe also refuse connections that carry an `Origin` header or a non-loopback `Host`, and refuse `Target.exposeDevToolsProtocol` and `Target.sendMessageToTarget`.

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
   If a daemon crash leaves the normal profile reserved, the next browser starts with a fresh profile.

## Security model

- The headless browser has no debugging port of its own. It speaks CDP on a pipe. The loopback socket in front of that pipe uses an unguessable path, so a program that only finds the open port cannot speak to the browser. The address given to an agent is a gate on `127.0.0.1`, whose path is also a random per-start secret.
- **The gate does not authenticate local callers.** The secret path only stops a program that scans ports. `POST /api/bot/<name>/browser/endpoint` hands the full address to any program on this computer, so any local user or process that can reach the loopback route can drive the agent's browser. This is the same trust level as before; the gate is not an access control against other local users.
- `POST /api/bot/<name>/browser/endpoint` is restricted to direct loopback connections with a loopback `Host` and no forwarding headers.
- At takeover the gate closes the agent's open connections, so Chrome drops the debugger state they set (breakpoints, pause on exceptions, interception) and the owner's page cannot freeze. `seeyourai browser stop` from the agent is refused with 409 while the owner holds the browser; only the owner's session can stop it then. While the owner has control, the route and every command on a gate connection (a new one) both answer that the owner is using the browser. Events from the browser are not forwarded on that connection while the owner has control. A request the agent had paused is continued, and a tab or frame Chrome holds for a debugger is released, so the page does not stall. Because the agent misses target events (a tab opened or closed, a detached session) during a takeover, the gate closes that connection at the first message after hand back. The agent's tools reconnect and read the browser afresh, instead of failing with "session not found".
- One window holds control at a time. A second dashboard window that asks to take over is refused until the first hands back, disconnects or idles out.
- `GET /api/bot/<name>/browser` and `/ws/browser/<name>` are **owner-only** (`requireOwner`): they require a signed-in full-access owner session and a same-origin dashboard request. Loopback alone and limited-scope sessions are refused.
- Input on that WebSocket (navigation, clicks, keys, take-over) is checked against the owner rules again, not only when the socket opens. A take-over always re-checks; other messages reuse a passing check for under two seconds, so a session that loses full access can no longer drive the page within that time. A socket that sends more than 200 messages a second has the extra ones dropped (Hand back is never dropped). Input that arrives while one call is in flight is queued in order (only wheel and pointer-move events are merged), up to 256 messages.
