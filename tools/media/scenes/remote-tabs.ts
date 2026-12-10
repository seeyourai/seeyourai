// A bot on another computer (stages/home.ts `remote-tabs`): codebot on demo-mac, its Board and its
// Schedules read through this computer. The same tabs as a local bot's, read-only: the line that
// says so on top, no add, drag, Accept or New schedule, and schedule rows that do not open a page.

import { shot, text, type Scene } from '../scene-kit.ts'

const drawn = `!!document.querySelector('.app') && !/Loading|Inspecting|Looking…|Reading/.test(document.body.innerText)`
const readOnly = `!!document.querySelector('[data-testid="read-only-note"]')`
/** Nothing that writes is drawn. */
const noControls = `!document.querySelector('[aria-label^="Add a task"], [aria-label="Note an idea"], [aria-label^="Accept"], [data-testid="new-schedule"], [draggable="true"]')`

export const scenes: Scene[] = [
  shot('remote-board-phone', "An agent on another computer, its Board read from there: the read-only line, its lanes and ideas, no add, drag or Accept (phone)", 'remote-tabs', {
    path: '/bot/codebot%40demo-mac/board', size: [390, 844], motion: 'reduce',
    ready: `${drawn} && ${readOnly} && ${text('Update the build image')}`,
    final: `${noControls} && ${text("Read-only here. Open demo-mac's dashboard to change it.")}`,
  }),
  shot('remote-schedules-phone', "An agent on another computer, its Schedules read from there: the read-only line, did they run, the day's firings, no New schedule (phone)", 'remote-tabs', {
    path: '/bot/codebot%40demo-mac/schedules?view=list', size: [390, 844], motion: 'reduce',
    ready: `${drawn} && ${readOnly} && document.querySelectorAll('.run-row').length === 3`,
    final: `${noControls} && !document.querySelector('a.run-row')`,
  }),
]
