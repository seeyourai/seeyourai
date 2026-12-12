// Appearance (`/appearance`): the theme choice, System, Light or Dark, for this browser (ThemeRow), and
// whether to show call speed under spoken answers (CallSpeedRow).

import { AboutRow } from '../components/DashboardVersion.tsx'
import { CallSpeedRow } from '../components/CallSpeedRow.tsx'
import { SectionStack } from '../components/Section.tsx'
import { ThemeRow } from '../components/ThemeRow.tsx'

export function AppearanceView() {
  return (
    <SectionStack className="max-w-[640px]" data-testid="appearance">
      <h1 className="m-0 text-[21px] font-semibold tracking-[-0.01em]">Appearance</h1>
      <ThemeRow />
      <CallSpeedRow />
      <AboutRow />
    </SectionStack>
  )
}
