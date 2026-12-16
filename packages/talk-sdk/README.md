# Talk SDK (`@seeyourai/talk-sdk`)

Add a conversation with a seeyourai bot to your own app or website: hold to
talk, hands-free live talk, typing, and the bot's answer read aloud.

seeyourai's own `/talk` page is built from this code. The SDK packages it so
any app can offer the same experience under its own design, without writing
microphone handling, turn-taking or audio playback itself.

## Why use it

- **Bring your own design.** The core has no UI: it handles the microphone,
  sound levels, turns and playback, and emits events your page or an avatar can
  react to. If you want the default look (an orb, a hold button, a live button,
  the conversation), the optional React UI provides it.
- **No paid voice service.** Speech-to-text and the voice run on the
  seeyourai host, through its [app talk API](../../docs/app-talk-api.md).
- **Your server stays in charge.** The server part is a typed client for that
  API, so your own backend decides what the bot is asked and what it may do.
- **You know exactly what you're running.** Your app pins one built version.
  `talk-sdk check` fails your build if the installed copy has changed or
  doesn't match what the host runs.

## What's inside

| Import | Runs in | What it does |
| --- | --- | --- |
| `@seeyourai/talk-sdk` (`/core`) | the browser | Microphone, levels, hold and live talk, the answer loop, events. No React. |
| `@seeyourai/talk-sdk/ui` + `/ui.css` | the browser, React 19 | The default look. Optional. |
| `@seeyourai/talk-sdk/server` | your server (Node 18+, Bun) | A typed client for the app talk API, and the install check. |
| `talk-sdk` (command) | your build | `talk-sdk check`: is the app running exactly the version it pinned? |

## Quick start

1. Build it at a seeyourai release tag:
   `bun packages/talk-sdk/build.ts` produces
   `packages/talk-sdk/out/seeyourai-talk-sdk-<version>.tgz`.
2. Copy the tarball into your app (for example `vendor/`) and commit it.
3. Add it to your `package.json`, and run the check before each build:

   ```jsonc
   "dependencies": { "@seeyourai/talk-sdk": "file:vendor/seeyourai-talk-sdk-<version>.tgz" },
   "scripts": { "prebuild": "talk-sdk check" }
   ```

4. Run `npm install`.

The full guide covers driving the core, the events, the UI, the server client,
versions and upgrading: [docs/talk-sdk.md](../../docs/talk-sdk.md).

## Working on the SDK

The package is built from `src/` here and a few files it shares with the
harness (`release.ts` lists them).
Changes are made here, never in an app's copy. `build.ts` builds and packs it.
`release.ts` defines what counts as a release.

The source is in `packages/talk-sdk/src/`. The entries are `core.ts`, `ui.ts`, `server.ts` and
`cli.ts`. `browser/` is the headless core, `react/` the default look (with `ui.css`), and
`app-talk-client.ts` the server half. A few small files are shared with the harness's server and
stay in `src/` (`release.ts` lists them). `build.ts` bundles it (ESM, readable, React left
external), writes `.d.ts` files, `ui.css` and `build.json` (`name`, `version`, `sources`,
`release`), and packs the tarball (`--out-dir <dir>` builds somewhere other than `out/`). The
dashboard imports the same files, so there is never a second copy. Tests:
`tests/talk-sdk-*.test.ts` and `tests/app-talk-client.test.ts` (the client against the real API
handler; the built tarball in a fresh project with no harness on the path).
