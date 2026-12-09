# Talk SDK (`@seeyourai/talk-sdk`)

One package for talking to a seeyourai agent from an app: hold to talk, live (hands-free) talk,
typing, the agent's answer read aloud, and events an avatar can follow. The harness's own `/talk`
page runs on the same code. There is no face in it and no paid voice service: speech-to-text and
the voice are the host's own (`docs/app-talk-api.md`).

| entry | for | what |
| --- | --- | --- |
| `@seeyourai/talk-sdk` (= `/core`) | the browser | the headless core: mic, levels, hold and live talk, the answer loop, events. No React. |
| `@seeyourai/talk-sdk/ui` + `/ui.css` | the browser, React 19 | the default look (orb, hold button, live button, conversation). Optional. |
| `@seeyourai/talk-sdk/server` | the app's server (Node 18+, Bun) | a typed client for the app talk API, and the install check. |
| `talk-sdk` (bin) | the app's build | `talk-sdk check`: is the app running exactly what it pinned? |

## Rules

- **One source.** The SDK is changed in seeyourai only. An app installs a built, pinned
  version and styles it; it never edits the SDK in its own tree (`talk-sdk check` fails the build
  if it does).
- **Pinned, always identifiable.** An app depends on one exact tarball, kept in its own repo.
  Every build carries its version and the hash of the sources it was built from
  (`dist/build.json`). A version is a seeyourai release tag, so it is one commit and one set of
  sources, and a host tells an app its version and its sources hash.
- **Upgrading is one line.** Copy the new tarball in, change the version in `package.json`,
  `npm install`.

## Install

There is no registry: the package is a tarball the app keeps in its own repo. That works the
same on every machine the app is built on (no credentials, no network).

1. In seeyourai, at a release tag (`git checkout v2026.12.1`, a clean tree):
   `bun packages/talk-sdk/build.ts` → `packages/talk-sdk/out/seeyourai-talk-sdk-<version>.tgz`.
   Its sha256 is printed.
2. Copy it into the app, e.g. `vendor/seeyourai-talk-sdk-2026.12.1.tgz`, and commit it.
3. In the app's `package.json`:

   ```jsonc
   "dependencies": { "@seeyourai/talk-sdk": "file:vendor/seeyourai-talk-sdk-2026.12.1.tgz", "react": "^19" },
   "scripts": { "prebuild": "talk-sdk check", "build": "…" }
   ```

4. `npm install`. The lockfile records the tarball's integrity hash, so a different file with
   the same name fails the install.

React is a peer dependency, needed only for `/ui`.

## Pin and check

`talk-sdk check` (run it as `prebuild`, and in CI) fails, exit 1, when:

- the dependency is not a tarball in the app's repo: only `file:…/seeyourai-talk-sdk-<version>.tgz`
  pins. A bare version, a range, a branch, a URL or a folder is refused (a bare version would be
  fetched from a public registry);
- the pinned tarball cannot be read, or is not `@seeyourai/talk-sdk` at the version its name says;
- its `build.json` does not say `release: true` (built off a release tag, or with uncommitted
  changes): use a release build. (A tarball from before release tags says `dirty: false` instead, and passes.);
- the installed version is not the pinned one (run `npm install`);
- the installed package is not the tarball, file for file: the check opens the tarball itself
  (gzip + tar, no dependencies) and compares every file, `package.json` included. A file missing,
  different or extra fails, and so does a symlink (`.DS_Store` is ignored), so the SDK cannot be
  edited in the app. Nothing the installed package says about itself is trusted. The tar reader
  is strict: it checks every header's checksum, refuses an archive or entry cut short, a link,
  a path outside `package/`, and anything that unpacks past 50 MB;
- the host runs the pinned version and the tarball was built from other sources (its
  `build.json` `sources` is not the host's). The host says the hash of its sources, not of a
  tarball, so a tarball unpacked, edited and packed again with its `build.json` left as it was
  is not caught here: the lockfile's integrity hash and the app's own review are what stop that.

Asking the host is optional and never needs the network to pass:

| how | |
| --- | --- |
| `--harness <seeyourai checkout>` | that checkout's version (its release tag) and the hash of its SDK sources (git must be on the path) |
| `TALK_SDK_TOKEN_FILE=<app token file>` (or `TALK_SDK_TOKEN`), optional `TALK_SDK_BASE` | asks the app talk API's `/health`, which reports `talk_sdk` and `talk_sdk_sources` (3 s timeout) |
| neither, or the host does not answer | a note, exit 0 |
| the host answers without `talk_sdk` (a host from before the SDK) | a note, exit 0 |
| the host does not say its sources | a note, exit 0 |

A newer version on the host is a note (`NOTE: a newer @seeyourai/talk-sdk 2026.12.2 is on the
host…`): a version says when, not what changed, so read its notes before upgrading. `--strict` makes
every note a failure: a newer host, no answer, or no sources to compare with. So a strict check
passes only when the host vouches for the pinned tarball's sources (run it where the host is: CI
next to the harness, or the server). A tarball of the host's version built from other sources
fails with or without `--strict`. `talk-sdk version` prints the installed version and its
sources hash.

## Versions

A version is a seeyourai **release tag** without its "v". Tags are `vYYYY.M.N`: the year, the
month (not zero-padded) and the N-th release that month. The first release in December 2026 is
`v2026.12.1`, the second `v2026.12.2`, the first in January `v2027.1.1`. A pre-release is
`vYYYY.M.N-beta.K` (`v2026.12.2-beta.1`); `seeyourai update --latest` and auto-update never
pick one, so a beta is installed by naming it. One tag for the whole repo: the harness and the SDK are
released together. No file holds the version and nobody bumps one:
`packages/talk-sdk/package.json` and `src/version.ts` say `0.0.0-dev`, and the build puts the
version in (`TALK_SDK_VERSION`, the packed `package.json`, `dist/build.json`). Run from the
harness tree itself, not built, `TALK_SDK_VERSION` is `0.0.0-dev` and `TALK_SDK_SOURCES` is
`source`; the host reports its checkout's version (`src/lib/core/release-version.ts`).

Every version is semver and orders as semver does: 2026.12.1-beta.1 < 2026.12.1 < 2026.12.2 <
2026.12.10 < 2027.1.1. The SDK's earlier versions, 0.2.0 and 0.3.0, sort below every release.

A build is stamped with the hash of its sources (`TALK_SDK_SOURCES`, `dist/build.json`; the
sources are `SDK_SOURCES` in `packages/talk-sdk/release.ts`: the files git tracks that the
package is built from, plus this doc), never with a commit or a time: the same release built
twice is the same bytes.

A build is a **release** when HEAD is exactly on a release tag and the SDK's files have no
uncommitted changes. Anything else is a dev build, versioned `<last tag, or 0.0.0>-dev+<short
sha>` (`2026.12.1-dev+abc1234`; a semver pre-release, so it sorts just below the tag it names):
the build refuses one unless `--dev` (for tests: they build with `--out-dir <temp dir>`, never
over `out/`), says `release: false` in `build.json`, and `talk-sdk check` fails it. A tag at
HEAD that starts `v<digit>` but is not a release tag fails the build. `--version
<YYYY.M.N[-beta.K]>` names a version without a tag (a dev build).

To release (an owner decision: it ships the harness too):

1. On main, at the commit to release, tag the next `vYYYY.M.N` (this month's last release tag
   plus one, or `.1` for the month's first): `git tag v2026.12.1`. Push the tag:
   `git push origin v2026.12.1`.
2. `bun packages/talk-sdk/build.ts` at that tag: the tarball, `release: true`. Hand it over with
   its sha256. A host running this commit reports the same version and sources in `/health`.

Nothing is published. Before the repo goes public, the `@seeyourai` scope should be registered
on npm, so nobody else can publish under the name (an owner decision; not done).

## Upgrade

1. Copy the new tarball into `vendor/`, delete the old one.
2. Change the one line in `package.json` to the new file name.
3. `npm install`, then build (the check runs).

## The core: two ways to drive it

### `createConverse`: an app whose server answers in one go

For an app whose server takes a question and returns the answer, with its sound, in one call (the
server adds what it needs: framing, safety, actions). The page owns its HTTP and its player.

```ts
import { createConverse, domRecorder, type ConverseReply } from '@seeyourai/talk-sdk'

interface Reply extends ConverseReply { action?: string }   // your server's own fields ride along

const talk = createConverse<Reply>({
  hear: (audio, { signal, early }) => myServer.hear(audio, { signal, early }),   // → text ('' = nothing)
  ask: (text, { signal }) => myServer.ask(text, { signal }),                     // → the line's id
  waitReply: (after, { signal }) => myServer.reply(after, { signal }),           // → Reply | null (not yet)
  play: (reply, { signal, onStart }) => myPlayer.play(reply.audio, { signal, onStart }),
  stop: () => myPlayer.stop(),
}, { recorder: domRecorder() })                         // the real mic, with its level meter

talk.on('turn', n => avatar.show(n.step, n.envelope))   // see "Events"
talk.on('reply', r => showLine(r))
// press() is false while a question is under way, while already held, or with live talk on.
button.onpointerdown = () => talk.press(); window.onpointerup = () => talk.release()
talk.send('typed question')
await talk.live.start()                                 // hands-free, until talk.live.stop()
await talk.live.mute()                                  // deaf to the mic, Live stays on; mute(true|false); getState().micMuted
talk.live.hold(); talk.live.release()                   // push to talk inside Live (below); live.held
talk.live.release(true, true); talk.live.latch()        // a tap that latches it on (below); live.latched
```

**Sentence by sentence** (the first sound one sentence away, not one whole answer): give the io
`renderPiece(text, { signal, engine, reply, index, of })` → `{ clip, envelope? }` (one piece in the
host's voice, e.g. `speakWithEnvelope` through your server; `reply` is the answer it is a piece of,
so your server can check the text is one, `index` of `of` which piece) and
`playPiece(piece, { signal })`; one without the other throws. Have your server send the answer
WITHOUT `audio`. What is said is `speech` as it is, when the answer has one, else
`speakable(text)`; `speechText(reply)` on the io says otherwise. It is cut with `splitSpeech` (no
length cap: pieces are fetched one at a time) and said with `playPieces`, the next piece fetched
while one plays; each piece's `envelope` is a `speaking` event when it starts. Hush, a clap, a
new question (`send`) or a press aborts the piece sounding and the one being fetched, also while
the first piece is still being rendered (the phase is still `thinking` then). A hush before the
first sound ends the turn as `stopped`, with no `speaking`.

Never quietly shorter: a piece that fails is tried once more (not after a 4xx, nor when what it
threw has `retry: false`) and is never stepped over. What is left, from that piece on, goes to
`sayRest(text, { signal })` if you give one (the browser's voice; it must stop when `signal`
aborts or `stop()` is called), else it is an `error` (during `play`) carrying the failure that
ended the pieces: not a render that failed and then worked when asked again (a host that sends
nothing for 75 s is a `TimeoutError`). Each hand-over to `sayRest` is a
`fallback` event, `{ error, from, of }` (why, and from which piece on, 0-based, of how many):
not an `error`, as the answer is still heard, but log it or show it to whoever runs the page, because a host
that refuses every piece looks exactly like this, every answer in the browser's voice. If
`sayRest` itself fails, the `error` is its own, with why it was needed as `cause`. A piece that
fails while it sounds is `interrupted` first, so the mouth stops with it, then `speaking` again
(with no envelope) while `sayRest` says the rest. An answer that brings `audio` is played as before, and
nothing is fetched for it, so a server that still renders the whole answer keeps working.

`getState()` / `subscribe()` give `{ phase, live, heard, note }` (`useSyncExternalStore`).
`phase`: `idle · starting · recording · listening · hearing · understanding · thinking · speaking`
(and `paused`, with clap clap below).
`note` is a code for the last try that was not an answer (`tap`, `not-heard`, `failed`,
`timeout`, `mic-blocked`, live talk's ends); the words are the page's. A live turn handed over as
a 0-byte clip (one live talk could not catch, below) is `not-heard` at once: `io.hear` is not
called. Also: `hush()` (stop
talking; an answer on its way is shown, not read), `follow()` (read out a line that comes later),
`seen(id)`, `hide()`, `releaseMic()`, `dispose()`. Waiting retries a failed look (`retries`,
`retryMs`) and gives up after `giveUpMs` (120 s).

### `createPageSDK`: the full talk page

What the harness's `/talk` page uses: it follows the agent's whole thread and renders speech
itself, piece by piece. Over an app's server, with the `app` profile (typing, history and live
talk; no pictures, reactions, agent picking or voice settings):

```ts
import { createPageSDK, browserDeps, appTransport, followThread } from '@seeyourai/talk-sdk'

const { sdk, host } = createPageSDK({
  ...browserDeps({
    transport: appTransport({ transcribe: (audio, o) => myServer.hear(audio, o), send: text => myServer.ask(text) }),
    render: (text, prefs, { signal }) => myServer.speak(text, { signal }),   // → { clip: Blob, engine, fellBack, envelope? }
  }),
  profile: 'app', bot: 'alphabot',
  spokenSuffix: '',   // your server frames lines itself; the default appends a note by mode (spokenNote)
})
const stop = followThread((after, signal) => myServer.lines(after, signal), host.setLines)
```

`followThread` long-polls (`GET …/messages?after=<id>&waitMs=25000` on the app talk API), hands
the whole thread to `host.setLines` on every change, and resyncs by itself after a failure.

### How long the call has been going (unreleased)

`SdkState.live.startedAt` is when Live went on (ms, the SDK's `now`), `null` while it is off. One
call is one stretch of Live being on: a pause, a mute or an agent talking does not restart it, and
only Live going off ends it (changing agent stops Live, so the next one is a new call). Additive:
nothing existing changes. The core exports `callClock(ms)` (`4:12`, `1:02:09`),
`callClockWords(ms)` (`4 minutes 12 seconds`) and `startCallTicker(startedAt, onTick, clock)`
(once at once, then on each whole second, over an injected clock); `@seeyourai/talk-sdk/ui` has
`<CallTimer state={state} />` (`.psdk-call-time`, tabular digits). It is a `role="timer"` with an
`aria-label` ("Call time 4 minutes 12 seconds"), not a live region, so a screen reader is not
told every second. (`createConverse`'s small loop has no start time.)

### The page speaks first (unreleased)

`host.greet(text)` (page side, `SdkHost`; not a method a profile or an app bridge can call) says one
line nobody asked for as a call begins, through the same voice and the same turn an agent's reply uses,
so it can be talked over. It resolves `false` (and says nothing) when Live is not on and
listening, the person is already talking, or the voice is muted. Nothing is sent to the agent for it
(no model turn); instead the next spoken question of that call carries one more sentence in its
note (`spokenNote({ …, opened })`) naming what the page said, so the agent's session knows the person
already heard it. The dashboard's line is just the agent's name and "What's up?" (`src/ui/call-greeting.ts`).
Additive: nothing existing changes.

### Mute the microphone during live talk (unreleased)

`talk.live.mute(on?)` / `sdk.live.mute(on?)` (omitted: toggle) resolves to whether the mic is
muted now; the state is `ConverseState.micMuted` / `SdkState.live.micMuted`. Live stays on, the
agent may go on speaking, and nothing the mic hears counts: no turn starts, a half-said one is
dropped, no claps. Muted time is not silence (the silence limit does not run and restarts on
unmute; a forgotten mute ends Live as `idle` after `mutedMaxMs`, 30 min). It ends with Live and
the next one starts unmuted. Additive: a profile that has no `live` refuses it (`live.mute` is
in `SDK_METHODS`), and nothing existing changes. Details and the Android call messages:
[live-talk.md](live-talk.md#mute-the-microphone).

### Hold to talk inside live talk (unreleased)

Push to talk without leaving the call. `sdk.live.hold()` opens the mic for one turn, muted or not,
and `sdk.live.release({ send? })` ends that turn **at once**: what was said is sent (after the
usual 350 ms tail that catches the last word), and the mic goes back to how it was (muted, if it
was muted). While held there is no pause detection, no silence limit and no turn cap: the turn
lasts exactly as long as the hold, up to `holdMaxMs` (`HOLD_MAX_MS`, 15 minutes; a `LiveOptions`
option), where it is sent by itself. Both resolve to whether they did anything: `hold()` is
refused while Live is off, opening, paused, or still answering the last turn (`busy`); a hold
while the agent speaks interrupts it. `release({ send: false })` throws the hold away.

State, in `SdkState.live`: `held` (a hold is on, through the tail), `heldUntil` (epoch ms the hold
is sent by itself; null when not held, for a warning before it), `holdEnd` (how the last one
ended, `HoldEnd`): `sent`, `cap` (sent at the limit), `tap` (shorter than `MIN_HOLD_MS`, nothing
sent), `empty` (held, nobody spoke, nothing sent), `dropped` (thrown away, muted, paused or
stopped). `micMuted` is false only while held, so a page in a "hold to talk" mode reports muted
everywhere else. `createConverse` has the same `talk.live.hold()` / `release(send?, latch?)` /
`latch()` / `held` / `latched`.

**Latched: one button for mute/unmute and push to talk** (unreleased). `sdk.live.release({ latch:
true })`: a release very soon after the press (under `MIN_HOLD_MS`, 300 ms) is not a tap that
sends nothing: the hold stays on with no finger on it (`SdkState.live.latched` true) until the next
`release()`, which sends it however short that press was (never a `tap`). A longer press is a
hold as before. The mic opens at the press either way, so nobody waits for the tap limit to start
talking. A latched turn is a held turn: no pause ends it, `holdMaxMs` still sends it, `heldUntil`
counts down, mute / pause / stop drop it. `sdk.live.latch()` opens a latched turn without a press
(a screen reader's toggle, a call notification's Unmute) or latches the hold that is on; it is
refused when `hold()` would be. Low level: `live.release(send, latch)`, `live.latch()`,
`live.latched`, hook `onLatch()`.

`useHoldToTalk(sdk, { live: true, onRefused? })` is the same press for a button: pointer capture,
letting go anywhere, a lost pointer, a hidden page or the window losing focus all let go
(`liveHoldRelease`: sent if somebody spoke), Escape throws it away, and its `keys`
(`onKeyDown`/`onKeyUp`) make Space or Enter held on the button hold. `{ live: true, latch: true }`
makes it the one-button toggle: a finger or key let go quickly latches (`liveHoldRelease('up',
true)`), the next press sends; a lost pointer, a hidden page or lost focus never latch.
`useMuteKey(sdk, { mute? })` takes the page's own toggle for `M` (such a page's mute is its big
button). Additive: `live.hold`, `live.release` and `live.latch` are in `SDK_METHODS` and need
`live`; nothing existing changes. Details:
[live-talk.md](live-talk.md#hold-to-talk-inside-live).

### Clap clap: pause and resume live talk by clapping (unreleased)

Off by default. With `live: { clap: true }` (or `createLive(…, { clap: true })`), two claps
pause live talk and two more resume it. Hold to talk is not affected.

```ts
const talk = createConverse(io, { recorder: domRecorder(), live: { clap: true } })
talk.on('clap', n => banner(n.action === 'paused' ? (n.discarded ? 'Dropped. Clap twice to go on' : 'Paused') : ''))
talk.subscribe(() => drawPaused(talk.getState().phase === 'paused'))
pauseButton.onclick = () => (talk.getState().phase === 'paused' ? talk.live.resume() : talk.live.pause())
await talk.live.start()
```

- **What counts.** Two sharp claps 120-700 ms apart (onset to onset), quiet between them, then
  quiet for 250 ms and at least 1.3 × the gap. A third clap in time makes it a row (applause, a
  game) and a row toggles nothing until it has been quiet for 1 s. One clap does nothing. Each
  clap must rise from quiet within ~10 ms, peak ≥ 24 dB over the room, be mostly high
  frequencies, and be 18 dB down 60-80 ms later (`clap: { …thresholds }`, `CLAP_DEFAULTS`). A
  clap whose first ms come through muffled (a phone's noise suppression opening on it) is timed
  from where it rises sharply again (9 dB over the 10 ms before, and bright), not from the
  muffled edge; a vowel swelling after a soft "t" or "k" is neither.
  Tuned for few false pauses: clapping again is cheap. A clap within ~100 ms of the last word is
  usually missed.
  Claps 0.7-1 s apart are a slow row (nothing), and so is a double clap less than 1 s after a
  stray single clap: clap again.
- **One clap to pause: `clap: { claps: 1 }`.** One clap pauses; **a double clap resumes**
  (`resumeClaps`, default 2 whatever `claps` is). `clap: { claps: 1, resumeClaps: 1 }` makes it
  one clap each way. One clap counts once 700 ms (`maxGapMs`) pass with no second clap and it is
  quiet from 150 ms after it, so it acts ~0.7 s after the clap; lower `maxGapMs` to act sooner.
  A second clap inside that window makes a row: while listening, **a double clap toggles
  nothing** (not twice), and neither does applause, until 1 s without a clap. A clap with
  talking straight after it does not count.
  - **False pauses AND false resumes happen.** A single clap is any one short, sharp, bright
    sound from quiet: a tongue click, a finger snap, a pen dropped on a desk, a cup set down, a
    knuckle rapped on a table, a keystroke, a short cough, a gunshot or a door on the TV, a
    toy. Each of those can pause (it throws away the sentence under way), and, with
    `resumeClaps: 1`, resume: the mic opens again with nobody meaning it to.
  - That is why resuming asks for the double gesture by default: a false pause costs a clap to
    undo, a false resume starts listening (and sending what it hears) uninvited.
  - A false resume is bounded only by the resume cue (it plays, audibly) and by what live talk
    does anyway: after 60 s with nobody talking it ends (`idle`). Paused, nothing stops a false
    resume from happening any time within the 5 minutes (`pausedMaxMs`) before live talk ends.
- **What stays private.** Audio while PAUSED never leaves the device. A sentence the claps cut
  **before it was handed over** is never asked (with early transcription it may already have
  been uploaded for transcription); one cut later may already have been asked, and is then
  answered without being spoken. The `clap` event says which (`discardedTurn`). In detail:
  - The end of a turn (and the `maxTurnMs` cap) waits while a clap may be coming. So a sentence
    is never handed over (`onUtterance` / `hear` / `ask` are not called) **if the first clap
    lands within the turn-end pause**: 900 ms after the last word (`pauseMs`).
    `discardedTurn: 'unsent'`.
  - A first clap later than that is too late to hold the turn: it was already handed over, and
    the pause only aborts it (`discardedTurn: 'handed-over'`): a question not yet sent is not
    sent; one already sent is answered (the `reply` event, the thread) but not spoken.
  - The wait is 2 s (`CLAP_HOLD_MS`), longer if the claps are set to be slower (`maxGapMs`,
    `quietMs`: as long as their gesture can take, `pendingMaxMs`), but **never more than 5 s**
    (`CLAP_HOLD_MAX_MS`): claps set slower than that are decided too late to hold the turn, and
    it is sent first (then `'handed-over'`). The wait never makes a clip longer than `maxTurnMs`
    (a host's recording limit, in `createPageSDK`). A turn is cut there as without claps; if a
    clap may be coming then, recording stops all the same (phase `busy`) and the finished clip
    waits, unsent, while the meter listens for the clap: then it is sent, or thrown away
    (`'unsent'`). If the meter stops meanwhile, the clip is not sent (`mic-lost`). Talking on
    after a held end is the same turn, and its limit counts from its first word.
  - **Unknown is not "no clap".** If a clap was heard in the turn and samples went missing
    before it was decided (a hidden page with `keepWhenHidden`, readings that come late), it may
    have been the claps over this sentence: nothing toggles, and the turn is **not sent**. It
    ends as a turn not caught: `onUtterance` gets an empty clip (`createConverse`: note
    `not-heard`, nothing heard or asked; `createPageSDK`: note `not-heard`), never a `clap`
    event. A dropped sentence is visible and said again; one sent over claps is not.
  - With early transcription (`prepare`, `createConverse`'s `early`), 400 ms of quiet (`earlyMs`)
    before the first clap may already have uploaded the sentence for transcription. That is
    aborted and its text never asked, but the audio did leave the device.
- **Pausing** (in `listening`, `hearing`, `busy` or `speaking`) throws away the turn under way as
  above, and stops an answer playing. Phase `paused` (live and `createConverse`), turn step
  `paused`, then the `clap` event / `onClap` hook: `{ action, discarded, discardedTurn, by:
  'clap' | 'call', cue }`. `discarded` (a boolean, as before) is true when something they said
  was thrown away, in either case; `discardedTurn` is `'unsent'`, `'handed-over'`, or null.
- **While paused**, every recorder is stopped and none starts, nothing is handed to the page, no
  level events. Only the meter keeps reading the mic, on the device, to hear the next claps.
  After `pausedMaxMs` (5 min) live talk ends (`idle`). `live.pause()` / `resume()` do the same
  from a button.
- **Late readings and hidden pages.** `domMeter`'s analyser holds 16384 samples (~340 ms), so a
  timer firing late (Chrome was measured at up to ~145 ms apart while an answer played) still
  hands over every sample, timed by the audio clock rather than the timer. Later than that (a
  background tab's ~1 s timer) the samples between are missing, and what the meter did not hear
  is not quiet: a stretch with samples missing can be neither a clap nor the quiet around one. With `keepWhenHidden`, claps are not listened for while the page is
  hidden (`deps.hidden`, in `domRecorder()`).
- **Cues.** Each toggle plays a short cue through `deps.cue` (`domRecorder()` brings `domCue`:
  oscillators, two notes down to pause, up to resume, a tick first when a turn was thrown
  away). The mic is not listened to for the cue plus 150 ms, so a cue is never a clap or a turn,
  and the recorder starts after it. `clap: { cues: false }` plays none; `cues: kind => ms` plays
  the app's own (return its length).
- **Needs the samples.** The detector listens to the same mic samples as the level meter
  (`domMeter` hands them over as `onDb(db, frame)`); a meter that gives only levels has no clap
  clap. `onDb`'s frame says how many samples it `missed` before the ones it carries.
- `createPageSDK` takes the same `live: { clap: true }` and shows `state.live.phase === 'paused'`
  (talk phase `idle`); it has no `pause()`/`resume()` or `clap` event yet, and the default UI
  draws a paused mic as idle.

## Events (`turn`)

Both drivers emit the same stream for an avatar, never the same step twice in a row:

| step | when |
| --- | --- |
| `ready` | the mic is open |
| `listening` | waiting for a voice (live: `reason` = how the turn before ended) |
| `hearing` | there is a voice (`level` events carry the loudness, ~30/s) |
| `understanding` | what was said is being transcribed and sent |
| `thinking` | the agent has it |
| `speaking` | the first sound of the answer; again with `envelope` (`{ windowMs, envelope: number[] }`, 0..1) per piece whose loudness is known |
| `interrupted` | cut off mid-answer |
| `paused` | live talk is paused (clap clap, or `live.pause()`): nothing is heard until resumed |
| `ended` | over; `reason`: `done`, `not-heard`, `failed`, `timeout`, `tap`, `cancelled`, `mic-blocked`, `replaced`, or a live-talk end |

Each also has `mode`: `hold`, `live`, `typed` or `say`.

## The default UI

```tsx
import '@seeyourai/talk-sdk/ui.css'
import { TalkStage, Answer, useSdkState, useHoldToTalk, useWaitClock } from '@seeyourai/talk-sdk/ui'

function Talk({ sdk }) {
  const state = useSdkState(sdk)
  const { onPointerDown } = useHoldToTalk(sdk)
  const now = useWaitClock(state.waitStart)
  return <><TalkStage sdk={sdk} state={state} now={now} onPointerDown={onPointerDown} /><Answer heard={state.heard} replies={state.replies} /></>
}
```

`TalkStage`, `HoldButton`, `Orb`, `MicLevel`, the live pieces and the hooks work over a `createPageSDK`
instance; `Answer` and `Conversation` (`lines`, e.g. from `followThread`) take plain props.

**Mute button** (unreleased; opt in, nothing changes without it). `MuteButton` (`sdk`, `state`,
`small`, `round`) is a real button with `aria-pressed`, named "Mute microphone" / "Unmute microphone", at
least 44 px, and says the change to a screen reader; it draws nothing while live talk is off.
`MutedBanner` is the unmistakable "Muted", `LiveSign` shows "Mic is muted" (and drops the level
bars) once `state.live.micMuted`, and `useMuteKey(sdk)` makes `M` toggle it while live talk is on
(never while typing, never with Ctrl, Cmd or Alt). Words: `MUTE_WORDS`, `LiveWords.micMuted`.

**Speaker button** (unreleased; opt in). `SpeakerButton` (`state`, `speaker`, `onToggle`,
`small`, `round`, `words`, `className`, `disabled`) switches a phone call's sound between the speaker and
the earpiece or headset, next to `MuteButton` and in its look. `speaker` is
`{ on, available, pending? } | null`, from whatever runs the call (the dashboard's comes from the
Android app, capability `call` 4, see [live-talk.md](live-talk.md)); `onToggle(on)` asks for the
change. It is a real button with `aria-pressed`, named "Speaker", says the change to a screen
reader, and draws nothing unless live talk is on and `speaker.available`, so in a browser it never
shows. Words: `SPEAKER_WORDS`.

**Round buttons** (unreleased; opt in). `round` on `MuteButton` or `SpeakerButton` draws the
picture in a circle with its word under it, as on a phone's call screen: one button, `aria-pressed`
and the names exactly as without it, pressed fills the circle (Mute amber, Speaker the speaking
colour). The circle is `--psdk-round` across (default 64px). Any button of your own can wear the
same face: class `psdk-round`, with a `psdk-round-face` (the picture) and a `psdk-round-word`
inside. Without `round` nothing changes. The dashboard's On the go page is a row of these. On the chat, Mute and Speaker are the small buttons in the call's pill.

![A call on the chat, muted](media/talk-live-muted.webp)
![A call on the chat, with the app's Speaker button](media/talk-call-speaker.webp)

**Recording bar** (unreleased; opt in). Hold to talk with the Telegram-style bar: pass
`useHoldToTalk(sdk, { gesture: true })`, which returns `gesture` as well as `onPointerDown`, and
draw `<RecordingBar gesture={gesture} />` where the bar goes (a place that keeps its height, so
nothing jumps) and `<LockHint gesture={gesture} />` inside a `position: relative` box that is the
button's own (class `psdk-anchor`). Without `gesture: true` the hook, and every component above,
behaves exactly as before: a release always sends.

| What the person does | What happens |
| --- | --- |
| holds | red dot, the time `0:03` (from when the recorder is really running), "Slide to cancel", a lock above the button |
| slides 80 px or more sideways and lets go | "Release to cancel" while past the line, then `talk.cancel()` and "Cancelled" for a moment; sliding back (a little short of the line) takes it back |
| slides 80 px or more up | LOCKED: recording goes on with the finger lifted; the bar has the time, Cancel (`talk.cancel()`) and Send (`talk.stop()`) |
| Escape (held, armed or locked) | `talk.cancel()` |
| page hidden, or the pointer is lost | as before: hidden discards, a lost pointer ends the hold like a release that never cancels |
| a short press, the space bar | as before (the too-short hint; the bar has no slide with a key, it says "Esc to cancel") |

The rules are a plain module, `gestureStep` / `createHoldGesture` (`browser/hold-gesture.ts`, also
exported from the core, with `CANCEL_DRAG_PX`, `LOCK_DRAG_PX`, `timerText`): pointer positions and a
clock in, `start`, `stop` or `cancel` out. Words: `RECORDING_WORDS`.

![Hold to talk, recording](media/talk-hold-recording.webp)
![Slid to cancel](media/talk-hold-cancel-armed.webp)
![Locked](media/talk-hold-locked.webp)

**Styling.** Every class is `psdk-…`, and the colours and sizes are CSS variables declared at
zero specificity, so set them anywhere above the pieces:

```css
.my-talk { --psdk-from: #22c55e; --psdk-to: #14b8a6; --psdk-size: min(60vw, 220px); --psdk-radius: 16px; }
```

`--psdk-from/-to` (the orb), `--psdk-speak-from/-to` (while speaking), `--psdk-live`, `--psdk-warn`,
`--psdk-focus`, `--psdk-text/-dim/-faint`, `--psdk-surface/-raised/-border/-border-soft`,
`--psdk-radius`, `--psdk-track`, `--psdk-gap`, `--psdk-fade`, `--psdk-size`.
Words are props (`words`, `hints`, `faces`, `liveWords`), and `button`, `word`, `live` and
`status` replace a part of `TalkStage` with your own.

**Skipping it.** Do not import `/ui` or `ui.css`. Draw from `getState()` and the `turn` and
`level` events; nothing in the core assumes a look. (`createConverse` has no default UI: draw it.)

## The server half

The app talk API listens on loopback and refuses browsers, so the app's server calls it:

```ts
import { createAppTalkClient, AppTalkError } from '@seeyourai/talk-sdk/server'

const talk = createAppTalkClient({ token: () => readFileSync(tokenFile, 'utf8') })   // read per call: rotation needs no restart

const { features, talkSdk, talkSdkSources } = await talk.health()
const { id } = await talk.send('alphabot', framedText, { idempotencyKey, signal })   // a waking agent is retried with the same key
const line = await talk.waitForReply('alphabot', id, { maxMs: 25_000 })      // or lines('alphabot', { after: id, waitMs: 25_000 })
const heard = await talk.transcribe('alphabot', audio, 'audio/webm', { context: 'Saturn, orbit', early: false })
const voice = await talk.speakWithEnvelope('alphabot', line.speech ?? line.text)   // or speak() → WAV bytes
```

Errors are `AppTalkError { status, code, retryAfter }`; `status` 0 means it never got an answer
(`unreachable`, `timeout`, `aborted`, `no_token`, or `bad_bot`: an agent name is checked against
the server's own rule, `BOT_NAME`, before any URL is made). An abort also ends the wait before a
waking agent is tried again. The client is server-only (it uses `node:crypto`). Pass your own words to the browser, never the
host's body. What an app is for (who is talking, its rules, its actions, rate limits per user)
stays in the app.

## How the package is made (seeyourai)

The source is in `packages/talk-sdk/src/`. The entries are `core.ts`, `ui.ts`, `server.ts` and
`cli.ts`. `browser/` is the headless core, `react/` the default look (with `ui.css`), and
`app-talk-client.ts` the server half. A few small files are shared with the harness's server and
stay in `src/` (`release.ts` lists them). `packages/talk-sdk/build.ts` bundles it (ESM, readable, React left external), writes `.d.ts`
files, `ui.css` and `build.json` (`name`, `version`, `sources`, `release`), and packs the tarball (`--out-dir <dir>` builds somewhere other
than `packages/talk-sdk/out`). The dashboard imports the
same files, so there is never a second copy. Tests:
`tests/talk-sdk-*.test.ts` and `tests/app-talk-client.test.ts` (the client against the real API
handler; the built tarball in a fresh project with no harness on the path).
