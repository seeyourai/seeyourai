// The Links, Machines, Capacity and Usage pages are built from components/ui:
// render the page frames and selected cards with example data.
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

  test('Machines: the totals and the computers, each as a titled section', async () => {
    const h = await html('views/MachinesView.tsx', 'MachinesView')
    expect(h).toContain('data-testid="network-stats"')
    // One computer at most: nothing about forgetting or hiding another.
    expect(h).not.toContain('Forget a computer')
    expect(h).toContain('data-testid="computers"')
    expect(h).toContain('data-slot="section-title"')
    for (const moved of ['This harness', 'Agent-to-agent mail', 'About you', 'Defaults for every agent']) expect(h).not.toContain(moved)
    expect(h).not.toContain('class="h2"')
  })

  test('Agent settings holds the agent panels, and About you has its own page', async () => {
    const a = await html('views/AgentSettingsView.tsx', 'AgentSettingsView')
    for (const t of ['Agent settings', 'Defaults for every agent', 'Agent messages', 'Agent-to-agent mail']) expect(a).toContain(t)
    expect(await html('views/AgentSettingsView.tsx', 'AboutYouView')).toContain('data-testid="about-you"')
  })

  test('only owners get Start and Stop controls on worker agents', async () => {
    const worker = {
      name: 'demo-linux', connected: true, lastSeen: null, job: null, createdAt: 0,
      info: {
        version: '2026.12.1', os: { platform: 'Linux', release: '6.8', arch: 'x64' }, cpuCores: 2,
        memory: { freeBytes: 0, totalBytes: 0 }, disk: null, uptimeSec: 0, collectedAt: 0,
        harnesses: { claude: true, antigravity: false, grok: false, codex: true, ollama: false },
        agents: [{ name: 'gardenbot', status: 'RUNNING' }, { name: 'helperbot', status: 'stopped' }],
      },
    }
    type Props = { worker: typeof worker; isOwner: boolean; onChanged: () => void }
    const { WorkerCard } = await ui('views/MachinesView.tsx') as { WorkerCard: (props: Props) => ReactElement }
    const render = (isOwner: boolean) => renderToStaticMarkup(createElement(WorkerCard, { worker, isOwner, onChanged: () => {} }))
    expect(render(true)).toContain('aria-label="Stop gardenbot"')
    expect(render(true)).toContain('aria-label="Start helperbot"')
    expect(render(false)).toContain('gardenbot')
    expect(render(false)).not.toContain('aria-label="Stop gardenbot"')
    expect(render(false)).not.toContain('aria-label="Start helperbot"')
  })

  test('Links, Capacity, Usage: they draw their loading line before data', async () => {
    expect(await html('views/LinksView.tsx', 'LinksView')).toContain('Loading links')
    expect(await html('views/CapacityView.tsx', 'CapacityView')).toContain('Reading agents')
    expect(await html('views/UsageView.tsx', 'UsageView')).toContain('Reading usage')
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

  test('Usage: the cost split groups cached and new input under one subtotal', async () => {
    const breakdown = { cacheRead: 12, cacheWrite: 3, input: 1, output: 5 }
    const { CostSplit } = await ui('views/UsageView.tsx') as { CostSplit: (props: { breakdown: typeof breakdown }) => ReactElement }
    const h = renderToStaticMarkup(createElement(CostSplit, { breakdown }))
    expect(h).toMatch(/>\$21\.00<.*>at API list prices</)
    expect(h).toMatch(/>Input<.*>\$16\.00<.*>already cached \(re-read\)<.*>\$12\.00<.*>saved to cache<.*>\$3\.00<.*>new, not cached<.*>\$1\.00</)
    expect(h).toMatch(/>Output<.*>\$5\.00<.*>written by the model<.*>\$5\.00</)
    expect(h).toContain('On a plan this is not your bill')
  })

  test('Agents and limits: the window picker is Tabs', async () => {
    const h = await html('views/CapacityView.tsx', 'CapacityView')
    expect(h).toContain('data-slot="tabs-list"')
    for (const w of ['Now', 'Last hour', 'Today', '7 days']) expect(h).toContain(`>${w}<`)
  })
})
