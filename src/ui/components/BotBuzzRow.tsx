// A bot's Settings page: is Buzz on for this agent? Read-only; the one setting for the computer
// is under Computers (BuzzPanel), and this links to it.

import { api } from '../api.ts'
import { usePoll } from '../hooks.ts'
import { Badge } from '@/components/ui/badge'
import { Card } from '@/components/ui/card'
import { buzzRowState } from '../buzz-state.ts'
import { Link } from './bot-parts.tsx'
import { pageOf } from '../../lib/core/nav.ts'

export function BotBuzzRow({ bot }: { bot: string }) {
  const poll = usePoll(api.buzz, 15_000, [bot])
  const me = poll.data?.agents.find(a => a.agent === bot)
  if (!me) return null
  const row = buzzRowState(me)
  return (
    <Card className="mb-4 flex-row flex-wrap items-center justify-between gap-3 p-4" data-testid="settings-buzz">
      <div className="min-w-0 flex-1">
        <div className="flex flex-wrap items-center gap-2 text-sm font-medium">
          Buzz <Badge variant={me.on ? 'ok' : 'outline'}>{me.on ? 'On' : 'Off'}</Badge>
          {row && row.text !== 'Connected' && <Badge variant={row.tone}>{row.text}</Badge>}
        </div>
        <div className="text-xs text-muted-foreground">
          {me.refusal ? `Not possible for this agent: ${me.refusal}.` : poll.data?.config.agents === 'all' ? 'On for all agents.' : 'Chosen for this computer in the Buzz setting.'}
        </div>
      </div>
      <Link to={pageOf('machines').path} className="text-sm text-brand underline-offset-4 hover:underline">Buzz setting</Link>
    </Card>
  )
}
