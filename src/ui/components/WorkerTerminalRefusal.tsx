// Why a terminal on a worker did not open, and the one thing to do about it (ui/worker-terminal.ts has the words).

import { refusalAction } from '../worker-terminal.ts'
import { Button } from '@/components/ui/button'
import { Card } from '@/components/ui/card'

export function WorkerTerminalRefusal({ worker, text, reason, again, endOther }: { worker: string; text: string; reason?: string; again: () => void; endOther: () => void }) {
  const a = typeof location === 'undefined' ? refusalAction(worker, reason, '/') : refusalAction(worker, reason, location.pathname, location.search)
  return (
    <Card className="term-refused max-w-xl gap-3 px-4" data-testid="worker-terminal-refused">
      <p className="small wrap-anywhere"><strong>{text}</strong></p>
      {'href' in a
        ? <Button asChild className="min-h-11 self-start desk:min-h-9"><a href={a.href}>{a.label}</a></Button>
        : <Button className="min-h-11 self-start desk:min-h-9" onClick={a.act === 'end' ? endOther : again}>{a.label}</Button>}
    </Card>
  )
}
