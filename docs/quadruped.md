# Four-legged buddies: the quadruped profile

A buddy doesn't have to stand on two legs. The **quadruped profile** puts a four-legged creature into an ordinary
[VRM 1.0](https://github.com/vrm-c/vrm-specification) file:
- **Same bones.** It uses the same 19 humanoid bones as the buddy standard's skeleton. There's no new extension and
  no new bones.
- **Arm chain = front legs.** The arm bones carry the front legs.
- **Leg chain = hind legs.** The leg bones carry the hind legs.
- **Level back.** The spine runs level from the hips at the back to the head at the front.

Every VRM loader loads it. A renderer that knows the profile poses and walks it as an animal.

<img src="media/buddy-boxpup-walk-phone.webp" alt="Box Pup, the profile's test creature, walking in the buddy demo on a phone" width="300">

| In the SDK | What it is |
|---|---|
| `checkQuadruped(json)` | Does a file meet the profile? It reads the file's glTF JSON (`readGlbJson(bytes)`) and returns `{ ok, errors, warnings, facts }`, with one reason per broken rule. |
| `markedQuadruped(json)` | Does the file *say* it is a quadruped? A cheap hint (see "The marker"). |
| `quadrupedWalk(t)` | A four-beat walk as a pure function of time: a rotation for each bone it moves. |
| `quadrupedWalkSpeed(legLength)` | The ground speed that keeps planted paws from sliding. |
| `examples/buddies/boxpup/make.ts` | **Box Pup**, the test creature: boxes on the 19 bones plus a spring tail, written straight to VRM bytes. |

All of it is plain data and math. There's no DOM and no three.js, so it runs in a page, a worker, a server or a test.
To see it live, pick **Box Pup** in the [buddy demo](buddy-sdk.html).

## Which bone is which leg

| VRM humanoid bone | On four legs | Box Pup at rest (x, y, z) m |
|---|---|---|
| `hips` | pelvis, at the back | 0, 0.30, −0.14 |
| `spine` | mid back | 0, 0.31, 0 |
| `chest` | ribcage, over the front legs | 0, 0.32, 0.12 |
| `neck` | neck | 0, 0.38, 0.18 |
| `head` | head | 0, 0.46, 0.22 |
| `leftShoulder` / `rightShoulder` | shoulder blade | ±0.04, 0.32, 0.13 |
| `leftUpperArm` / `rightUpperArm` | front upper leg (shoulder to elbow) | ±0.07, 0.27, 0.13 |
| `leftLowerArm` / `rightLowerArm` | front forearm (elbow to wrist) | ±0.07, 0.15, 0.13 |
| `leftHand` / `rightHand` | **front paw** | ±0.07, 0.04, 0.13 |
| `leftUpperLeg` / `rightUpperLeg` | thigh (hip to knee) | ±0.07, 0.27, −0.14 |
| `leftLowerLeg` / `rightLowerLeg` | lower hind leg (knee to hock) | ±0.07, 0.15, −0.14 |
| `leftFoot` / `rightFoot` | **hind paw** | ±0.07, 0.04, −0.14 |

These are the same names and parents as a biped. The shoulders hang off `chest` and the thighs off `hips`. Ears,
tails and the like are ordinary non-humanoid joints, swung by `VRMC_springBone`.

## Rest pose and axes

- **Axes** are VRM 1.0's own. +Y is up, **+Z is forward** (the face looks down +Z), and **+X is the creature's left**.
  y = 0 is the ground.
- **The rest pose is the creature standing on four paws.** The back is about level, each leg hangs straight down, and
  the four paws are on the ground.
- **No bone roll.** Every humanoid bone's local rotation at rest is zero, as VRM 1.0 asks. The pose lives in the bone
  positions, not in rotations. So every bone's axes are the model's axes:
  - rotation about **X** swings a leg (negative = paw forward) or nods the head;
  - rotation about **Y** turns;
  - rotation about **Z** rolls, or splays a leg sideways.

  A walk is therefore just rotations about X, the same on any creature that meets the profile.

## The rules

A VRM 1.0 file meets the profile when all of these hold:

1. It has the `VRMC_vrm` extension and all 19 bones above.
2. Every one of those bones has no local rotation at rest (within 1°).
3. The hips are above the ground.
4. **Level back.** Hips to chest tilts no more than 35° from level. A biped's spine is 90°.
5. **Faces +Z.** The chest and head are in front of the hips.
6. **Legs hang.** Upper arm to hand, and upper leg to foot, lean no more than 30° from straight down. A T-pose arm is
   90°.
7. **Paws down.** Each paw is no higher than 0.35 × hip height. The four paws are level within 0.2 × hip height.
8. **Front is front.** The front legs (arm chain) are ahead of the hind legs (leg chain).
9. **Left is +X.** Every left bone is on +X and every right bone on −X.

The limits are in `QUADRUPED_LIMITS`. A biped fails rules 4, 6 and 7 by a wide margin, so the profile can't be
mistaken for a person.

The check also gives **warnings**, which don't fail it:
- the sides don't mirror;
- there are no spring bones;
- there is no look-at offset, or the offset isn't in front of the head.

```ts
import { checkQuadruped, readGlbJson } from '@seeyourai/buddy-sdk'

const report = checkQuadruped(readGlbJson(new Uint8Array(await file.arrayBuffer())))
if (!report.ok) console.log(report.errors) // e.g. "the front left leg does not hang down: … 90 deg from straight down"
```

## The marker

A file may say what it is, with glTF extras on the VRM extension:

```json
"extensions": { "VRMC_vrm": { "specVersion": "1.0", "extras": { "buddyProfile": "quadruped" } } }
```

- **It's a hint, not the decision.** `checkQuadruped` passes or fails by shape alone, so an unmarked file that meets
  the rules passes.
- **Loaders can read it cheaply** with `markedQuadruped`, for example to choose an animal idle over a humanoid one.
- **A marked file must also pass the shape check.** If it doesn't, the check says so first.
- **Nothing changes in VRM.** Extras are glTF's place for app data, and viewers ignore them. Box Pup carries the
  marker.

## What a humanoid VRM viewer shows

- **It loads.** All the required humanoid bones are there, and VRM doesn't check where bones are. A viewer shows the
  creature correctly at rest, standing on its four paws.
- **Humanoid motion moves its legs as arms and legs.** Rest isn't a T-pose, so the "arms down" turn a viewer gives a
  T-posed person swings the front legs out sideways and up instead. A humanoid walk swings the front legs as arms,
  small and out of step. Hip and spine rotations, which assume an upright spine, tilt the whole body.
- **Look-at and expressions work as usual.**

That's why the profile comes with its own walk, and the marker exists. The SDK's own renderer
(`@seeyourai/buddy-sdk/three`) leaves the front legs alone, because its arms-down step only turns arms that start out
sideways.

## The walk

`quadrupedWalk(t, { amount, rate, swing })` returns `{ rotations, hipsLift }`:
- `rotations` is each moved bone's local rotation relative to rest, as an `[x, y, z, w]` quaternion. On a three-vrm
  model, set it on the normalized bone (`buddy.bone(name)` in the SDK's renderer).
- `hipsLift` is the body's bob, as a fraction of the hips' rest height.

**The gait** is a lateral-sequence walk, the way a dog walks:
- Paws land hind-left, front-left, hind-right, front-right, a quarter cycle apart (`QUADRUPED_WALK_LEGS`).
- Each paw is on the ground 60% of the cycle.
- On the ground, the leg sweeps from front to back. In the air it swings forward, lifted.

**How each leg lifts:**
- The front legs rock the shoulder blade and fold the wrist.
- The hind legs fold at the hock and flick the paw.

**The body:**
- The hips and spine sway against each other.
- The chest bobs twice a cycle.
- The head stays steadier than the body.

**Defaults:** 1.6 cycles/s, about a small dog's walk.

**The game moves the body.** The walk animates the legs in place. Move the creature forward at
`quadrupedWalkSpeed(legLength)`, with the same `amount` and `rate`, or the planted paws visibly slide. `legLength` is
the top leg joint to the paw: 0.23 m on Box Pup. The demo walks on the spot.

```ts
import { quadrupedWalk } from '@seeyourai/buddy-sdk'

buddy.onPose = (dt) => {
  t += dt / 1000
  for (const [bone, q] of Object.entries(quadrupedWalk(t).rotations)) buddy.bone(bone)?.quaternion.set(...q)
  return true // still moving
}
```

## Making one

Start from Box Pup, `examples/buddies/boxpup/make.ts`. It's about 150 lines with no dependencies, and `makeBoxPup()`
returns the finished `.vrm`.

To make your own creature in any 3D tool:
1. **Model it standing on four paws,** facing +Z, with its left on +X and its feet on y = 0.
2. **Name the bones** as in the table above.
3. **Put the pose in the bone positions** and export with zero rest rotations.
4. **Run `checkQuadruped`.** It tells you which rule a file breaks and by how much.
