// A text file's preview in the chat, and the canvas's Markdown part (stages/chat-textfile.ts). Phone first.

import { COMPOSER_NOISE, shot, type Scene, tabOpen } from '../scene-kit.ts'

const BOT = 'helperbot'
const base = { motion: 'reduce', clock: 'fixed', maxChanged: COMPOSER_NOISE, path: `/bot/${BOT}`, storage: { 'sya:picture-nudge-off:helperbot': '1' } } as const
const PHONE: [number, number] = [390, 844]
const previews = `${tabOpen('Chat')} && document.querySelectorAll('.chat-textprev').length === 2 && !!document.querySelector('.chat-textprev h1') && !!document.querySelector('.chat-textprev .chat-code')`
const SHEET = '[data-slot="drawer-content"].canvas-pane'
const doc = `(document.querySelector('.canvas-a2ui')?.innerText ?? '')`
const canvasDrawn = `!!document.querySelector('.app') && !!document.querySelector('.canvas-a2ui table') && ${doc}.includes('Garden jobs')`

export const scenes: Scene[] = [
  shot('chat-textfile-phone', 'A Markdown file and a Python file the agent sent, each previewed in the chat with its first lines, "Show more" and the download below (phone)', 'chat-textfile', { ...base, size: [390, 1080], ready: previews }),
  shot('canvas-markdown-phone', "A Markdown part on the canvas: a heading, numbered list with a link, table, quote and code block (phone)", 'canvas-markdown', {
    ...base, size: PHONE, ready: `${canvasDrawn} && !!document.querySelector('${SHEET}')`,
  }),
]
