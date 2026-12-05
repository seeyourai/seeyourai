// The Capacity page, today, on a desktop and a phone, as tall as it is (stages/capacity.ts).

import { shot, type Scene } from '../scene-kit.ts'

const page = { path: '/capacity?window=today', scale: 1, fullPage: true, ready: `document.body.textContent.includes('Sessions')` } as const

export const scenes: Scene[] = [
  shot('capacity', 'Capacity: sub-agents by model and depth, and the plan meter', 'capacity', { ...page, size: [1280, 900] }),
  shot('capacity-phone', 'Capacity on a phone', 'capacity', { ...page, size: [390, 900] }),
]
