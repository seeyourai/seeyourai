// Settings → Model → Runs on with the Agent SDK in the list (stage `settings`): helperbot on Claude
// Code, the Agent SDK picked, each choice with its one-line meaning. The state is given here
// (invented), so the picture does not depend on the stage's .env or on which tools this computer has.

import { until, type Scene, type SceneEnv } from '../scene-kit.ts'

const HARNESS = {
  bot: 'helperbot', current: 'claude-code', imports: [], usesTelegram: true, previous: {},
  harnesses: [
    { id: 'claude-code', label: 'Claude Code', available: true, lacks: [] },
    { id: 'claude-agent-sdk', label: 'Agent SDK', available: true, lacks: [{ key: 'telegram', text: 'Telegram stops working for this agent.' }] },
  ],
}
const PANEL = '[data-testid="runs-on"]'
const answer = { '**/api/bot/*/harness': HARNESS, '**/api/bot/*/harness?*': HARNESS }
const ready = `!!document.querySelector('${PANEL}') && document.body.innerText.includes('Takes effect at the next restart')`

export const scenes: Scene[] = [
  {
    name: 'runs-on-sdk-phone', file: 'runs-on-sdk-phone.webp', about: "An agent's Runs on on a phone, open: Claude Code (your plan) and Claude Agent SDK (API key, billed per token, up to $5) as separate choices", stage: 'harness-switch',
    // Its own steps: the picture's resize after a step would close the list.
    async shoot(env: SceneEnv) {
      const page = await env.page({ url: `${env.url}/bot/helperbot/settings`, width: 390, height: 844, scale: 2, phone: true, clock: 'fixed', motion: 'reduce', answer })
      await until(page, ready, false, 'Runs on')
      // Cards under the Model panel name the example machine's throwaway folder, which a picture must not carry: write an invented home over it, in the text only.
      await page.evaluate(() => {
        const fix = () => { const w = document.createTreeWalker(document.body, NodeFilter.SHOW_TEXT); for (let n = w.nextNode(); n; n = w.nextNode()) if (n.nodeValue?.includes('/tmp/seeyourai-media')) n.nodeValue = n.nodeValue.replace(/\/tmp\/seeyourai-media\/[a-z-]+/g, '/home/demo') }
        const attrs = () => { for (const e of document.querySelectorAll('*')) for (const a of [...e.attributes]) if (a.value.includes('/tmp/seeyourai-media')) e.setAttribute(a.name, a.value.replace(/\/tmp\/seeyourai-media\/[a-z-]+/g, '/home/demo')) }
        const both = () => { fix(); attrs() }
        both(); new MutationObserver(both).observe(document.body, { subtree: true, childList: true, characterData: true, attributes: true })
      })
      const pick = page.getByRole('combobox', { name: 'Runs on' })
      await pick.evaluate(e => window.scrollBy(0, e.getBoundingClientRect().top - 200))
      await pick.focus()
      await page.keyboard.press('ArrowDown')
      await until(page, `document.querySelectorAll('[role=option]').length >= 2 && document.body.innerText.includes('Claude Agent SDK — API key')`, false, 'the Runs on list')
      await env.settle(page, { network: false })
      return await page.screenshot({ type: 'png' })
    },
  },
]
