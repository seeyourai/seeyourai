// The Terminal page (stages.ts `terminal-attach`): under the live pane, the command that opens the same
// session at a terminal on the computer the bot runs on, with Copy, how to leave it and what not to press.

import { shot, type Scene } from '../scene-kit.ts'

const ready = `!!document.querySelector('[data-testid="attach-hint"]') && document.body.innerText.includes('Water the tomatoes') && !!document.querySelector('[data-key="Enter"]:not([disabled])')`

/** The dashboard's real answer, but the tmux socket shown is an invented path: the run's own folder is never shown. */
const demoSocket = (j: any) => !j?.attach?.command ? j : ({ ...j, attach: { ...j.attach, command: String(j.attach?.command).replace(/-S \S+/, '-S /home/demo/tmux/default') } })
const answer = { '**/api/terminal/**': demoSocket }

export const scenes: Scene[] = [
  shot('terminal-attach-phone', 'The Terminal page on a phone: the pane, then "To use this session from a terminal on demo-host" with the tmux command, a Copy button, and how to leave without stopping the agent, and under the type-a-line box a row of key buttons (Enter, Esc, up, down, Space, Tab)', 'terminal-attach', {
    path: '/terminal?bot=helperbot', size: [390, 844], scale: 2, motion: 'reduce', clock: 'paused', maxChanged: 1000, ready, answer,
  }),
  shot('terminal-attach-desktop', 'The Terminal page on a wide screen: the session list, the pane, the key buttons under the input, and the line with the tmux command to open the same session on demo-host, with Copy', 'terminal-attach', {
    path: '/terminal?bot=helperbot', size: [1280, 800], motion: 'reduce', clock: 'paused', maxChanged: 1000, ready, answer,
  }),
]
