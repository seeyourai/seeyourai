// This computer's page is split in sections, one address each; an old address (no section, or an anchor) lands in the right one.

import { describe, expect, test } from 'bun:test'
import { createElement as h, type ReactElement } from 'react'
import { renderToStaticMarkup } from 'react-dom/server'

const ui = (f: string) => import(`../src/ui/${f}`)
const { computerSectionOf, computerSectionHref, COMPUTER_SECTIONS } = (await ui('computer-sections.ts')) as {
  computerSectionOf(a: string): string; computerSectionHref(b: string, s: string): string; COMPUTER_SECTIONS: { id: string; label: string }[]
}
const { parseRoute } = (await ui('App.tsx')) as { parseRoute(p: string): Record<string, unknown> }
const { ThisComputerPanels } = (await ui('views/MachinesView.tsx')) as { ThisComputerPanels: (p: { isOwner: boolean; part: string }) => ReactElement }

describe('computer sections', () => {
  test('three sections, the computer itself first', () => {
    expect(COMPUTER_SECTIONS.map(s => s.id)).toEqual(['computer', 'jobs', 'settings'])
  })
  test('an address with no section, or an unknown one, opens the first', () => {
    expect(computerSectionOf('/machines/this-computer')).toBe('computer')
    expect(computerSectionOf('/machines/this-computer?section=nope')).toBe('computer')
  })
  test('?section= picks a section; the first has the plain address', () => {
    expect(computerSectionOf('/machines/this-computer?section=settings')).toBe('settings')
    expect(computerSectionHref('/machines/this-computer', 'jobs')).toBe('/machines/this-computer?section=jobs')
    expect(computerSectionHref('/machines/this-computer', 'computer')).toBe('/machines/this-computer')
    for (const s of COMPUTER_SECTIONS) expect(computerSectionOf(computerSectionHref('/machines/this-computer', s.id))).toBe(s.id)
  })
  test('old anchors land in the section that now holds the panel', () => {
    expect(computerSectionOf('/machines/this-computer#allowed-hosts')).toBe('jobs')
    expect(computerSectionOf('/machines/this-computer#trusted-repos')).toBe('jobs')
    expect(computerSectionOf('/machines/this-computer#local-jobs')).toBe('jobs')
    expect(computerSectionOf('/machines/this-computer#old-builds')).toBe('settings')
    expect(computerSectionOf('/machines/this-computer#harness-update')).toBe('settings')
    expect(computerSectionOf('/machines/this-computer?section=settings#allowed-hosts')).toBe('settings')
  })
  test('the route is still the one computer, with or without a section', () => {
    expect(parseRoute('/machines/this-computer')).toEqual({ kind: 'computer', tab: 'machines', computer: 'this-computer' })
    expect(parseRoute('/machines/this-computer?section=jobs#old-builds')).toEqual({ kind: 'computer', tab: 'machines', computer: 'this-computer' })
  })
  test('each panel is in exactly one section', () => {
    const jobs = renderToStaticMarkup(h(ThisComputerPanels, { isOwner: true, part: 'jobs' }))
    const settings = renderToStaticMarkup(h(ThisComputerPanels, { isOwner: true, part: 'settings' }))
    expect(jobs).toContain('allowed-hosts')
    expect(jobs).toContain('trusted-repos')
    expect(jobs).not.toContain('This harness')
    expect(settings).toContain('This harness')
    expect(settings).not.toContain('allowed-hosts')
  })
})
