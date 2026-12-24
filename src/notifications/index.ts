// Telling the owner's phone and browsers: the web push service and the per-agent notification settings. Every other piece
// uses this file only (tests/layers.test.ts).
//
//   const push = createPush({ ... })                   the service: starts and stops with the daemon, tells subscribed devices
//   createPushStore(dir)                               who is subscribed, and for which signed-in person
//   readNotifyModes(home)[agent]                       the owner's choice for one agent: on, urgent only, or off
//   passesMode(mode, priorityOf(item.priority))        whether a message gets through that choice
//   readMarksOf(home)                                  how far each person has read each chat: read on one device, gone on all
//
// The routes the phone and the dashboard call (the feed, the settings, the subscriptions) are in app.ts, for the program that
// puts the pieces together.

export { passesMode, priorityOf, readNotifyModes } from './settings.ts'
export type { MessagePriority, NotifyMode } from './settings.ts'
export { createPush, createPushStore } from './push.ts'
export type { PushDeps, PushService } from './push.ts'
export { markCovers, OWNER_READER, readMarksOf } from './read-marks.ts'
export type { ReadMark, ReadMarks } from './read-marks.ts'
