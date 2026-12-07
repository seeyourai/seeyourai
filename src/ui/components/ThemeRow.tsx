// The theme, in two places. ThemeRow (More): the choice, System, Light or Dark (theme.ts, useTheme.ts), for
// this browser. ThemeToggle (top of the bot list): one tap to the other theme.

import { Card } from '@/components/ui/card'
import { Item, ItemContent, ItemDescription, ItemMedia, ItemTitle } from '@/components/ui/item'
import { MoonIcon, SunIcon } from 'lucide-react'
import { THEME_CHOICES, type ThemeChoice } from '../theme.ts'
import { useTheme } from '../useTheme.ts'

const LABEL: Record<ThemeChoice, string> = { system: 'System', light: 'Light', dark: 'Dark' }

export function ThemeRow() {
  const { choice, setChoice } = useTheme()
  return (
    <Card className="gap-0 py-0" data-testid="theme-row" data-choice={choice}>
      <Item className="rounded-none px-4 py-2.5 flex-wrap">
        <ItemMedia className="w-6 translate-y-0! self-center! text-lg" aria-hidden>🌗</ItemMedia>
        <ItemContent className="min-w-0 gap-0.5">
          <ItemTitle className="text-sm font-normal" id="theme-label">Theme</ItemTitle>
          <ItemDescription className="line-clamp-none text-[12.5px]">
            System follows this device's light or dark setting. Dark until you choose. Only on this browser.
          </ItemDescription>
        </ItemContent>
        <div role="radiogroup" aria-labelledby="theme-label" className="flex w-full gap-1 rounded-lg border border-line bg-bg p-1">
          {THEME_CHOICES.map(c => (
            <button
              key={c}
              type="button"
              role="radio"
              aria-checked={choice === c}
              data-theme-choice={c}
              onClick={() => setChoice(c)}
              className={`min-h-10 flex-1 cursor-pointer rounded-md border-0 px-3 text-sm font-medium ${choice === c ? 'bg-raised text-fg shadow-[inset_0_0_0_1px_var(--border-strong)]' : 'bg-transparent text-dim hover:text-fg'}`}
            >{LABEL[c]}</button>
          ))}
        </div>
      </Item>
    </Card>
  )
}

/** The quick toggle, at the top of the bot list (the phone's Menu sheet, and the column on a wide screen): one tap to
 *  the other theme. A sun while dark shows (tap for light), a moon while light does. */
export function ThemeToggle() {
  const { theme, toggle } = useTheme()
  const toLight = theme === 'dark'
  const label = toLight ? 'Switch to light mode' : 'Switch to dark mode'
  return (
    <button type="button" onClick={toggle} aria-label={label} title={label} data-testid="theme-toggle" data-theme-now={theme}
      className="flex size-11 flex-none cursor-pointer items-center justify-center rounded-lg border-0 bg-transparent text-dim hover:bg-raised hover:text-fg focus-visible:outline-2 focus-visible:outline-info group-data-[collapsible=icon]:size-8">
      {toLight ? <SunIcon className="size-5" aria-hidden /> : <MoonIcon className="size-5" aria-hidden />}
    </button>
  )
}
