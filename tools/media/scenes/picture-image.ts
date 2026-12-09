// An uploaded still as alphabot's picture (stages/settings.ts, arg picture-image): the same circle
// in the sidebar, the Talk header and an outgoing chat line.

import { COMPOSER_NOISE, takeShot, type Scene } from '../scene-kit.ts'

const drawn = `!!document.querySelector('.app') && !/Loading|Inspecting|Looking…/.test(document.body.innerText)`
/** Sidebar, outgoing chat line, and the Talk header: each still has loaded and covers its circle. A loaded image can still lay out at 0. */
const filled = `(() => {
  const imgs = [...document.querySelectorAll('[data-kind="image"] img, .talk-head-face [data-picture-image] img')]
  if (imgs.length < 3) return false
  return imgs.every(img => {
    if (!img.complete || img.naturalWidth < 1) return false
    const box = img.getBoundingClientRect()
    const face = img.closest('.talk-head-face, [data-testid="bot-picture"]')?.getBoundingClientRect()
    return !!(face && box.width >= face.width - 2 && box.height >= face.height - 2)
  })
})()`
const ready = `${drawn}
  && document.body.innerText.includes('Watered the tomatoes by the gate.')
  && ${filled}`

export const scenes: Scene[] = [
  {
    name: 'picture-image-chat-desktop',
    file: 'picture-image-chat-desktop.webp',
    about: 'An uploaded picture in the sidebar, the Talk header and the chat',
    stage: 'picture-image',
    maxChanged: COMPOSER_NOISE,
    shoot: env => takeShot(env, {
      path: '/talk?bot=alphabot',
      size: [1280, 800],
      scale: 1,
      storage: { 'sya:talk-bot': 'alphabot', 'sya:talk-mode': 'chat', 'sya:talk-full': '0' },
      clock: 'paused',
      motion: 'reduce',
      ready,
    }),
  },
]
