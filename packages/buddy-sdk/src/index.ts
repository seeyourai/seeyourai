// @seeyourai/buddy-sdk: a talking buddy that any renderer can draw.
//
//   standard.ts  the shared names: a VRM-named skeleton, feelings, visemes, moves, talk phases
//   schema.ts    a buddy's state as small JSON (BuddyUpdate), and a buddy manifest
//   mouth.ts     the talking mouth: loudness to opening, following the player's clock
//   state.ts     the state machine: events in, BuddyUpdates out
//   talk.ts      follow a talk SDK conversation (types only from the talk SDK)
//   color.ts     turn a colour's hue and keep how light it looks (OKLCH), for a model in a bot's colour
//   quadruped.ts the quadruped profile: four legs on the same 19 bones, and checkQuadruped for a file
//   quadruped-walk.ts  a four-beat walk for one, as a pure function of time
//
// No DOM, no three.js, no dependencies: it runs in a browser, a worker, a server or a test.

export * from './standard.ts';
export * from './schema.ts';
export * from './mouth.ts';
export * from './state.ts';
export * from './talk.ts';
export * from './color.ts';
export * from './loop.ts';
export * from './quadruped.ts';
export * from './quadruped-walk.ts';
