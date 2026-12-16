// "Hasn't seen your message": pure and node-free, so both the daemon (clone-activity.ts) and the dashboard (src/ui/clones.ts)
// can import it without the dashboard pulling in server code.

/** A held message older than this is "hasn't seen your message": the clone's header says so and offers Wake. */
export const UNSEEN_AFTER_MS = 2 * 60_000

/** True when the clone has held a message for longer than UNSEEN_AFTER_MS. */
export const cloneUnseen = (a: { undelivered?: { since: number } }, now: number): boolean => !!a.undelivered && now - a.undelivered.since > UNSEEN_AFTER_MS
