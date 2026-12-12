// Notifications (`/notifications`): the message alerts on this device (notify-row.ts), the reply sound, web push (PushRow, installed app only),
// which bots notify you (BotNotifyRow), and the Android app's update notice (app-notice.ts). It was on
// the old More page (`/more`, which now opens here).

import { MoreAppNotice } from '../components/AppNotice.tsx'
import { BotNotifyRow } from '../components/BotNotifyRow.tsx'
import { MoreNotifyRow } from '../components/NotifyRow.tsx'
import { PushRow } from '../components/PushRow.tsx'
import { ReplySoundRow } from '../components/ReplySoundRow.tsx'
import { SectionStack } from '../components/Section.tsx'

export function NotificationsView() {
  return (
    <SectionStack className="max-w-[640px]" data-testid="notifications">
      <h1 className="m-0 text-[21px] font-semibold tracking-[-0.01em]">Notifications</h1>
      <ReplySoundRow />
      <PushRow />
      <MoreNotifyRow />
      <BotNotifyRow />
      <MoreAppNotice />
    </SectionStack>
  )
}
