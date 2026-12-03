// Every picture and clip, in order. A new one is a few lines: a name, a page and
// steps. Stills become docs/media/<name>.webp, clips docs/media/<name>.gif (and
// examples/demo/out/<name>.mp4), the tour docs/media/<name>.mp4 with a poster picture
// (videos are git-ignored; they are published on the website, seeyour.ai/media).
import type { Driver } from './kit/driver.ts'
import { COPY, type Mode } from './kit/env.ts'

export interface Shot {
  name: string
  /** joined: the clips in `parts`, one after the other, with their notes as captions. */
  kind: 'still' | 'clip' | 'tour' | 'joined'
  parts?: string[]
  /** What it is recorded on; anything but the made-up bots gets a fresh sandbox. */
  on?: Mode
  /** It changes the bots: a fresh sandbox, and not kept for the next shot. */
  alone?: boolean
  /** A dashboard path, or 'shell' for a terminal. */
  page: string
  /** Then click this tab, as a person would (the page keeps the bots' emoji). */
  tab?: string
  size?: [number, number]
  scale?: number
  phone?: boolean
  wait?: number
  caption?: string
  /** Stored choices of the browser (which bot, which view). */
  storage?: Record<string, string>
  cols?: number
  cwd?: string
  rows?: number
  fps?: number
  width?: number
  colors?: number
  /** Play this much faster than it was recorded. */
  speed?: number
  poster?: number
  /** Before recording starts. */
  before?: (d: Driver) => Promise<void>
  steps?: (d: Driver) => Promise<void>
}
const talk = (mode: 'talk' | 'chat', bot = 'gardenbot') => ({ 'sya:talk-bot': bot, 'sya:talk-mode': mode, 'sya:talk-full': '0' })

// Narrow enough to be read on a phone, wide enough for the desktop layout.
const WEB: [number, number] = [900, 680]
const HELLO = 'It answers. You are done.'
/** Setup with Claude, from a dashboard without bots. */
const withClaude = (typing: number) => async (d: Driver) => {
  d.note('In the browser: set up this machine'); await d.sleep(1100)
  await d.click('text=Set up this machine'); await d.waitFor('How should your bots think'); await d.sleep(900)
  d.note('Log in with Claude')
  await d.click('button.choice:first-of-type'); await d.sleep(900)
  await d.click('.step-body button.btn.big'); await d.waitFor('sign-in page'); await d.away(); await d.sleep(1200)
  await d.click('#su-code'); await d.type('demo-code#not-real', typing); await d.sleep(400)
  await d.click('text=Continue'); await d.waitFor('What it is for'); await d.sleep(900)
  d.note('Your first bot: a name and what it is for')
  await d.click('#nb-name'); await d.type('dinnerbot', typing)
  await d.click('#nb-purpose'); await d.type('Finds a dinner for what is in the fridge.', typing * 0.7); await d.sleep(500)
  await d.scroll(9999, 700); await d.sleep(900)
  await d.click('[data-testid=consent] input'); await d.sleep(400)
  await d.click('text=Create and start'); await d.sleep(600)
  await d.waitFor('Send', 60); await d.sleep(900)
  d.note('Say hello')
  await d.click('text=Send'); await d.away(); await d.waitFor(HELLO, 30); await d.scroll(9999, 600); await d.sleep(1800)
  await d.click('text=Go on talking'); await d.sleep(2200)
}

export const shots: Shot[] = [
  { name: 'fleet', kind: 'still', page: '/', size: [1280, 600] },
  { name: 'bot', kind: 'still', page: '/bot/gardenbot', size: [1280, 800] },
  { name: 'mail-tab', kind: 'still', page: '/mail', size: [1280, 480], steps: async d => { await d.click('text=gardenbot'); await d.sleep(1500); await d.eval(`document.getElementById('demo-cursor')?.remove()`) } },
  { name: 'talk', kind: 'still', page: '/talk', size: [1280, 800], storage: talk('talk') },
  { name: 'schedule', kind: 'still', page: '/', tab: 'Schedule', size: [1280, 800] },
  { name: 'grid', kind: 'still', page: '/', tab: 'Grid', size: [1280, 800] },
  { name: 'activity', kind: 'still', page: '/', tab: 'Activity', size: [1280, 800] },
  { name: 'machines', kind: 'still', page: '/', tab: 'Machines', size: [1280, 800] },
  { name: 'insights', kind: 'still', page: '/', tab: 'Insights', size: [1280, 800] },
  { name: 'usage', kind: 'still', page: '/usage', size: [1280, 965] },
  { name: 'phone-fleet', kind: 'still', page: '/', size: [390, 780], scale: 2, phone: true },
  { name: 'phone-chat', kind: 'still', page: '/talk', size: [390, 780], scale: 2, phone: true, storage: talk('chat') },

  {
    name: 'chat', kind: 'clip', page: '/talk', storage: talk('chat'),
    steps: async d => {
      await d.sleep(400); await d.click('textarea'); await d.type('Is there frost tonight?'); await d.sleep(250)
      await d.click('text=Send', 400); await d.waitFor('Low of 1 C'); await d.sleep(2600)
    },
  },
  {
    name: 'terminal', kind: 'clip', page: '/terminal?bot=gardenbot', wait: 3500,
    steps: async d => {
      await d.sleep(300); await d.click('input.field'); await d.type('what can I sow now?'); await d.sleep(250)
      await d.click('text=Send', 400); await d.waitFor('Broad beans', 20); await d.sleep(2400)
    },
  },
  {
    name: 'mail', kind: 'clip', speed: 1.3, page: '/mail',
    before: async d => { await d.click('text=tripbot'); await d.sleep(1200) },
    steps: async d => {
      await d.click('textarea,input.field', 400); await d.type('What is still open for the trip?', 28)
      await d.click('text=Send', 350); await d.waitFor('Three things are still open', 25); await d.sleep(1500)
      await d.go('/machines', 1500); await d.point('text=Away for four days'); await d.sleep(2200)
    },
  },
  {
    name: 'schedules', kind: 'clip', fps: 8, colors: 64, page: '/', tab: 'Schedule',
    steps: async d => {
      await d.sleep(700); await d.click('text=show 48 trigger times'); await d.sleep(1200); await d.click('text=hide'); await d.sleep(300)
      await d.scroll(300, 700); await d.sleep(900); await d.tab('Grid', 2600)
    },
  },
  {
    name: 'settings', kind: 'clip', page: '/bot/gardenbot',
    steps: async d => {
      await d.sleep(500); await d.scroll(430, 1200); await d.sleep(400)
      await d.choose('select:nth-of-type(2)', 'high'); await d.sleep(900); await d.click('text=Save BOT_CMD'); await d.sleep(2600)
    },
  },
  {
    name: 'cli', kind: 'clip', page: 'shell',
    steps: async d => { await d.run('seeyourai bot status', 2200); await d.run('clear', 200); await d.run('seeyourai bot peek weatherbot', 3000) },
  },
  {
    name: 'backup', kind: 'clip', speed: 1.5, page: 'shell',
    steps: async d => {
      await d.run('cd bots/gardenbot', 300); await d.run("git log --format='%h  %s'", 1200)
      await d.run('seeyourai schedule gardenbot harvest-log', 4500); await d.run('seeyourai tick', 2200)
      await d.run("git log --format='%h  %s' -2 --stat", 1200); await d.run('git status -sb', 2400)
    },
  },
  {
    name: 'install', kind: 'clip', on: 'bare', page: 'shell', cwd: COPY,
    steps: async d => {
      d.note('In a terminal: install'); await d.sleep(500)
      await d.run('./install.sh --with-daemon --with-cron', 1000); await d.answer('setup', '. ~/.profile', 2500)
      await d.run('clear', 300)
      d.note('Set up: the sign-in and a first bot')
      await d.run('seeyourai setup', 500)
      await d.answer('Which one?', '1'); await d.answer('code here', 'demo-code#not-real')
      await d.answer('Name?', 'scout'); await d.answer('Which one?', ''); await d.answer('What is it for?', 'Watches the build and says what broke.')
      await d.answer('login too?', ''); await d.answer('(y/N)', 'y', 2500)
      d.note('Say hello')
      await d.answer('Say something', ''); await d.waitFor('I am scout', 30); await d.sleep(3000)
    },
  },
  { name: 'setup', kind: 'clip', on: 'fresh', page: '/', size: WEB, steps: withClaude(36) },
  { name: 'setup-phone', kind: 'clip', on: 'fresh', page: '/', size: [390, 780], phone: true, width: 390, steps: withClaude(30) },
  {
    name: 'setup-ollama', kind: 'clip', on: 'fresh', page: '/setup', size: WEB,
    steps: async d => {
      d.note('Or a model on this machine, with Ollama'); await d.sleep(1200)
      await d.click('button.choice:nth-of-type(2)'); await d.sleep(1200)
      await d.click('text=Download it'); await d.sleep(600); d.note('It downloads the model for you'); await d.away(); await d.waitFor('What it is for', 60); await d.sleep(900)
      d.note('Then the same: a bot, and hello')
      await d.click('#nb-name'); await d.type('notebot')
      await d.click('#nb-purpose'); await d.type('Keeps my notes in order.', 26); await d.sleep(500); await d.scroll(9999, 700); await d.sleep(900)
      await d.click('[data-testid=consent] input'); await d.sleep(400)
      await d.click('text=Create and start'); await d.sleep(600)
      await d.waitFor('Send', 60); await d.sleep(900)
      await d.click('text=Send'); await d.away(); await d.waitFor(HELLO, 60); await d.scroll(9999, 600); await d.sleep(2600)
    },
  },
  {
    name: 'new-bot', kind: 'clip', alone: true, page: '/new', size: [900, 620],
    steps: async d => {
      await d.sleep(600); await d.click('#nb-name'); await d.type('scout')
      await d.click('#nb-purpose'); await d.type('Watches the build and says what broke.', 26); await d.sleep(500); await d.scroll(700, 700); await d.sleep(700)
      await d.click('[data-testid=consent] input'); await d.sleep(500)
      await d.click('text=Create and start'); await d.waitFor('scout is ready', 60); await d.sleep(2600)
    },
  },
  {
    name: 'speech', kind: 'clip', on: 'speech', page: '/talk', size: [900, 620], storage: talk('talk'),
    steps: async d => {
      await d.sleep(1200); await d.click('text=Set up speech on this machine'); await d.waitFor('Speech is set up', 90); await d.sleep(2600)
      await d.click('text=Start talking'); await d.sleep(2000)
    },
  },
  { name: 'setup-minute', kind: 'joined', page: '', size: WEB, speed: 1.4, parts: ['install', 'setup', 'setup-ollama'], poster: 27 },
  {
    name: 'tour', kind: 'tour', page: '/', storage: talk('chat', 'tripbot'), poster: 1.5, size: [1280, 800], speed: 1.1, caption: 'Every bot on one page',
    steps: async d => {
      await d.sleep(2600)
      await d.click('text=tripbot', 450); await d.caption('One page per bot'); await d.sleep(900); await d.scroll(400, 1200); await d.sleep(1000)
      await d.tab('Talk', 20); await d.caption('Chat with a bot'); await d.click('textarea', 350); await d.type('What should I pack?', 30); await d.click('text=Send', 300); await d.waitFor('Rain jacket'); await d.sleep(1600)
      await d.click('.talk-mode button:first-child', 400); await d.caption('Or hold the button and talk'); await d.sleep(2000)
      await d.tab('Terminal', 20); await d.caption('Watch and type in its terminal'); await d.sleep(1600); await d.click('text=weatherbot', 350); await d.sleep(1200); await d.click('input.field', 350); await d.type('umbrella today?', 30); await d.click('text=Send', 300); await d.waitFor('No umbrella', 20); await d.sleep(1500)
      await d.tab('Schedule', 20); await d.caption('Prompts that run on a schedule'); await d.sleep(2300)
      await d.tab('Grid', 20); await d.caption('The week at a glance'); await d.sleep(2000)
      await d.tab('Machines', 20); await d.caption('Bots write to each other'); await d.sleep(2300)
      await d.tab('Activity', 20); await d.caption('What happened today'); await d.sleep(2200)
      await d.tab('Insights', 20); await d.caption('Which tools they use'); await d.sleep(2200)
      await d.tab('Usage', 20); await d.caption('What it would cost on the API'); await d.sleep(2600)
    },
  },
]
