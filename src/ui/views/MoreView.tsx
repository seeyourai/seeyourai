// More (`/more`): the pages that are not one of the four places the navigation offers, each with
// one plain line on what it is for. The list is nav.ts MORE_ITEMS. Below it, when this dashboard
// offers an Android build (android-app.ts), a plain download link with its version; in the app,
// its update or "up to date" line instead (app-notice.ts), and its message notifications (notify-row.ts). Then which bots notify you (BotNotifyRow).
// Built from components/ui: a Card of Items.

import { Fragment } from 'react'
import { Card } from '@/components/ui/card'
import { Item, ItemContent, ItemDescription, ItemGroup, ItemMedia, ItemSeparator, ItemTitle } from '@/components/ui/item'
import { Link } from '../components/bot-parts.tsx'
import { MORE_ITEMS, pageOf } from '../nav.ts'
import { MoreAppNotice } from '../components/AppNotice.tsx'
import { BotNotifyRow } from '../components/BotNotifyRow.tsx'
import { MoreNotifyRow } from '../components/NotifyRow.tsx'
import { PushRow } from '../components/PushRow.tsx'
import { ReplySoundRow } from '../components/ReplySoundRow.tsx'
import { SectionStack } from '../components/Section.tsx'
import { ThemeRow } from '../components/ThemeRow.tsx'

export function MoreView() {
  return (
    <SectionStack className="max-w-[640px]" data-testid="more">
      <div className="ph mb-0!"><h1>More</h1></div>
      <Card className="gap-0 py-0">
        <ItemGroup role={undefined} className="gap-0">
          {MORE_ITEMS.map(({ page, icon, blurb }, i) => {
            const p = pageOf(page)
            return (
              <Fragment key={page}>
                {i > 0 && <ItemSeparator className="my-0" />}
                <Item asChild className="rounded-none px-4 py-2.5" data-more-row={page}>
                  <Link to={p.path}>
                    <ItemMedia className="w-6 translate-y-0! self-center! text-lg" aria-hidden>{icon}</ItemMedia>
                    <ItemContent className="min-w-0 gap-0.5">
                      <ItemTitle className="text-sm font-normal">{p.label}</ItemTitle>
                      <ItemDescription className="line-clamp-none text-[12.5px]">{blurb}</ItemDescription>
                    </ItemContent>
                    <span className="text-lg text-faint" aria-hidden>›</span>
                  </Link>
                </Item>
              </Fragment>
            )
          })}
        </ItemGroup>
      </Card>
      <ThemeRow />
      <ReplySoundRow />
      <PushRow />
      <MoreNotifyRow />
      <BotNotifyRow />
      <MoreAppNotice />
    </SectionStack>
  )
}
