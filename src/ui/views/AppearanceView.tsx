// Appearance (`/appearance`): the theme choice, System, Light or Dark, for this browser (ThemeRow).

import { SectionStack } from '../components/Section.tsx'
import { ThemeRow } from '../components/ThemeRow.tsx'

export function AppearanceView() {
  return (
    <SectionStack className="max-w-[640px]" data-testid="appearance">
      <div className="ph mb-0!"><h1>Appearance</h1></div>
      <ThemeRow />
    </SectionStack>
  )
}
