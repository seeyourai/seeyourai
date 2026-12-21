// Which computers are enrolled as workers here, and which routes are theirs. The light door of this piece: sign-in and mail need only this,
// and they are below jobs and workers, so ./index.ts would load in a circle.
//
//   await enrolledIn(authFolder).list()       the enrolled computers, [] when the file cannot be read
//   isWorkerPath(url.pathname)                a route for a worker's token only

import { loadWorkers } from './worker-tokens.ts'

export function enrolledIn(authFolder: string) {
  const file = () => loadWorkers(authFolder).catch(() => null)
  return {
    /** The enrolled computers and the invites still open, or null when the file cannot be read. */
    file,
    /** The enrolled computers, [] when the file cannot be read. */
    list: async () => (await file())?.workers ?? [],
  }
}

/** The worker routes: everything under it is for a worker token only, and a worker token opens nothing else. */
export const WORKER_API = '/api/worker/'
export const isWorkerPath = (pathname: string): boolean => pathname.startsWith(WORKER_API)
/** The one worker route without a token: it is how a worker gets one (the join token is the credential). */
export const isEnrollCall = (method: string, pathname: string): boolean => method === 'POST' && pathname === `${WORKER_API}enroll`
