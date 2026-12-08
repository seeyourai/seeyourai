// Home and Settings with a bot on Grok Build (stages/grok.ts): its run line names Grok Build and
// the model grok reported, never Claude; Settings' Runs on says so, with no Claude or Ollama choice.

import { shot, until, type Scene, type SceneEnv } from '../scene-kit.ts'

const drawn = `!!document.querySelector('.app') && !/Loading|Inspecting|Looking…/.test(document.body.innerText)`

/** scoutbot's Settings on a phone, scrolled to Runs on. */
async function runsOn(env: SceneEnv): Promise<Uint8Array> {
  const page = await env.page({ url: `${env.url}/bot/scoutbot/settings`, width: 390, height: 844, scale: 2, phone: true, clock: 'fixed', motion: 'reduce' })
  await until(page, `${drawn} && document.body.innerText.includes('Reachability') && !!document.querySelector('[data-testid=runs-on-grok]')`, false, 'Runs on')
  await page.locator('[data-testid=runs-on-grok]').evaluate(e => window.scrollBy(0, e.getBoundingClientRect().top - 120))
  await env.settle(page, { network: false })
  return await page.screenshot({ type: 'png' })
}

export const scenes: Scene[] = [
  shot('home-grok-phone', 'Home: scoutbot runs on Grok Build and is working, beside a Claude Code bot (phone)', 'grok', {
    motion: 'reduce', path: '/', size: [390, 844],
    ready: `${drawn} && document.body.innerText.includes('Grok Build') && document.body.innerText.includes('scoutbot')`,
  }),
  { name: 'settings-grok-phone', file: 'settings-grok-phone.webp', about: "Settings: scoutbot's Runs on says Grok Build, with its model and how it is reached (phone)", stage: 'grok', shoot: runsOn },
]
