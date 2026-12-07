// The Links, Machines, Mail, Capacity, Usage and Insights pages are built from components/ui:
// each renders its main parts (before any data has come, so what is drawn is the page's frame).
import { afterAll, beforeAll, describe, expect, test } from 'bun:test'
import { createElement, type ReactElement } from 'react'
import { renderToStaticMarkup } from 'react-dom/server'

// Imported by a computed name: these are browser files, outside the test tsconfig's libs.
const ui = (f: string) => import(`../src/ui/${f}`)
const view = async (file: string, name: string) => ((await ui(file)) as Record<string, () => ReactElement>)[name]!
const html = async (file: string, name: string) => renderToStaticMarkup(createElement(await view(file, name)))

describe('pages on shadcn components', () => {
  // The pages read the address while rendering; a server render has none.
  const had = 'location' in globalThis
  beforeAll(() => { if (!had) Object.assign(globalThis, { location: { pathname: '/', search: '' } }) })
  afterAll(() => { if (!had) delete (globalThis as Record<string, unknown>).location })

  test('Machines: stats, this harness, computers, mail, each as a titled section', async () => {
    const h = await html('views/MachinesView.tsx', 'MachinesView')
    expect(h).toContain('data-testid="network-stats"')
    expect(h).toContain('This harness')
    expect(h).toContain('data-testid="computers"')
    expect(h).toContain('data-slot="section-title"')
    expect(h).toContain('Bot-to-bot mail')
    expect(h).not.toContain('class="h2"')
  })

  test('Mail: the pick-a-bot prompt, in the page\'s own frame', async () => {
    // Before the first answer the page says it is opening the inbox.
    expect(await html('views/MailView.tsx', 'MailView')).toContain('Opening your inbox')
  })

  test('Links, Capacity, Usage, Insights: they draw their loading line before data', async () => {
    expect(await html('views/LinksView.tsx', 'LinksView')).toContain('Loading links')
    expect(await html('views/CapacityView.tsx', 'CapacityView')).toContain('Reading agents')
    expect(await html('views/UsageView.tsx', 'UsageView')).toContain('Reading usage')
    expect(await html('views/InsightsView.tsx', 'InsightsView')).toContain('Reading telemetry')
  })

  test('Usage: Spend and Agents and limits are Tabs, and the address picks one', async () => {
    const m = (await ui('views/UsageView.tsx')) as { usageTabOf(p: string): string }
    expect(m.usageTabOf('/usage')).toBe('spend')
    expect(m.usageTabOf('/usage?tab=agents&window=week')).toBe('agents')
    expect(m.usageTabOf('/usage?tab=nonsense')).toBe('spend')
    const g = globalThis as unknown as { location: { pathname: string; search: string } }
    const was = g.location
    try {
      g.location = { pathname: '/usage', search: '' }
      const spend = await html('views/UsageView.tsx', 'UsageView')
      expect(spend).toContain('>Spend<')
      expect(spend).toContain('>Agents and limits<')
      expect(spend).toContain('Reading usage')
      g.location = { pathname: '/usage', search: '?tab=agents' }
      const agents = await html('views/UsageView.tsx', 'UsageView')
      expect(agents).toContain('Reading agents')
      expect(agents).not.toContain('Reading usage')
    } finally { g.location = was }
  })

  test('Agents and limits: the window picker is Tabs', async () => {
    const h = await html('views/CapacityView.tsx', 'CapacityView')
    expect(h).toContain('data-slot="tabs-list"')
    for (const w of ['Now', 'Last hour', 'Today', '7 days']) expect(h).toContain(`>${w}<`)
  })
})
