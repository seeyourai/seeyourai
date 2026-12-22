// Home, a bot's tabs, Notifications and Activity, each on a desktop and on a phone (stages/home.ts): the
// bot list down the left on a desktop, the header with its Menu on a phone (and the Menu open, once:
// the same bot list, as a sheet).

import type { Page } from 'playwright-core'
import { COMPOSER_NOISE, MIC_STANDIN, pair, shot, tapCall, until, type Scene, tabOpen } from '../scene-kit.ts'

const drawn = `!!document.querySelector('.app') && !/Loading|Inspecting|Looking…/.test(document.body.innerText)`
/** A bot page has drawn, on that tab. */
const onTab = (label: string) => `${drawn} && ${tabOpen(label)} && !!document.querySelector('[data-testid="bot-title"] [data-testid="bot-picture-status"]')`
const still = { motion: 'reduce' } as const

export const scenes: Scene[] = [
  // Every bot as a chat, by computer; "Needs you" above (homebot is deaf, demo-linux is offline).
  // This device saw helperbot's chat before its last reply: one unread. researchbot (here) and codebot (on demo-mac) are on a task: their dots ring, their rows say Working, and each computer's header counts one.
  ...pair('home', 'Home: every agent as a chat, by computer, and what needs you', 'bots', {
    ...still, path: '/',
    storage: { 'sya:chat-seen': JSON.stringify({ helperbot: '2026-01-01T00:00:00.000Z' }) },
    ready: `${drawn} && !!document.querySelector('[data-testid="needs-you"]') && document.body.innerText.includes("homebot can't hear Telegram")
      && document.body.innerText.includes('demo-linux is offline') && document.body.innerText.includes('codebot') && !!document.querySelector('.unread')
      && document.querySelectorAll('[data-testid="working"]').length === 2 && document.querySelectorAll('[data-testid="host-working"]').length === 2`,
  }),
  // iPhone standalone (Add to Home Screen): simulated 59px top safe-area inset + display-mode: standalone.
  // The topbar stays visible below the inset, and the page content starts below the topbar.
  shot('home-standalone-phone', 'Home on an iPhone in standalone mode: top bar clears the top safe-area inset', 'bots', {
    ...still, path: '/', size: [390, 844],
    storage: { 'sya:chat-seen': JSON.stringify({ helperbot: '2026-01-01T00:00:00.000Z' }) },
    ready: `${drawn} && !!document.querySelector('[data-testid="needs-you"]') && !!document.querySelector('.topbar')`,
    act: async (page: Page) => {
      const cdp = await page.context().newCDPSession(page)
      await cdp.send('Emulation.setSafeAreaInsetsOverride', { insets: { top: 59, left: 0, bottom: 34, right: 0 } })
      const measure = () => page.evaluate(() => {
        const bar = document.querySelector('.topbar')?.getBoundingClientRect()
        const menu = document.querySelector('.topbar .menu-btn')?.getBoundingClientRect()
        const mark = document.querySelector('.topbar .wordmark')?.getBoundingClientRect()
        const h1 = document.querySelector('.app h1')?.getBoundingClientRect()
        return {
          bar: bar && { top: bar.top, left: bar.left, right: bar.right, bottom: bar.bottom, height: bar.height },
          menu: menu && { top: menu.top, bottom: menu.bottom },
          mark: mark && { top: mark.top, bottom: mark.bottom },
          h1: h1 && { top: h1.top },
        }
      })
      await until(page, `parseFloat(getComputedStyle(document.querySelector('.topbar')).paddingTop) >= 59`, false, 'top safe-area inset applied')
      const atTop = await measure()
      if (!atTop.bar || atTop.bar.top < 0 || atTop.bar.left < 0 || atTop.bar.right > 390 || atTop.bar.bottom > 844) {
        throw new Error(`topbar outside viewport: ${JSON.stringify(atTop.bar)}`)
      }
      if (!atTop.menu || atTop.menu.top < 59 || !atTop.mark || atTop.mark.top < 59) {
        throw new Error(`topbar controls sit inside 59px safe-area inset: ${JSON.stringify(atTop)}`)
      }
      if (!atTop.h1 || atTop.h1.top < atTop.bar.bottom) {
        throw new Error(`page heading overlaps topbar: ${JSON.stringify(atTop)}`)
      }
      await page.evaluate(() => window.scrollTo(0, 200))
      const scrolled = await measure()
      if (!scrolled.bar || Math.abs(scrolled.bar.top) > 1 || !scrolled.menu || scrolled.menu.top < 59) {
        throw new Error(`topbar did not stay pinned below inset while scrolled: ${JSON.stringify(scrolled)}`)
      }
      await page.evaluate(() => window.scrollTo(0, 0))
    },
  }),
  // iPhone standalone with the software keyboard open: visualViewport shrinks to 520px and pans
  // offsetTop = 324px. The shell stays pinned to both so the top bar remains below the status bar
  // and the composer sits directly on the keyboard without scrolling the document.
  shot('chat-keyboard-phone', 'Agent chat on an iPhone with the keyboard open: top bar stays visible below the status bar and composer sits at the bottom', 'bots', {
    ...still, path: '/bot/helperbot', size: [390, 844], clock: 'paused', maxChanged: COMPOSER_NOISE,
    ready: `${onTab('Chat')} && document.body.innerText.includes('pick up the parcel') && !!document.querySelector('textarea.chat-input')`,
    act: async (page: Page) => {
      const cdp = await page.context().newCDPSession(page)
      await cdp.send('Emulation.setSafeAreaInsetsOverride', { insets: { top: 59, left: 0, bottom: 34, right: 0 } })
      await until(page, `parseFloat(getComputedStyle(document.querySelector('.topbar')).paddingTop) >= 59`, false, 'top safe-area inset applied')
      await page.locator('textarea.chat-input').focus()
      // 1. Verify iOS panned visualViewport (offsetTop = 324, height = 520 on an 844px layout viewport).
      await page.evaluate(() => {
        const listeners: Record<string, Set<EventListenerOrEventListenerObject>> = { resize: new Set(), scroll: new Set() }
        const state = { width: 390, height: 520, offsetTop: 324, offsetLeft: 0, pageTop: 324, pageLeft: 0, scale: 1 }
        const vv = {
          get width() { return state.width },
          get height() { return state.height },
          get offsetTop() { return state.offsetTop },
          get offsetLeft() { return state.offsetLeft },
          get pageTop() { return state.pageTop },
          get pageLeft() { return state.pageLeft },
          get scale() { return state.scale },
          addEventListener(type: string, fn: EventListenerOrEventListenerObject) { listeners[type]?.add(fn) },
          removeEventListener(type: string, fn: EventListenerOrEventListenerObject) { listeners[type]?.delete(fn) },
          dispatchEvent(ev: Event) {
            for (const fn of listeners[ev.type] ?? []) {
              if (typeof fn === 'function') fn.call(vv, ev)
              else fn.handleEvent(ev)
            }
            return true
          },
        }
        ;(window as unknown as { __setVvState?: (h: number, top: number) => void }).__setVvState = (h: number, top: number) => {
          state.height = h
          state.offsetTop = top
          state.pageTop = top
          vv.dispatchEvent(new Event('resize'))
          vv.dispatchEvent(new Event('scroll'))
          window.dispatchEvent(new Event('resize'))
        }
        Object.defineProperty(window, 'visualViewport', { configurable: true, get: () => vv })
        window.dispatchEvent(new Event('resize'))
      })
      // Re-mount effect by triggering resize on the new visualViewport.
      await page.evaluate(() => (window as unknown as { __setVvState: (h: number, top: number) => void }).__setVvState(520, 324))
      await until(page, `getComputedStyle(document.documentElement).getPropertyValue('--vv-top').trim() === '324px' && getComputedStyle(document.documentElement).getPropertyValue('--vvh').trim() === '520px'`, false, 'panned visualViewport applied')
      const panned = await page.evaluate(() => {
        const shell = document.querySelector('.shell.chat-shell')?.getBoundingClientRect()
        const bar = document.querySelector('.topbar')?.getBoundingClientRect()
        const menu = document.querySelector('.topbar .menu-btn')?.getBoundingClientRect()
        const composer = document.querySelector('.chat-composer')?.getBoundingClientRect()
        return { scrollY: window.scrollY, shell, bar, menu, composer }
      })
      if (panned.scrollY !== 0) throw new Error(`document scrolled: scrollY=${panned.scrollY}`)
      if (!panned.shell || Math.round(panned.shell.top) !== 324 || Math.round(panned.shell.height) !== 520) {
        throw new Error(`chat-shell not pinned to visualViewport: ${JSON.stringify(panned.shell)}`)
      }
      if (!panned.bar || Math.round(panned.bar.top) !== 324 || !panned.menu || panned.menu.top < 324 + 59) {
        throw new Error(`topbar not visible below safe-area inset when panned: ${JSON.stringify(panned)}`)
      }
      if (!panned.composer || panned.composer.bottom > 844 || 844 - panned.composer.bottom > 40) {
        throw new Error(`composer not at bottom of visualViewport: ${JSON.stringify(panned.composer)}`)
      }
      // 2. Frame the visible 390x520 area for the screenshot so the picture shows the exact screen above the keyboard.
      await page.setViewportSize({ width: 390, height: 520 })
      await page.evaluate(() => (window as unknown as { __setVvState: (h: number, top: number) => void }).__setVvState(520, 0))
      await until(page, `getComputedStyle(document.documentElement).getPropertyValue('--vv-top').trim() === '0px' && getComputedStyle(document.documentElement).getPropertyValue('--vvh').trim() === '520px'`, false, 'visible keyboard viewport framed')
    },
  }),
  // The phone's Menu open on Home (the picture of Home as it is shut is home-phone): the bot list as a
  // sheet (Home, the bots, homebot that needs you first, researchbot working next), then the places (Boards and
  // Computers among them), the folded Settings section, then Back, Forward and Reload. The scene also tries what a finger and a keyboard do,
  // in a real browser: Escape, a tap outside and a pick each close it, and Escape puts focus back on the button.
  shot('menu-open-phone', "The phone's Menu open on Home: the agent list as a sheet (needs you first, then working), then the places with Lucide icons, the folded Settings row, then Back, Forward and Reload", 'bots', {
    ...still, path: '/', size: [390, 844],
    ready: `${drawn} && !!document.querySelector('[data-testid="needs-you"]') && !!document.querySelector('.menu-btn')`,
    act: async page => {
      const sheet = `document.querySelector('[data-slot="sidebar"][data-mobile="true"]')`
      const open = async () => {
        await page.locator('.menu-btn').click()
        await until(page, `document.querySelector('.menu-btn').getAttribute('aria-expanded') === 'true' && !!${sheet}?.querySelector('.menu-panel')
          && !!document.activeElement?.closest('[data-slot="sidebar"]')
          && document.getAnimations().every(a => a.playState !== 'running')`, false, 'the menu open')
      }
      const shut = (what: string) => until(page, `document.querySelector('.menu-btn').getAttribute('aria-expanded') === 'false' && !${sheet}`, false, what)
      await open()
      await page.keyboard.press('Escape')
      await shut('Escape to close it')
      await until(page, `document.activeElement === document.querySelector('.menu-btn')`, false, 'focus back on the button')
      await open()
      await page.touchscreen.tap(380, 800)
      await shut('a tap outside to close it')
      await open()
      await page.locator('.menu-panel a', { hasText: 'Activity' }).click()
      await until(page, `location.pathname === '/activity' && !${sheet}`, false, 'a pick to go there and close it')
      // Back and Forward step through where the window has been, and close the menu.
      await open()
      await page.locator('.menu-panel button', { hasText: 'Back' }).click()
      await until(page, `location.pathname === '/' && !!document.querySelector('[data-testid="needs-you"]') && !${sheet}`, false, 'Back to Home')
      await open()
      await page.locator('.menu-panel button', { hasText: 'Forward' }).click()
      await until(page, `location.pathname === '/activity' && !${sheet}`, false, 'Forward to Activity')
      await open()
      await page.locator('.menu-panel button', { hasText: 'Back' }).click()
      await until(page, `location.pathname === '/' && !!document.querySelector('[data-testid="needs-you"]')`, false, 'back on Home')
      // Reload: the page is loaded again (a marker left on the old page is gone), and the menu is shut.
      await open()
      await page.evaluate(() => { (window as unknown as { __old?: number }).__old = 1 })
      await page.locator('.menu-panel button', { hasText: 'Reload' }).click()
      await until(page, `window.__old === undefined && !!document.querySelector('[data-testid="needs-you"]') && !${sheet}`, false, 'Reload to load the page again')
      await open()
      // Out of the way of the picture: the focus ring on the first row is the keyboard's, not what the menu looks like.
      await page.evaluate(() => (document.activeElement as HTMLElement | null)?.blur())
    },
    then: `document.querySelectorAll('.menu-panel a').length === 14
      && document.querySelector('[data-slot="sidebar"] a[aria-current="page"]')?.getAttribute('href') === '/'
      && document.querySelectorAll('[data-testid="sidebar-bot"]').length >= 3
      && [...document.querySelectorAll('.menu-panel button')].map(b => b.textContent).join() === 'Back,Forward,Reload'`,
  }),
  // A computer with no bot yet: the welcome (its last step makes the Steward), its steps from the machine checks, and the phone card (over plain http, with the line that voice needs HTTPS).
  ...pair('home-first-run', 'Home on a computer with no agent yet: the welcome', 'no-bots', {
    ...still, path: '/',
    ready: `${drawn} && !!document.querySelector('[data-testid="first-run"]') && !document.querySelector('[data-state="checking"]') && !!document.querySelector('.qr') && !!document.querySelector('[data-testid="phone-voice-note"]')`,
  }),
  // Signed in, and the Steward is the only agent: the last step says hello to it, with New agent second.
  ...pair('home-first-run-steward', 'Home on a new computer that has its Steward: the last step says hello to it', 'only-steward', {
    ...still, path: '/',
    ready: `${drawn} && !!document.querySelector('[data-testid="welcome-steward"]') && !document.querySelector('[data-state="checking"]') && !!document.querySelector('.qr')`,
  }),
  // Its chat the first time it is opened: the fixed first message is already there.
  ...pair('steward-first-chat', "The Steward's chat the first time it is opened: its first message and the box to answer in", 'only-steward', {
    ...still, path: '/talk?bot=steward', clock: 'paused', maxChanged: COMPOSER_NOISE,
    ready: `${drawn} && document.body.innerText.includes('What would you like help with first?') && !!document.querySelector('textarea')`,
  }),
  // The same new computer beside others that have agents: the welcome on top, their agents below.
  ...pair('home-first-run-others', 'Home on a new computer that already sees agents on other computers: the welcome, then those agents', 'no-bots-peers', {
    ...still, path: '/', storage: { 'sya:home-view': 'list' },
    ready: `${drawn} && !!document.querySelector('.home') && document.body.innerText.includes('codebot') && !document.querySelector('[data-state="checking"]')`,
  }),
  // The Dim theme (a softer dark, chosen in Appearance or with the top-of-list toggle) on Home and a bot's Chat.
  ...pair('dim-home', 'Home in the Dim theme: the same page as home, on the softer dark', 'bots', {
    ...still, path: '/', storage: { 'sya:theme': 'dim', 'sya:chat-seen': JSON.stringify({ helperbot: '2026-01-01T00:00:00.000Z' }) },
    ready: `${drawn} && !!document.querySelector('[data-testid="needs-you"]') && document.body.innerText.includes("homebot can't hear Telegram")
      && document.body.innerText.includes('demo-linux is offline') && document.body.innerText.includes('codebot') && !!document.querySelector('.unread')
      && document.querySelectorAll('[data-testid="working"]').length === 2 && document.querySelectorAll('[data-testid="host-working"]').length === 2`,
  }),
  // The light theme on Home, for the docs' light pictures.
  ...pair('light-home', 'Home in the light theme: the same page as home', 'bots', {
    ...still, path: '/', storage: { 'sya:theme': 'light', 'sya:chat-seen': JSON.stringify({ helperbot: '2026-01-01T00:00:00.000Z' }) },
    ready: `${drawn} && !!document.querySelector('[data-testid="needs-you"]') && document.body.innerText.includes("homebot can't hear Telegram")
      && document.body.innerText.includes('demo-linux is offline') && document.body.innerText.includes('codebot') && !!document.querySelector('.unread')
      && document.querySelectorAll('[data-testid="working"]').length === 2 && document.querySelectorAll('[data-testid="host-working"]').length === 2`,
  }),
  shot('dim-chat-phone', "An agent's Chat tab in the Dim theme (phone)", 'bots', {
    ...still, path: '/bot/helperbot', size: [390, 844], clock: 'paused', maxChanged: COMPOSER_NOISE, storage: { 'sya:theme': 'dim' },
    ready: `${onTab('Chat')} && document.body.innerText.includes('pick up the parcel') && !!document.querySelector('.chat-event')`,
  }),
  // A bot's page, on each of its tabs: the status above them, then the tab.
  ...pair('bot-tabs-chat', "An agent's Chat tab: the web and Telegram as chat, mail and schedules in the background", 'bots', {
    ...still, path: '/bot/helperbot', clock: 'paused', maxChanged: COMPOSER_NOISE,
    ready: `${onTab('Chat')} && document.body.innerText.includes('pick up the parcel') && !!document.querySelector('.chat-event')`,
  }),
  // An agent with a display name: its own @handle after the name, then the computer as `· host`.
  ...pair('bot-title-handle', "An agent with a display name: its @handle after the name, then the computer it runs on", 'bots', {
    ...still, path: '/bot/researchbot', clock: 'paused', maxChanged: COMPOSER_NOISE,
    ready: `${onTab('Chat')} && !!document.querySelector('.botname-host')`,
  }),
  // A bot that needs you: what is wrong stays above the tabs, with the button that helps.
  ...pair('bot-tabs-needs-you', 'An agent that needs you: what is wrong, above its tabs', 'bots', {
    ...still, path: '/bot/homebot', clock: 'paused', maxChanged: COMPOSER_NOISE,
    ready: `${onTab('Chat')} && !!document.querySelector('[data-testid="bot-help"] button')`,
  }),
  ...pair('bot-tabs-activity', "An agent's Activity on Messages, with Telegram and mail", 'bots', {
    ...still, path: '/bot/helperbot/activity?view=messages',
    ready: `${drawn} && !!document.querySelector('[data-testid="bot-subview-bar"]') && !!document.querySelector('.act-row[data-kind="telegram"]') && !!document.querySelector('.act-row[data-kind="mail"]')`,
    final: `document.querySelector('[role="tab"][aria-selected="true"]')?.textContent === 'Messages'`,
  }),
  ...pair('bot-tabs-schedules', "An agent's Schedules tab", 'bots', {
    ...still, path: '/bot/helperbot/schedules',
    // The tab row is the Back-to-chat bar. Week is the view with no query, so the schedule's name
    // is on a block. weekly-digest belongs to another agent and must stay off this page.
    ready: `!!document.querySelector('.app') && !!document.querySelector('[data-testid="bot-title"] [data-testid="bot-picture-status"]') && !!document.querySelector('[data-testid="back-to-chat"]') && document.body.innerText.includes('morning-brief') && !document.body.innerText.includes('weekly-digest')`,
  }),
  ...pair('bot-tabs-memory', "An agent's Memory & learning tab", 'bots', {
    ...still, path: '/bot/helperbot/memory',
    ready: `${onTab('memory')} && /memories/i.test(document.body.innerText) && !!document.querySelector('[data-testid="file-row"]')`,
  }),
  ...pair('bot-tabs-settings', "An agent's Settings tab", 'bots', {
    ...still, path: '/bot/helperbot/settings',
    ready: `${onTab('Settings')} && !!document.querySelector('[data-testid="bot-admin"] button') && /launch command/i.test(document.body.innerText)`,
  }),
  // The Permissions section of Settings on a phone: auto mode (the default) chosen, bypass one tap away.
  shot('bot-permissions-phone', "An agent's Permissions setting on a phone: Auto (the default) or Skip all permission checks (dangerous)", 'bots', {
    ...still, path: '/bot/helperbot/settings',
    size: [390, 6000], clip: '[data-testid="permission-mode"]', pad: [6, 12, 12],
    ready: `${onTab('Settings')} && /Auto \\(recommended\\) · current/.test(document.querySelector('[data-testid="permission-mode"]')?.innerText ?? '')`,
  }),
  // The Picture section of Settings, with the Emoji way tried: a fox on teal, the preview at every size (nothing saved).
  ...pair('bot-picture-picker', "An agent's Picture setting: Avatar, Emoji or Letters, the colours, and a preview at every size", 'bots', {
    ...still, path: '/bot/helperbot/settings',
    ready: `${onTab('Settings')} && !!document.querySelector('[data-testid="picture-picker"] [data-testid="way-emoji"]')`,
    act: async page => {
      await page.getByRole('radio', { name: 'Emoji' }).click()
      await page.getByRole('button', { name: 'Use 🦊' }).click()
      await page.getByRole('radio', { name: 'Teal' }).click()
    },
    then: `document.querySelector('[data-testid="picture-preview"] [data-kind="emoji"]')?.textContent?.includes('🦊') && document.querySelector('[data-testid="picture-picker"] [data-color][aria-checked="true"]')?.getAttribute('data-color') === 'teal'`,
    clip: '[data-testid="picture-picker"]', pad: [10, 10, 10],
  }),
  // A bot that has not chosen a picture: "Give gardenbot a face" above its tabs (gardenbot is stopped, on the fixes machine).
  ...pair('bot-picture-nudge', 'An agent with no picture chosen: the nudge to give it a face, above its tabs', 'fixes', {
    ...still, path: '/bot/gardenbot',
    ready: `${drawn} && !!document.querySelector('[data-testid="picture-nudge"]') && ${tabOpen()}`,
    final: `document.querySelector('[data-testid="picture-nudge"]')?.innerText.includes('Give gardenbot a face')`,
    clip: '[data-testid="picture-nudge"]', pad: [90, 10, 200],
  }),
  // Notifications, the first page of the Settings section: on it, the fold is open by itself, with Notifications marked.
  ...pair('nav-other', 'Notifications, and the Settings fold of the menu, open by itself on one of its pages', 'bots', {
    ...still, path: '/notifications',
    ready: `${drawn} && !!document.querySelector('[data-testid="notifications"]')
      && [...document.querySelectorAll('[data-slot="sidebar"] a[aria-current="page"], .menu-i.on')].every(e => e.textContent?.includes('Notifications'))`,
  }),
  // Every bot, one list: chat, mail between the bots, and homebot's failed Telegram marked as a
  // problem; the restarts that came up fine are folded and hidden behind "Show routine".
  ...pair('activity', 'Activity: every agent, one list, problems marked', 'bots', {
    ...still, path: '/activity?view=messages',
    ready: `${drawn} && !!document.querySelector('.act-row.is-problem') && document.body.innerText.includes('Parcel locker code')`,
  }),
  // Show routine on, the hour of helperbot's restart picked in the chart (2 hours ago: the 22nd
  // of 24 bars), and that restart opened: the watchdog lines it was folded from.
  ...pair('activity-open', "Activity: one hour picked, a restart opened to the watchdog's lines", 'bots', {
    ...still, path: '/activity?view=messages',
    ready: `${drawn} && !!document.querySelector('[data-testid="show-routine"]')`,
    act: async page => {
      await page.locator('[data-testid="show-routine"]').click()
      await page.locator('.act-bar').nth(21).dispatchEvent('click')
      await until(page, `!!document.querySelector('[data-testid="hour-filter"]')`, false, 'the hour picked')
      await page.locator('.act-row .act-text', { hasText: 'restarted · all channels connected' }).first().click()
    },
    then: `!!document.querySelector('[data-testid="act-lines"]') && !!document.querySelector('[data-testid="hour-filter"]')`,
  }),
  // What every agent learned, in one place: the Learning chip on. Invented events (a proposal, a rule learned on its
  // own, a decline, a held change with no text, a nightly dream); a row opens that agent's Memory & learning tab.
  ...pair('activity-learning', 'Activity with the Learning filter on: what each agent learned and how its memory changed, one row each', 'bots', {
    ...still, path: '/activity?view=messages',
    answer: { '**/api/activity**': { generatedAt: '2026-12-02T14:53:00Z', events: [
      { ts: '2026-12-02T14:40:00Z', bot: 'helperbot', kind: 'learning', change: 'proposed', text: 'Proposed a rule for review: Give prices with tax included.' },
      { ts: '2026-12-02T13:55:00Z', bot: 'researchbot', kind: 'learning', change: 'held', text: 'A change is held for your review' },
      { ts: '2026-12-02T12:30:00Z', bot: 'helperbot', kind: 'learning', change: 'learned', text: 'Learned on its own: Answer in one short paragraph.' },
      { ts: '2026-12-02T10:05:00Z', bot: 'researchbot', kind: 'learning', change: 'declined', text: 'Declined a note: supplier-lead-times' },
      { ts: '2026-12-02T07:00:00Z', bot: 'helperbot', kind: 'learning', change: 'dream', text: 'The nightly dream ran: Read 12 items, kept 2 for review.' },
      { ts: '2026-12-02T14:20:00Z', bot: 'helperbot', kind: 'chat', text: 'you → what is on the list today?', detail: 'thread voice' },
    ] } },
    ready: `${drawn} && document.querySelectorAll('.act-row').length === 6`,
    act: async page => { await page.locator('button', { hasText: /^learning/ }).click() },
    then: `document.querySelectorAll('.act-row').length === 5 && [...document.querySelectorAll('.act-row')].every(r => r.dataset.kind === 'learning')`,
  }),
  ...pair('activity-problems', 'Activity, problems only', 'bots', {
    ...still, path: '/activity?view=messages',
    ready: `${drawn} && !!document.querySelector('.act-row.is-problem')`,
    act: `document.querySelector('[data-testid="problems-only"]').click()`,
    then: `[...document.querySelectorAll('.act-row')].length > 0 && [...document.querySelectorAll('.act-row')].every(r => r.classList.contains('is-problem'))`,
  }),
  // What tapping a bot opens: Talk, the conversation with its buddy small, on helperbot, although
  // this device last talked to researchbot.
  ...pair('chat-first-link', 'What tapping an agent opens: Talk on that agent, the buddy small', 'bots', {
    ...still, path: '/talk?bot=helperbot', clock: 'paused', maxChanged: COMPOSER_NOISE,
    storage: { 'sya:talk-bot': 'researchbot' },
    ready: `document.body.innerText.includes('pick up the parcel') && document.querySelector('.talk-picker-name')?.textContent === 'helperbot'
      && !!document.querySelector('.is-thread') && !!document.querySelector('.talk-head')`,
  }),
  // Live talk started with the header's Call button: the chat, listening, the avatar a circle.
  ...pair('talk-live', 'Live talk: the chat, listening, the avatar a circle', 'bots', {
    ...still, path: '/talk?bot=helperbot', clock: 'paused', init: MIC_STANDIN,
    ready: `document.body.innerText.includes('pick up the parcel') && !!document.querySelector('.chat-composer .chat-mic:not([disabled])')`,
    // The call timer reads the page's clock (paused, so it stands still between steps): Live goes on at +15 s and the picture is taken at a fixed page time, so it shows the same time every run.
    // Started at the same page time every run, so the buddy is at the same point of its listening
    // motion when the picture is taken.
    act: async page => {
      await page.clock.pauseAt((page as Page & { pausedAt: number }).pausedAt + 15_000)
      await tapCall(page)
    },
    // Listening, on the chat: the microphone opens in real time, and the picture must not be taken before it has.
    then: `!!document.querySelector('.call-pill .psdk-mute') && ((document.querySelector('[data-testid="call-in-chat"]')?.textContent ?? '') + (document.querySelector('[data-testid="call-topbar"]')?.textContent ?? '')).includes('Listening')`,
    // The buddy is driven by the live microphone, in real time: two renders differ by up to ~20,000 px. Live talk ends by itself after 60 s of quiet (page time): shoot well before that.
    maxChanged: 25_000, shootAt: 40_000, final: `document.querySelector('[data-testid="call-in-chat"]')?.dataset.layout === 'circle' && ((document.querySelector('[data-testid="call-in-chat"]')?.textContent ?? '') + (document.querySelector('[data-testid="call-topbar"]')?.textContent ?? '')).includes('Listening')`,
  }),
  // The same page over plain http: no microphone, so its buttons are off, with one line on why.
  ...pair('talk-no-mic', 'Talk over plain http: no microphone, one line on why', 'bots', {
    ...still, path: '/talk?bot=helperbot', clock: 'paused', onHost: true, maxChanged: COMPOSER_NOISE,
    ready: `document.body.innerText.includes('pick up the parcel') && !!document.querySelector('.talk-micnote') && !!document.querySelector('.is-thread') && !!document.querySelector('.talk-head')`,
  }),
]
