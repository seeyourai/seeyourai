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

- the dependency is not a tarball in the app's repo: only `file:…/seeyourai-talk-sdk-<version>.tgz` pins. A bare version, a range, a branch, a URL or a folder is refused;
- the pinned tarball cannot be read, or is not `@seeyourai/talk-sdk` at the version its name says;
- its `build.json` does not say `release: true` (built off a release tag, or with uncommitted changes): use a release build;
- the installed version is not the pinned one (run `npm install`);
- the installed package is not the tarball, file for file: the check opens the tarball itself (gzip + tar, no dependencies) and compares every file, `package.json` included. A file missing, different or extra fails, and so does a symlink (`.DS_Store` is ignored), so the SDK cannot be edited in the app. The tar reader is strict: it checks every header's checksum, and refuses an archive or entry cut short, a link, a path outside `package/`, and anything that unpacks past 50 MB;
- the host runs the pinned version and the tarball was built from other sources (its `build.json` `sources` is not the host's). A tarball unpacked, edited and packed again with its `build.json` left as it was is not caught here: the lockfile's integrity hash and the app's own review stop that.

Asking the host is optional and never needs the network to pass:

| how | |
| --- | --- |
| `--harness <seeyourai checkout>` | that checkout's version (its release tag) and the hash of its SDK sources (git must be on the path) |
| `TALK_SDK_TOKEN_FILE=<app token file>` (or `TALK_SDK_TOKEN`), optional `TALK_SDK_BASE` | asks the app talk API's `/health`, which reports `talk_sdk` and `talk_sdk_sources` (3 s timeout) |
| neither, or the host does not answer, or answers without `talk_sdk` or its sources | a note, exit 0 |

A newer version on the host is a note: a version says when, not what changed, so read its notes before upgrading. `--strict` makes every note a failure, so a strict check passes only when the host vouches for the pinned tarball's sources (run it where the host is: CI next to the harness, or the server). A tarball of the host's version built from other sources fails with or without `--strict`. `talk-sdk version` prints the installed version and its sources hash.

## Versions

A version is a seeyourai **release tag** without its "v": `vYYYY.M.N` (year, month not zero-padded, the N-th release that month) or `vYYYY.M.N-beta.K`. One tag for the whole repo: the harness and the SDK are released together. No file holds the version; the build puts it in (`TALK_SDK_VERSION`, the packed `package.json`, `dist/build.json`). Versions order as semver does: 2026.12.1-beta.1 < 2026.12.1 < 2026.12.2 < 2026.12.10 < 2027.1.1.

A build is stamped with the hash of its sources (`TALK_SDK_SOURCES`, `dist/build.json`; the sources are `SDK_SOURCES` in `packages/talk-sdk/release.ts`: the files the package is built from, plus this doc), never a commit or a time: the same release built twice is the same bytes. A build is a **release** when HEAD is exactly on a release tag and the SDK's files have no uncommitted changes. Anything else is a dev build, `<last tag>-dev+<short sha>`: the build refuses one unless `--dev`, says `release: false` in `build.json`, and `talk-sdk check` fails it. `--version <YYYY.M.N[-beta.K]>` names a version without a tag (a dev build). Nothing is published.

## Upgrade

1. Copy the new tarball into `vendor/`, delete the old one.
2. Change the one line in `package.json` to the new file name.
3. `npm install`, then build (the check runs).

## The core: two ways to drive it

### `createConverse`: an app whose server answers in one go

For an app whose server takes a question and returns the answer, with its sound, in one call (the server adds what it needs: framing, safety, actions). The page owns its HTTP and its player.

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

**Sentence by sentence** (the first sound one sentence away, not one whole answer): give the io `renderPiece(text, { signal, engine, reply, index, of })` → `{ clip, envelope? }` (one piece in the host's voice) and `playPiece(piece, { signal })`; one without the other throws. Have your server send the answer WITHOUT `audio`. What is said is `speech` when the answer has one, else `speakable(text)` (`speechText(reply)` on the io says otherwise). It is cut with `splitSpeech` and said with `playPieces`, the next piece fetched while one plays; each piece's `envelope` is a `speaking` event when it starts. Hush, a clap, a new question (`send`) or a press aborts the piece sounding and the one being fetched. A hush before the first sound ends the turn as `stopped`, with no `speaking`.

Never quietly shorter: a piece that fails is tried once more (not after a 4xx, nor when what it threw has `retry: false`) and is never stepped over. What is left, from that piece on, goes to `sayRest(text, { signal })` if you give one (the browser's voice; it must stop when `signal` aborts or `stop()` is called), else it is an `error` carrying the failure that ended the pieces (a host that sends nothing for 75 s is a `TimeoutError`). Each hand-over to `sayRest` is a `fallback` event, `{ error, from, of }`: not an `error`, as the answer is still heard, but log it, because a host that refuses every piece looks exactly like this, every answer in the browser's voice. If `sayRest` itself fails, the `error` is its own, with why it was needed as `cause`. A piece that fails while it sounds is `interrupted` first, then `speaking` again (with no envelope) while `sayRest` says the rest. An answer that brings `audio` is played as before, so a server that still renders the whole answer keeps working.

`getState()` / `subscribe()` give `{ phase, live, heard, note }` (`useSyncExternalStore`). `phase`: `idle · starting · recording · listening · hearing · understanding · thinking · speaking` (and `paused`, with clap clap below). `note` is a code for the last try that was not an answer (`tap`, `not-heard`, `failed`, `timeout`, `mic-blocked`, live talk's ends); the words are the page's. A live turn handed over as a 0-byte clip is `not-heard` at once: `io.hear` is not called. Also: `hush()` (stop talking; an answer on its way is shown, not read), `follow()` (read out a line that comes later), `seen(id)`, `hide()`, `releaseMic()`, `dispose()`. Waiting retries a failed look (`retries`, `retryMs`) and gives up after `giveUpMs` (120 s).

### `createPageSDK`: the full talk page

What the harness's `/talk` page uses: it follows the agent's whole thread and renders speech itself, piece by piece. Over an app's server, with the `app` profile (typing, history and live talk; no pictures, reactions, agent picking or voice settings):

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

`followThread` long-polls (`GET …/messages?after=<id>&waitMs=25000` on the app talk API), hands the whole thread to `host.setLines` on every change, and resyncs by itself after a failure.

## Live talk

Headless: no look, no words, no HTTP. Everything is injected, so it runs under `bun test`; `dom-mic.ts` has the browser half (`domRecorder()` includes `meter`).

| file (`packages/talk-sdk/src/`) | gives you |
| --- | --- |
| `browser/level.ts` | mic loudness: `level` 0..1 to draw, `heard` = louder than the room |
| `browser/turns.ts` | when somebody started, finished, coughed, or talked over an answer |
| `browser/live.ts` | the hands-free loop on top of both |
| `browser/live-chat.ts`, `questions.ts` | the conversation on top of that: `sdk.live` |
| `browser/turn-news.ts` | the events an avatar follows |
| `react/` | React pieces to put on a page |

### Level while holding to talk

`createRecorder(domRecorder(), { …, onLevel })`, or `sdk.on('level', l => …)` on a talk SDK. About 30 a second while recording, then one `null`. Draw it straight to the element; it is deliberately not part of the SDK's state. A meter that fails never stops a recording. The meter (an AudioContext) runs only if somebody wants it: the SDK starts it for a `level` listener, also one added while a recording is running. With `createRecorder`, leave `onLevel` out, or pass `wantsLevel()` and call `rec.startMeter()` when that becomes true mid-recording.

### How Live works

```ts
const live = createLive(deps, {
  onPhase(phase, why) {},   // off opening listening hearing busy speaking; why = the reason it went off
  onLevel(l) {},
  async onUtterance(audio, turn) {
    const text = await transcribe(audio, { signal: turn.signal })
    if (!text) return                // back to listening
    const answer = await askTheBot(text, { signal: turn.signal })
    if (turn.signal.aborted) return
    turn.speaking()                  // call just BEFORE it is audible: from now it can be talked over
    await play(answer)               // must settle when stopSpeech() is called
  },
  stopSpeech() { player.stop() },
}, { pauseMs: 900 })
button.onclick = () => live.start()  // inside a tap
```

- `deps` is `domRecorder()` (its `meter` is required here). A hidden page ends it by itself (pass `keepWhenHidden: true` to decide for yourself). `live.stop()` ends it. Both close the mic at once and send nothing that was not finished.
- `onLevel` gets one `null` when the mic stops being listened to. Every hook may call `stop()`, `start()` or `flush()`. `live.say(work)` speaks something nobody asked for; false unless it listens.
- **Busy is deaf.** A line sent while the agent is answering would queue behind that answer and the next line would be taken for a reply to the wrong one.
- **Together with push to talk**: use one at a time. Call `recorder.releaseMic()` before `live.start()` and keep the talk button away while live talk is on. In the talk SDK both are one object and it keeps them apart.

**Why it went off** (`onPhase('off', why, detail)`; `detail` is the browser's own error, for a log; show a sentence for every `why` the person did not cause):

| `why` | when |
| --- | --- |
| `stopped`, `hidden` | `stop()`; the page was hidden, or `hide()` |
| `idle` | nobody talked for `idleOffMs` (60 s); coughs and bumps do not count |
| `mic-blocked` | the browser refused the microphone |
| `error` | it could not start: no meter, or not one reading from it |
| `mic-lost` | the mic ended or stayed muted, or no level readings for 2.5 s while listening or speaking (a phone call, a suspended AudioContext) |
| `timeout` | an answer had not begun after `busyMaxMs` (3 min) or not ended after `speakMaxMs` (5 min) |
| `noisy` | three turns in a row were cut off at `maxTurnMs` with never a pause |

**Turns.** A turn is cut off at `maxTurnMs` (`MAX_TURN_MS`, 5 minutes from its first sound) only if nobody pauses for `pauseMs` in all that time, so a ramble with breaths is one turn. At the cap it is sent as it is, and busy is deaf: **what is said after the cut, while it is being answered, is lost.** The third such turn in a row is not sent (`noisy`). A profile with a shorter `maxRecordMs` (the restricted app profile, 60 s) lowers the cap. A sound that stays flat for 3 s becomes the room, however loud, and a flat turn of 2 s or more is not sent; a quick "no" is never judged for flatness. A noise that rises and falls (music, a television) looks like talking.

**Talking over an answer.** It stops the answer's **sound**; the agent's turn is already over by then. Call `turn.speaking()` just before the answer is audible: its leak into the mic is measured for 600 ms from the first audible moment and followed after that. Interrupting takes about half a second of syllables clearly louder than the leak; a beep or a bang does not count. An answer spoken in pieces is ONE answer: call `turn.speaking()` from the `onStart`, which fires once, right before the first sound. The leak is forgotten after about 4 s of quiet, so a loud answer may interrupt itself after a gap between pieces. Nothing audible for 2.5 s means it does not leak (headphones); before that, the first person to talk is taken for the answer, and their next try works. The clip may begin with up to 2.5 s of the answer's own leak, which transcription may pick up as words. After `maxBargeIns` (3) answers talked over in a row the next plays to its end, in case it is hearing itself; 0 switches talking over off. Echo cancellation differs by phone: test on a real one.

### Sooner: transcribe at the pause

A turn ends after `pauseMs` (900) of quiet, and only then would transcription begin. With a `prepare` hook it begins `earlyMs` (400) into the quiet, on the clip so far, and the turn takes it up if nothing more was said:

```ts
// ONLY on a host that says it can (below)
prepare: canEarly ? (audio, signal) => transcribe(audio, { early: true, signal }) : undefined,   // ?early=1
async onUtterance(audio, turn) {
  const t = await (turn.prepared ?? Promise.reject()).catch(() => transcribe(audio, { signal: turn.signal }))
```

- `turn.prepared` is null when they talked on, and may reject (the host refuses an early clip with 429 while it is busy): always fall back to the whole clip. Nothing in `prepare` may be something that cannot be thrown away.
- **`prepare` must not send `?early=1` to a host that does not say it knows it** (`transcribe.early` in `GET /api/voice`; `early-transcribe` in the `features` of the app talk API's `/health`).
- It is null too when the pause could not be followed to its end. At most three times in a turn; `earlyMs: 0` switches it off. A word too soft to be noticed, said in the last half second, is in the whole clip but not the early one.

### Mute the microphone

`live.mute(on?)` / `talk.live.mute(on?)` / `sdk.live.mute(on?)` (omitted: toggle) silences the microphone while Live stays on, and resolves to whether it is muted now. `live.muted` reads it (`ConverseState.micMuted`, `SdkState.live.micMuted`); the hook `onMute(muted, discarded)` says when it changes (`discarded`: muting threw away a turn not yet sent). The mic stays open, so unmuting is instant (the tracks are disabled, not stopped).

- Muted, there is no speech detection, no turn starts, nothing is sent and no clap counts. A turn being said, or whose end was being waited for, is dropped. The agent may go on speaking, and an answer already on its way is delivered.
- **Muted time is not silence.** The silence limit (`idleOffMs`, 60 s) does not run while muted and restarts on unmute. A forgotten mute is bounded by `mutedMaxMs` (`MUTED_MAX_MS`, 30 min), which ends Live as `idle`; `Infinity` switches it off (the Android call uses that: the call is what a person hangs up).
- It ends with Live: the next one starts unmuted. A mute asked while Live is off is ignored (`false`); a profile that has no `live` refuses it (`live.mute` is in `SDK_METHODS`).

![A call on the chat, muted, on a phone](media/talk-live-muted.webp)

### Hold to talk inside Live

Push to talk without leaving the call, for a page that keeps the mic muted and opens it only while a button is held. `live.hold()` / `live.release(send = true)` (`sdk.live.hold()`, `sdk.live.release({ send? })`; `live.held` reads it, the hook `onHold(held, how)` says when it changes). `createConverse` has the same `talk.live.hold()` / `release(send?, latch?)` / `latch()` / `held` / `latched`.

- `hold()` opens the mic for one turn, muted or not, and gives the turn a fresh recorder from the press. It is refused while Live is off, opening, paused or `busy` (still answering the last turn). While the agent speaks it interrupts it (not counted against `maxBargeIns`).
- While held there is no pause detection, no silence limit and no turn cap: only `holdMaxMs` (`HOLD_MAX_MS`, 15 min; a `LiveOptions` option) ends it, sent as `cap`.
- `release()` waits `TAIL_MS` (350 ms, for the last word), then sends what was heard as one clip (`sent`), or nothing if nobody spoke (`empty`). Shorter than `MIN_HOLD_MS` (300 ms) is a tap and sends nothing (`tap`). `release({ send: false })` throws it away (`dropped`). Then the mic goes back to how it was (muted, if it was muted). A press during the tail carries on the same hold. `mute()`, pause or any end while held drops the hold; `say()` is refused while held.
- State in `SdkState.live`: `held` (through the tail), `heldUntil` (epoch ms the hold is sent by itself, for a warning), `holdEnd` (`HoldEnd`: `sent`, `cap`, `tap`, `empty`, `dropped`). `micMuted` is false only while held.
- **Latched: one button for mute/unmute and push to talk.** `release({ latch: true })` (`live.release(send, latch)`, hook `onLatch()`): a release under `MIN_HOLD_MS` is not a tap that sends nothing: the hold stays on with no finger on it (`SdkState.live.latched`) until the next `release()`, which sends it however short that press was. A longer press is a hold as before. The mic opens at the press either way. A latched turn is a held turn: no pause ends it, `holdMaxMs` still sends it, mute / pause / stop drop it. `latch()` opens a latched turn without a press (a screen reader's toggle, a call notification's Unmute) or latches the hold that is on; it is refused when `hold()` would be.
- `useHoldToTalk(sdk, { live: true, onRefused? })` is the same press for a button: pointer capture, and letting go anywhere, a lost pointer, a hidden page or lost focus all let go (sent if somebody spoke); Escape throws it away; its `keys` make Space or Enter held on the button hold. `{ live: true, latch: true }` makes it the one-button toggle: let go quickly latches, the next press sends. `useMuteKey(sdk, { mute? })` takes the page's own toggle for `M`. `live.hold`, `live.release` and `live.latch` are in `SDK_METHODS` and need `live`.

The dashboard's call screen uses it for **On the go** (below).

![On the go: the mic off](media/talk-call-go.webp)
![On the go, tapped: the mic on until the next tap](media/talk-call-go-latched.webp)
![On the go, held](media/talk-call-go-held.webp)

### Clap clap: pause and resume live talk by clapping

Off by default. With `live: { clap: true }` (or `createLive(…, { clap: true })`), two claps pause live talk and two more resume it. Hold to talk is not affected.

```ts
const talk = createConverse(io, { recorder: domRecorder(), live: { clap: true } })
talk.on('clap', n => banner(n.action === 'paused' ? (n.discarded ? 'Dropped. Clap twice to go on' : 'Paused') : ''))
talk.subscribe(() => drawPaused(talk.getState().phase === 'paused'))
pauseButton.onclick = () => (talk.getState().phase === 'paused' ? talk.live.resume() : talk.live.pause())
await talk.live.start()
```

- **What counts.** Two sharp claps 120-700 ms apart (onset to onset), quiet between them, then quiet for 250 ms and at least 1.3 × the gap. A third clap in time makes it a row (applause) and a row toggles nothing until it has been quiet for 1 s; so do claps 0.7-1 s apart, and a double clap less than 1 s after a stray single clap. One clap does nothing. Each clap must rise from quiet within ~10 ms, peak ≥ 24 dB over the room, be mostly high frequencies, and be 18 dB down 60-80 ms later (`clap: { …thresholds }`, `CLAP_DEFAULTS`). Tuned for few false pauses: clapping again is cheap. A clap within ~100 ms of the last word is usually missed.
- **One clap to pause: `clap: { claps: 1 }`.** One clap pauses; **a double clap resumes** (`resumeClaps`, default 2); `clap: { claps: 1, resumeClaps: 1 }` is one clap each way. One clap counts once 700 ms (`maxGapMs`) pass with no second clap, so it acts ~0.7 s after the clap; lower `maxGapMs` to act sooner. A double clap, or applause, toggles nothing until 1 s without a clap. **False pauses and false resumes happen**: any one short, sharp, bright sound from quiet (a tongue click, a finger snap, a pen dropped, a cup set down, a keystroke, a short cough, a door on the TV) can pause, which throws away the sentence under way, and with `resumeClaps: 1` resume, which opens the mic with nobody meaning it to. That is why resuming asks for the double gesture by default. A false resume is bounded only by the resume cue (audible) and by `pausedMaxMs` (5 minutes), after which live talk ends (`idle`).
- **What stays private.** Audio while PAUSED never leaves the device. A sentence the claps cut **before it was handed over** is never asked; one cut later may already have been asked, and is then answered without being spoken. The `clap` event says which (`discardedTurn`):
  - The end of a turn waits while a clap may be coming. If the first clap lands within the turn-end pause (900 ms after the last word, `pauseMs`) the sentence is never handed over (`onUtterance` / `hear` / `ask` are not called): `discardedTurn: 'unsent'`. A later first clap is too late to hold the turn: it was already handed over, and the pause only aborts it (`'handed-over'`): a question not yet sent is not sent; one already sent is answered (the `reply` event, the thread) but not spoken.
  - The wait is 2 s (`CLAP_HOLD_MS`), longer for slower claps (`maxGapMs`, `quietMs`, `pendingMaxMs`) but **never more than 5 s** (`CLAP_HOLD_MAX_MS`); slower claps are decided too late, and the turn is sent first (`'handed-over'`). The wait never makes a clip longer than `maxTurnMs`. If the meter stops while a finished clip waits, the clip is not sent (`mic-lost`).
  - **Unknown is not "no clap".** If a clap was heard in the turn and samples went missing before it was decided (a hidden page with `keepWhenHidden`, late readings), nothing toggles and the turn is **not sent**: it ends as a turn not caught (`not-heard`), never a `clap` event.
  - With early transcription (`prepare`, `early`), 400 ms of quiet (`earlyMs`) before the first clap may already have uploaded the sentence for transcription. That is aborted and its text never asked, but the audio did leave the device: a known limit.
- **Pausing** (in `listening`, `hearing`, `busy` or `speaking`) throws away the turn under way and stops an answer playing. Phase `paused` (live and `createConverse`), turn step `paused`, then the `clap` event / `onClap` hook: `{ action, discarded, discardedTurn, by: 'clap' | 'call', cue }`. `discarded` is true when something they said was thrown away.
- **While paused**, every recorder is stopped, nothing is handed to the page, no level events; only the meter keeps reading the mic, on the device, to hear the next claps. `live.pause()` / `resume()` do the same from a button.
- **Late readings and hidden pages.** `domMeter`'s analyser holds 16384 samples (~340 ms), so a timer firing late still hands over every sample, timed by the audio clock. Later than that (a background tab's ~1 s timer) samples are missing, and a stretch with samples missing can be neither a clap nor the quiet around one. With `keepWhenHidden`, claps are not listened for while the page is hidden.
- **Cues.** Each toggle plays a short cue through `deps.cue` (`domCue`: two notes down to pause, up to resume, a tick first when a turn was thrown away). The mic is not listened to for the cue plus 150 ms. `clap: { cues: false }` plays none; `cues: kind => ms` plays your own.
- **Needs the samples.** The detector listens to the same samples as the level meter (`onDb(db, frame)`; `frame` says how many samples were `missed`); a meter that gives only levels has no clap clap.
- `createPageSDK` takes the same `live: { clap: true }` and shows `state.live.phase === 'paused'`; it has no `pause()`/`resume()` or `clap` event yet, and the default UI draws a paused mic as idle.

### How long the call has been going

`SdkState.live.startedAt` is when Live went on (ms, the SDK's `now`), `null` while it is off. One call is one stretch of Live being on: a pause, a mute or an agent talking does not restart it, and only Live going off ends it (changing agent stops Live, so the next one is a new call). The core exports `callClock(ms)` (`4:12`, `1:02:09`), `callClockWords(ms)` (`4 minutes 12 seconds`) and `startCallTicker(startedAt, onTick, clock)`; `@seeyourai/talk-sdk/ui` has `<CallTimer state={state} />` (`.psdk-call-time`, tabular digits), a `role="timer"` with an `aria-label` ("Call time 4 minutes 12 seconds"), not a live region. (`createConverse`'s small loop has no start time.)

### The page speaks first

`host.greet(text)` (page side, `SdkHost`; not callable from a profile or an app bridge) says one line nobody asked for as a call begins, through the same voice and turn an agent's reply uses, so it can be talked over. It resolves `false` (and says nothing) when Live is not on and listening, the person is already talking, or the voice is muted. Nothing is sent to the agent for it; instead the next spoken question of that call carries one more sentence in its note (`spokenNote({ …, opened })`) naming what the page said. The dashboard's line is the agent's name and "What's up?" (`src/ui/call-greeting.ts`).

### The Android app call bridge

In the See Your AI Android app, Live is a phone call (`src/ui/app-call.ts`). The app offers the page `window.seeyourai` with capability `call` 2 or more; only then does the Talk page call `call.start {agent, startedAt}` (no ring; `startedAt` is epoch ms by the page's clock, for a chronometer in the call notification) once Live has the microphone open (past `opening`), `call.answered` once it listens, and `call.end` when it ends, and end Live when the app reports `call.ended` (hung up from the notification, a headset, another call). While the call is on, Live keeps going with the page hidden or the screen locked and does not end after 60 s of silence; every other limit stays. If the app refuses the call (another call is on), Live is stopped again with a notice. Another agent in the picker ends Live and the call. In a browser, or an app without the capability, none of this exists.

- **First run: the permissions come first.** On a fresh install the page's `getUserMedia` puts up Android's microphone question while Live is `opening`; the page sends `call.start` only after the microphone is open. The app asks the question once for both (`PermissionGate`), so an older page that sends `call.start` early is started by the grant too. Then the app asks for notifications (the call starts either way). If the microphone is refused, Live ends `mic-blocked` and the page says the app needs it; no call is placed. Call from Home starts Live the same way, and a start it could not make is said in a notice, never dropped.
- **Muting** (`capabilities.call` 3 or more; an app at 2 gets none of these messages). Page to app: `call('call.muted', { muted: boolean })`, sent when a call is placed (only if it started muted) and each time the mute changes while the call is on, never twice with the same value. App to page: the event `call.mute` with `{ muted?: boolean }` (omitted: toggle), for the notification's mute action or a headset button; a non-boolean value, or one with no call on, is ignored. The page does it (`sdk.live.mute`) and answers with `call.muted` with the state that results. Live ends with the call, so the next call starts unmuted. In a call the page sets `mutedMaxMs: Infinity` and `idleOffMs: Infinity`: a muted call is only hung up.
- **The speaker** (`capabilities.call` 4 or more). `call.start` also carries `controls: ['mute']` (the app may put a Mute action in its notification; an older page sends none). App to page: the event `call.audio` with `{ speaker, speakerAvailable, route }` (`route`: `earpiece`, `speaker`, `bluetooth`, `wired` or `other`), sent as the call starts and whenever Android moves the sound; anything else in it, or with no call on, is ignored. Page to app: `call('call.speaker', { on: boolean })`; the app answers with the same `{speaker, speakerAvailable, route}` once Android has moved the sound (waits at most 1.5 s), or fails (`failed`) when there is no call or nothing to switch to. A call always starts off the speaker; switching off goes back to where the sound was before (a Bluetooth headset, not the earpiece). The Speaker button (`SpeakerButton`) is shown only while a call is on and the app says the speaker can be switched. A tap shows the new state at once; the app's next report decides, and with no report within 3 s the button goes back to the last one.
- **On the chat and On the go.** The dashboard's Talk page draws an Open mic call on the chat (`src/ui/components/call-in-chat.tsx`): the thread and the composer stay, the avatar sits in a band at the top (a circle, or a tile when expanded; `sya:talk-call-layout`), and a pill hangs up (`sdk.live.stop()`), mutes, expands, and chooses Open mic or On the go; Speaker is in it when the app can switch it. **On the go** (`call-screen.tsx`, after Google Meet's On-the-Go screen) is the full-screen page: the mic is muted with Live's own mute and Mute is replaced by one very big mic button, with a row of Speaker (in the app), a smaller End call and Chat under it. The choice is remembered on this browser (`sya:talk-call-mic` = `open` | `go`); switching never ends the call. The button is `useHoldToTalk(sdk, { live: true, latch: true })`: a quick tap latches the mic on until the next press, which sends; held longer, letting go sends. It is a toggle button (`aria-pressed` = the mic is on); a click with no pointer behind it toggles with `sdk.live.latch()` / `sdk.live.release()`. Its words: off "Mic off · tap to talk"; latched "Mic on · tap to send"; held "Mic on · Let go to send"; then Thinking… / Speaking; 15 s before a turn's 5-minute limit it says when it will be sent. Its Chat button shows the chat and Live goes on; Return to call goes back. The dashboard keeps the call running when you open another page (use the agent's Call link to return). The state functions are in `src/ui/talk-chat.ts`.
- **The app's Mute in On the go.** The page reports `call.muted` false exactly while the big button has the mic on (held or latched) and true otherwise. The notification's Mute, Unmute and toggle, and `M`, act on the big button: **Unmute** with the mic off latches it on; **Mute** with the mic on releases and SENDS what was said, then the mic goes back to muted (Live's own `mute(true)` would throw the turn away). An unmute from anywhere else with nothing held still switches back to **Open mic**, so there is never an open mic hidden behind the big button. Dashboard calls have no silence or mute timeout and stay connected when the browser tab is hidden.

![A call on the chat, with the app's Speaker button](media/talk-call-speaker.webp)
![On the go on a small phone, in the app](media/talk-call-go-small.webp)

### `sdk.live` reference

The whole conversation: transcribe, send, wait, speak the answer, listen again (`live-chat.ts`, `questions.ts`). Any `Transport` gets it; the recorder it is created with needs a `meter`.

```ts
button.onclick = () => sdk.live.start()   // inside a tap; refused while a held recording is on its way
sdk.live.stop()
sdk.getState().live   // { on, phase, micMuted, end, note, detail }, codes only; also sdk.on('live', …)
sdk.can('live')       // the profile's capability
sdk.live.missing()    // why it can never start on this page: 'secure', 'mic', 'meter'; null = it can
```

- `end`: the table above, or `agent-changed`. `note`, what came of the last thing said: `queued` (`detail` = the line that waits), `not-heard`, `failed`, `reacted`; with an `end`: `not-sent`, a finished line that was not sent. The words are the page's. Show that the mic is on for as long as `on` is true. `SdkState.phase` moves along (`recording` = it is listening). `talk.start()` is refused while live is on.
- Stopped before the words are sent: nothing is sent. Talked over: the rest of the answer lands in the thread and is not read aloud. Off, for whatever reason: nothing is read aloud until the next question.
- One question at a time: a line said while an earlier one is unanswered waits for that answer, at most `GIVE_UP_MS` (3 min); a quiet line (`chat.send(…, { quiet: true })`, which may get no answer) at most `QUIET_WAIT_MS` (20 s). No answer for `GIVE_UP_MS` ends it (`timeout`).
- Which line answers what is told by their order alone (lines carry no reply-to): the first line of the agent's after a question answers it (an agent that says "on it" has answered; its result counts for whatever was asked after that). After the waits, a late answer counts for the newest question. Two pages on one thread: a page reads aloud what answers its own questions, until somebody else asks; if both ask before either is answered, both read both answers.
- More lines of an answer are spoken while it listens, and only shown while somebody talks.
- What an app wires: `createPageSDK()` gives `{ sdk, host }`. `host.setBot(agent)` on every change, `host.setLines(lines)` with the whole thread on every change (without it no answer ever arrives), `host.setVoiceHost(h)` once the host's voices are known, `host.hidden()` when the page is hidden or left, `host.dispose()` when it is gone (it closes the mic). `src/ui/usePageSDK.ts` does all of it for this dashboard, and is the example. `recorder` may be a class instance.
- `host.setLive(patch)` sets limits for the NEXT live talk over `PageSdkOptions.live` (`null`: back to those); `host.keepsWhenHidden()` says whether the one that is on began with `keepWhenHidden`. Early transcription: only with `VoiceHost.early`; `stayAwake` keeps the screen on.
- The note added after a SPOKEN question (typed ones carry none) says how it was spoken, so the agent knows a transcript may be wrong and whether its reply is heard: `spokenNote({ mode, spokenReply })` with `mode` `'call'` (Live inside the app's call: `host.setSurface('app-call')`, which `createAppCall` sets), `'live'` (Live in a browser) or `'clip'` (one hold-to-talk message). `PageSdkOptions.spokenSuffix` replaces the note (`''`: none).

## Events (`turn`)

`sdk.on('turn', n => …)`: both drivers emit one stream for an avatar (holding, live, typed and spoken-on-request): `{ step, mode, reason?, detail?, envelope? }`. Never the same step twice in a row, except `speaking` with an envelope. `mode` is `hold`, `live`, `typed` or `say`. Any step can be followed by `ended`.

| `step` | when | then |
| --- | --- | --- |
| `ready` | the mic is open | `listening` |
| `listening` | waiting for a voice; live: `reason` = how the last turn ended | `hearing`; live: `speaking` (more of an answer) |
| `hearing` | there is a voice (`level` events carry the loudness, ~30/s) | `listening`, `understanding` |
| `understanding` | being transcribed and sent | `thinking`, `ended`; live: `listening` |
| `thinking` | the agent has it, or a line waits for an earlier answer | `speaking`, `ended`; live: `listening` |
| `speaking` | the first sound of the answer; again with `envelope` per piece whose loudness is known | `interrupted`, `ended`; live: `listening`, `thinking` |
| `interrupted` | cut off: talked over, stopped, muted, or something else was begun | `hearing`, `thinking`, `ended`; live: `listening` |
| `paused` | live talk is paused (clap clap, or `live.pause()`): nothing is heard until resumed | |
| `ended` | over; `reason`: `done`, `replaced`, `not-heard`, `failed`, `timeout`, `tap`, `not-ready`, `cancelled`, `mic-blocked`, or why live went off (live ends once, when it goes off) | |

`envelope` is `{ windowMs, envelope: number[] }`, 0..1, optional: `SpeechOutputs.render` may return it with the clip, or a promise of it. Speech never waits for it: one that comes while the piece plays is cut to what is left, a later or failed one is dropped. `src/ui/talk-dom.ts` computes it from the clip. How loud the mic is comes from `level`.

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

The pieces (`react/`): `TalkStage`, `HoldButton`, `LiveButton`, `LiveSign`, `LiveNews`, `MuteButton`, `SpeakerButton`, `Orb`, `OrbWord`, `Ring`, `MicLevel`, `Answer`, `Conversation`, with `useOrbLook`, `useHoldToTalk`, `useSdkState`, `useWaitClock`. They work over a `createPageSDK` instance; `Answer` and `Conversation` (`lines`, e.g. from `followThread`) take plain props. A press right after live went off is ignored: it is the second tap of a double tap. The look is `ui.css` (class prefix `psdk-`), the words are props. The core imports neither React nor these.

**Mute button** (opt in). `MuteButton` (`sdk`, `state`, `small`, `round`) is a real button with `aria-pressed`, named "Mute microphone" / "Unmute microphone", at least 44 px, and says the change to a screen reader; it draws nothing while live talk is off. `MutedBanner` is the unmistakable "Muted", `LiveSign` shows "Mic is muted" (and drops the level bars) once `state.live.micMuted`, and `useMuteKey(sdk)` makes `M` toggle it while live talk is on (never while typing, never with Ctrl, Cmd or Alt). Words: `MUTE_WORDS`, `LiveWords.micMuted`.

**Speaker button** (opt in). `SpeakerButton` (`state`, `speaker`, `onToggle`, `small`, `round`, `words`, `className`, `disabled`) switches a phone call's sound between the speaker and the earpiece or headset, in the look of `MuteButton`. `speaker` is `{ on, available, pending? } | null`, from whatever runs the call (the dashboard's comes from the Android app, capability `call` 4, see [the Android app call bridge](#the-android-app-call-bridge)); `onToggle(on)` asks for the change. It is a real button with `aria-pressed`, named "Speaker", and draws nothing unless live talk is on and `speaker.available`, so in a browser it never shows. Words: `SPEAKER_WORDS`.

**Round buttons** (opt in). `round` on `MuteButton` or `SpeakerButton` draws the picture in a circle with its word under it, as on a phone's call screen: `aria-pressed` and the names exactly as without it; pressed fills the circle (Mute amber, Speaker the speaking colour). The circle is `--psdk-round` across (default 64px). Any button of your own can wear the same face: class `psdk-round`, with a `psdk-round-face` and a `psdk-round-word` inside.

![A call on the chat, muted](media/talk-live-muted.webp)

**Recording bar** (opt in). Hold to talk with the Telegram-style bar: pass `useHoldToTalk(sdk, { gesture: true })`, which returns `gesture` as well as `onPointerDown`, and draw `<RecordingBar gesture={gesture} />` where the bar goes (a place that keeps its height) and `<LockHint gesture={gesture} />` inside a `position: relative` box that is the button's own (class `psdk-anchor`). Without `gesture: true` a release always sends.

| What the person does | What happens |
| --- | --- |
| holds | red dot, the time `0:03`, "Slide to cancel", a lock above the button |
| slides 80 px or more sideways and lets go | "Release to cancel" while past the line, then `talk.cancel()` and "Cancelled" for a moment; sliding back takes it back |
| slides 80 px or more up | LOCKED: recording goes on with the finger lifted; the bar has the time, Cancel (`talk.cancel()`) and Send (`talk.stop()`) |
| Escape (held, armed or locked) | `talk.cancel()` |
| page hidden, or the pointer is lost | hidden discards; a lost pointer ends the hold like a release that never cancels |
| a short press, the space bar | the too-short hint; with a key the bar says "Esc to cancel" |

The rules are a plain module, `gestureStep` / `createHoldGesture` (`browser/hold-gesture.ts`, also exported from the core, with `CANCEL_DRAG_PX`, `LOCK_DRAG_PX`, `timerText`): pointer positions and a clock in, `start`, `stop` or `cancel` out. Words: `RECORDING_WORDS`.

![Hold to talk, recording](media/talk-hold-recording.webp)
![Slid to cancel](media/talk-hold-cancel-armed.webp)
![Locked](media/talk-hold-locked.webp)

**The orb.** `<Orb sdk={sdk} state={state} />` is one shape for a whole turn, and decoration only: put it in a button of your own, with `<OrbWord sdk state now />` under it. It listens to `turn` and `level` and writes to its own element, so React renders only when the look changes (`idle opening listening hearing understanding thinking speaking error`, also a class on `.psdk-orb`). It draws nothing while idle or in a hidden tab, and with reduced motion it stands still. Something else in its place: `<TalkStage button={<Mine />} />`, or no stage at all and `sdk.on('turn')`. Keep `LiveSign` on the page whenever live can be on.

**Styling.** Every class is `psdk-…`, and the colours and sizes are CSS variables declared at zero specificity, so set them anywhere above the pieces:

```css
.my-talk { --psdk-from: #22c55e; --psdk-to: #14b8a6; --psdk-size: min(60vw, 220px); --psdk-radius: 16px; }
```

`--psdk-from/-to` (the orb), `--psdk-speak-from/-to` (while an answer is heard), `--psdk-live` (red: the mic is open), `--psdk-warn` (the ring after a failure), `--psdk-focus`, `--psdk-text/-dim/-faint`, `--psdk-surface/-raised/-border/-border-soft`, `--psdk-radius`, `--psdk-track` (the unlit thinking ring), `--psdk-gap` (the band between shape and ring: your background), `--psdk-fade`, `--psdk-size`. Words are props (`words`, `hints`, `faces`, `liveWords`), and `button`, `word`, `live` and `status` replace a part of `TalkStage` with your own.

**Skipping it.** Do not import `/ui` or `ui.css`. Draw from `getState()` and the `turn` and `level` events; nothing in the core assumes a look. (`createConverse` has no default UI: draw it.)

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
