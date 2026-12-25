// The example machines the dashboard pictures are taken on. Each is a made-up seeyourai home
// (bots, logs, mail, transcripts) and stand-ins for the tools the dashboard asks about the
// machine, built by stages/<module>.ts inside a dashboard process of its own (lib/stage.ts).
//
// This file only names them, so the scene list and its test can read it without starting
// anything. A stage runs alone: the next one starts when the last one has stopped, so two
// stages may share a port. The port is fixed because some pages show it, and it is never a
// real dashboard's (4300-4302) nor the demo kit's (4390).

import { mkdirSync, writeFileSync } from 'node:fs'
import { findHeadlessShell } from '../../src/browser/agent-browser.ts'

/**
 * The agent browser's chrome-headless-shell, found with the real home: the stage's own HOME is a
 * throwaway folder, so it could not look there. SEEYOURAI_BROWSER_BIN wins when set.
 */
function headlessShell(): string {
  try {
    return process.env.CHECK_BROWSER || findHeadlessShell()
  } catch {
    return ''
  }
}

export interface StageDef {
  /** stages/<module>.ts; the stage's own name when absent. */
  module?: string
  /** Handed to the module's serve(): a variant of the same machine. */
  arg?: string
  /** The made-up host's name: what hostname() and the stand-ins answer. */
  host: string
  port: number
  /** Extra environment for the dashboard's process, given the stage's folder. */
  env?: (root: string) => Record<string, string>
  /** Requests every picture on this stage answers with this JSON (URL globs, as Shot.answer); a shot's own answer wins. */
  answer?: Record<string, unknown>
  about: string
}

/**
 * The Computers page's Brain folder card shows the stage's own home (~/bots, ~/.seeyourai/brain), which the media
 * tool's private-path check rejects. Every stage that shows that page answers it with an invented folder instead.
 */
export const DEMO_BRAIN_FOLDER: Record<string, unknown> = {
  '**/api/brain-folder': { path: '~/demo', source: 'config', exists: true, isGitRepo: true, remote: null, contents: { bots: 2, boards: 1, skills: 2 }, homes: [{ path: '~/demo', count: 2, isGitRepo: true, agents: ['helperbot', 'gardenbot'] }], canChange: true },
}

export const STAGES = {
  demo: { host: 'demo-mac', port: 4391, about: 'the made-up agents of examples/demo/seed, their mail, chats and a month of usage' },
  // Its own machine, so the jobs are not in the other pictures.
  usage: { module: 'demo', arg: 'jobs', host: 'demo-mac', port: 4391, about: 'the demo machine, with finished jobs that ran on demo-linux' },
  // Not 'home': the folder's name shows in bot paths, and /home/... reads as a home folder.
  bots: { module: 'home', host: 'demo-host', port: 4396, env: () => ({ SEEYOURAI_DASHBOARD_HOSTS: 'demo-host' }), about: 'three agents (one deaf to Telegram, one that crashed), mail between them, two other computers' },
  'no-bots': { module: 'home', arg: 'empty', host: 'demo-host', port: 4398, about: 'no agent yet, every machine check passing' },
  'only-steward': { module: 'home', arg: 'steward', host: 'demo-host', port: 4398, about: 'signed in, and the Steward is the only agent: its first message is in its chat' },
  'no-bots-peers': { module: 'home', arg: 'empty-peers', host: 'demo-host', port: 4398, env: () => ({ SEEYOURAI_DASHBOARD_HOSTS: 'demo-host' }), about: 'no agent here yet, agents on two other computers' },
  board: { module: 'home', arg: 'board', host: 'demo-host', port: 4396, env: () => ({ SEEYOURAI_DASHBOARD_HOSTS: 'demo-host' }), about: "helperbot's Board: a to-do list, two things on it for you" },
  'remote-tabs': { module: 'home', arg: 'remote-tabs', host: 'demo-host', port: 4396, env: () => ({ SEEYOURAI_DASHBOARD_HOSTS: 'demo-host' }), about: "codebot on demo-mac, its Board and Schedules read through this computer" },
  'long-queue': { module: 'home', arg: 'long-queue', host: 'demo-host', port: 4396, env: () => ({ SEEYOURAI_DASHBOARD_HOSTS: 'demo-host' }), about: "researchbot with one thing in hand and a long queue (18 cards)" },
  'canvas-a2ui': { module: 'home', arg: 'canvas-a2ui', host: 'demo-host', port: 4396, env: () => ({ SEEYOURAI_DASHBOARD_HOSTS: 'demo-host' }), about: "helperbot's canvas holds an A2UI surface: two numbers and three things to tap" },
  'canvas-full-chat': { module: 'home', arg: 'canvas-full-chat', host: 'demo-host', port: 4397, env: () => ({ SEEYOURAI_DASHBOARD_HOSTS: 'demo-host' }), about: "helperbot shows a new canvas item or opens its Board while Talk is full screen" },
  'canvas-tap-phone': { module: 'home', arg: 'canvas-a2ui', host: 'demo-host', port: 4396, env: () => ({ SEEYOURAI_DASHBOARD_HOSTS: 'demo-host' }), about: "helperbot's canvas holds an A2UI surface and a tap on it will be made (phone): its own machine, so the tap is not in the other pictures" },
  'canvas-questions-one-phone': { module: 'home', arg: 'canvas-questions', host: 'demo-host', port: 4396, env: () => ({ SEEYOURAI_DASHBOARD_HOSTS: 'demo-host' }), about: "helperbot's canvas holds three questions with two buttons each, and one will be answered (phone): its own machine, so the taps are not in the other pictures" },
  'canvas-questions-two-phone': { module: 'home', arg: 'canvas-questions', host: 'demo-host', port: 4396, env: () => ({ SEEYOURAI_DASHBOARD_HOSTS: 'demo-host' }), about: "helperbot's canvas holds three questions with two buttons each, and one will be answered (phone): its own machine, so the taps are not in the other pictures" },
  'canvas-questions-one-desktop': { module: 'home', arg: 'canvas-questions', host: 'demo-host', port: 4396, env: () => ({ SEEYOURAI_DASHBOARD_HOSTS: 'demo-host' }), about: "helperbot's canvas holds three questions with two buttons each, and one will be answered (desktop): its own machine, so the taps are not in the other pictures" },
  'canvas-questions-two-desktop': { module: 'home', arg: 'canvas-questions', host: 'demo-host', port: 4396, env: () => ({ SEEYOURAI_DASHBOARD_HOSTS: 'demo-host' }), about: "helperbot's canvas holds three questions with two buttons each, and two will be answered (desktop): its own machine, so the taps are not in the other pictures" },
  'canvas-call-phone': { module: 'home', arg: 'canvas-a2ui', host: 'demo-host', port: 4396, env: () => ({ SEEYOURAI_DASHBOARD_HOSTS: 'demo-host' }), about: "helperbot's canvas holds an A2UI surface while a Live call is on screen (phone)" },
  'canvas-tap-desktop': { module: 'home', arg: 'canvas-a2ui', host: 'demo-host', port: 4396, env: () => ({ SEEYOURAI_DASHBOARD_HOSTS: 'demo-host' }), about: "helperbot's canvas holds an A2UI surface and a tap on it will be made (desktop): its own machine, so the tap is not in the other pictures" },
  'canvas-stale-phone': { module: 'home', arg: 'canvas-stale', host: 'demo-host', port: 4396, env: () => ({ SEEYOURAI_DASHBOARD_HOSTS: 'demo-host' }), about: "helperbot's canvas was set two hours ago (phone): the stale mark and Refresh" },
  'canvas-resize-desktop': { module: 'home', arg: 'canvas-a2ui', host: 'demo-host', port: 4397, env: () => ({ SEEYOURAI_DASHBOARD_HOSTS: 'demo-host' }), about: "helperbot's canvas holds an A2UI surface and the two panels will be dragged (desktop): its own machine, so the drags are not in the other pictures" },
  'canvas-stale-desktop': { module: 'home', arg: 'canvas-stale', host: 'demo-host', port: 4396, env: () => ({ SEEYOURAI_DASHBOARD_HOSTS: 'demo-host' }), about: "helperbot's canvas was set two hours ago (desktop): the stale mark and Refresh" },
  'canvas-work': { module: 'home', arg: 'canvas-work', host: 'demo-host', port: 4396, env: () => ({ SEEYOURAI_DASHBOARD_HOSTS: 'demo-host' }), about: "helperbot's canvas shows what everyone is working on (example 1 of the skill)" },
  'canvas-throughput': { module: 'home', arg: 'canvas-throughput', host: 'demo-host', port: 4396, env: () => ({ SEEYOURAI_DASHBOARD_HOSTS: 'demo-host' }), about: "helperbot's canvas shows cards finished per day and the pace (example 2 of the skill)" },
  'canvas-decision': { module: 'home', arg: 'canvas-decision', host: 'demo-host', port: 4396, env: () => ({ SEEYOURAI_DASHBOARD_HOSTS: 'demo-host' }), about: "helperbot's canvas holds one decision: a question, the numbers before and after, what Yes does, a link, and two Buttons" },
  'card-preview': { module: 'home', arg: 'card-preview', host: 'demo-host', port: 4396, env: () => ({ SEEYOURAI_DASHBOARD_HOSTS: 'demo-host' }), about: "helperbot's Chat names two cards (TASK-2, TASK-3): a click opens the card as a preview in the side pane" },
  'canvas-view': { module: 'home', arg: 'canvas-view', host: 'demo-host', port: 4396, env: () => ({ SEEYOURAI_DASHBOARD_HOSTS: 'demo-host' }), about: "helperbot's canvas shows its Board, a page of this dashboard" },
  'broken-bot': { host: 'demo-host', port: 4398, about: 'a crash loop, an agent signed out of Claude, a deaf one, a stopped one and a healthy one' },
  computers: { answer: DEMO_BRAIN_FOLDER, host: 'demo-host', port: 4392, about: 'this computer, one that answers, one offline since 3h 5m, one hidden' },
  'ai-setup': { module: 'computers', answer: DEMO_BRAIN_FOLDER, arg: 'ai-setup', host: 'demo-host', port: 4392, about: 'the Computers page with example AI tool inventory and plan usage' },
  insights: { module: 'computers', answer: DEMO_BRAIN_FOLDER, arg: 'insights', host: 'demo-host', port: 4393, about: 'the Computers page with example specs, disk and the space seeyourai uses per agent' },
  'worker-management': { module: 'computers', answer: DEMO_BRAIN_FOLDER, arg: 'workers', host: 'demo-host', port: 4392, about: 'the Computers page with an enrolled worker instance' },
  'overview': { module: 'computers', answer: DEMO_BRAIN_FOLDER, arg: 'overview', host: 'demo-host', port: 4385, about: 'the Computers overview: this computer and two workers (one busy with a job, one idle), each with a week of jobs' },
  'computers-busy': { module: 'computers', answer: DEMO_BRAIN_FOLDER, arg: 'busy', host: 'demo-host', port: 4385, about: 'the overview with how busy each computer is: demo-linux full with six jobs, demo-laptop off for a night, demo-new joined 25 minutes ago' },
  'claude-cloud': { module: 'computers', answer: DEMO_BRAIN_FOLDER, arg: 'claude-cloud', host: 'demo-host', port: 4385, about: 'the overview with two Claude cloud accounts: one with two jobs running and three sessions to clear, one with nothing running' },
  'switched-off': { module: 'computers', answer: DEMO_BRAIN_FOLDER, arg: 'switched-off', host: 'demo-host', port: 4386, about: 'the cloud overview with computers switched off for jobs: a worker with a job still running, an idle worker and one cloud account' },
  'one-machine': { module: 'computers', answer: DEMO_BRAIN_FOLDER, arg: 'one-machine', host: 'demo-host', port: 4392, about: 'a computer that is also a worker (named laptop-worker): one card, the machine known by its node id' },
  'two-cards': { module: 'computers', answer: DEMO_BRAIN_FOLDER, arg: 'two-cards', host: 'demo-host', port: 4392, about: 'the same machine from a computer that gives no machine id: a computer card and a worker card apart' },
  'signin-main': { module: 'signin', arg: 'main', host: 'demo-host', port: 4392, env: () => ({ SEEYOURAI_DASHBOARD_HOSTS: 'demo-host' }), about: 'a main computer with a PIN and a signed-in owner, for the sign-in page another device sees' },
  'signin-worker': { module: 'signin', arg: 'worker', host: 'demo-host', port: 4392, env: () => ({ SEEYOURAI_DASHBOARD_HOSTS: 'demo-host' }), about: 'a worker for another computer, with no agents of its own and nobody signed in' },
  'signin-worker-agents': { module: 'signin', arg: 'worker-agents', host: 'demo-host', port: 4392, env: () => ({ SEEYOURAI_DASHBOARD_HOSTS: 'demo-host' }), about: 'a worker for another computer that has an agent of its own' },
  'worker-busy': { module: 'computers', answer: DEMO_BRAIN_FOLDER, arg: 'worker-busy', host: 'demo-host', port: 4392, about: 'an example worker refusing maintenance while running a job' },
  'worker-signin-off': { module: 'computers', answer: DEMO_BRAIN_FOLDER, arg: 'worker-signin-off', host: 'demo-host', port: 4392, about: 'sign-in is not required here, a PIN is set and the example owner is signed in: Add worker asks to require it' },
  'worker-no-pin': { module: 'computers', answer: DEMO_BRAIN_FOLDER, arg: 'worker-no-pin', host: 'demo-host', port: 4392, about: 'sign-in is not required here and nothing to sign in with is set up: Add worker shows the terminal command for a PIN' },
  'local-jobs': { module: 'computers', answer: DEMO_BRAIN_FOLDER, arg: 'local-jobs', host: 'demo-host', port: 4392, about: 'an example computer that runs jobs itself: switched on (Auto), trusted, two runs' },
  'whats-new': { host: 'demo-host', port: 4392, env: () => ({ SEEYOURAI_DASHBOARD_HOSTS: 'demo-host' }), about: 'two agents, an update on offer for this computer and for another, demo-mac' },
  fixes: { host: 'demo-host', port: 4398, env: () => ({ SEEYOURAI_DASHBOARD_HOSTS: 'demo-host' }), about: 'a running agent and a stopped one, both on Telegram' },
  'talk-http': { host: 'demo-host', port: 4399, env: () => ({ SEEYOURAI_DASHBOARD_HOSTS: 'demo-host' }), about: 'a Claude agent and a local-model agent, opened over plain http' },
  'new-agent-signed-in': { module: 'new-bot', arg: 'signed-in', host: 'demo-host', port: 4393, about: 'no agent yet, signed in to Claude' },
  'new-agent-signed-out': { module: 'new-bot', arg: 'signed-out', host: 'demo-host', port: 4393, about: 'no agent yet, not signed in to Claude' },
  'new-agent-codex': { module: 'new-bot', arg: 'codex', host: 'demo-host', port: 4393, about: 'no agent yet, Codex available in Runs on' },
  'schedule-runs': { host: 'demo-host', port: 4394, about: 'two agents with twelve schedules: ran, no reply, an error, never reached, a quiet check, a check error, one paused, one ended, and two one-time; one has a prompt and options' },
  'schedule-dreaming': { host: 'demo-host', port: 4394, about: 'four agents with a memory folder: the built-in nightly memory pass on (one pass finished, one hit a logged-out error), skipped for an agent with its own, and off for a locked-down one' },
  'schedule-timeline': { host: 'demo-host', port: 4394, about: 'two agents whose schedules fired this afternoon: a morning brief, a sprinkler check every five minutes, a compost reminder that was skipped' },
  'calendar-events': { host: 'demo-host', port: 4395, about: "helperbot's week: desk hours 9 to 5, a club meeting on the first Wednesday, bins every two weeks" },
  'calendar-crowded': { host: 'demo-host', port: 4395, about: 'twelve agents with heartbeats, nightly memory work and a weekly insight, ten schedules of their own, and two runs that went wrong' },
  'talk-open': { host: 'demo-host', port: 4397, about: 'three agents, one on another computer, and a chat beside Telegram, mail and schedules' },
  'home-channels': { host: 'demo-host', port: 4397, about: 'three agents whose last word was on Telegram, mail and web chat, and another computer with two more' },
  antigravity: { host: 'demo-host', port: 4397, about: 'a Claude Code agent, and one on the Antigravity CLI that is on a turn' },
  'harness-switch': { host: 'demo-host', port: 4397, about: 'a Claude Code agent on Telegram whose CLAUDE.md has @imports, on a computer with Claude Code, Antigravity and Grok Build but no Ollama' },
  grok: { host: 'demo-host', port: 4397, about: 'a Claude Code agent, and one on Grok Build that is on a turn' },
  ollama: { host: 'demo-host', port: 4397, about: 'a Claude Code agent, and one on Ollama with a stand-in Ollama listing three models' },
  'chat-media': { host: 'demo-host', port: 4388, env: () => ({ SEEYOURAI_MEDIA_FFMPEG: Bun.which('ffmpeg') ?? '' }), about: 'one agent whose chat has an album of four pictures, a short video and a PDF' },
  'chat-shared': { host: 'demo-host', port: 4388, env: () => ({ SEEYOURAI_MEDIA_FFMPEG: Bun.which('ffmpeg') ?? '' }), about: 'one agent whose chat has photos, a video, files and links for the Shared view' },
  'telegram-media': { host: 'demo-host', port: 4388, about: "one agent whose Telegram messages carry pictures and a PDF, and one file that was cleared" },
  'chat-status': { host: 'demo-host', port: 4388, about: 'one agent with a short chat, to send a message into: the sending, working and not-sent signs' },
  'chat-ticks': { host: 'demo-host', port: 4388, about: 'one agent with a short chat about a garden: ticks on the messages (picked up, reached, waiting) and the working row' },
  'chat-ticks-offline': { module: 'chat-ticks', arg: 'offline', host: 'demo-host', port: 4388, about: 'the same chat while the agent is down: the last two messages were saved and are waiting' },
  'chat-turns': { host: 'demo-host', port: 4388, about: 'one agent that answered a request about a garden plan in six minutes, with a picture, a file and a pull request' },
  'chat-turns-working': { module: 'chat-turns', arg: 'working', host: 'demo-host', port: 4388, about: 'the same request while the agent is still on it, three minutes in' },
  'chat-turns-stopped': { module: 'chat-turns', arg: 'stopped', host: 'demo-host', port: 4388, about: 'the same request ending without an answer: the model failed on it' },
  'chat-turns-stopped-elsewhere': { module: 'chat-turns', arg: 'stopped-elsewhere', host: 'demo-host', port: 4388, about: 'the same request stopped from another device: the computer noted the stop, this browser pressed nothing' },
  'chat-turns-lost': { module: 'chat-turns', arg: 'lost', host: 'demo-host', port: 4388, about: 'the same request whose session ended mid-turn, as the computer noted it' },
  'chat-turns-open': { module: 'chat-turns', arg: 'open', host: 'demo-host', port: 4388, about: 'the same request the computer notes as still running while the agent looks idle' },
  'chat-reply': { host: 'demo-host', port: 4388, about: 'one agent with a short chat that has a reply from each side, to start another reply in' },
  'chat-controls': { host: 'demo-host', port: 4386, about: 'one agent whose chat has reactions, a quoted reply, an album and background lines' },
  'chat-edit': { host: 'demo-host', port: 4388, about: 'one agent with a short chat that has an edited message from Alex' },
  reports: { host: 'demo-host', port: 4388, about: 'two agents with written reports, one of them with a table' },
  unread: { host: 'demo-host', port: 4388, about: 'four agents that each said something not read yet: a short text, a picture, a question card and a file' },
  'chat-decision': { host: 'demo-host', port: 4388, about: 'one agent that wrote a newsletter piece and asks, in the chat, whether to post it: a decision card with two choices' },
  'chat-code': { host: 'demo-host', port: 4388, about: 'one agent whose reply has inline code and a highlighted TypeScript block' },
  'chat-textfile': { host: 'demo-host', port: 4388, about: 'one agent that sent a Markdown file and a Python file in the chat: their previews' },
  'chat-html-attachment': { host: 'demo-host', port: 4388, about: 'one agent that sent a seedling tracker as an HTML attachment' },
  'canvas-markdown': { module: 'chat-textfile', arg: 'canvas', host: 'demo-host', port: 4388, about: "helperbot's canvas holds a Markdown part: a short plan with a heading, list, table, quote and code" },
  'chat-markdown': { host: 'demo-host', port: 4388, about: 'one agent whose reply is Markdown: heading, lists, a table, a quote, inline code and a code block' },
  'chat-why': { host: 'demo-host', port: 4388, about: "one agent that answered /why with a Sources block: a note and a skill that exist, a note that does not, and a guess" },
  'chat-wide-content': { module: 'chat-markdown', arg: 'wide', host: 'demo-host', port: 4388, about: 'one agent with wide messages and a long mail subject' },
  'call-speed': { host: 'demo-host', port: 4388, about: 'one agent with a short spoken chat, and how fast this computer heard each answer: its last turns on two versions' },
  'talk-caption': { module: 'home', arg: 'long-caption', host: 'demo-host', port: 4396, env: () => ({ SEEYOURAI_DASHBOARD_HOSTS: 'demo-host' }), about: "helperbot's last reply is a long summary of a sample run, so a call on the chat can show the whole of it" },
  // A brand pack with a short name: the pack's folder is written into the stage's own folder.
  'brand-short': { module: 'home', host: 'demo-host', port: 4396, env: root => {
    const pack = `${root}/brand-pack`
    mkdirSync(pack, { recursive: true })
    writeFileSync(`${pack}/brand.json`, JSON.stringify({ id: 'helperbox', name: 'Helperbox', tagline: 'your helpers', accent: { from: '#2563eb', to: '#06b6d4' } }))
    writeFileSync(`${pack}/icon.svg`, '<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 512 512"><rect width="512" height="512" rx="112" fill="#2563eb"/><circle cx="256" cy="256" r="110" fill="#fff"/></svg>')
    return { SEEYOURAI_DASHBOARD_HOSTS: 'demo-host', SEEYOURAI_BRAND: pack }
  }, about: 'the same three agents under a brand pack named Helperbox (a short name)' },
  package: { host: 'demo-host', port: 4388, about: 'one agent with instructions, two skills of its own (one loses front matter keys, one is left out), a memory note, an MCP server with a token in its settings, and a shared tier; the owner signed in' },
  skills: { host: 'demo-host', port: 4388, about: "one agent with a skills library in the brain: one skill on for it, two off, and a skill of its own" },
  history: { host: 'demo-host', port: 4388, about: "one agent's History tab: web chat, Telegram, mail, a schedule and a work session in one timeline" },
  'chat-history': { host: 'demo-host', port: 4388, about: 'one agent whose chat is 148 messages over five days, to scroll back through' },
  capacity: {
    host: 'demo-host', port: 4395, about: 'three agents and their sub-agents, by model and depth, and the plan meter',
    // tools/capacity/stage.ts keeps its home one folder down.
    env: root => ({ HOME: `${root}/home`, SEEYOURAI_HOME: `${root}/home/.seeyourai`, SEEYOURAI_TEST_HOME: `${root}/home/.seeyourai`, CLAUDE_CONFIG_DIR: `${root}/home/.claude` }),
  },
  'bot-groups': { host: 'demo-host', port: 4391, about: 'gardenbot is the lead; groups Home (helperbot) and Projects (tripbot); kitebot in none, under Other agents' },
  boards: { host: 'demo-host', port: 4389, about: 'the shared default board (HOME, helperbot), a board "code" (CODE) that codebot works on, and researchbot still on its own old backlog/ (RES)' },
  'brain-folder': { host: 'demo-host', port: 4389, about: 'helperbot, and a brain folder ~/demo-brain from config: a git repo with an example remote, 2 agents, 1 board, 2 skills' },
  'own-responsibility': { module: 'brain-folder', arg: 'own-resp', host: 'demo-host', port: 4389, about: 'helperbot on an example Mac, with the "agents answer for themselves in macOS warnings" switch turned on' },
  'old-builds': { module: 'brain-folder', arg: 'old-builds', host: 'demo-host', port: 4389, about: 'helperbot on an example computer with six old builds (5 MB each) in the runtime folder; the newest is current' },
  'brain-folder-missing': { module: 'brain-folder', arg: 'missing', host: 'demo-host', port: 4389, about: 'helperbot, and no brain folder set: the default one, which is not there' },
  'brain-where': { module: 'brain-folder', arg: 'where', host: 'demo-host', port: 4389, about: 'helperbot and notesbot live in ~/Development/example-brain, a git repo; the brain folder is not set, so new agents go to ~/.seeyourai/brain, which is not a git repo' },
  'lead-bot': { host: 'demo-host', port: 4389, about: 'gardenbot is the lead agent, helperbot is shown as "Garden helper" (letters GH), tripbot is plain' },
  'terminal-attach': { host: 'demo-host', port: 4389, about: 'helperbot running with a short pane, and the command to open its tmux session on this computer' },
  'terminal-full': { host: 'demo-host', port: 4389, about: 'helperbot stopped at a question with a picker, for the full terminal; sign-in off, so every device has it' },
  'browser-view': { host: 'demo-host', port: 4391, env: () => ({ SEEYOURAI_BROWSER_BIN: headlessShell() }), about: 'helperbot with a live headless browser viewing an example order page, owner session signed in' },
  'browser-controls': { module: 'browser-view', arg: 'slides', host: 'demo-host', port: 4391, env: () => ({ SEEYOURAI_BROWSER_BIN: headlessShell() }), about: 'helperbot showing an example slide in the live browser with standing controls' },
  'browser-note': { module: 'browser-view', arg: 'notes', host: 'demo-host', port: 4391, env: () => ({ SEEYOURAI_BROWSER_BIN: headlessShell() }), about: 'helperbot with a live browser on an example order page, one numbered note pinned on it' },
  'maintainer': { module: 'lead-bot', arg: 'maintainer', host: 'demo-host', port: 4391, about: 'the agents of `lead-bot` and this computer\'s Steward, steward@demo-host' },
  'lead-bot-scope': { module: 'lead-bot', arg: 'scope', host: 'demo-host', port: 4391, about: 'gardenbot is the lead agent with full scope, and has asked to change the model of Garden helper and tripbot to sonnet' },
  'lead-bot-check': { module: 'lead-bot', arg: 'check', host: 'demo-host', port: 4391, about: 'the agents of `lead-bot`, and Garden helper has a low-disk schedule whose when: check waits for the owner\'s OK' },
  settings: { host: 'demo-host', port: 4389, about: 'agents in their own colours, and Telegram set up on one, off on another' },
  'picture-image': { module: 'settings', arg: 'picture-image', host: 'demo-host', port: 4387, about: "alphabot's picture is an uploaded image, and a short chat shows it in the sidebar, the Talk header and the thread" },
  'own-avatar': { module: 'settings', arg: 'own-avatar', host: 'demo-host', port: 4389, about: 'four agents with a picture each; helperbot wears a model of its own (the skeleton buddy), alphabot Eye-bot' },
  renamed: { module: 'settings', arg: 'renamed', host: 'demo-host', port: 4389, about: 'helperbot renamed: every page shows it as "Garden helper", its ID (folder, mail address) still helperbot' },
  rules: { module: 'settings', arg: 'rules', host: 'demo-host', port: 4389, about: "helperbot with plain rules in AGENTS.md, an auto permission setting and one id on its Telegram allow list" },
  about: { module: 'settings', arg: 'about', host: 'demo-host', port: 4389, about: 'helperbot with a one-line description and ## Purpose / ## Personality in AGENTS.md' },
  'started-from': { module: 'settings', arg: 'started-from', host: 'demo-host', port: 4389, about: 'this computer runs 2026.12.22; betabot started on 2026.12.20 (flagged), alphabot on 2026.12.22' },
} as const satisfies Record<string, StageDef>

export type StageName = keyof typeof STAGES
