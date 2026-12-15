// Home and Settings with a bot on Grok Build (stages/grok.ts): its run line names Grok Build and
// the model grok reported, never Claude; Settings' Runs on says so, with no Claude or Ollama choice.

import { modelListOf } from './antigravity.ts'
import { shot, until, type Scene, type SceneEnv } from '../scene-kit.ts'

const drawn = `!!document.querySelector('.app') && !/Loading|Inspecting|Looking…/.test(document.body.innerText)`

/** scoutbot's Settings on a phone, scrolled to Runs on. */
async function runsOn(env: SceneEnv): Promise<Uint8Array> {
  const page = await env.page({ url: `${env.url}/bot/scoutbot/settings`, width: 390, height: 844, scale: 2, phone: true, clock: 'fixed', motion: 'reduce' })
  await until(page, `${drawn} && document.body.innerText.includes('Reachability') && !!document.querySelector('[data-testid=runs-on]')`, false, 'Runs on')
  await page.locator('[data-testid=runs-on]').evaluate(e => window.scrollBy(0, e.getBoundingClientRect().top - 120))
  await env.settle(page, { network: false })
  return await page.screenshot({ type: 'png' })
}

export const scenes: Scene[] = [
  shot('home-grok-phone', 'Home: scoutbot runs on Grok Build and is working, beside a Claude Code agent (phone)', 'grok', {
    motion: 'reduce', path: '/', size: [390, 844],
    ready: `${drawn} && document.body.innerText.includes('scoutbot') && [...document.querySelectorAll('.botrow')].some(r => r.title.includes('Grok Build'))`,
  }),
  { name: 'settings-grok-phone', file: 'settings-grok-phone.webp', about: "Settings: scoutbot's Runs on says Grok Build, with its model and how it is reached (phone)", stage: 'grok', shoot: runsOn },
  { name: 'settings-grok-model-phone', file: 'settings-grok-model-phone.webp', about: "Settings: scoutbot's Model dropdown lists what `grok models` names, System default first (phone)", stage: 'grok', shoot: env => modelListOf(env, 'scoutbot', 4, 'grok-9.0-mini') },
  { name: 'settings-ollama-model-phone', file: 'settings-ollama-model-phone.webp', about: "Settings: gardenbot's Model dropdown lists the models installed in its Ollama, with sizes and no System default (phone)", stage: 'ollama', shoot: env => modelListOf(env, 'gardenbot', 3) },
  { name: 'settings-claude-model-phone', file: 'settings-claude-model-phone.webp', about: "Settings: helperbot's Model & effort dropdown lists Claude Code's model aliases, System default first (phone)", stage: 'grok', shoot: env => modelListOf(env, 'helperbot') },
]
