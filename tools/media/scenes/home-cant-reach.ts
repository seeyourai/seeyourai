// Home when the dashboard never answers the first read of the list: "Can't reach <computer>" with Retry.
// The read is answered with the error a page gets after its 10 s deadline, so the picture does not wait 10 s.

import { shot, type Scene } from '../scene-kit.ts'

const cantReach = `!!document.querySelector('[data-testid=cant-reach]') && !!document.querySelector('[data-testid=cant-reach-retry]')`

export const scenes: Scene[] = [
  shot('home-cant-reach-phone', "Home when the computer does not answer: \"Can't reach\" with a Try again button", 'bots', {
    motion: 'reduce', size: [390, 844], path: '/', ready: cantReach,
    answer: { '**/api/bots': { error: "The computer didn't answer in time." } },
  }),
]
