// "Waiting on you (N)" at the top of an agent's page: the cards on its board that wait on the owner
// (assigned to them, or blocked on their input), one compact line each, linking to the card. These are
// not urgent, so they live here and not as a "needs you" pill in the sidebar (that is for a live prompt).
// Folded to one line; open or closed is remembered on this device.

import { useBoardWaiting } from '../useBotList.ts'
import { Disclosure } from './Disclosure.tsx'
import { Link } from './bot-parts.tsx'
import { taskHref } from '../../lib/core/bot-tabs.ts'
import { deviceKV } from '../chat-seen.ts'
import type { BoardWaiting } from '../api.ts'
import type { OpenStore } from '../open-state.ts'

// Remembered on this device (localStorage), unlike a plain Disclosure's session storage.
const deviceStore: OpenStore = { getItem: k => deviceKV.get(k), setItem: (k, v) => deviceKV.set(k, v) }

/** The strip itself, from the cards already read (tests draw it with `open`). Nothing waiting: nothing drawn. */
export function WaitingStrip({ bot, items, open }: { bot: string; items: readonly BoardWaiting[]; open?: boolean }) {
  if (!items.length) return null
  return (
    <section data-testid="bot-waiting-on-you">
      <Disclosure id={`bot-waiting:${bot}`} title="Waiting on you" count={items.length} alert store={deviceStore} defaultOpen={open}>
        <ul className="list-none m-0 mb-2 p-0">
          {items.map(i => (
            <li key={i.id}>
              <Link className="flex items-baseline gap-2 py-1.5 min-h-11 text-inherit" to={taskHref(bot, i.id)}>
                <span className="flex-none tabular-nums text-xs text-faint">{i.id}</span>
                <span className="min-w-0 flex-1 truncate text-base text-fg">{i.title}</span>
                <span className="flex-none text-xs text-faint">{i.status}</span>
              </Link>
            </li>
          ))}
        </ul>
      </Disclosure>
    </section>
  )
}

/** This agent's cards waiting on the owner (this computer's agents only: another computer's page has its own). */
export function BotWaiting({ bot }: { bot: string }) {
  const w = useBoardWaiting()
  return <WaitingStrip bot={bot} items={(w.data?.waiting ?? []).filter(i => i.bot === bot)} />
}
