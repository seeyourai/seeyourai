// The Exposure page (`/exposure`): the biggest exposures first, then each agent folded, then this computer
// and its backups. The scene answers GET /api/exposure with an invented report (demo agents, demo values never
// shown), so the picture does not depend on what the stage's computer has.

import { shot, type Scene } from '../scene-kit.ts'

const agent = (name: string, o: object) => ({
  name, maintainer: false, stopped: false, folder: `/srv/agents/${name}`, harness: 'claude-code', model: 'opus',
  permission: { kind: 'auto', label: 'auto mode (a classifier checks risky steps)', skipFlag: false },
  env: [{ name: 'DEMO_BOT_TOKEN', secret: true }, { name: 'TMUX_SESSION', secret: false }],
  allow: [{ tool: 'Read', rules: 1, broad: true }], deny: [], additionalDirs: [], mcp: [], plugins: [], channels: ['telegram'],
  browser: { chrome: false, computerUse: false, via: [] as string[] }, writes: [{ what: 'its own folder', path: `/srv/agents/${name}` }],
  reach: { telegramAllowlist: 1, people: 0 }, ...o,
})

const REPORT = {
  generatedAt: '2026-12-17T12:00:00.000Z', signature: 'demo',
  biggest: [
    { key: 'skip:helperbot', text: 'helperbot runs with almost every permission check off (it can run any command, usually without asking).', agents: ['helperbot'] },
    { key: 'secret:helperbot', text: 'helperbot has 1 secret-looking setting in its environment, so it can read it.', agents: ['helperbot'] },
    { key: 'browser:helperbot', text: 'helperbot can use a browser, with whatever you are signed in to there.', agents: ['helperbot'] },
    { key: 'unbacked-credentials', text: 'Sign-in files, agent tokens and settings, and job and worker credentials live only on this computer. Nothing backs them up unless you run a backup.', agents: [] },
  ],
  agents: [
    agent('helperbot', { permission: { kind: 'skip-all-checks', label: 'skips nearly all checks', skipFlag: true }, browser: { chrome: true, computerUse: false, via: ['the Claude in Chrome extension'] } }),
    agent('notesbot', {}),
  ],
  computer: {
    signIn: { required: true, passkeys: 1, devices: 2, people: 0 },
    browserProfiles: { source: 'names only', boundTo: 'Profile 1', profiles: [{ dir: 'Profile 1', name: 'Demo profile', lastUsed: true }, { dir: 'Default', name: 'Person 1', lastUsed: false }] },
    secretsOnDisk: [{ path: '/srv/demo-home/auth', kind: 'sign-in: passkeys, password and PIN hashes, device sessions', present: true }, { path: '/srv/demo-home/bots', kind: 'agent declarations: bot tokens and settings (one .env each)', present: true }],
    backup: {
      brains: [{ agents: ['helperbot', 'notesbot'], path: '/srv/brain', remote: 'https://git.example.com/demo/brain.git', lastPush: '2026-12-17T11:58:00-05:00', gitCrypt: true }],
      notBackedUp: ['auth/ (sign-in: passkeys, PIN and password, device approvals)', 'bots/*.env (each agent\'s tokens and launch settings)', 'channels/ (Telegram allowlists and message history)'],
      youLose: 'If this computer dies you lose: every sign-in (passkeys, PIN, approved devices); every agent\'s tokens and launch settings. Agent brains with a git remote can be pulled again.',
    },
  },
}

const loaded = `!!document.querySelector('[data-testid=exposure]') && !!document.querySelector('[data-testid=exposure-lose]')`

export const scenes: Scene[] = [
  shot('exposure-phone', 'Exposure on a phone: the Ask the Steward button, the biggest exposures in plain words, and each agent folded below', 'settings', {
    motion: 'reduce', clock: 'fixed', path: '/exposure', size: [390, 844], fullPage: true, answer: { '**/api/exposure': REPORT }, ready: loaded,
  }),
  shot('exposure-desktop', 'Exposure on a desktop: the biggest exposures, each agent folded, then this computer and its backups', 'settings', {
    motion: 'reduce', clock: 'fixed', path: '/exposure', size: [1280, 900], fullPage: true, answer: { '**/api/exposure': REPORT }, ready: loaded,
  }),
]
