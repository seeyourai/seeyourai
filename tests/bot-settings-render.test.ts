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
    expect(h).toContain('>This agent</h2>')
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
  test('the Settings sections have keys of their own: two siblings sharing a key leave sections behind on a bot switch', async () => {
    // Seen on a phone: Settings of bot A, then Settings of bot B, then B's Chat left A's Picture and
    // "This bot" sections above the tab row. React drops all but one child of a repeated key.
    const src = await Bun.file(new URL('../src/ui/views/BotPage.tsx', import.meta.url)).text()
    const settings = src.slice(src.indexOf("{tab === 'settings' && inv && ("))
    const keys = [...settings.matchAll(/<\w+ key=\{([^}]+)\}/g)].map(m => m[1])
    expect(keys.length).toBeGreaterThan(5)
    expect(new Set(keys).size).toBe(keys.length)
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

  test('config inputs shorten paths under the daemon home', async () => {
    const { ConfigRow } = await ui('components/BotSettings.tsx')
    const userHome = '/home/demo'
    const row = (key: string, value: string) => renderToStaticMarkup(createElement(ConfigRow, {
      entry: { key, value, secret: false, masked: false }, userHome, busy: false,
      onSave: () => {}, onRemove: () => {},
    }))
    expect(row('BOT_DIR', '/home/demo/agents/helperbot')).toContain('value="~/agents/helperbot"')
    expect(row('EXTRA_PATH', '/home/demo/.local/bin:/opt/demo/bin:/home/demo-other/bin')).toContain('value="~/.local/bin:/opt/demo/bin:/home/demo-other/bin"')
    expect(row('BOT_DIR', userHome)).toContain('value="~"')
  })
})

describe('an Antigravity bot on the Settings tab', async () => {
  const ui = (f: string) => import(`../src/ui/${f}`)
  const { createElement } = await import('react')
  const { renderToStaticMarkup } = await import('react-dom/server')
  const { AgyReach } = (await ui('components/BotSettings.tsx')) as { AgyReach: (p: { channels: string[] }) => import('react').ReactElement }

  test('Reachability names its mail and web servers and says Telegram does not reach it, not "No channels declared"', () => {
    const h = renderToStaticMarkup(createElement(AgyReach, { channels: ['mail', 'web'] }))
    expect(h).toContain('>mail<')
    expect(h).toContain('>web<')
    expect(h).toContain('hooks')
    expect(h).not.toContain('No channels declared')
  })
  test('the panels pick the Antigravity versions by harness, and leave Claude and Ollama bots alone', async () => {
    const src = await Bun.file(new URL('../src/ui/components/BotSettings.tsx', import.meta.url)).text()
    expect(src).toContain('aboutOf(me.harness)?.page.reach ? (')
    expect(src).toContain('<ProviderPanel bot={bot}')
    expect(src).toContain('No channels declared')
  })
})

describe('a Grok Build bot on the Settings tab', async () => {
  const ui = (f: string) => import(`../src/ui/${f}`)
  const { createElement } = await import('react')
  const { renderToStaticMarkup } = await import('react-dom/server')
  const { GrokReach, otherToolIn } = (await ui('components/BotSettings.tsx')) as {
    GrokReach: (p: { channels: string[] }) => import('react').ReactElement
    otherToolIn: (e: { key: string; value: string }[]) => string | null
  }

  test('Reachability names mail and web and says Telegram does not reach it', () => {
    const h = renderToStaticMarkup(createElement(GrokReach, { channels: ['mail', 'web'] }))
    expect(h).toContain('>mail<')
    expect(h).toContain('Telegram does not reach')
  })
  test('a grok or Antigravity bot gets no Telegram settings; a Claude bot does', async () => {
    const { shownGroups } = (await ui('components/BotSettings.tsx')) as { shownGroups: (e: { key: string; value: string; masked?: boolean }[]) => { title: string }[] }
    const tg = (h: string) => shownGroups([{ key: 'BOT_HARNESS', value: h }, { key: 'TELEGRAM_BOT_TOKEN', value: '', masked: true }]).some(g => /telegram/i.test(g.title))
    expect(tg('grok')).toBe(false)
    expect(tg('antigravity')).toBe(false)
    expect(tg('')).toBe(true)
  })
  test('BOT_HARNESS picks the panel', () => {
    expect(otherToolIn([{ key: 'BOT_HARNESS', value: 'Grok' }])).toBe('grok')
    expect(otherToolIn([{ key: 'BOT_HARNESS', value: 'agy' }])).toBe('antigravity')
    expect(otherToolIn([{ key: 'BOT_HARNESS', value: '' }])).toBeNull()
  })
})

describe('ModelPanel: one model dropdown for every tool', async () => {
  const ui = (f: string) => import(`../src/ui/${f}`)
  const { createElement } = await import('react')
  const { renderToStaticMarkup } = await import('react-dom/server')
  const { ModelPanel } = (await ui('components/BotSettings.tsx')) as {
    ModelPanel: (p: { bot: string; m: object; row: (l: string, v: unknown, n?: string) => unknown }) => import('react').ReactElement
  }
  const row = (label: string, value: unknown) => createElement('div', { key: label }, label, value as never)
  const html = (m: object) => renderToStaticMarkup(createElement(ModelPanel, { bot: 'helperbot', m: { bot: 'helperbot', observed: null, configured: null, effort: { level: 'medium', source: 'settings' }, ...m }, row }))

  test('Claude Code: Model dropdown, the effort row kept', () => {
    const h = html({})
    expect(h).toContain('aria-label="Runs on"')
    expect(h).toContain('Asking Claude Code which models it has')
    expect(h).toContain('Effort')
  })
  test('Grok Build: Model dropdown, no effort row', () => {
    const h = html({ harness: 'grok' })
    expect(h).toContain('Asking Grok Build which models it has')
    expect(h).not.toContain('>Effort<')
  })
  test('Ollama: the same dropdown, no System default (launch needs a model)', () => {
    const h = html({ provider: true, configured: 'demo-model:8b' })
    expect(h).toContain('aria-label="Runs on"')
    expect(h).toContain('Asking Ollama which models it has')
    expect(h).not.toContain('System default')
    expect(h).not.toContain('>Effort<')
  })
  test('Ollama: x and x:latest are one model, so no extra "(current)" entry', async () => {
    const { sameOllamaModel } = await import('../src/harness/shared/ollama-models.ts')
    expect(sameOllamaModel('demo-tiny', 'demo-tiny:latest')).toBe(true)
    expect(sameOllamaModel('demo-tiny:8b', 'demo-tiny:latest')).toBe(false)
    expect(html({ provider: true, configured: 'demo-tiny', observed: { model: 'demo-tiny:latest', at: '2026-01-01T00:00:00Z' } })).not.toContain('(current)')
  })
  test('one dropdown for tool and model: no radio list, no separate Model select', () => {
    const h = html({ harness: 'grok' })
    expect(h).toContain('data-testid="runs-on"')
    expect(h).not.toContain('role="radiogroup"')
    expect(h).not.toContain('aria-label="Model"')
    expect(h.match(/role="combobox"/g)).toHaveLength(1)
  })
  test('checklist: ok, warn and block each have their own icon and word, and the fix is shown', async () => {
    const { PreflightList } = (await ui('components/BotSettings.tsx')) as { PreflightList: never }
    const h = renderToStaticMarkup(createElement(PreflightList as never, { label: 'Codex', items: [
      { key: 'installed', level: 'ok', text: 'Codex is installed.' },
      { key: 'trust', level: 'warn', text: 'Codex will ask to trust this folder.', fix: 'Answer yes in the terminal.' },
      { key: 'plan', level: 'block', text: 'No plan left on Codex.' },
    ] }))
    expect(h).toContain('Before switching to Codex')
    expect(h).toMatch(/data-level="ok".*lucide-check/)
    expect(h).toMatch(/data-level="warn".*lucide-triangle-alert/)
    expect(h).toMatch(/data-level="block".*lucide-x/)
    expect(h).toContain('Answer yes in the terminal.')
    expect(renderToStaticMarkup(createElement(PreflightList as never, { label: 'Codex', items: null }))).toContain('Checking…')
  })
  test('Antigravity: the same dropdown', () => {
    expect(html({ harness: 'antigravity', configured: 'gemini-4-neon-high' })).toContain('aria-label="Runs on"')
  })
})
