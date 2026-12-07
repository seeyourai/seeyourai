// A bot that wears a model of its own (stages.ts `own-avatar`: helperbot's avatar.vrm is the skeleton
// buddy of examples/buddies): every page draws a still of that model as its picture, made by the
// first page that shows the model (src/ui/avatar/own-still.ts) and kept beside avatar.vrm. Here its
// Settings: the bot list, the page's header and the Picture preview all show the still, where they
// used to show Eye-bot. alphabot, whose picture is also Avatar but has no model of its own, keeps Eye-bot.

import { shot, type Scene } from '../scene-kit.ts'

/** The still is drawn afresh each run, with the 3D buddy's run-to-run lighting noise, and is on the page
 *  seven times: four runs on identical code differed by 0, 789 and 1899 px (7 December 2026). */
const STILL_NOISE = 2500

const drawn = `!!document.querySelector('.app') && !/Loading|Inspecting|Looking…/.test(document.body.innerText)`
/** The still is in the list, the header and the preview, and has loaded everywhere. */
const stills = `${drawn} && document.querySelectorAll('[data-own="yes"] img[data-own-still]').length >= 6
  && [...document.querySelectorAll('[data-own="yes"] img[data-own-still]')].every(i => i.complete && i.naturalWidth > 0)
  && document.body.innerText.includes("A still of helperbot's own model")`

export const scenes: Scene[] = [
  shot('own-avatar-still-desktop', "A bot with a model of its own: the bot list, its page's header and the Picture preview show a still of that model, not Eye-bot", 'own-avatar', {
    path: '/bot/helperbot/settings', size: [1280, 800], motion: 'reduce', clock: 'fixed', maxChanged: STILL_NOISE,
    ready: stills,
  }),
]
