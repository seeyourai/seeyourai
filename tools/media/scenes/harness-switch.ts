// Settings → Model: the "Runs on" choice at its top, on a phone. One with the tools open (Ollama greyed,
// not running on this computer), one after picking Antigravity, with what the switch costs.

import { until, type Scene, type SceneEnv } from '../scene-kit.ts'

const drawn = `!!document.querySelector('.app') && !/Loading|Inspecting|Looking…/.test(document.body.innerText)`

async function runsOn(env: SceneEnv, pickLabel?: string, bot = 'helperbot', waitFor = 'Takes effect at the next restart'): Promise<Uint8Array> {
  const page = await env.page({ url: `${env.url}/bot/${bot}/settings`, width: 390, height: 844, scale: 2, phone: true, clock: 'fixed', motion: 'reduce' })
  await until(page, `${drawn} && !!document.querySelector('[data-testid=runs-on]') && document.body.innerText.includes('${waitFor}')`, false, 'Runs on')
  await until(page, `document.querySelector('input[aria-label="BOT_DIR"]')?.value === '~/demo/bots/${bot}'
    && document.body.innerText.includes('~/.seeyourai/channels/${bot}/telegram/access.json')`, false, 'home-relative Settings paths')
  if (pickLabel) {
    await page.getByRole('combobox', { name: 'Runs on' }).click()
    await page.getByRole('option', { name: new RegExp(`^${pickLabel} · `) }).first().click()
    await until(page, `!!document.querySelector('[data-testid=preflight] li')`, false, 'the checklist')
  }
  const card = page.locator('[data-testid=runs-on]').locator('xpath=ancestor::div[@data-slot="card"][1]')
  await card.evaluate(e => window.scrollBy(0, e.getBoundingClientRect().top - 70))
  await env.settle(page, { network: false })
  // Keep the picture focused on the Model panel.
  const box = (await card.boundingBox())!
  return await page.screenshot({ type: 'png', clip: { x: 0, y: 0, width: 390, height: Math.ceil(box.y + box.height) + 12 } })
}

export const scenes: Scene[] = [
  { name: 'settings-runs-on-phone', file: 'settings-runs-on-phone.webp', about: "Settings: helperbot's Model panel starts with one Runs on dropdown of tool and model; tools this computer lacks are named under it (phone)", stage: 'harness-switch', shoot: env => runsOn(env) },
  { name: 'settings-runs-on-warning-phone', file: 'settings-runs-on-warning-phone.webp', about: 'Settings: Antigravity picked for helperbot from the one dropdown; the pre-flight checklist shows what is ready, what to watch and what it loses (phone)', stage: 'harness-switch', shoot: env => runsOn(env, 'Antigravity') },
  { name: 'settings-runs-on-switched-back-phone', file: 'settings-runs-on-switched-back-phone.webp', about: 'Settings: an agent that was switched to Grok Build did not come up (its plan was used up), was switched back to Claude, and the Model panel says why (phone)', stage: 'harness-switch', shoot: env => runsOn(env, undefined, 'scoutbot', 'Switched back: Grok Build plan used up') },
]
