# Buddy SDK (`@seeyourai/buddy-sdk`)

A talking buddy that any renderer can draw. The talk SDK says when the bot is
listening, thinking or speaking, and how loud its voice is; the buddy SDK turns
that into a small state that a 3D model, a 2D face or an orb can show.

It has no DOM, no three.js and no dependencies, so the same code runs in a
page, a worker, a server or a test.

See it live: [docs.seeyour.ai/buddy-sdk.html](https://docs.seeyour.ai/buddy-sdk.html), the real SDK
in a page, with a control for each part of the standard and the line of code that does it.

It is built on **VRM 1.0**, the open avatar standard: see [The buddy standard](#the-buddy-standard) below for what every name means and why.

## Use it

```ts
import { createConverse } from '@seeyourai/talk-sdk'
import { createBuddyState, followTalk } from '@seeyourai/buddy-sdk'

const talk = createConverse(io, { recorder })
const brain = createBuddyState()
followTalk(talk, brain)
brain.subscribe(update => myRenderer.update(update)) // only the fields that changed
requestAnimationFrame(function frame() { brain.tick(); requestAnimationFrame(frame) })
```

A renderer keeps the last value of every field. `open` is already the mouth,
0 shut to 1 open; scale it to your model and nothing more.

## What's inside

| File | What it is |
| --- | --- |
| `standard.ts` | The shared names: a skeleton named after VRM 1.0's humanoid bones, feelings (with a fallback to the VRM presets every model has), visemes, moves, postures and talk phases. |
| `schema.ts` | A buddy's state as small JSON (`BuddyUpdate`: send only what changed), a parser that drops bad fields, and a buddy manifest. |
| `mouth.ts` | The talking mouth: loudness to opening, with a floor that keeps it shut between words. |
| `state.ts` | The state machine: phases, feelings that fade in, hold and fade out, moves, and the mouth. |
| `talk.ts` | `followTalk`: drive the state machine from a talk SDK conversation. |
| `color.ts` | `turnHue`: turn a colour round the colour wheel at the same lightness (OKLCH), leaving greys alone, so one model can be drawn in many colours and stay readable. |
| `quadruped.ts`, `quadruped-walk.ts` | Four-legged buddies: the [quadruped profile](../../docs/quadruped.md) puts four legs on the same 19 bones (front legs on the arm bones). `checkQuadruped` says whether a file meets it, `quadrupedWalk(t)` is a four-beat walk as a pure function of time, and `examples/buddies/boxpup/make.ts` builds the test creature. |
| `three.ts` (`@seeyourai/buddy-sdk/three`) | `createVrmBuddy`: draw any VRM 1.0 model on a canvas from those updates (a model made in a T-pose stands with its arms at its sides; `restPose: false` keeps its own pose), with breathing, blinks, eye movements and a pose per phase, plus `poke()` (a tap: a small hop, no face change), `turn(rad)` (a sideways drag) and `setName(text)`, which prints the bot's name on a model's `NameTag` mesh like a shirt (or pass `name` up front), and `joints()`: where each bone is on the canvas, for labels or a debug view. `hueShift` (degrees) draws the model in another colour: every coloured material, vertex colour and the name's gradient turned by `color.ts`, greys kept. For a page that poses the model itself, `bone(name)` is a bone of the normalized humanoid rig (the renderer animates only spine, chest, neck and head; `onPose`, called each frame after it poses them, is where a page turns those on top) and `camera` is the camera it draws with (a page may move it, with three's `OrbitControls` say, aimed at `target`). `onProgress(loaded, total)` reports the model download in bytes, for a loading bar. It frames head and shoulders; `frame: 'full'` (or `reframe('full')` later) shows the whole figure. It fills whatever box its canvas has. Needs `three` and `@pixiv/three-vrm`, which are optional peers; the root entry never loads them. |

## The mouth follows the player

Each `speaking` note from the talk SDK carries the clip's loudness envelope
and, when the player can tell, a clock: seconds into that clip, read from the
player itself. The mouth reads the envelope at that clock, so it never runs
ahead of a voice that started late. Without a clock it counts from when the
envelope arrived. A voice with no loudness at all (a browser's own voice) gets
a gentle wobble, and only until the turn's first envelope arrives.

## Using feelings

Feelings are off unless you turn them on. By default a buddy listens, thinks
and talks with its mouth in sync, and that's all. A feeling guessed from a
reply's words reads as fake, so don't guess one unless something real says
how the words feel, such as a speech model that reports it.

If a reply carries `feeling` (one of `FEELING_NAMES`) and `intensity` (0 to 1),
`followTalk` shows it for a few seconds and then fades back to the phase's own
look. A reply without them shows nothing. Pass `feelingOf` to work it out some
other way. Keep intensities low: a big face on a small buddy reads as wrong.

## The buddy standard

A buddy is a character that sits next to a voice conversation and shows what is going on: it
listens, thinks, talks and sometimes has a feeling. The buddy standard is the shared vocabulary
for that: what the parts are called and what they mean. Any app, model or renderer that uses
these names can work with any other.

The names live in code, in [`src/standard.ts`](src/standard.ts). This section explains the choices.
Where the two disagree, the code wins.

### In one line

**VRM 1.0, plus a few feelings of our own.** Wherever VRM has a name for something, we use it.
Where it doesn't, we add a VRM *custom expression*, so a buddy that follows this standard is still
an ordinary `.vrm` file.

### Why VRM 1.0

[VRM](https://github.com/vrm-c/vrm-specification) is an open avatar format built on glTF. We chose it because:

- **It's an open standard.** It is a published spec with an open-source reference implementation
  (`@pixiv/three-vrm`), and plenty of free tools already open and edit VRM files.
- **It already names the parts we need:** a humanoid skeleton, five emotions, the talking vowels,
  blinks and looks. We don't have to invent any of these names.
- **It can be extended without forking.** VRM lets a file define its own expressions, so our
  extra feelings are valid VRM, not a private dialect.
- **It's portable.** One `.vrm` file carries the mesh, the skeleton, the expressions and the
  spring bones (ears, tails, antennae). That makes a buddy something you can hand to another app,
  not just a scene in ours.

The standard itself contains no art. Meshes, textures, outfits and the look of a face belong to
whoever makes a buddy. The SDK ships no characters: you bring your own VRM.

### The skeleton: 19 bones

A buddy uses 19 of VRM's humanoid bones, with the same names:

| Part | VRM bone |
| --- | --- |
| Body | `hips`, `spine`, `chest` |
| Head | `neck`, `head` |
| Arms | `leftShoulder` / `rightShoulder`, `leftUpperArm` / `rightUpperArm`, `leftLowerArm` / `rightLowerArm`, `leftHand` / `rightHand` |
| Legs | `leftUpperLeg` / `rightUpperLeg`, `leftLowerLeg` / `rightLowerLeg`, `leftFoot` / `rightFoot` |

**Why only 19:** a buddy is a small, expressive character, not a full human rig. Fingers, toes,
eye bones and a jaw add weight and authoring work without making a small figure read any better.
A face is done with expressions instead (below). Because the 19 are a subset of VRM, a full VRM
humanoid model still works: the renderer simply doesn't move the extra bones.

**Left and right are the buddy's own.** `leftHand` is on *your* right when the buddy faces you,
which is the VRM convention. Models face +Z.

**Creatures fit the same skeleton.** A cat, a robot or a dragon maps onto the same 19 bones, so
every buddy can share the same moves. Anything extra, such as ears, tails or antennae, is a VRM spring-bone chain. A
renderer that doesn't know a chain can ignore it.

### Feelings: 14

| | Feelings | Where the names come from |
| --- | --- | --- |
| Resting | `neutral` | VRM preset |
| Five emotions | `happy`, `angry` (shown as "Grumpy"), `sad`, `relaxed` (shown as "Calm"), `surprised` | VRM presets |
| Ours | `laughing`, `love`, `thinking`, `sleepy`, `silly`, `shy`, `cool`, `wink` | VRM custom expressions |

**Why add eight:** VRM's five emotions are built for adult avatars, while a companion mostly
needs warm, playful and reflective faces. The eight we added are the ones a conversation actually
calls for.

**Every model can show every feeling.** A model doesn't have to ship our custom expressions.
`FEELING_FALLBACK` maps each one to a VRM preset at some intensity, sometimes with a second preset
on top. For example, `laughing` is `happy` plus an open `aa` mouth, `thinking` is a neutral face
with `lookUp`, and `wink` is `happy` plus `blinkLeft`. So any VRM model, even one made for
something else, can show all 14.

**Some feelings need the body.** `thinking` and `shy` are hard to read from a face alone, so they
come with a posture: the head turns up and aside to think, or down and away when shy. That is why
feelings and postures are separate in the standard.

**Feelings are off by default.** A buddy that guesses a feeling from the words of a reply reads as
fake. By default a buddy only listens, thinks and talks with its mouth in sync. Turn feelings on
only when something real says how the words feel; see [Using feelings](#using-feelings).

### Talking mouths: 6

`rest`, plus VRM's five vowels: `aa`, `ih`, `ee`, `oh`, `ou`. Each one also has an `open` amount
(0 to 1), so a renderer that only has a jaw or a simple mouth can still use it.

Mouths are never set by hand. They follow the loudness of the voice that is actually playing, at
the player's own clock, so the lips can't run ahead of a voice that started late. Talking is
layered on top of a feeling, so a happy buddy keeps its smile while it talks.

### Eyes

`blink`, `blinkLeft`, `blinkRight`, `lookUp`, `lookDown`, `lookLeft` and `lookRight` are all VRM
presets. The renderer blinks on its own. The gaze is `user` (at the person), `away` (a natural
glance aside) or a point.

### Moves and postures

- **Base loops:** `idle` (the default), `walk`, `pose` and `sit`.
- **Emotes:** short one-shots of about a second. A new emote replaces the one playing; emotes
  don't queue. Most are *procedural*: a small eased motion of the whole figure (`wiggle`, `tilt`,
  `nod`, `bounce`, `sway`, `twirl`), so any model can do them with no animation file. Three need
  a real animation clip (`hop`, `cheer`, `peek`), and each names a procedural fallback.
- **Postures:** small head-and-shoulders attitudes layered over the loop (`rest`, `attend`,
  `think`, `talk`, `shy`, `oops`). Any renderer can do these by rotating the neck, head and chest.

The rule behind this split: **a buddy with no animations at all must still look alive.** Clips
make it look better; they are never required.

### Talk phases

The buddy reacts to the conversation phases the Talk SDK already reports: `idle`, `opening`,
`listening`, `hearing`, `understanding`, `thinking`, `speaking` and `error`. Each phase has a
default look (`PHASE_LOOK`): a feeling at a low intensity, a gaze and a posture. For example, a
listening buddy faces you and leans in slightly, and a thinking one looks away. A buddy that is
only given a phase and a mouth level already looks alive.

### Sending state

A buddy's state travels as small JSON (`BuddyUpdate`, in `src/schema.ts`). Send only
the fields that changed. A renderer keeps the last value of every field, and `parseUpdate` never throws: it
skips an unknown field or a bad value and reports it, so an older renderer keeps working when a
newer app sends something new.

### Related VRM specs

The buddy standard builds on the VRM 1.0 extensions below. They are all in the
[VRM specification](https://github.com/vrm-c/vrm-specification/tree/master/specification) repo,
with docs at [vrm.dev](https://vrm.dev/en/).

| Extension | What it covers | Here |
|---|---|---|
| `VRMC_vrm-1.0` | Humanoid bones, expressions, look-at, first person | The base of the standard: the 19 bones, the presets, blinks and looks |
| `VRMC_springBone-1.0` (plus `_extended_collider`, `_limit`) | Hair, clothes, ears and tails that swing with physics | Run by the three.js renderer through `@pixiv/three-vrm`; nothing to do |
| `VRMC_materials_mtoon-1.0` | The toon shader most VRM avatars use | Drawn by `@pixiv/three-vrm` |
| `VRMC_node_constraint-1.0` | Bones that follow others (twist, aim) | Drawn by `@pixiv/three-vrm` |
| `VRMC_vrm_animation-1.0` | `.vrma` animation clips | Not used yet: the natural format for clip emotes |

**Next: Khronos `KHR_character`.** Khronos, which publishes glTF, is turning VRM's general parts into
official glTF extensions. The draft is
[KhronosGroup/glTF#2512](https://github.com/KhronosGroup/glTF/pull/2512), "Khronos Avatar
Extensions, Phase 1". As of December 2026 it is a draft and not ratified. A file in that format maps
outside vocabularies onto its own bones and expressions, and the vocabulary the draft names is
VRM 1.0's (`vrm1_humanoid`, `vrm1_expressions`). Those are the names the buddy standard already
uses. Once it is ratified and tools export it, the plan is a second loader for those files, with
the same names and API.

To make or check a VRM: [VRoid Studio](https://vroid.com/en/studio) (free, no 3D skills),
the [VRM Add-on for Blender](https://vrm-addon-for-blender.info/en-us/),
[UniVRM](https://github.com/vrm-c/UniVRM) for Unity, and the apps listed on the
[VRM showcase](https://vrm.dev/en/showcase/).

### Other engines

The standard is deliberately renderer-neutral: `src/standard.ts` has no dependencies and draws
nothing. The SDK includes one renderer, for three.js (`@seeyourai/buddy-sdk/three`). To target
another engine:

- map the 19 bones onto that engine's rig,
- build each feeling as a recipe of that engine's face controls, for example its blend shapes or
  FACS-style muscle units,
- and implement the procedural moves as root motion.

Nothing in the vocabulary is specific to one engine.

### Changing the standard

`BUDDY_STANDARD` is the standard's version. It goes up only when a name changes meaning or is
removed. Adding a name, such as a new feeling or emote, doesn't change it, because renderers
ignore names they don't know and fall back. Tests keep the tables honest: the 19 bones are real VRM bones, every
feeling's fallback is a VRM preset, every clip emote has a procedural fallback, and the JSON
Schema enums match the tables.

## Versions

Like the talk SDK: a release of seeyourai is a `vYYYY.M.N` tag, and the
package built at that tag carries that version. Build it with
`bun packages/buddy-sdk/build.ts` and keep the tarball in your app.
