// Under a terminal: the command that opens the same tmux session at a terminal on the computer
// the bot runs on. The server builds it (never guessed here); the page only shows it and copies it.

import { useEffect, useState } from 'react'
import { copyText } from '../copy-text.ts'
import { Button } from '@/components/ui/button'

export function AttachHint({ host, command }: { host: string; command: string }) {
  const [state, setState] = useState<'' | 'copied' | 'failed'>('')
  useEffect(() => {
    if (!state) return
    const t = setTimeout(() => setState(''), 1500)
    return () => clearTimeout(t)
  }, [state])
  return (
    <div className="attach-hint mt-2.5" data-testid="attach-hint">
      <div className="tiny muted">To use this session from a terminal on <b>{host}</b>:</div>
      <div className="row gap-2 mt-1 items-start">
        <code className="mono-sm attach-cmd flex-1 min-w-0 break-all select-all">{command}</code>
        <Button type="button" variant="outline" className="flex-none" aria-label="Copy the attach command"
          onClick={() => copyText(command).then(() => setState('copied'), () => setState('failed'))}>
          {state === 'copied' ? 'Copied' : state === 'failed' ? 'Copy failed' : 'Copy'}
        </Button>
      </div>
      <div className="tiny faint mt-1">
        To leave without stopping the agent, press Ctrl-b, then d. Do not press Ctrl-C: it interrupts the agent.
      </div>
    </div>
  )
}
