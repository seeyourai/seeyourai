// A bot's look and its Telegram (stages/settings.ts): bots in the colour worked out from their
// names, the Avatar panel on a bot's Settings, and the Telegram section with a token that was
// tested (and is helperbot's too), and with Telegram not set up yet.

import type { Page } from 'playwright-core'
import { AVATAR_NOISE, COMPOSER_NOISE, takeShot, until, settlePaused, type Scene, type SceneEnv } from '../scene-kit.ts'

const drawn = `!!document.querySelector('.app') && !/Loading|Inspecting|Looking…/.test(document.body.innerText)`
/** Runs-on for the picture shots: only Claude Code, so the page does not depend on which tools this computer has. */
const HARNESS = {
  bot: 'alphabot',
  current: 'claude-code',
  harnesses: [{ id: 'claude-code', label: 'Claude Code', available: true, lacks: [] }],
  imports: [] as string[],
  usesTelegram: true,
  previous: {},
}
const harnessAnswer = { '**/api/bot/*/harness': HARNESS, '**/api/bot/*/harness?*': HARNESS }
/** The Picture control and This agent are both inside the phone's viewport. The visible height is the visual viewport, which on a phone is not always innerHeight. */
const pictureOnPhone = `${drawn}
  && !!document.querySelector('[data-testid="picture-image-add"]')
  && !!document.querySelector('[data-testid="bot-admin"]')
  && (() => {
    const box = document.querySelector('[data-testid="bot-admin"]').getBoundingClientRect()
    const add = document.querySelector('[data-testid="picture-image-add"]').getBoundingClientRect()
    const vv = visualViewport
    const view = vv ? vv.height * (vv.scale || 1) : innerHeight
    return add.width > 0 && add.top >= 0 && add.bottom <= view + 1 && box.top >= 0 && box.bottom <= view + 1
  })()`
const talkReady = (bot: string) => `${drawn} && document.querySelector('.talk-picker-name')?.textContent === ${JSON.stringify(bot)} && !!document.querySelector('canvas, [data-avatar="still"]')`
const talk = (bot: string, mode: 'talk' | 'chat') => ({ 'sya:talk-bot': bot, 'sya:talk-mode': mode, 'sya:talk-full': '0' })

/** The Telegram section of a bot's Settings: the element after the "Telegram" heading (its text is "Telegram"; the page draws it in capitals). */
const TELEGRAM = { js: `[...document.querySelectorAll('div.uppercase')].find(h => h.textContent.trim() === 'Telegram').nextElementSibling` }
const telegramReady = (more: string) => `${drawn} && !!(${TELEGRAM.js}) && /Telegram o(n|ff)/.test((${TELEGRAM.js}).innerText) && ${more}`

/** Telegram tested: the token is @example_demo_bot, and helperbot has it too. */
async function tested(page: Page): Promise<void> {
  await page.getByRole('button', { name: 'Test connection' }).click()
  await until(page, `document.body.innerText.includes('@example_demo_bot') && document.body.innerText.includes('Also used by helperbot')`, false, 'the Telegram test')
}

/** Three bots side by side, each in its own colour: their talk cards, as the talk page shows them. */
async function threeBots(env: SceneEnv): Promise<Uint8Array> {
  const cards: string[] = []
  for (const bot of ['alphabot', 'betabot', 'gammabot']) {
    const page = await env.page({ url: `${env.url}/talk?bot=${bot}`, width: 1280, height: 900, scale: 1, storage: talk(bot, 'talk'), clock: 'paused', motion: 'reduce' })
    // Talk opens with the buddy small: make it big.
    await until(page, `${talkReady(bot)} && !!document.querySelector('.talk-head-face')`, true, bot)
    await page.locator('.talk-head-face').click()
    await until(page, `!!document.querySelector('.is-expanded .talk-card-stage')`, true, `${bot}'s card`)
    await settlePaused(page)
    cards.push(Buffer.from(await page.locator('.talk-card-stage').first().screenshot({ type: 'png' })).toString('base64'))
  }
  // Side by side, on the page's own background.
  const sheet = await env.page({ url: 'about:blank', width: 1800, height: 900, scale: 1, clock: 'fixed' })
  await sheet.setContent('<body style="margin:0;background:#0b0b0c;display:inline-flex;align-items:flex-start;gap:24px;padding:24px"></body>')
  await sheet.evaluate(async pngs => {
    for (const p of pngs) {
      const img = new Image()
      img.src = `data:image/png;base64,${p}`
      await img.decode()
      img.style.width = `${img.naturalWidth}px`
      document.body.append(img)
    }
  }, cards)
  return await sheet.locator('body').screenshot({ type: 'png' })
}

/** helperbot's Settings drawn with its display name in the list, the header and the Name field (stage 'renamed'). */
const renamedReady = `${drawn} && !!document.querySelector('[data-testid="bot-name-field"]')
  && document.querySelector('[data-testid="bot-display-name"]')?.value === 'Garden helper'
  && [...document.querySelectorAll('h1')].some(h => h.textContent.startsWith('Garden helper'))`

/** The phone's Menu open: the bot list as a sheet, settled. */
async function openMenu(page: Page): Promise<void> {
  await page.locator('.menu-btn').click()
  await until(page, `document.querySelector('.menu-btn').getAttribute('aria-expanded') === 'true'
    && [...document.querySelectorAll('[data-slot="sidebar"][data-mobile="true"] [data-testid="sidebar-name"]')].some(n => n.textContent === 'Garden helper')
    && document.getAnimations().every(a => a.playState !== 'running')`, false, 'the menu open')
}

/** An agent on the computer's defaults, except its model. */
const inheritance = { bot: 'alphabot', defaults: { model: 'opus[1m]', effort: 'medium', permissionMode: 'auto', remoteControl: true, startAtLogin: true }, fields: [
  { field: 'model', own: 'sonnet', computer: 'opus[1m]', effective: 'sonnet' },
  { field: 'effort', own: null, computer: 'medium', effective: 'medium' },
  { field: 'permissionMode', own: null, computer: 'auto', effective: 'auto' },
  { field: 'remoteControl', own: null, computer: 'on', effective: 'on' },
  { field: 'delivery', own: null, computer: 'Auto', effective: 'Auto' },
] }

export const scenes: Scene[] = [
  {
    name: 'settings-inherited-desktop', file: 'settings-inherited-desktop.webp', about: "An agent's Settings on desktop: model, effort, permission checks and Remote Control follow the computer's defaults; the model is its own, with a way back", stage: 'settings',
    shoot: env => takeShot(env, {
      path: '/bot/alphabot/settings', size: [1508, 900], scale: 1, clock: 'paused', motion: 'reduce',
      answer: { ...harnessAnswer, '**/api/bot/*/inheritance': inheritance },
      ready: `${drawn} && !!document.querySelector('[data-testid="inherited-settings"]') && document.body.innerText.includes('Change for this agent only')`, clip: '[data-testid="inherited-settings"]',
    }),
  },
  {
    name: 'settings-inherited-phone', file: 'settings-inherited-phone.webp', about: "An agent's Settings on a phone: settings that follow the computer's defaults, and the one it sets itself", stage: 'settings',
    shoot: env => takeShot(env, {
      path: '/bot/alphabot/settings', size: [390, 1400], scale: 2, clock: 'paused', motion: 'reduce',
      answer: { ...harnessAnswer, '**/api/bot/*/inheritance': inheritance },
      ready: `${drawn} && !!document.querySelector('[data-testid="inherited-settings"]') && document.body.innerText.includes('Change for this agent only')`, clip: '[data-testid="inherited-settings"]',
    }),
  },
  {
    name: 'bot-renamed-desktop', file: 'bot-renamed-desktop.webp', about: "A renamed agent (desktop): helperbot shown as \"Garden helper\" in the agent list, its page's title (the ID quietly after it) and the Name field on its Settings", stage: 'renamed',
    shoot: env => takeShot(env, { path: '/bot/helperbot/settings', size: [1280, 800], scale: 1, clock: 'paused', motion: 'reduce', ready: renamedReady }),
  },
  {
    name: 'bot-renamed-phone', file: 'bot-renamed-phone.webp', about: 'A renamed agent (phone): "Garden helper" in the header, helperbot@demo-host quietly beside it, and the Name field on its Settings', stage: 'renamed',
    shoot: env => takeShot(env, { path: '/bot/helperbot/settings', size: [390, 844], scale: 2, clock: 'paused', motion: 'reduce', ready: renamedReady }),
  },
  {
    name: 'bot-renamed-menu-phone', file: 'bot-renamed-menu-phone.webp', about: 'A renamed agent (phone): the Menu\'s agent list calls helperbot "Garden helper"', stage: 'renamed',
    shoot: env => takeShot(env, { path: '/bot/helperbot/settings', size: [390, 844], scale: 2, motion: 'reduce', ready: `${renamedReady} && !!document.querySelector('.menu-btn')`, act: openMenu }),
  },
  { name: 'avatar-bots', file: 'avatar-bots.webp', about: 'Three agents, each in a colour worked out from its name', stage: 'settings', maxChanged: AVATAR_NOISE, shoot: threeBots },
  {
    name: 'avatar-bot-page', file: 'avatar-bot-page.webp', about: "The Picture section on an agent's Settings: Avatar, Emoji or Letters, with the avatars to pick from", stage: 'settings',
    shoot: env => takeShot(env, {
      path: '/bot/alphabot/settings', size: [1508, 900], scale: 1, clock: 'paused', motion: 'reduce',
      answer: harnessAnswer,
      ready: `${drawn} && !!document.querySelector('[data-testid="picture-image-add"]')`, clip: '[data-testid="picture-picker"]',
    }),
  },
  {
    name: 'settings-picture-phone', file: 'settings-picture-phone.webp', about: "An agent's Settings on a phone: the Picture section, then This agent", stage: 'settings',
    shoot: env => takeShot(env, {
      path: '/bot/alphabot/settings', size: [390, 1960], scale: 1, clock: 'paused', motion: 'reduce',
      answer: harnessAnswer,
      ready: pictureOnPhone,
    }),
  },
  {
    name: 'settings-danger-zone', file: 'settings-danger-zone.webp', about: "The Danger zone, last on an agent's Settings: Remove asks first, and its folder stays on disk", stage: 'settings',
    shoot: env => takeShot(env, {
      path: '/bot/alphabot/settings', size: [390, 1500], scale: 1, motion: 'reduce',
      ready: `${drawn} && !!document.querySelector('[data-testid="bot-danger-zone"]')`,
      act: async page => { await page.getByRole('button', { name: /^Remove alphabot/ }).click(); await page.getByTestId('ask').waitFor() },
      clip: '[data-testid="bot-danger-zone"]',
    }),
  },
  {
    name: 'avatar-chat', file: 'avatar-chat.webp', about: 'Chat with a stopped agent, its avatar small', stage: 'settings', maxChanged: COMPOSER_NOISE,
    shoot: env => takeShot(env, { path: '/talk?bot=gammabot', size: [390, 844], scale: 1, storage: talk('gammabot', 'chat'), clock: 'paused', motion: 'reduce', ready: `${talkReady('gammabot')} && /isn't running/.test(document.body.innerText) && document.body.innerText.includes('gammabot is offline')` }),
  },
  {
    name: 'avatar-phone', file: 'avatar-phone.webp', about: "Talk on a phone, with an agent whose web channel isn't connected", stage: 'settings', maxChanged: COMPOSER_NOISE,
    shoot: env => takeShot(env, {
      path: '/talk?bot=betabot', size: [390, 844], scale: 1, storage: talk('betabot', 'talk'), clock: 'paused', motion: 'reduce',
      ready: `${talkReady('betabot')} && /web channel/.test(document.body.innerText)`,
    }),
  },
  {
    name: 'telegram-form', file: 'telegram-form.webp', about: "An agent's Telegram: token tested, shared with another agent, who may message it", stage: 'settings',
    shoot: env => takeShot(env, { path: '/bot/alphabot/settings', size: [1508, 1400], scale: 1, motion: 'reduce', ready: telegramReady(`/111111111/.test(document.body.innerText)`), act: tested, clip: TELEGRAM }),
  },
  {
    name: 'telegram-form-new', file: 'telegram-form-new.webp', about: "An agent's Telegram, not set up yet", stage: 'settings',
    shoot: env => takeShot(env, { path: '/bot/betabot/settings', size: [1508, 1400], scale: 1, motion: 'reduce', ready: telegramReady('true'), clip: TELEGRAM }),
  },
  {
    name: 'telegram-form-phone', file: 'telegram-form-phone.webp', about: "An agent's Telegram on a phone", stage: 'settings',
    shoot: env => takeShot(env, { path: '/bot/alphabot/settings', size: [390, 3200], scale: 1, motion: 'reduce', ready: telegramReady(`/111111111/.test(document.body.innerText)`), act: tested, clip: TELEGRAM }),
  },
  {
    name: 'bot-started-from-phone', file: 'bot-started-from-phone.webp', about: "An agent's Settings on a phone: it started on an older version than this computer runs, so it says so", stage: 'started-from',
    shoot: env => takeShot(env, {
      path: '/bot/betabot/settings', size: [390, 1400], scale: 1, motion: 'reduce',
      ready: `${drawn} && /restart to use 2026\\.12\\.22/.test(document.body.innerText)`, clip: '[data-testid="bot-admin"]',
    }),
  },
]
