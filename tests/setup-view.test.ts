// The setup page: a question of Claude Code, readable on a phone, in its own words.

import { expect, test } from 'bun:test'

// By a variable: a fixed path would put browser code in the server's typecheck.
const ui = (p: string) => import(`../src/ui/${p}`)
const { parseRoute } = (await ui('App.tsx')) as { parseRoute(p: string): { kind: string; on?: string; model?: string; bot?: string } }
const { readable } = (await ui('views/SetupView.tsx')) as { readable(text: string, rows: string[]): string }

const words = (s: string) => s.split(/\s+/).filter(Boolean)

test('every word is kept but the menu and the rules; broken lines are joined', () => {
  const text = `${'─'.repeat(70)}
 WARNING: Claude Code running in Bypass Permissions mode

 In Bypass Permissions mode, Claude Code will not ask for your approval
 before running potentially dangerous commands.
 By proceeding, you accept all responsibility for actions taken while
 running in Bypass Permissions mode.

 https://code.claude.com/docs/en/security

 ❯ No, exit
   Yes, I accept

 Enter to confirm · Esc to cancel`
  const out = readable(text, ['No, exit', 'Yes, I accept'])
  expect(words(out)).toEqual(words(text).filter(w => !/^[─]/.test(w)).join(' ').replace('❯ No, exit Yes, I accept ', '').split(' '))
  expect(out.split('\n')).toContain(' In Bypass Permissions mode, Claude Code will not ask for your approval before running potentially dangerous commands. By proceeding, you accept all responsibility for actions taken while running in Bypass Permissions mode.')
})

test('lists stay lists', () => {
  const text = ' Security notes:\n\n  1. Claude can make mistakes, and this line is made long enough.\n  2. Second.\n     Its own line.'
  expect(readable(text, [])).toBe(text)
})

test('/setup is a page, with what was chosen', () => {
  expect(parseRoute('/setup')).toMatchObject({ kind: 'setup' })
  expect(parseRoute('/setup?on=ollama&model=a-32k&bot=b')).toMatchObject({ kind: 'setup', on: 'ollama', model: 'a-32k', bot: 'b' })
})

test('the sign-in link every page gives opens setup at Log in with Claude', async () => {
  const { SIGN_IN_PAGE } = await import('../src/lib/claude/sign-in.ts')
  expect(parseRoute(SIGN_IN_PAGE)).toMatchObject({ kind: 'setup', on: 'claude' })
})

// The New bot form, rendered to markup: the fields the server's plan and create read are still there under
// the same ids, the choices carry the same defaults, and the on/off choices are switches that start where
// the request does. (No DOM in the tests: what a tap sends is the page's state, drawn here.)
const { createElement } = await import('react')
const { renderToStaticMarkup } = await import('react-dom/server')
const { Form } = (await ui('views/NewBotView.tsx')) as { Form: (p: { settled?: object }) => import('react').ReactElement }
const markup = (settled?: object) => renderToStaticMarkup(createElement(Form, { settled }))
const switches = (h: string) => [...h.matchAll(/<button[^>]*role="switch"[^>]*>/g)].map(m => m[0])

test('New bot: the placeholder is people-first, and the things to try are plain text', async () => {
  expect(markup()).toContain('placeholder="Plans my trips, finds good places nearby, helps me write, and keeps my to-dos."')
  expect(markup()).not.toContain('Keeps an eye on the build')
  const { THINGS_TO_TRY } = await ui('views/NewBotView.tsx') as { THINGS_TO_TRY: string[] }
  expect(THINGS_TO_TRY).toHaveLength(5)
  expect(THINGS_TO_TRY).toContain('Every morning, brief me on my day')
})

test('a created agent that did not start links to its Settings', async () => {
  const { StoppedAfterCreate } = await ui('views/NewBotView.tsx') as { StoppedAfterCreate: (p: { name: string }) => import('react').ReactElement }
  const html = renderToStaticMarkup(createElement(StoppedAfterCreate, { name: 'helperbot' }))
  expect(html).toMatch(/Start or remove it on <a[^>]*href="\/bot\/helperbot\/settings"[^>]*>its page<\/a>\./)
})

test('New bot: the same fields, ids and defaults on the shared components', () => {
  const h = markup()
  for (const id of ['nb-name', 'nb-purpose']) expect(h).toContain(`id="${id}"`)
  expect(h).toMatch(/<textarea[^>]*id="nb-purpose"/)
  expect(h).toMatch(/<input[^>]*id="nb-name"[^>]*maxLength="64"|<input[^>]*maxLength="64"[^>]*id="nb-name"/)
  // No per-agent repo clone or folder picker: quiet line pointing to Brain folder on Computers.
  expect(h).not.toContain('name="nb-where"')
  expect(h).not.toContain('id="nb-dir"')
  expect(h).not.toContain('id="nb-repo"')
  expect(h).toContain('your brain folder')
  expect(h).toContain('/agent-settings#brain-folder')
  // Runs on defaults to Claude Code (only installed tools are shown once loaded).
  expect(h).toMatch(/name="nb-on"[^>]*checked=""[^>]*|checked=""[^>]*name="nb-on"/)
  expect(h).toContain('Claude Code')
  // Create waits for the plan and for the consent switch, which starts off.
  expect(h).toMatch(/data-testid="create"[^>]*disabled=""|disabled=""[^>]*data-testid="create"/)
  const sw = switches(h)
  // Remote Control, Start at login, and consent: none dropped or added.
  expect(sw).toHaveLength(3)
  expect(sw.some(s => /data-state="unchecked"/.test(s) && /role="switch"/.test(s))).toBe(true)
  // Start at login starts on. Remote Control follows the computer and starts off (the built-in, until that setting is read). Consent does not.
  expect(h).toMatch(/Remote Control<span[^>]*>[\s\S]*?aria-checked="false"/)
  expect(h).toMatch(/Start at login<span[^>]*>[\s\S]*?aria-checked="true"/)
  expect(sw.filter(s => /aria-checked="true"/.test(s))).toHaveLength(1)
  expect(h).toMatch(/<div[^>]*data-testid="consent"[^>]*>.*?aria-checked="false"/)
})

test('New bot, in setup: the settled choices are not asked again, and Remote Control starts on', () => {
  const h = markup({ provider: 'claude', model: '', context: '', remoteControl: true, noThinking: false })
  expect(h).not.toContain('name="nb-where"')
  expect(h).not.toContain('name="nb-on"')
  expect(h).toContain('id="nb-name"')
  expect(h).toContain('Remote Control')
  expect(switches(h).filter(s => /aria-checked="true"/.test(s))).toHaveLength(2)
})

// Speech setup and "Runs on", on the shared components: the same words, buttons and values as before, none of the
// old classes. (No DOM: the parts that take their state as props are drawn to markup; the rest is read as source.)
const { Missing, Working, ByHand } = (await ui('components/SpeechSetup.tsx')) as Record<'Missing' | 'Working' | 'ByHand', (p: Record<string, unknown>) => import('react').ReactElement>
const status = (more: object = {}) => ({
  host: 'demo-host', running: false,
  plan: { ready: false, can: true, parts: [{ id: 'model', label: 'speech model', state: 'setup', path: '', detail: '' }], will: ['Download the model.'], download: { bytes: 488_000_000 }, manual: [{ text: 'Install it:', command: 'brew install whisper-cpp' }] },
  ...more,
})

test('Speech setup: what is missing, the one button with its size, and what it will do', () => {
  const h = renderToStaticMarkup(createElement(Missing, { s: status(), busy: false, onStart: () => {} }))
  expect(h).toContain('Set up speech')
  expect(h).toContain('the speech model')
  expect(h).toContain('Download the model.')
  expect(h).toMatch(/<button[^>]*data-slot="button"[^>]*>Set up speech on this machine \(about 500 MB\)<\/button>/)
  expect(h).not.toMatch(/disabled=""/)
  expect(renderToStaticMarkup(createElement(Missing, { s: status(), busy: true, onStart: () => {} }))).toMatch(/<button[^>]*disabled=""/)
})

test('Speech setup, by hand: the commands, and no button to press', () => {
  const h = renderToStaticMarkup(createElement(ByHand, { s: status({ plan: { ...status().plan, can: false } }) }))
  expect(h).toContain('brew install whisper-cpp')
  expect(h).not.toContain('<button')
})

test('Speech setup, working: a progress bar at the real fraction, and Stop', () => {
  const h = renderToStaticMarkup(createElement(Working, { s: status({ running: true, progress: { step: 'model', text: 'Downloading', done: 100e6, total: 400e6 } }), busy: false, onStop: () => {} }))
  expect(h).toContain('Downloading: 100 of 400 MB')
  expect(h).toMatch(/role="progressbar"[^>]*aria-valuenow="25"|aria-valuenow="25"[^>]*role="progressbar"/)
  expect(h).toContain('>Stop</button>')
  const idle = renderToStaticMarkup(createElement(Working, { s: status({ running: true }), busy: false, onStop: () => {} }))
  expect(idle).toContain('Starting')
  expect(renderToStaticMarkup(createElement(Working, { s: status({ running: true, elsewhere: true }), busy: false, onStop: () => {} }))).not.toContain('>Stop<')
})

test('Speech setup and Runs on use no old-style form or button classes', async () => {
  for (const f of ['SpeechSetup', 'ProviderPanel']) {
    const src = await Bun.file(new URL(`../src/ui/components/${f}.tsx`, import.meta.url)).text()
    expect(src).not.toMatch(/className="[^"]*\b(btn|field|bar|card|choice|field-err)\b/)
    expect(src).not.toMatch(/<(button|select|input|label)[ >]/)
  }
})
