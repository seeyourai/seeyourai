# Live talk primitives (talk SDK)

Headless: no look, no words, no HTTP. Everything is injected, so it runs under
`bun test`; `dom-mic.ts` has the browser half (`domRecorder()` includes `meter`).

| file | gives you |
| --- | --- |
| `packages/talk-sdk/src/browser/level.ts` | mic loudness: `level` 0..1 to draw, `heard` = louder than the room |
| `packages/talk-sdk/src/browser/turns.ts` | when somebody started, finished, coughed, or talked over an answer |
| `packages/talk-sdk/src/browser/live.ts` | the hands-free loop on top of both |
| `packages/talk-sdk/src/browser/live-chat.ts`, `questions.ts` | the conversation on top of that: `sdk.live` |
| `packages/talk-sdk/src/browser/turn-news.ts` | the events an avatar follows |
| `packages/talk-sdk/src/react/` | React pieces to put on a page |

## Level while holding to talk

`createRecorder(domRecorder(), { …, onLevel })`, or `sdk.on('level', l => …)` on a
talk SDK. About 30 a second while recording, then one `null`. Draw it straight to
the element; it is deliberately not part of the SDK's state. A meter that fails
never stops a recording.

The meter (an AudioContext) runs only if somebody wants it: the talk SDK starts it
for a `level` listener, also one added while a recording is running. With
`createRecorder`, leave `onLevel` out, or pass `wantsLevel()` and call
`rec.startMeter()` when that becomes true mid-recording. It sleeps after the last
meter stops and is closed when the mic is handed back.

## Live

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

- `deps` is `domRecorder()` (its `meter` is required here).
- A hidden page ends it by itself (`domRecorder()` brings `onHidden`); pass
  `keepWhenHidden: true` to decide for yourself. Call `live.stop()` to end. Both
  close the mic at once and send nothing that was not finished.
- `onLevel` gets one `null` when the mic stops being listened to (busy, off).
- Every hook may call `stop()`, `start()` or `flush()`.
- `live.say(work)` speaks something nobody asked for just now; false unless it listens.
- **Busy is deaf.** A line sent while the agent is answering would queue behind that
  answer and the next line would be taken for a reply to the wrong one.

### Mute the microphone

`live.mute(on?)` (`on` omitted: toggle) silences the microphone while Live stays on: the mic is
open, so unmuting is instant, but nothing it hears counts. `live.muted` reads it; the hook
`onMute(muted, discarded)` says when it changes (`discarded`: muting threw away a turn that was
still being said and not yet sent).

- Muted, there is no speech detection, no turn starts, nothing is sent, and no clap counts. A turn
  still being said, and one whose end was only being waited for, is dropped, not sent.
- The agent may go on speaking, and an answer that was already on its way is still delivered. Live
  does not go off.
- **Muted time is not silence.** The silence limit (`idleOffMs`, 60 s) does not run while muted,
  and restarts from the moment of unmuting. A forgotten mute is bounded by its own limit
  instead: `mutedMaxMs` (`MUTED_MAX_MS`, 30 min) ends Live as `idle`; `Infinity` switches it off.
  In the Android call it is `Infinity` (see below): the call is what a person hangs up.
- It ends with Live: stopping, or any other end, unmutes, and a new Live starts unmuted. A mute
  asked while Live is off is ignored (`false`).
- The tracks of the mic stream are disabled, not stopped (`MediaStreamTrack.enabled`), and they
  are enabled again before the stream is handed back.

![A call on the chat, muted, on a phone](media/talk-live-muted.webp)

### Hold to talk inside Live

`live.hold()` / `live.release(send = true)` (`live.held` reads it, the hook
`onHold(held, how)` says when it changes, told before the matching `onMute`): push to talk
inside the same Live session, for a page that keeps the mic muted and opens it only while a
button is held (`packages/talk-sdk/src/browser/live.ts`, `holdNow` / `releaseNow` / `cutHold`).

- `hold()` unmutes the tracks and gives the turn a fresh recorder from the press (a turn already
  being heard is kept instead). It is refused while off, opening, paused or `busy` (busy is
  deaf: the last turn is still being answered). While the agent speaks it interrupts it (not
  counted against `maxBargeIns`: it was asked for).
- While held, the turn detector's `end`, `false`, `cap` and `pause` are ignored: a pause never
  ends a held turn, and the silence limit does not run. Only `holdMaxMs` (`HOLD_MAX_MS`, 15 min)
  ends it, sent as `cap`.
- `release()` waits `TAIL_MS` (350 ms, the push-to-talk convention, for the last word), then
  sends what was heard as one clip (`sent`), or nothing if nobody spoke (`empty`). Shorter than
  `MIN_HOLD_MS` (300 ms) is a tap and sends nothing (`tap`). `release(false)` throws it away
  (`dropped`). Then the mic goes back to how it was before the hold: muted, if it was muted. A
  press during the tail carries on the same hold.
- `mute()`, pause or any end while held drops the hold (`dropped`). `say()` is refused while held.
- **Latched** (`release(send, latch = true)`, `latch()`, `live.latched`, hook `onLatch()`): the same
  hold made a toggle, for one button that is both mute/unmute and push to talk. The mic still
  opens at the press (`hold()`: nothing waits to see whether it is a tap); at the release a press
  shorter than `MIN_HOLD_MS` with `latch` does not end as `tap`: the hold stays on with no finger
  on it (`latchIt` in `releaseNow`). It is a held turn in every way (no pause ends it,
  `holdMaxMs` sends it as `cap`, `mute()` / pause / end drop it). The next `release()` ends it
  however short that press was (never a `tap`): the tail, then `sent` or `empty`. `latch()` opens
  a latched turn without a press (a screen reader's toggle, a call notification's Unmute), or
  latches the hold that is on; refused when `hold()` would be. Pressing it while the agent speaks
  interrupts and latches; while `busy` it is refused, as `hold()` is.

The dashboard's call screen uses it for **On the go** (below).

### Why it went off

| `why` | when |
| --- | --- |
| `stopped`, `hidden` | `stop()`; the page was hidden, or `hide()` |
| `idle` | nobody talked for `idleOffMs` (60 s); coughs and bumps do not count as talking |
| `mic-blocked` | the browser refused the microphone |
| `error` | it could not start: no meter, or not one reading from it |
| `mic-lost` | the mic ended or stayed muted, or no level readings for 2.5 s while listening or speaking (a phone call, a suspended AudioContext) |
| `timeout` | an answer had not begun after `busyMaxMs` (3 min) or not ended after `speakMaxMs` (5 min) |
| `noisy` | three turns in a row were cut off at `maxTurnMs` with never a pause |

`onPhase('off', why, detail)`: `detail` is the browser's own error where there is one,
for a log. Show a sentence for every `why` that the person did not cause.

### Turns

- A turn is cut off at `maxTurnMs` (`MAX_TURN_MS`, 5 minutes, from its first sound) only if
  nobody pauses for `pauseMs` in all that time, so a ramble with breaths is one turn. At the
  cap it is sent as it is with everything said so far, and busy is deaf: **what is said
  after the cut, while it is being answered, is lost.** The third such turn in a row is not
  sent (`noisy`). A profile with a shorter `maxRecordMs` (the restricted app profile, 60 s)
  lowers the cap to that.
- A sound that stays flat for 3 s becomes the room, however loud, and a flat turn of
  2 s or more is not sent. A quick "no" is never judged for flatness. A noise that
  rises and falls (music, a television) looks like talking.

### Sooner: transcribe at the pause

A turn ends after `pauseMs` (900) of quiet, and only then would transcription
begin. With a `prepare` hook it begins `earlyMs` (400) into the quiet, on the clip
so far, and the turn takes it up if nothing more was said:

```ts
// ONLY on a host that says it can (below)
prepare: canEarly ? (audio, signal) => transcribe(audio, { early: true, signal }) : undefined,   // ?early=1
async onUtterance(audio, turn) {
  const t = await (turn.prepared ?? Promise.reject()).catch(() => transcribe(audio, { signal: turn.signal }))
```

- `turn.prepared` is null when they talked on, and may reject: the host refuses an
  early clip (429) while it is transcribing anyone or loading a voice, and gives one up for a real one.
  Always fall back to the whole clip, as above. Nothing may be done in `prepare` that
  cannot be thrown away.
- **`prepare` must not send `?early=1` to a host that does not say it knows it**
  (`transcribe.early` in `GET /api/voice`; `early-transcribe` in the `features` of the
  app talk API's `/health`). An older host takes it for an ordinary clip, and the
  finished one then waits behind it.
- It is also null when the pause could not be followed to its end: no level reading
  for 200 ms, or a recorder that was late with the clip so far.
- At most three times in a turn. `earlyMs: 0` switches it off.
- A word too soft to be noticed, said in the last half second, is in the whole clip
  but not in the early one.

### Talking over an answer

- It stops the answer's **sound**. The agent's turn is already over by then; a turn
  still being thought about cannot be cancelled through the talk API.
- Call `turn.speaking()` just before the answer is audible. Its leak into the mic is
  measured for 600 ms from the first audible moment and followed after that, so a
  player that starts late and an answer that opens softly do not interrupt
  themselves. It takes about half a second of syllables, clearly louder than the
  leak; a beep or a bang does not count.
- An answer spoken in pieces (`pieces.ts`, the SDK's `speak()`) is ONE answer: call
  `turn.speaking()` from its `onStart`, which fires once, right before the first
  sound. Pieces normally follow each other without a gap worth mentioning. A host
  that is busy with somebody else can leave one, and the queue waits for it (up to
  75 s) rather than change the voice. The leak is forgotten after about 4 s of
  quiet, so an answer that is loud in the mic may interrupt itself after such a gap.
- Nothing audible for 2.5 s means it does not leak (headphones). Before that, the
  first person to talk is taken for the answer; their next try, after a pause, works.
- **The clip may begin with up to 2.5 s of the answer's own leak**, which
  transcription may pick up as words.
- After `maxBargeIns` (3) answers talked over in a row the next one plays to its end,
  in case it is hearing itself. 0 switches talking over off.
- Echo cancellation differs by phone: test on a real one.

### Together with push to talk

Use one at a time. Call `recorder.releaseMic()` before `live.start()` (a warm mic is a
second open stream, and some phones give the mic to one at a time), and keep the
talk button away while live talk is on. They share one AudioContext safely.

In the talk SDK, below, both are one object and it keeps them apart.

## In the talk SDK: `sdk.live`

The whole conversation: transcribe, send, wait, speak the answer, listen again
(`live-chat.ts`, `questions.ts`). Any `Transport` gets it; the recorder it is
created with needs a `meter`.

```ts
button.onclick = () => sdk.live.start()   // inside a tap; refused while a held recording is on its way
sdk.live.stop()
sdk.getState().live   // { on, phase, micMuted, end, note, detail }, codes only; also sdk.on('live', …)
await sdk.live.mute()      // toggle; mute(true) / mute(false); resolves to whether it is muted now
                           // (refused while Live is off, and by profiles without `live`)
sdk.can('live')       // the profile's capability
sdk.live.missing()    // why it can never start on this page: 'secure', 'mic', 'meter'; null = it can
```

- `end`: the table above, or `agent-changed`. `note`, what came of the last thing said:
  `queued` (`detail` = the line that waits), `not-heard`, `failed`, `reacted`; with an `end`:
  `not-sent`, a finished line that was not sent. The words are the page's (`ui/words.ts`
  has some). Show that the mic is on for as long as `on` is true.
- `SdkState.phase` moves along (`recording` = it is listening). `talk.start()` is
  refused while live is on.
- Stopped before the words are sent: nothing is sent. Talked over: the rest of the
  answer lands in the thread and is not read aloud. Off, for whatever reason: nothing
  is read aloud until the next question, also not the answer to an earlier one.
- One question at a time: a line said while an earlier one (held, typed, or from
  before a stop) is unanswered waits for that answer, at most `GIVE_UP_MS` (3 min); for a
  quiet line (`chat.send(…, { quiet: true })`, which may get no answer) at most
  `QUIET_WAIT_MS` (20 s). The answer is read out first; it cannot be talked over, and with
  the sound off the line is sent at once.
- Which line answers what is told by their order alone (lines carry no reply-to):
  - The first line of the agent's after a question answers it. An agent that says "on it" has
    answered; its result counts for whatever was asked after that.
  - After those times, and for a line held or typed after a stop, a late answer counts for
    the newest question. An agent that takes more than 20 s for a quiet line: the same.
  - Two pages on one thread: a page reads aloud what answers its own questions, until
    somebody else asks. If both ask before either is answered, both read both answers; a
    result after "on it" (or after a reaction, or 3 min) is read by the page that asked last,
    and an answer whose question's response was lost is not read.
- No answer for `GIVE_UP_MS` ends it (`timeout`): nothing later could be told apart.
- More lines of an answer are spoken while it listens, and only shown while somebody talks.
- What an app wires: `createPageSDK()` gives `{ sdk, host }`. `host.setBot(agent)` on every
  change, `host.setLines(lines)` with the whole thread on every change (without it no answer
  ever arrives), `host.setVoiceHost(h)` once the host's voices are known, `host.hidden()` when
  the page is hidden or left, `host.dispose()` when it is gone (it closes the mic).
  `src/ui/usePageSDK.ts` does all of it for this dashboard, and is the example.
- `recorder` may be a class instance: its methods are called on it.
- `host.setLive(patch)` sets limits for the NEXT live talk over `PageSdkOptions.live` (`null`: back
  to those); `host.keepsWhenHidden()` says whether the one that is on began with `keepWhenHidden`
  (a page then need not call `host.hidden()` for a tab that is merely hidden).
- The note added after a SPOKEN question (typed ones carry none) says how it was spoken, so the agent
  knows a transcript may be wrong and whether its reply is heard: `spokenNote({ mode, spokenReply })`
  with `mode` `'call'` (Live inside the app's call: `host.setSurface('app-call')`, which
  `createAppCall` sets), `'live'` (Live in a browser) or `'clip'` (one hold-to-talk message).
  `spokenReply` is the SDK's speak-replies state. All three keep "transcribed locally" and "may
  contain mis-hearings". `PageSdkOptions.spokenSuffix` still replaces the note (`''`: none).
- In the See Your AI Android app, Live is a phone call (`src/ui/app-call.ts`). The app offers the
  page `window.seeyourai` with capability `call` 2 or more; only then does the Talk page call
  `call.start {agent, startedAt}` (no ring; `startedAt` is when Live went on, epoch ms by the page's clock, for a chronometer in the call notification: an app that does not know it ignores it) once Live has the microphone open (past `opening`), `call.answered` once it listens, and `call.end` when
  it ends, and end Live when the app reports `call.ended` (hung up from the notification, a headset,
  another phone call). While the call is on, Live keeps going with the page hidden or the screen
  locked and does not end after 60 s of silence; every other limit stays. If the app refuses the
  call (another call is on), Live is stopped again with a notice. Another agent in the picker ends
  Live, and with it the call. In a browser, or an app without the capability, none of this exists.
- **First run: the permissions come first.** On a fresh install the page's `getUserMedia` puts up
  Android's microphone question while Live is `opening`. The page sends `call.start` only after the
  microphone is open, so the call never races that question (an app from before this change refused a
  `call.start` that came before the grant, and Call had to be tapped twice). The app, too, asks the
  question once for both: a web permission request and a `call.start` that need the microphone wait
  for the same answer (`PermissionGate`), so an older page that sends `call.start` early is also
  started by the grant. Then the app asks for notifications (the call starts either way). If the
  microphone is refused, Live ends `mic-blocked` and the page says the app needs it (`MIC_NOTICE` in
  `src/ui/app-call.ts`); no call is placed. Call from Home starts Live this same way, and a start it
  could not make is said in a notice (`autoCallFailed`), never dropped.
- **Muting the microphone in a call.** In the app, muting is the call's too. The page tells the
  app, and the app can tell the page, only when `capabilities.call` is 3 or more (an app at 2
  gets none of these messages and keeps working as before):
  - page to app: `call('call.muted', { muted: boolean })`, sent when a call is placed (only if it
    started muted) and every time the mute changes while the call is on, and not twice with the
    same value; sent after the call was answered, never before.
  - app to page: the event `call.mute` with `{ muted?: boolean }` (omitted: toggle), for the
    notification's mute action or a headset button. A value that is not a boolean is ignored,
    and so is one with no call on. The page does it (`sdk.live.mute`) and answers with
    `call.muted` with the state that results, so the app can show what is true.
  - Live ends with the call, so there is no `call.muted` for "unmuted by the end": a call that
    ends is over, and the next one starts unmuted.
  In a call the page sets `mutedMaxMs: Infinity` (with `idleOffMs: Infinity`): a muted call is
  not ended for being quiet, only hung up.
- **The speaker in a call.** Only when `capabilities.call` is 4 or more (an app at 2 or 3 gets
  none of these messages, and the page shows no Speaker button):
  - `call.start` also carries `controls: ['mute']`: this page answers `call.mute`, so the app may
    put a Mute action in its call notification (an older page sends no `controls`, and gets none).
  - app to page: the event `call.audio` with `{ speaker: boolean, speakerAvailable: boolean,
    route }` (`route`: `earpiece`, `speaker`, `bluetooth`, `wired` or `other`), sent as the call
    starts and every time Android moves the sound (the Speaker button, the notification's Speaker
    action, a headset plugged in or connected). Anything else in it is ignored, and so is one with
    no call on.
  - page to app: `call('call.speaker', { on: boolean })`. The app answers with the same
    `{speaker, speakerAvailable, route}` as it is once Android has moved the sound (the wait is at
    most 1.5 s; after that, where it is), or fails (`failed`) when there is no call or nothing to
    switch to. A call always starts off the speaker. Switching off goes back to where the sound was before (a Bluetooth headset, not the
    earpiece).
  - The Speaker button (`SpeakerButton` in the kit, label "Speaker", `aria-pressed`) sits next to
    Mute and is shown only while a call is on and the app says the speaker can be switched. A tap
    shows the new state at once; the app's next report decides, and with no report within 3 s the
    button goes back to the last one. The app answers `call.speaker` before it moves the sound and
    reports only changes, so any report after that answer is newer than the tap and wins at once,
    even one that disagrees (the notification's Speaker tapped meanwhile, or the move failed).
  - The dashboard's Talk page draws an Open mic call on the chat (`src/ui/components/call-in-chat.tsx`):
    the thread and the composer stay, the avatar sits in a band at the top (a circle, or a tile when
    expanded; the choice is `sya:talk-call-layout`, `readCallLayout`), and a pill in that band hangs up
    (`sdk.live.stop()`), mutes, expands, and chooses Open mic or On the go. The pill does not narrow the
    thread. Speaker is in that pill when the app can switch it. On the go is still the full-screen page
    (`call-screen.tsx`): one very large mic, for when you are not reading the thread. Its Chat button
    shows the chat and Live goes on; Return to call goes back. The dashboard keeps the call running
    when you open another page. Use the agent's Call link to return to it. Which place is up, the top
    line and (on that page) the caption are plain functions in `src/ui/talk-chat.ts` (`callPlace`,
    `talkScreen`, `callTop`, `callCaption`). The protocol with the app is unchanged.
  - **Open mic / On the go.** A quiet switch (in the pill's menu on the chat, above the buttons on
    the On the go page; remembered on this browser,
    `sya:talk-call-mic` = `open` | `go`; the earlier Hold to talk's `hold` reads as `go`, `readCallMic`;
    switching never ends the call: same Live, same timer, same app call and notification). On the
    go (after Google Meet's On-the-Go screen) mutes the mic with Live's own mute and replaces Mute
    with one very big mic button (about a third of a phone's height, `clamp(120px, 32dvh, 300px)`),
    with a row of Speaker (in the app), a smaller End call and Chat under it. The button is
    `useHoldToTalk(sdk, { live: true, latch: true })`: the press is `sdk.live.hold()`; let go within
    `MIN_HOLD_MS` it is `release({ latch: true })` and the mic stays on (latched) until the next
    press, which sends; held longer, letting go sends. It is a toggle button (`aria-pressed` = the
    mic is on); a click with no pointer behind it (`detail` 0, a screen reader) toggles with
    `sdk.live.latch()` / `sdk.live.release()`. Words (`talk-chat.ts`: `goMic`, `goButtonWords`,
    `callStatus`, `goHint`): off "Mic off · tap to talk" and "Tap or hold to talk" under the name
    ("tap to interrupt" while the agent speaks); latched green "Mic on · tap to send" and "Listening…
    tap to send"; held "Mic on · Let go to send" and "Listening… let go to send"; then Thinking… /
    Speaking. 15 s before a turn's 5-minute limit (held or latched) it says when it will be sent; a
    press while it is still thinking says "Still thinking. Tap again when it answers". On a short
    screen (360×600) the avatar gives way first and everything fits without scrolling.
  - **The app's Mute in On the go.** The page reports `call.muted` false exactly while the big
    button has the mic on (held or latched) and true otherwise: that is what `micMuted` reads (a
    turn's short tail after it is sent still reads open, then true). The notification's Mute,
    Unmute and toggle, and `M`, are the big button's tap (`goMuteStep`, `routeCallMute`;
    `createAppCall({ mute })`, `useMuteKey(sdk, { mute })`): **Unmute** with the mic off latches it
    on (the call stays On the go); **Mute** with the mic on releases and SENDS what was said, and
    the mic goes back to muted. It never drops speech: Live's own `mute(true)` would throw the turn
    away, with nothing on the notification to say so. An unmute from anywhere else with nothing
    held (the chat view's Mute) still switches back to **Open mic** (`holdMicStep`), so there is
    never an open mic hidden behind the big button. Dashboard calls have no silence or mute
    timeout and stay connected when the browser tab is hidden.

![A call on the chat, with the app's Speaker button](media/talk-call-speaker.webp)
![On the go: the mic off](media/talk-call-go.webp)
![On the go, tapped: the mic on until the next tap](media/talk-call-go-latched.webp)
![On the go, held](media/talk-call-go-held.webp)
![On the go on a small phone, in the app](media/talk-call-go-small.webp)

- Early transcription: only with `VoiceHost.early`. `PageSdkOptions.live` sets the
  pauses and limits; `stayAwake` keeps the screen on.

## Turn events: what an avatar follows

`sdk.on('turn', n => …)`, one stream for holding, live, typed and spoken-on-request:
`{ step, mode, reason?, detail?, envelope? }`. Never the same step twice in a row,
except `speaking` with an envelope.

| `step` | means | then |
| --- | --- | --- |
| `ready` | the mic is open | `listening` |
| `listening` | waits for a voice; live: `reason` = how the last turn ended | `hearing`; live: `speaking` (more of an answer) |
| `hearing` | there is a voice | `listening`, `understanding` |
| `understanding` | being transcribed and sent | `thinking`, `ended`; live: `listening` |
| `thinking` | the agent has it, or a line waits for an earlier answer | `speaking`, `ended`; live: `listening` |
| `speaking` | heard from now on; again with `envelope` per piece, if `render` returned one | `interrupted`, `ended`; live: `listening`, `thinking` (a line waited for this answer) |
| `interrupted` | cut off: talked over, stopped, muted, or something else was begun | `hearing`, `thinking`, `ended`; live: `listening` (muted or hushed) |
| `ended` | nothing is going on; `reason` says why | |

- Any step can be followed by `ended`.
- `mode`: `hold`, `live`, `typed`, `say`.
- `reason` of `ended`: `done`, `replaced`, `not-heard`, `failed`, `timeout`, `tap`,
  `not-ready`, `cancelled`, or why live went off. Live ends once, when it goes off.
- `envelope`: `{ windowMs, envelope: number[] }`, 0..1. Optional: `SpeechOutputs.render`
  may return it with the clip, or a promise of it. Speech never waits for it: one that
  comes while the piece plays is cut to what is left, a later or failed one is dropped.
  `src/ui/talk-dom.ts` computes it from the clip (`dom-envelope.ts`). How loud the mic is comes from
  `level`.

## The pieces: `react/`

`TalkStage`, `HoldButton`, `LiveButton`, `LiveSign`, `LiveNews`, `MuteButton` and `SpeakerButton`
(with `small`, or `round` for a call screen's row), `Orb`, `OrbWord`, `Ring`,
`MicLevel`, `Answer`, `Conversation`, with `useOrbLook`, `useHoldToTalk`, `useSdkState`,
`useWaitClock`. They need React and the SDK. A press right after live went off is ignored
(`just-off.ts`): it is the second tap of a double tap. The look is `ui.css` (class prefix
`psdk-`), the words are props. The core imports neither React nor these.

### The orb: use it, restyle it, or leave it out

`<Orb sdk={sdk} state={state} />` is one shape for a whole turn, and decoration only: put
it in a button of your own, and `<OrbWord sdk state now />` under it for the words.

It listens to `turn` and `level` and writes to its own element; React renders when the
look changes (`idle opening listening hearing understanding thinking speaking error`, also
a class on `.psdk-orb`). It draws nothing while idle or in a hidden tab, and with reduced
motion it stands still: ring and colour still differ per look.

| variable | what |
| --- | --- |
| `--psdk-size` | how big; `TalkStage` keeps it the same in every state |
| `--psdk-from`, `--psdk-to` | the shape, and the voice around it |
| `--psdk-speak-from`, `--psdk-speak-to` | while an answer is heard |
| `--psdk-live` | red: the mic is open. Nothing else uses it |
| `--psdk-warn` | the ring after something failed |
| `--psdk-gap` | the dark band between shape and red ring: your background |
| `--psdk-track` | the unlit part of the thinking ring |
| `--psdk-fade` | how long a change takes |

Something else in its place: `<TalkStage button={<Mine />} />`, or no stage at all and
`sdk.on('turn')`. Keep `LiveSign` on the page whenever live can be on.
