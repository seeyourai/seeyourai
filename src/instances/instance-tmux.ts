// The tmux session of an instance: is it there, start it, type into it, read it, interrupt it, kill it.

import * as realTmux from '../lib/system/tmux.ts'
import { InstanceTmux } from './instance-types.ts'
import { lookAt } from '../screen/look.ts'

const collapse = (t: string): string => t.replace(/\s+/g, ' ').trim()

export const realInstanceTmux: InstanceTmux = {
  has: s => realTmux.hasSession(s),
  start: (s, o) => realTmux.newSession(s, o),
  kill: s => realTmux.killSession(s),
  type: async (s, text) => {
    if (!(await realTmux.pasteBlock(s, text)) || !(await realTmux.sendEnter(s))) return false
    // Claude Code can swallow the Enter while it still handles the paste: the text then sits in the box and nothing ever runs it. Look again, and press Enter
    // again only while the box holds OUR text. Anything else there (a prompt suggestion, someone's draft) is never submitted.
    const ours = collapse(text).slice(0, 40)
    for (let k = 0; k < 2; k++) {
      await new Promise(r => setTimeout(r, 600))
      const pane = await realTmux.capturePane(s, { escapes: true })
      if (pane === null || lookAt(pane).typable({ claudeCode: true }) !== 'draft') break
      const box = collapse(lookAt(pane).box.text)
      // The box must START with our text: a shorter one (a prefix of ours) could be someone's own words.
      if (!ours || !box.startsWith(ours)) break
      await realTmux.sendEnter(s)
    }
    return true
  },
  draft: async (s, tool) => {
    const pane = await realTmux.capturePane(s, { escapes: true })
    return pane !== null && lookAt(pane).typable({ claudeCode: (tool ?? 'claude') === 'claude' }) === 'draft' ? collapse(lookAt(pane).box.text) : null
  },
  // The positive test, as injectText uses it: Claude Code's empty input box is on screen (captured WITH escapes). An unknown menu is not free.
  free: async (s, tool) => lookAt(await realTmux.capturePane(s, { escapes: true })).typable({ claudeCode: (tool ?? 'claude') === 'claude' }) === 'free',
  capture: s => realTmux.capturePane(s),
  pane: s => realTmux.capturePane(s, { scrollbackLines: 300 }),
  escape: s => realTmux.sendEscape(s),
}
