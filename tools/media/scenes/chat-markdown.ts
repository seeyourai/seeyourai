// A bot's reply drawn as Markdown (stages/chat-markdown.ts): heading, bold, lists, a table that
// scrolls inside the bubble, a quote, inline code and a code block; the person's own message stays plain.

import { COMPOSER_NOISE, shot, type Scene, tabOpen } from '../scene-kit.ts'

const base = { motion: 'reduce', clock: 'fixed', maxChanged: COMPOSER_NOISE, path: '/bot/helperbot' } as const
const drawn = `${tabOpen('Chat')} && !!document.querySelector('.md-chat table') && !!document.querySelector('.chat-code')`
const wideDrawn = `(${drawn}) && !!document.querySelector('.chat-event.src-mail') && document.querySelector('.chat-img img')?.naturalWidth > 0`
const light = `document.documentElement.classList.replace('dark', 'light'); document.documentElement.style.colorScheme = 'light'`

export const scenes: Scene[] = [
  shot('chat-markdown-dark-phone', 'An agent reply in Markdown: heading, bold, lists, table, quote and code (phone, dark)', 'chat-markdown', { ...base, size: [390, 1250], ready: drawn }),
  shot('chat-markdown-light-phone', 'The same reply in the light theme (phone)', 'chat-markdown', { ...base, size: [390, 1250], ready: drawn, act: light, then: `document.documentElement.classList.contains('light')` }),
  shot('chat-markdown-dark-desktop', 'An agent reply in Markdown (desktop, dark)', 'chat-markdown', { ...base, size: [1280, 800], ready: drawn }),
  shot('chat-wide-content-desktop', 'Wide text, table, code and image with a long mail subject on desktop', 'chat-wide-content', {
    ...base, size: [1280, 920], storage: { 'sya:picture-nudge-off:helperbot': '1' },
    ready: wideDrawn,
    act: async page => {
      // The sidebar makes the available width smaller on a wider desktop.
      await page.locator('[data-panel-id="page"]').waitFor({ state: 'visible' })
      await page.locator('[data-testid="bot-title"] [data-testid="bot-menu-button"]').waitFor({ state: 'visible' })
      const check = await page.evaluate(() => {
        const panel = document.querySelector('[data-panel-id="page"]')!
        const controls = document.querySelectorAll('[data-testid="bot-title"] :is(.reach-btn, [data-testid="bot-menu-button"])')
        return controls.length === 2 && [panel, ...controls].every(el => el.getBoundingClientRect().right <= innerWidth + 1)
      })
      if (!check) throw new Error('The desktop page panel or its menu extends past the viewport')
      await page.setViewportSize({ width: 960, height: 920 })
    },
    then: `(${wideDrawn}) && !!document.querySelector('.topbar .reach-btn')?.getBoundingClientRect().width`,
    final: `(() => {
      const fits = selector => {
        const el = document.querySelector(selector);
        if (!el) return false;
        const rect = el.getBoundingClientRect();
        return rect.width > 0 && rect.left >= 0 && rect.right <= innerWidth + 1;
      };
      const contained = ['.topbar .reach-btn', '.topbar [data-testid="bot-menu-button"]', '.chat-composer', '.chat-scroll'];
      const scrolls = ['.md-table', '.chat-code pre', '.chat-picture'].every(selector => {
        const el = document.querySelector(selector);
        return fits(selector) && el.scrollWidth > el.clientWidth && getComputedStyle(el).overflowX === 'auto';
      });
      const list = document.querySelector('.chat-scroll');
      const subject = document.querySelector('.chat-event-text');
      const bubbles = [...list.querySelectorAll('.chat-bubble')];
      const shown = bubbles.length === 4 && bubbles.every(el => {
        const rect = el.getBoundingClientRect(), view = list.getBoundingClientRect();
        return rect.left >= view.left && rect.right <= view.right && rect.top >= view.top && rect.bottom <= view.bottom;
      });
      const ok = shown && contained.every(fits) && scrolls && list.scrollWidth <= list.clientWidth + 1
        && subject.scrollWidth > subject.clientWidth && getComputedStyle(subject).textOverflow === 'ellipsis';
      if (!ok) throw new Error(JSON.stringify([...contained, '.md-table', '.chat-code pre', '.chat-picture', '.chat-event-text'].map(s => {
        const el = document.querySelector(s);
        return [s, fits(s), el?.clientWidth, el?.scrollWidth, el && getComputedStyle(el).overflowX];
      })));
      return ok;
    })()`,
  }),
]
