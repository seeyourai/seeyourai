// The sections of this computer's own page (/machines/this-computer): it was one very long scroll on a phone, so it is split
// in three, one `?section=` address each (so a link and Back work). With no section the page opens on "computer", and an old
// address that points at a panel by its anchor (`#allowed-hosts`) opens the section that panel is in now.

export type ComputerSection = 'computer' | 'jobs' | 'settings'

export const COMPUTER_SECTIONS: readonly { id: ComputerSection; label: string }[] = [
  { id: 'computer', label: 'Computer' },
  { id: 'jobs', label: 'Jobs' },
  { id: 'settings', label: 'Settings' },
]

/** Which section holds each panel, by the panel's anchor (its data-testid). */
const ANCHORS: Record<string, ComputerSection> = {
  'computer-now': 'computer', 'local-computer-card': 'computer', 'computer-insights': 'computer', 'ai-setup': 'computer',
  'local-jobs': 'jobs', 'local-runs': 'jobs', 'allowed-hosts': 'jobs', 'trusted-repos': 'jobs',
  'harness-update': 'settings', 'own-responsibility': 'settings', 'keep-tailscale': 'settings', 'old-builds': 'settings', 'dashboard-service': 'settings',
}

const isSection = (s: string | null): s is ComputerSection => COMPUTER_SECTIONS.some(c => c.id === s)

/** The section an address asks for: `?section=` first, then an old `#anchor`, else the first. */
export function computerSectionOf(address: string): ComputerSection {
  const [beforeHash = '', hash = ''] = address.split('#')
  const section = new URLSearchParams(beforeHash.split('?')[1]).get('section')
  if (isSection(section)) return section
  return ANCHORS[hash] ?? 'computer'
}

/** The address of one section of a computer's page; the first has the plain address. */
export function computerSectionHref(base: string, section: ComputerSection): string {
  return section === 'computer' ? base : `${base}?section=${section}`
}
