// iPhone standalone safe-area and software-keyboard verification across additional screens
// (Talk, mobile Menu sheet, and Bot Settings) at 390x844 with simulated 59px top / 34px bottom insets.

import type { Page } from 'playwright-core'
import { COMPOSER_NOISE, shot, until, type Scene } from '../scene-kit.ts'

const drawn = `!!document.querySelector('.app') && !/Loading|Inspecting|Looking…/.test(document.body.innerText)`
const still = { motion: 'reduce' } as const

async function setSafeArea(page: Page) {
  const cdp = await page.context().newCDPSession(page)
  await cdp.send('Emulation.setSafeAreaInsetsOverride', { insets: { top: 59, left: 0, bottom: 34, right: 0 } })
}

export const scenes: Scene[] = [
  shot('talk-keyboard-phone', 'Talk on an iPhone with standalone top inset and open keyboard: top bar clears inset and composer sits flush at the bottom', 'bots', {
    ...still, path: '/talk?bot=helperbot', size: [390, 844], clock: 'paused', maxChanged: COMPOSER_NOISE,
    ready: `${drawn} && document.body.innerText.includes('pick up the parcel') && !!document.querySelector('textarea.chat-input')`,
    act: async (page: Page) => {
      await setSafeArea(page)
      await until(page, `parseFloat(getComputedStyle(document.querySelector('.topbar')).paddingTop) >= 59`, false, 'top safe-area inset applied')
      await page.locator('textarea.chat-input').focus()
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
      await page.evaluate(() => (window as unknown as { __setVvState: (h: number, top: number) => void }).__setVvState(520, 324))
      await until(page, `getComputedStyle(document.documentElement).getPropertyValue('--vv-top').trim() === '324px' && getComputedStyle(document.documentElement).getPropertyValue('--vvh').trim() === '520px'`, false, 'panned visualViewport applied')
      const panned = await page.evaluate(() => {
        const shell = document.querySelector('.shell.talk-shell')?.getBoundingClientRect()
        const bar = document.querySelector('.topbar')?.getBoundingClientRect()
        const menu = document.querySelector('.topbar .menu-btn')?.getBoundingClientRect()
        const composer = document.querySelector('.chat-composer')?.getBoundingClientRect()
        return { scrollY: window.scrollY, shell, bar, menu, composer, hasKb: document.documentElement.classList.contains('vv-keyboard') }
      })
      if (!panned.hasKb) throw new Error('vv-keyboard class not set when keyboard is open')
      if (!panned.shell || Math.round(panned.shell.top) !== 324 || Math.round(panned.shell.height) !== 520) {
        throw new Error(`talk-shell not pinned to visualViewport: ${JSON.stringify(panned.shell)}`)
      }
      if (!panned.bar || Math.round(panned.bar.top) !== 324 || !panned.menu || panned.menu.top < 324 + 59) {
        throw new Error(`topbar not visible below safe-area inset when panned: ${JSON.stringify(panned)}`)
      }
      if (!panned.composer || panned.composer.bottom > 844 || 844 - panned.composer.bottom > 20) {
        throw new Error(`composer left a bottom gap above keyboard: ${JSON.stringify(panned.composer)}`)
      }
      await page.setViewportSize({ width: 390, height: 520 })
      await page.evaluate(() => (window as unknown as { __setVvState: (h: number, top: number) => void }).__setVvState(520, 0))
      await until(page, `getComputedStyle(document.documentElement).getPropertyValue('--vv-top').trim() === '0px' && getComputedStyle(document.documentElement).getPropertyValue('--vvh').trim() === '520px'`, false, 'visible keyboard viewport framed')
    },
  }),
  shot('menu-standalone-phone', 'Mobile menu sheet on an iPhone in standalone mode: header starts below the top safe-area inset', 'bots', {
    ...still, path: '/', size: [390, 844],
    ready: `${drawn} && !!document.querySelector('.menu-btn')`,
    act: async (page: Page) => {
      await setSafeArea(page)
      await until(page, `parseFloat(getComputedStyle(document.querySelector('.topbar')).paddingTop) >= 59`, false, 'top safe-area inset applied')
      await page.locator('.menu-btn').click()
      await until(page, `!!document.querySelector('[data-slot="sidebar"][data-mobile="true"]')`, false, 'mobile sidebar sheet opened')
      const sheet = await page.evaluate(() => {
        const mark = document.querySelector('[data-slot="sidebar"][data-mobile="true"] .sidebar-wordmark')?.getBoundingClientRect()
        return { mark: mark && { top: mark.top, bottom: mark.bottom } }
      })
      if (!sheet.mark || sheet.mark.top < 59) {
        throw new Error(`mobile sidebar header sits inside 59px safe-area inset: ${JSON.stringify(sheet)}`)
      }
    },
  }),
  shot('machines-standalone-phone', 'Computers on an iPhone in standalone mode: top bar and content start below the top safe-area inset', 'bots', {
    ...still, path: '/machines', size: [390, 844],
    ready: `${drawn} && document.body.innerText.includes('demo-host')`,
    act: async (page: Page) => {
      await setSafeArea(page)
      await until(page, `parseFloat(getComputedStyle(document.querySelector('.topbar')).paddingTop) >= 59`, false, 'top safe-area inset applied')
      const top = await page.evaluate(() => {
        const bar = document.querySelector('.topbar')?.getBoundingClientRect()
        const menu = document.querySelector('.topbar .menu-btn')?.getBoundingClientRect()
        const heading = document.querySelector('.app h1, .app h2')?.getBoundingClientRect()
        return { bar: bar && { top: bar.top, bottom: bar.bottom }, menu: menu && { top: menu.top }, heading: heading && { top: heading.top } }
      })
      if (!top.bar || !top.menu || top.menu.top < 59 || !top.heading || top.heading.top < top.bar.bottom) {
        throw new Error(`computers topbar or heading sits inside 59px safe-area inset: ${JSON.stringify(top)}`)
      }
    },
  }),
]
