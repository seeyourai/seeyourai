// The canvas: what the bot sets, beside its conversation on a wide screen and filling a phone's screen
// (stages.ts canvas-a2ui, canvas-view). Phone pictures first: that is where it is used.
// A2UI content with a tap that reaches the conversation, and a page of the dashboard in a frame.

import { COMPOSER_NOISE, MIC_STANDIN, shot, tapCall, until, type Scene } from '../scene-kit.ts'

const BOT = 'helperbot'
const drawn = `!!document.querySelector('.app') && !/Loading|Inspecting|Looking…/.test(document.body.innerText)`
const base = { motion: 'reduce', clock: 'paused', maxChanged: COMPOSER_NOISE } as const
/** The sheet is dragged and moves with timers (vaul's, and the strip's), and vaul reads the time to tell a drag from a tap: these pages keep a clock that runs. */
const live = { ...base, clock: 'running' } as const
/** The text of the A2UI surface. */
const deep = `(document.querySelector('.canvas-a2ui')?.innerText ?? '')`
/** The A2UI surface has drawn: both numbers and the three things to tap. */
const a2uiDrawn = `${drawn} && !!document.querySelector('.canvas-pane') && ['Still to do', 'Done today', 'Pick the plumber', 'Confirm the dentist', 'Collect the parcel'].every(t => ${deep}.includes(t))`
const inFrame = `(() => { const d = document.querySelector('.canvas-pane iframe')?.contentDocument; return !!d && d.body.innerText.includes('Pick the plumber') && !!d.querySelector('.shell.embed') && [...d.querySelectorAll('.topbar, .tabbar')].every(e => getComputedStyle(e).display === 'none') && !d.querySelector('[data-slot="sidebar"]') })()`
const workDrawn = `${drawn} && ['In progress', 'Order new soil sensor batteries', 'Summarise the energy tariffs', 'Waiting on you: Pick the plumber'].every(t => ${deep}.includes(t))`
const throughputDrawn = `${drawn} && ['Finished', 'Queued', 'Thu', 'At this pace the queue takes'].every(t => ${deep}.includes(t))`

/** A phone: the canvas is a bottom sheet over the conversation, at one of its three resting places. */
const SHEET = '[data-slot="drawer-content"].canvas-pane'
const sheetTop = `(document.querySelector('${SHEET}')?.getBoundingClientRect().top ?? -1)`
// The sheet's top edge is on the screen: a sheet as tall as its content once grew off the top, its Close with it.
const phoneSheet = `!!document.querySelector('${SHEET}[data-snap="half"]') && ${sheetTop} > 100 && !!document.querySelector('.chat-scroll')`
/** The sheet is full: it reaches up to just under the top bar. */
const sheetFull = `!!document.querySelector('${SHEET}[data-snap="full"]') && ${sheetTop} > 20 && ${sheetTop} < 100`
/** The sheet is at peek: a strip of about 60 px, whole above the message box (which is the thing at its own centre, so nothing covers it), the chat above it in use. */
const composerAt = `(() => { const r = document.querySelector('.chat-composer')?.getBoundingClientRect(); return r ? document.elementFromPoint(r.left + r.width / 2, r.top + r.height / 2) : null })()`
const stripAboveComposer = `(() => { const s = document.querySelector('${SHEET}[data-snap="peek"]'); const c = document.querySelector('.chat-composer')?.getBoundingClientRect(); if (!s || !c) return false; const t = s.getBoundingClientRect().top; return t + 60 <= c.top + 1 && t + 60 > c.top - 80 })() && !!(${composerAt})?.closest('.chat-composer') && !!document.querySelector('.chat-scroll') && !document.querySelector('.canvas-dim')`
/** A phone with the sheet at peek: the conversation in full, the strip above its message box, no top bar of "Show canvas". */
const phoneChat = `!!document.querySelector('${SHEET}[data-snap="peek"]') && !document.querySelector('.canvas-chip') && ${stripAboveComposer}`
/** The header says the canvas is old. */
const stale = `(document.querySelector('.canvas-fresh')?.innerText ?? '').includes('may be out of date')`
const PHONE: [number, number] = [390, 844]
/** The tap: the same Button. */
const tapDentist = async (page: import('playwright-core').Page) => { await page.locator('.canvas-a2ui').getByText('Confirm the dentist').click() }
/** Collapse the sheet to its strip: the chevron. */
const collapse = async (page: import('playwright-core').Page) => { await page.getByRole('button', { name: 'Collapse the canvas to a strip' }).click() }
/** Drag the sheet by its title bar (a mouse drag in steps, as a finger moves) from where it is to `toY`; the sheet's top edge follows and settles on the nearest resting place. */
const dragTo = (toY: number, fromX = 120) => async (page: import('playwright-core').Page) => {
  const top = await page.evaluate(`${sheetTop}`) as number
  const y = top + 40
  await page.mouse.move(fromX, y)
  await page.mouse.down()
  const steps = 12
  for (let i = 1; i <= steps; i++) { await page.mouse.move(fromX, y + ((toY - y) * i) / steps); await page.waitForTimeout(16) }
  await page.mouse.up()
  await page.waitForTimeout(900)
}
/** A stand-in for the page's sockets, kept where a scene can reach them: a new canvas from the bot is a frame on the chat socket, and this lets a scene send one. */
const SOCKETS = `(() => { const W = window.WebSocket; window.__sockets = []; const F = function (...a) { const s = new W(...a); window.__sockets.push(s); return s }; F.prototype = W.prototype; Object.assign(F, { CONNECTING: 0, OPEN: 1, CLOSING: 2, CLOSED: 3 }); window.WebSocket = F })()`
/** Deliver the demo stage's existing canvas as a new item, an update, or a main-view request. */
async function canvasFrame(page: import('playwright-core').Page, change: 'new' | 'update' | 'board', offset = 1) {
  await page.evaluate(async ({ bot, change, offset }) => {
    const { canvas } = await fetch(`/api/bot/${bot}/canvas`).then(r => r.json()) as { canvas: { rev: number; epoch: number; ts: string; title?: string } }
    const rev = canvas.rev + offset
    const next = change === 'board'
      ? { ...canvas, navigation: { rev: offset, view: 'board' } }
      : { ...canvas, rev, epoch: canvas.epoch + Number(change === 'new'), ts: new Date(Date.parse(canvas.ts) + offset * 60_000).toISOString(), title: 'Tomorrow morning' }
    const sockets = (window as unknown as { __sockets: WebSocket[] }).__sockets.filter(s => s.readyState === WebSocket.OPEN && new URL(s.url).pathname.startsWith(`/ws/chat/${bot}/`))
    if (!sockets.length) throw new Error('The example chat socket is not connected')
    for (const socket of sockets) socket.dispatchEvent(new MessageEvent('message', {
      data: JSON.stringify({ type: 'canvas', canvas: next, openView: change === 'board' ? 'board' : undefined }),
    }))
  }, { bot: BOT, change, offset })
}

/** A Live call on the Talk page, expanded so the canvas takes the tile (the buddy moves with the live microphone, as in talk-mute.ts). */
const CALL_NOISE = 25_000
const TILE = `localStorage.setItem('sya:talk-call-layout', 'tile')`
const callUp = async (page: import('playwright-core').Page) => {
  await tapCall(page)
  await until(page, `!!document.querySelector('.call-in-chat.is-tile') && !!document.querySelector('.call-stage .canvas-pane, .call-stage .canvas-chip')`, true, 'the call with the canvas in the tile')
}
const at = (sel: string) => `(() => { const r = document.querySelector('${sel}')?.getBoundingClientRect(); if (!r) return null; return document.elementFromPoint(r.left + r.width / 2, r.top + r.height / 2) })()`
/** The End call button is the thing at its own centre: nothing covers it. */
const endClear = `(${at('[data-testid="call-hangup"]')})?.closest('[data-testid="call-hangup"]') !== null && (${at('[data-testid="call-hangup"]')}) !== null`
/** The canvas panel is in the tile and is what is at its centre; End call is not covered. */
const panelOnTop = `!!document.querySelector('.call-stage .canvas-pane') && !!(${at('.call-stage .canvas-pane')})?.closest('.canvas-pane') && ${endClear}`
/** Close is the thing at its own centre: the pill does not cover it. */
const closeClear = `(${at('[aria-label="Close the canvas"]')})?.closest('[aria-label="Close the canvas"]') !== null`
/** The last row's words, at their own right end, are those words: the small avatar does not cover them. */
const parcelClear = `(() => { const root = document.querySelector('.call-stage .canvas-a2ui'); if (!root) return false; const walker = document.createTreeWalker(root, NodeFilter.SHOW_TEXT); let n = walker.nextNode(); let node = null; while (n) { if ((n.textContent || '').includes('Collect the parcel')) { node = n; break } n = walker.nextNode() } if (!node) return false; const range = document.createRange(); range.selectNodeContents(node); const r = range.getBoundingClientRect(); const hit = document.elementFromPoint(Math.max(r.left + 2, r.right - 4), r.top + r.height / 2); return !!hit && !!node.parentElement && (hit === node.parentElement || node.parentElement.contains(hit) || hit.contains(node)) })()`
/** Hidden: the chip is on the tile, is what is at its centre, and End call is clear of it. */
const chipOnTop = `!!document.querySelector('.call-stage .canvas-chip') && !document.querySelector('.call-stage .canvas-pane') && !!(${at('.call-stage .canvas-chip')})?.closest('.canvas-chip') && ${endClear}`
const callShot = (name: string, about: string, size: [number, number], hide: boolean, ok: string) => shot(name, about, 'canvas-call-phone', {
  ...base, path: `/talk?bot=${BOT}`, size, init: `${MIC_STANDIN};${TILE}`, ready: `!!document.querySelector('.talk-call-btn')`,
  act: async page => { await callUp(page); if (hide) await page.getByRole('button', { name: 'Put the canvas away' }).click() },
  then: ok, maxChanged: CALL_NOISE, shootAt: 40_000, final: ok,
})

/** Three questions, two Buttons each. */
const questionsDrawn = `${drawn} && !!document.querySelector('.canvas-pane') && ['Water the herb garden tonight?', 'Order more coffee filters?', 'Move the plumber to Friday?'].every(t => ${deep}.includes(t))`
const press = (label: string) => async (page: import('playwright-core').Page) => { await page.locator('.canvas-a2ui').getByRole('button', { name: label }).click() }
/** The Buttons by their words: how many are sent (chosen), off, and free. */
const buttons = `[...document.querySelectorAll('.canvas-a2ui button')]`
const counts = (sent: number, off: number, free: number) =>
  `${buttons}.filter(b => b.dataset.sent !== undefined).length === ${sent} && ${buttons}.filter(b => b.disabled).length === ${off} && ${buttons}.filter(b => b.dataset.sent === undefined && !b.disabled).length === ${free}`
const questionShot = (name: string, about: string, stage: 'canvas-questions-one-phone' | 'canvas-questions-two-phone' | 'canvas-questions-one-desktop' | 'canvas-questions-two-desktop', size: [number, number], taps: string[], line: string, sent: number, off: number, free: number) =>
  shot(name, about, stage, {
    ...base, path: `/bot/${BOT}`, size, ready: `${questionsDrawn}${size[0] < 500 ? ` && ${phoneSheet}` : ''}`,
    act: async page => { for (const t of taps) await press(t)(page) },
    then: `(document.querySelector('.canvas-status')?.innerText ?? '').includes(${JSON.stringify(line)}) && ${counts(sent, off, free)}`,
    // Page time stops before the minute is up, or the picture would show "No answer yet".
    shootAt: 25_000,
  })

/** The decision card has drawn: its question and both Buttons. */
const decisionDrawn = `${drawn} && ['Should new releases ship a smaller download?', 'Yes, ship it smaller', 'Not now'].every(t => ${deep}.includes(t))`
const decisionShot = (name: string, about: string, size: [number, number], theme?: 'light' | 'dim') => shot(name, about, 'canvas-decision', {
  ...base, path: `/bot/${BOT}`, size, ...(theme ? { storage: { 'sya:theme': theme } } : {}), ready: `${decisionDrawn}${size[0] < 500 ? ` && ${phoneSheet}` : ''}`,
})

export const scenes: Scene[] = [
  ...([PHONE, [1280, 800]] as [number, number][]).map(size => {
    const phone = size[0] === PHONE[0]
    const visible = `${a2uiDrawn} && ${closeClear}${phone ? ` && ${phoneSheet}` : ''}`
    return shot(`canvas-opens-full-chat-${phone ? 'phone' : 'desktop'}`, 'A new canvas item opens while the person is in full-screen chat', 'canvas-full-chat', {
      ...base, path: `/talk?bot=${BOT}`, size, init: SOCKETS, storage: { 'sya:talk-full': '1' },
      ready: `!!document.querySelector('.talk-full') && ${visible}`,
      act: async page => {
        await page.getByRole('button', { name: 'Close the canvas' }).click()
        await canvasFrame(page, 'update')
        await until(page, '!document.querySelector(".canvas-pane")', true, 'the updated item stays closed')
        await canvasFrame(page, 'new', 2)
      },
      then: `${visible} && document.querySelector('.canvas-pane').innerText.includes('Tomorrow morning')`,
    })
  }),
  shot('canvas-opens-board-desktop', 'The agent opens its Board from full-screen chat and Back returns to the conversation', 'canvas-full-chat', {
    ...base, path: `/talk?bot=${BOT}`, size: [1280, 800], init: SOCKETS, storage: { 'sya:talk-full': '1' },
    ready: `!!document.querySelector('.talk-full') && ${a2uiDrawn}`,
    act: async page => {
      await canvasFrame(page, 'board')
      await page.getByRole('button', { name: `${BOT} opened Board Back` }).click()
      await until(page, `!!document.querySelector('.talk-full') && ${a2uiDrawn}`, true, 'back in full-screen chat')
      await page.clock.runFor(5100) // the page lets an agent move the view once in 5 seconds
      await canvasFrame(page, 'board', 2)
    },
    then: `location.pathname === '/bot/${BOT}/board' && document.body.innerText.includes('${BOT} opened Board') && document.body.innerText.includes('Pick the plumber')`,
  }),
  decisionShot('canvas-decision-phone', 'A decision card (phone): the question as a heading, the download before and after side by side, what Yes does, a link to the change, and one main button beside a quieter one', PHONE),
  decisionShot('canvas-decision-desktop', 'The same decision card beside the conversation (desktop)', [1280, 800]),
  decisionShot('canvas-decision-light-phone', 'The decision card in the light theme (phone)', PHONE, 'light'),
  decisionShot('canvas-decision-light-desktop', 'The decision card in the light theme, beside the conversation (desktop)', [1280, 800], 'light'),
  decisionShot('canvas-decision-dim-desktop', 'The decision card in the Dim theme, beside the conversation (desktop)', [1280, 800], 'dim'),
  questionShot('canvas-questions-one-phone', 'One of three questions answered (phone): its pair of buttons is settled (the answer chosen with a spinner, the other off) and the two other questions can still be answered', 'canvas-questions-one-phone', PHONE, ['Yes, water it'], `Sent: "Yes, water it" · waiting for ${BOT}`, 1, 1, 4),
  questionShot('canvas-questions-two-phone', 'Two of three questions answered, one after the other without waiting (phone): the line counts the answers sent, and the third question is still free', 'canvas-questions-two-phone', PHONE, ['Yes, water it', 'Later'], `2 answers sent · waiting for ${BOT}`, 2, 2, 2),
  questionShot('canvas-questions-one-desktop', 'One of three questions answered, beside the conversation (desktop)', 'canvas-questions-one-desktop', [1280, 800], ['Yes, water it'], `Sent: "Yes, water it" · waiting for ${BOT}`, 1, 1, 4),
  questionShot('canvas-questions-two-desktop', 'Two of three questions answered, beside the conversation (desktop)', 'canvas-questions-two-desktop', [1280, 800], ['Yes, water it', 'Later'], `2 answers sent · waiting for ${BOT}`, 2, 2, 2),
  callShot('canvas-call-phone', "On a Live call, expanded, the canvas takes the avatar's tile: the agent is a small circle in the corner, and hang up, mute and expand stay in the pill (phone)", PHONE, false, `${panelOnTop} && ${closeClear} && ${parcelClear}`),
  callShot('canvas-call-hidden-phone', 'Hide on that call: the avatar fills the tile again, and Show canvas sits on it, clear of the pill (phone)', PHONE, true, chipOnTop),
  callShot('canvas-call-desktop', 'The same expanded call on a wide screen: the canvas in the tile beside the chat', [1280, 800], false, panelOnTop),
  shot('canvas-a2ui-phone', "On a phone the canvas is a bottom sheet over the dimmed conversation, open at half: a grab bar, Refresh, a chevron that collapses it, and Close; two numbers and three things to tap", 'canvas-a2ui', {
    ...base, path: `/bot/${BOT}`, size: PHONE, ready: `${a2uiDrawn} && ${phoneSheet}`,
  }),
  shot('canvas-sheet-full-phone', 'Dragged up by its title bar, the sheet settles at full: nearly the whole screen under the top bar (phone)', 'canvas-a2ui', {
    ...live, path: `/bot/${BOT}`, size: PHONE, ready: `${a2uiDrawn} && ${phoneSheet}`,
    act: async page => {
      // Real drags, each judged by where the sheet's top edge is before and after: half -> strip -> full.
      const top = async () => await page.evaluate(`${sheetTop}`) as number
      const half = await top()
      await dragTo(830)(page)
      const strip = await top()
      if (!(strip > half + 100)) throw new Error(`a drag down did not move the sheet: top ${half} -> ${strip}`)
      await until(page, phoneChat, false, 'the strip after a drag down')
      await dragTo(10)(page)
      const full = await top()
      if (!(full < strip - 400)) throw new Error(`a drag up did not move the sheet: top ${strip} -> ${full}`)
    },
    then: sheetFull, final: sheetFull,
  }),
  shot('canvas-sheet-peek-phone', 'Collapsed, the sheet is a slim strip just above the message box, with the grab bar, "Canvas" and the title; the chat is in full above it (phone)', 'canvas-a2ui', {
    ...live, path: `/bot/${BOT}`, size: PHONE, ready: `${a2uiDrawn} && ${phoneSheet}`,
    act: collapse, then: phoneChat, final: phoneChat,
  }),
  shot('canvas-sheet-new-phone', 'The agent puts up another canvas while the sheet is a strip: it stays a strip, marked New, and does not open over the chat (phone)', 'canvas-a2ui', {
    ...live, path: `/bot/${BOT}`, size: PHONE, init: SOCKETS, ready: `${a2uiDrawn} && ${phoneSheet}`,
    act: async page => { await collapse(page); await until(page, phoneChat, false, 'the strip'); await canvasFrame(page, 'new') },
    then: `${phoneChat} && !!document.querySelector('.canvas-new') && (document.querySelector('${SHEET}')?.innerText ?? '').includes('Tomorrow morning')`,
    final: `${phoneChat} && !!document.querySelector('.canvas-new')`,
  }),
  shot('canvas-pending-phone', "Right after a tap on a phone: the tapped button is pressed with a spinner, and a line at the foot of the sheet says what was sent and that the agent is being waited for", 'canvas-tap-phone', {
    ...base, path: `/bot/${BOT}`, size: PHONE, ready: `${a2uiDrawn} && ${phoneSheet}`,
    act: tapDentist,
    then: `${phoneSheet} && (document.querySelector('.canvas-status')?.innerText ?? '').includes('Sent: "Confirm the dentist" · waiting for ${BOT}') && [...document.querySelectorAll('.canvas-a2ui button')].filter(b => b.dataset.sent !== undefined).length === 1`,
    // Page time stops before the minute is up, or the picture would show "No answer yet".
    shootAt: 25_000,
  }),
  shot('canvas-tap-phone', 'After a tap on a phone: the conversation shows what was tapped as a slim line', 'canvas-tap-phone', {
    ...base, path: `/bot/${BOT}`, size: PHONE, ready: `${a2uiDrawn} && ${phoneSheet}`,
    act: async page => {
      await tapDentist(page)
      await page.locator('.chat-tap', { hasText: 'Tapped: Confirm the dentist' }).waitFor({ state: 'attached' })
      await collapse(page)
    },
    then: `${phoneChat} && document.querySelector('.chat-tap')?.innerText.includes('Tapped: Confirm the dentist') && !document.querySelector('.chat-scroll').innerText.includes('[canvas tap')`,
  }),
  shot('canvas-view-phone', "On a phone a page of the dashboard fills the sheet the same way: the agent's Board, in a frame without the dashboard's own chrome", 'canvas-view', {
    ...base, path: `/bot/${BOT}`, size: PHONE, ready: `${drawn} && !!document.querySelector('.canvas-pane iframe') && ${inFrame} && ${phoneSheet}`,
  }),
  shot('canvas-work-phone', 'An agent answers "what is everyone working on?": a card per agent with the one in hand, the next three, and what waits on you (phone)', 'canvas-work', {
    ...base, path: `/bot/${BOT}`, size: PHONE, ready: `${workDrawn} && ${phoneSheet}`,
  }),
  shot('canvas-throughput-phone', 'An agent answers "how fast are we going?": cards finished a day for a week, and how long the queue takes at that pace (phone)', 'canvas-throughput', {
    ...base, path: `/bot/${BOT}`, size: PHONE, ready: `${throughputDrawn} && ${phoneSheet}`,
  }),
  shot('canvas-stale-phone', 'A canvas from two hours ago says so, calmly, and offers Refresh (phone)', 'canvas-stale-phone', {
    ...base, path: `/bot/${BOT}`, size: PHONE, ready: `!!document.querySelector('[data-testid="bot-menu-button"]')`,
    // A canvas two hours old does not open by itself: the agent's menu brings it up.
    act: async page => {
      await page.getByRole('button', { name: 'Agent menu' }).first().click()
      await page.locator('[data-testid="menu-canvas"]').click()
    },
    then: `${a2uiDrawn} && ${phoneSheet} && ${stale}`, final: `${a2uiDrawn} && ${stale}`,
  }),
  shot('canvas-stale-desktop', 'The same beside the conversation: "From 2 h ago · may be out of date", and Refresh (desktop)', 'canvas-stale-desktop', {
    ...base, path: `/bot/${BOT}`, size: [1280, 800], ready: `!!document.querySelector('[data-testid="bot-menu-button"]')`,
    // A canvas two hours old does not open by itself: the agent's menu brings it up.
    act: async page => {
      await page.getByRole('button', { name: 'Agent menu' }).first().click()
      await page.locator('[data-testid="menu-canvas"]').click()
    },
    then: `${a2uiDrawn} && ${stale}`, final: `${a2uiDrawn} && ${stale}`,
  }),
  shot('canvas-a2ui-desktop', "An agent's Chat with its canvas beside it: two numbers and three things to tap (desktop)", 'canvas-a2ui', {
    ...base, path: `/bot/${BOT}`, size: [1280, 800], ready: a2uiDrawn,
  }),
  shot('canvas-a2ui-wide-desktop', "On a very wide window the conversation and the canvas fill the whole page, the canvas taking the larger share (desktop, 2560 px)", 'canvas-a2ui', {
    ...base, path: `/bot/${BOT}`, size: [2560, 1400], ready: a2uiDrawn,
  }),
  shot('chat-wide-desktop', 'The same window with the canvas closed: the thread keeps a comfortable reading width and message bubbles stay readable (desktop, 2560 px)', 'canvas-a2ui', {
    ...base, path: `/bot/${BOT}`, size: [2560, 1400], ready: a2uiDrawn,
    act: async page => { await page.getByRole('button', { name: 'Close the canvas' }).click() },
    then: `!document.querySelector('.canvas-pane') && !!document.querySelector('.chat-scroll')`, final: `!document.querySelector('.canvas-pane')`,
  }),
  ...([PHONE, [1280, 800]] as [number, number][]).map(size => {
    const phone = size[0] === PHONE[0]
    // After Close nothing sits over the chat; the way back is the agent's menu ("…"), whose Canvas item brings it up again.
    const offered = `!document.querySelector('.canvas-pane') && !document.querySelector('.canvas-reopen') && !!document.querySelector('[data-testid="menu-canvas"]')`
    return shot(`canvas-reopen-${phone ? 'phone' : 'desktop'}`, `After Close, the canvas stays away until the agent shows something new; the way back is the Canvas item in the agent's menu (${phone ? 'phone' : 'desktop'})`, 'canvas-a2ui', {
      ...base, path: `/bot/${BOT}`, size, ready: `${a2uiDrawn}${phone ? ` && ${phoneSheet}` : ''}`,
      act: async page => {
        await page.getByRole('button', { name: 'Close the canvas' }).click()
        await page.getByRole('button', { name: 'Agent menu' }).first().click()
      },
      then: offered, final: offered,
    })
  }),
  shot('resizable-panels-desktop', 'The desktop has a drag handle on each side of the conversation: the agent list on the left (here dragged a little wider) and the canvas on the right (dragged a little wider too); each width is remembered on this device (desktop)', 'canvas-resize-desktop', {
    ...live, path: `/bot/${BOT}`, size: [1280, 800], ready: a2uiDrawn,
    act: async page => {
      const width = async (sel: string) => await page.evaluate(`document.querySelector('${sel}').getBoundingClientRect().width`) as number
      const drag = async (name: string, dx: number) => {
        const h = await page.getByRole('separator', { name }).boundingBox()
        if (!h || h.height < 120) throw new Error(`no handle named ${name} (box ${h ? Math.round(h.height) + 'px tall' : 'missing'})`)
        const x = h.x + Math.max(h.width / 2, 1), y = h.y + Math.min(h.height / 2, 400)
        await page.mouse.move(x, y); await page.mouse.down()
        for (let i = 1; i <= 8; i++) { await page.mouse.move(x + (dx * i) / 8, y); await page.waitForTimeout(16) }
        await page.mouse.up(); await page.waitForTimeout(300)
      }
      const list0 = await width('[data-slot="sidebar-container"]'), pane0 = await width('.canvas-pane')
      await drag('Resize the agent list', 60)
      await drag('Resize the canvas', -60)
      const list1 = await width('[data-slot="sidebar-container"]'), pane1 = await width('.canvas-pane')
      if (!(list1 > list0 + 40)) throw new Error(`the list did not widen: ${list0} -> ${list1}`)
      if (!(pane1 > pane0 + 15)) throw new Error(`the canvas did not widen: ${pane0} -> ${pane1}`)
    },
  }),
  shot('canvas-work-desktop', 'What everyone is working on, beside the conversation (desktop)', 'canvas-work', {
    ...base, path: `/bot/${BOT}`, size: [1280, 800], ready: workDrawn,
  }),
  shot('canvas-throughput-desktop', 'Throughput, beside the conversation (desktop)', 'canvas-throughput', {
    ...base, path: `/bot/${BOT}`, size: [1280, 800], ready: throughputDrawn,
  }),
  shot('canvas-view-desktop', "The canvas showing a page of the dashboard (the agent's Board), in a frame without the dashboard's own chrome (desktop)", 'canvas-view', {
    ...base, path: `/bot/${BOT}`, size: [1280, 800], ready: `${drawn} && !!document.querySelector('.canvas-pane iframe') && ${inFrame}`,
  }),
  shot('canvas-tap-desktop', 'After a tap on "Confirm the dentist": the agent was told, and the conversation shows it as a slim line', 'canvas-tap-desktop', {
    ...base, path: `/bot/${BOT}`, size: [1280, 800], ready: a2uiDrawn,
    act: tapDentist,
    then: `!!document.querySelector('.chat-tap') && document.querySelector('.chat-tap').innerText.includes('Tapped: Confirm the dentist') && !document.querySelector('.chat-scroll').innerText.includes('[canvas tap')`,
  }),
]

/** A call live while the agent's own page has its canvas sheet up (phone): the float stays whole and tappable above it. */
const floatClearOfSheet = (snap: 'peek' | 'half') => `(() => {
  const f = document.querySelector('[data-testid="call-float"]')
  const sheet = document.querySelector('${SHEET}[data-snap="${snap}"]')
  if (!f || !sheet) return false
  const r = f.getBoundingClientRect()
  const hit = (sel) => { const b = f.querySelector(sel)?.getBoundingClientRect(); if (!b || b.width <= 0) return false; const e = document.elementFromPoint(b.left + b.width / 2, b.top + b.height / 2); return !!e && !!e.closest(sel) }
  return r.top >= 0 && r.bottom <= innerHeight && r.bottom <= sheet.getBoundingClientRect().top + 1
    && hit('[data-testid="call-float-open"]') && hit('[data-testid="call-float-hangup"]') && hit('.call-float-mute button')
})()`
const floatWithSheet = (name: string, about: string, snap: 'peek' | 'half') => shot(name, about, 'canvas-call-phone', {
  ...live, maxChanged: CALL_NOISE, path: `/talk?bot=${BOT}`, size: PHONE, init: MIC_STANDIN, ready: `!!document.querySelector('.talk-call-btn')`,
  act: async page => {
    await tapCall(page)
    await until(page, `(document.querySelector('[data-testid="call-in-chat"]')?.textContent ?? '').includes('Listening') || (document.querySelector('[data-testid="call-topbar"]')?.textContent ?? '').includes('Listening')`, true, 'the call listening')
    await page.evaluate(b => { history.pushState({}, '', `/bot/${b}`); dispatchEvent(new PopStateEvent('popstate')) }, BOT)
    await until(page, `!!document.querySelector('${SHEET}') && !!document.querySelector('[data-testid="call-float"]')`, true, 'the sheet and the float')
    if (snap === 'peek') { await collapse(page); await until(page, `!!document.querySelector('${SHEET}[data-snap="peek"]')`, true, 'the strip') }
    await page.waitForTimeout(900)
  },
  then: floatClearOfSheet(snap), final: floatClearOfSheet(snap),
})
const floatSheetScenes: Scene[] = [
  floatWithSheet('call-float-canvas-strip-phone', 'A call live while the agent\'s canvas is a strip (phone): the float rides under the header, whole and clear of the strip: Back to call, Mute and End call', 'peek'),
  floatWithSheet('call-float-canvas-half-phone', 'The same with the canvas sheet half open (phone): the float stays on top, under the header, clear of the sheet', 'half'),
]
scenes.push(...floatSheetScenes)
