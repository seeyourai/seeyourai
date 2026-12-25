// The sign-in page of a computer that is a worker for another one, as another device opens it:
//   - worker-signin-phone, worker-signin-desktop: nothing of its own: the way to the main dashboard first
//   - worker-signin-agents-phone: agents of its own: its sign-in first, and one line with the way there

import { shot, type Scene } from '../scene-kit.ts'

const asked = `!!document.querySelector('#askbox:not(.hide) #askBtn') && !/Checking/.test(document.body.innerText)`
const first = `${asked} && !!document.querySelector('.worker a.go') && !/Approve from your phone/.test(document.body.innerText)`

export const scenes: Scene[] = [
  shot('worker-signin-phone', "A worker's own sign-in page on a phone: this computer is a worker, and a button to the main dashboard; signing in to the worker itself is below, smaller", 'signin-worker', {
    path: '/login', size: [390, 844], motion: 'reduce', onHost: true, ready: first,
  }),
  shot('worker-signin-desktop', 'The same page on a computer', 'signin-worker', {
    path: '/login', size: [1280, 800], motion: 'reduce', onHost: true, ready: first,
  }),
  shot('worker-signin-agents-phone', 'The sign-in page of a worker that has agents of its own, on a phone: its sign-in as usual, then one line with a link to the main dashboard', 'signin-worker-agents', {
    path: '/login', size: [390, 844], motion: 'reduce', onHost: true, ready: `${asked} && /also a worker/.test(document.body.innerText)`,
  }),
]
