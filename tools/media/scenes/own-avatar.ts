// A bot that wears a model of its own (stages.ts `own-avatar`: helperbot's avatar.vrm is the skeleton
// buddy of examples/buddies): every page draws a still of that model as its picture, made by the
// first page that shows the model (src/ui/avatar/own-still.ts) and kept beside avatar.vrm. Here its
// Settings: the bot list, the page's header and the Picture preview all show the still, where they
// used to show Eye-bot. alphabot, whose picture is also Avatar but has no model of its own, keeps Eye-bot.
//
// The same page also makes the model's idle loop (src/ui/avatar/own-loop.ts), and the chat's "working…"
// row plays it: helperbot runs on this machine (stage own-avatar-loop) and is listed here as on a turn. The loop is held on one frame for
// the picture (its strip steps on a CSS animation, paused here), so each run shows the same frame.

import { shot, type Scene } from '../scene-kit.ts'

/** The still is drawn afresh each run, with the 3D buddy's run-to-run lighting noise, and is on the page
 *  seven times: four runs on identical code differed by 0, 789 and 1899 px (7 December 2026). */
const STILL_NOISE = 2500

const drawn = `!!document.querySelector('.app') && !/Loading|Inspecting|Looking…/.test(document.body.innerText)`
/** The still is in the list, the header and the preview, and has loaded everywhere. */
const stills = `${drawn} && document.querySelectorAll('[data-own="yes"] img[data-own-still]').length >= 6
  && [...document.querySelectorAll('[data-own="yes"] img[data-own-still]')].every(i => i.complete && i.naturalWidth > 0)
  && !!document.querySelector('[data-testid="avatar-own"]')`

/** The list says helperbot is on a turn, so its chat shows the "working…" row. */
const WORKING = `(() => {
  const f = window.fetch
  window.fetch = async (u, o) => {
    const r = await f(u, o)
    if (!/\\/api\\/bots(\\?|$)/.test(String(u))) return r
    const j = await r.clone().json().catch(() => null)
    if (!j || !Array.isArray(j.bots)) return r
    for (const b of j.bots) if (b.bot === 'helperbot') b.working = true
    return new Response(JSON.stringify(j), { status: r.status, headers: { 'Content-Type': 'application/json' } })
  }
  // The loop's animation stands on one frame (a breath in, eyes open).
  addEventListener('DOMContentLoaded', () => {
    const s = document.createElement('style')
    s.textContent = '.avatar-loop { animation-play-state: paused !important; animation-delay: -500ms !important; }'
    document.head.append(s)
  })
})()`

export const scenes: Scene[] = [
  shot('own-avatar-still-desktop', "An agent with a model of its own: the agent list, its page's header and the Picture preview show a still of that model, not Eye-bot", 'own-avatar', {
    path: '/bot/helperbot/settings', size: [1280, 800], motion: 'reduce', clock: 'fixed', maxChanged: STILL_NOISE,
    ready: stills,
  }),
  shot('own-avatar-loop-phone', 'An agent with a model of its own, at work: the chat\'s "working…" row plays a short idle loop of that model (here held on one frame)', 'own-avatar-loop', {
    path: '/bot/helperbot/settings', size: [390, 844], clock: 'fixed', maxChanged: STILL_NOISE, init: WORKING,
    // The Picture tab makes the still, then the loop; the list then carries the loop.
    ready: `${drawn} && !!document.querySelector('[data-has-loop="yes"]')`,
    act: async page => { await page.goto(page.url().replace(/\/settings.*$/, '')) },
    then: `${drawn} && !!document.querySelector('[data-testid="chat-working"] [data-loop]')`,
  }),
]
