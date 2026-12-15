// Home with a bot on the Antigravity CLI (stages/antigravity.ts): its run line names Antigravity
// and the model agy reported, never Claude, and "Working" comes from its hooks. On its Settings,
// Model & effort lists the models a stand-in `agy models` names.

import { pair, shot, until, type Scene, type SceneEnv } from '../scene-kit.ts'

const drawn = `!!document.querySelector('.app') && !/Loading|Inspecting|Looking…/.test(document.body.innerText)`

/** A bot's Settings on a phone with its Model list open (the one Runs on dropdown, which lists every tool's models). Its own steps: takeShot's resize after a step would close the list. */
export async function modelListOf(env: SceneEnv, bot: string, options = 5, lastModel?: string): Promise<Uint8Array> {
  const page = await env.page({ url: `${env.url}/bot/${bot}/settings`, width: 390, height: 844, scale: 2, phone: true, clock: 'fixed', motion: 'reduce' })
  await until(page, `${drawn} && document.body.innerText.includes('Takes effect at the next restart')`, false, 'the Model panel')
  const pick = page.getByTestId('runs-on').getByRole('combobox')
  await pick.evaluate(e => window.scrollBy(0, e.getBoundingClientRect().top - 260))
  await pick.focus()
  await page.keyboard.press('ArrowDown')
  // `lastModel`: the list is whole when its last model is in it, however many other rows the Runs on list has.
  await until(page, lastModel ? `[...document.querySelectorAll('[role=option]')].some(o => o.textContent.includes(${JSON.stringify(lastModel)}))` : `document.querySelectorAll('[role=option]').length >= ${options}`, false, 'the Model list')
  await env.settle(page, { network: false })
  return await page.screenshot({ type: 'png' })
}

const modelList = (env: SceneEnv) => modelListOf(env, 'researchbot')

export const scenes: Scene[] = [
  ...pair('settings-antigravity', "Settings: researchbot runs on Antigravity: Runs on says so, and Reachability names its model and how it is reached", 'antigravity', {
    motion: 'reduce', path: '/bot/researchbot/settings', fullPage: true,
    ready: `${drawn} && document.body.innerText.includes('Reachability') && /runs on/i.test(document.body.innerText)`,
  }),
  shot('home-antigravity-phone', 'Home: researchbot runs on Antigravity and is working, beside a Claude Code agent (phone)', 'antigravity', {
    motion: 'reduce', path: '/', size: [390, 844],
    ready: `${drawn} && document.body.innerText.includes('researchbot') && [...document.querySelectorAll('.botrow')].some(r => r.title.includes('Antigravity'))`,
  }),
  { name: 'settings-antigravity-model-phone', file: 'settings-antigravity-model-phone.webp', about: "Settings: researchbot's Model & effort lists the models agy has (phone)", stage: 'antigravity', shoot: modelList },
]
