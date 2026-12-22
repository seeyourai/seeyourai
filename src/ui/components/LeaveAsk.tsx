// The question before unsaved words are left behind (leave-guard.ts). Keep editing is the safe answer: it has the focus, and
// Escape or a press outside gives it.

import { answerLeave, useLeaveAsked } from '../leave-guard.ts'
import { Button } from '@/components/ui/button'
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from '@/components/ui/dialog'

export function LeaveAsk() {
  return (
    <Dialog open={useLeaveAsked()} onOpenChange={on => { if (!on) answerLeave(false) }}>
      <DialogContent data-testid="leave-ask" showCloseButton={false}>
        <DialogHeader>
          <DialogTitle>Leave without saving?</DialogTitle>
          <DialogDescription>What you typed is not saved. If you leave now, it is gone.</DialogDescription>
        </DialogHeader>
        <DialogFooter>
          <Button variant="outline" onClick={() => answerLeave(true)}>Leave without saving</Button>
          <Button autoFocus onClick={() => answerLeave(false)}>Keep editing</Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  )
}
