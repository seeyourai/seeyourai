# Buddy SDK (`@seeyourai/buddy-sdk`)

A buddy is a character next to a voice conversation: it listens, thinks, talks with its mouth in
step with the voice, and now and then shows a feeling. The buddy SDK is the state behind it, and a
renderer that draws any [VRM 1.0](https://github.com/vrm-c/vrm-specification) model with
[three.js](https://threejs.org). Below is the real SDK running in this page.

<!-- The demo is docs/assets/buddy/demo.js, built from packages/buddy-sdk/demo/ and committed.
     Rebuild it with:  bun packages/buddy-sdk/demo/build.ts -->
<link rel="stylesheet" href="assets/buddy/demo.css">
<div id="buddy-demo" class="bd"><noscript>The live buddy needs JavaScript.</noscript></div>
<script type="module" src="assets/buddy/demo.js"></script>

The default model is the standard itself: its 19 bones and a face made only of VRM presets. Pick
**Eye-agent** for a sample character, or **Your own .vrm** to try any VRM file (1.0 or 0.x). A link
can pick one too: `buddy-sdk.html?model=eyebot`, or `?model=` and the URL of a `.vrm`.

For models to try, [opensourceavatars.com](https://www.opensourceavatars.com/en) lists thousands of
VRM avatars with open licences (many CC0, some needing credit); check each one's licence before you
ship it.

With **aloud** on, the mouth follows the browser voice's word timing; in an app, the talk SDK
feeds it the real audio loudness.

## Use it in your app

The state machine has no DOM and no three.js. Feed it the conversation, and send what it says to
a renderer:

```ts
import { createConverse } from '@seeyourai/talk-sdk'
import { createBuddyState, followTalk } from '@seeyourai/buddy-sdk'
import { createVrmBuddy } from '@seeyourai/buddy-sdk/three'

const talk = createConverse(io, { recorder })
const brain = createBuddyState()
followTalk(talk, brain)                       // phases, the mouth, and a reply's feeling

const buddy = await createVrmBuddy(canvas, '/buddy.vrm', { name: 'Ada' })
brain.subscribe(update => buddy.update(update)) // only the fields that changed
requestAnimationFrame(function frame() { brain.tick(); requestAnimationFrame(frame) })
```

Without the talk SDK, call the state machine yourself: `brain.phase('thinking')`,
`brain.feel('happy', { intensity: 0.5 })`, and `brain.envelope(envelope, clock)` with the
loudness of the clip that is playing, as the controls above do.

`@seeyourai/buddy-sdk/three` needs `three` and `@pixiv/three-vrm`. The root entry needs nothing,
so the same state can drive a 2D face, an orb or another engine.

## The standard

Every name above (bones, feelings, mouths, eyes, moves, postures, phases) is defined by the buddy
standard, which is VRM 1.0 plus a few feelings of its own. It is written up in the package's
[README](https://github.com/seeyourai/seeyourai/blob/main/packages/buddy-sdk/README.md#the-buddy-standard),
and the names are in
[`src/standard.ts`](https://github.com/seeyourai/seeyourai/blob/main/packages/buddy-sdk/src/standard.ts).
The VRM extensions it builds on (spring bones, MToon, constraints, `.vrma` animation) are listed
in [Related VRM specs](https://github.com/seeyourai/seeyourai/blob/main/packages/buddy-sdk/README.md#related-vrm-specs).

A buddy can also stand on four legs: [the quadruped profile](quadruped.md) puts a four-legged creature on the same 19
bones, with a check for a file and a walk. Pick **Box Pup** above to see it.
