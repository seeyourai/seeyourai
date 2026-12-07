// A bot's Settings tab, the part that starts, stops and removes it (components/BotAdmin.tsx): the buttons
// are there, Remove is the destructive kind, and the page that says it is removed has the way back.

import { describe, expect, test } from 'bun:test'

describe('BotAdmin, BotRemove and Removed', async () => {
  // Imported by a computed name: browser files, outside the test tsconfig's libs.
  const ui = (f: string) => import(`../src/ui/${f}`)
  const { createElement } = await import('react')
  const { renderToStaticMarkup } = await import('react-dom/server')
  const { BotAdmin, BotRemove, Removed } = (await ui('components/BotAdmin.tsx')) as {
    BotAdmin: (p: { bot: string; live: object }) => import('react').ReactElement
    BotRemove: (p: { bot: string; live: object; onRemoved: (did: string[]) => void }) => import('react').ReactElement
    Removed: (p: { bot: string; did: string[] }) => import('react').ReactElement
  }
  const live = (state: object) => ({ state: { bot: 'helperbot', channels: [], ...state }, gone: false, error: null, reload: async () => null })

  test('a running bot: headed "This bot", says Running, has Restart and Stop, and no Remove', () => {
    const h = renderToStaticMarkup(createElement(BotAdmin, { bot: 'helperbot', live: live({ state: 'ready' }) }))
    expect(h).toContain('data-testid="bot-admin"')
    expect(h).toContain('>This bot</h2>')
    expect(h).toMatch(/data-testid="bot-state-word">Running</)
    expect(h).toContain('>Restart</button>')
    expect(h).toContain('>Stop</button>')
    expect(h).not.toContain('Remove')
    expect(h).not.toContain('>Start</button>')
  })
  test('a stopped bot: says Stopped, Start, not Stop', () => {
    const h = renderToStaticMarkup(createElement(BotAdmin, { bot: 'helperbot', live: live({ state: 'stopped' }) }))
    expect(h).toMatch(/data-testid="bot-state-word">Stopped</)
    expect(h).toContain('>Start</button>')
    expect(h).not.toContain('>Stop</button>')
    expect(h).not.toContain('>Restart</button>')
  })
  test('Remove is a Danger zone: a destructive button that asks nothing yet, and the question is not shown until it is pressed', () => {
    const h = renderToStaticMarkup(createElement(BotRemove, { bot: 'helperbot', live: live({ state: 'ready' }), onRemoved: () => {} }))
    expect(h).toContain('data-testid="bot-danger-zone"')
    expect(h).toContain('>Danger zone</h2>')
    expect(h).toContain('Its folder stays on disk.')
    expect(h).toMatch(/data-variant="destructive"[^>]*>Remove helperbot…<\/button>/)
    expect(h).not.toContain('data-testid="ask"')
  })
  test('a bot another system runs has no Remove', () => {
    const h = renderToStaticMarkup(createElement(BotRemove, { bot: 'helperbot', live: live({ state: 'ready', managed: 'Run by an example system.' }), onRemoved: () => {} }))
    expect(h).toBe('')
  })
  test('on the Settings page the Danger zone comes after everything else', async () => {
    const src = await Bun.file(new URL('../src/ui/views/BotPage.tsx', import.meta.url)).text()
    const at = (t: string) => src.indexOf(`<${t} `)
    expect(at('BotAdmin')).toBeGreaterThan(at('PicturePicker'))
    expect(at('BotRemove')).toBeGreaterThan(at('BotConfigPanel'))
    expect(at('BotRemove')).toBeGreaterThan(at('ChannelStatusPanel'))
  })
  test('removed: what was done, and the way back', () => {
    const h = renderToStaticMarkup(createElement(Removed, { bot: 'helperbot', did: ['Its declaration is deleted.'] }))
    expect(h).toContain('helperbot is removed')
    expect(h).toContain('href="/"')
  })
})

describe('the Memory tab', async () => {
  const ui = (f: string) => import(`../src/ui/${f}`)
  const { createElement } = await import('react')
  const { renderToStaticMarkup } = await import('react-dom/server')
  const { InventoryBlocks } = (await ui('components/BotMemory.tsx')) as { InventoryBlocks: (p: { inv: object }) => import('react').ReactElement }

  test('counts, commands and MCP servers are listed', () => {
    const inv = {
      counts: { skills: 2, commands: 1, mcpServers: 1, channels: 1, memories: 7, schedules: 3 },
      errors: [], note: '',
      skills: [{ name: 'dreaming', source: 'project', path: 'a', description: 'Tidy the notes.' }],
      commands: [{ name: 'clear', description: 'Start fresh', source: 'builtin' }],
      mcpServers: [{ name: 'mail', transport: 'stdio', command: 'bun run mail', envKeys: ['EXAMPLE_KEY'] }],
      channels: [{ name: 'plugin:telegram', kind: 'plugin', provides: 'chat' }],
    }
    const h = renderToStaticMarkup(createElement(InventoryBlocks, { inv }))
    expect(h).toContain('data-testid="inventory-counts"')
    expect(h).toContain('>7<')
    expect(h).toContain('>memories<')
    expect(h).toContain('/clear')
    expect(h).toContain('EXAMPLE_KEY')
    expect(h).toContain('Skills')
  })
})

describe('the Settings tab panels', async () => {
  const ui = (f: string) => import(`../src/ui/${f}`)
  const { createElement } = await import('react')
  const { renderToStaticMarkup } = await import('react-dom/server')
  const { TerminalLink } = (await ui('components/BotSettings.tsx')) as { TerminalLink: (p: { bot: string }) => import('react').ReactElement }

  test('the Terminal link is a button-styled link to the bot\'s terminal', () => {
    const h = renderToStaticMarkup(createElement(TerminalLink, { bot: 'helperbot' }))
    expect(h).toContain('data-testid="bot-terminal"')
    expect(h).toContain('href="/terminal?bot=helperbot"')
  })
})
