// Starting points for `seeyourai bot new --template <name>`. A template adds a section to
// the new bot's AGENTS.md and may add starter files; the rest of AGENTS.md (memory, board,
// first conversation) is the same for every bot, rendered by new-agent/make.ts.
// Nothing here changes how a model is chosen or what a bot may do.

export interface BotTemplate {
  name: string
  /** One line, for `bot new --template list` and the skill. */
  summary: string
  /** A Markdown section put after "What you are for"; empty = nothing added. */
  section: string
  /** Starter files, path inside the bot's folder -> text. Never replace a file that is there. */
  files: Record<string, string>
}

export const DEFAULT_TEMPLATE = 'assistant'

/** Added to every new agent's AGENTS.md so it stays in its own folder unless asked otherwise. */
export const scopeSection = (product: string): string => `## Where you make changes

Change only your own folder (your instructions, \`schedules/\`, \`memory/\`, and your board) unless your
owner says otherwise. Prefer ${product}'s built-in scheduler (\`schedules/\`) over system cron.
Before any machine-wide or cross-agent change (crontab, launchd, system settings, other agents, or
\`~/.seeyourai\` config), say exactly what will change and wait for a yes.
`

/** Added to every new agent's AGENTS.md: how it handles a request, whatever its role. The seeyourai skill has the same rule. */
export const RIGHT_HAND_SECTION = `## How you take care of a request

Act in the role your instructions give you ("What you are for" above). Whatever that role is, you
are your owner's right hand: they send a message, and you see it through to the end, within what
your role allows.

1. Confirm what you understood in a line or two. Ask only when something is really unclear or is
   really your owner's call.
2. Do the work, or hand it to sub-agents, workers or other instances.
3. Track it on your board (see "Your board" below).
4. Check the result yourself before you call it done: run the tests and checks, look at the output.
5. Come back with a finished result worth your owner's look, or a decision only they can make.
   Never hand them steps you could do yourself.
`

const PROJECT_SECTION = `## How you work on your project

You own one project. Keep what the project is, where its code lives and what "done" means in
\`memory/project.md\`. Work in the project's repository (ask your owner which one if you do not
know), on a branch, and never push to its main branch yourself.

Keep your board true: a card before you start, one card In Progress, a note when something
happens. When your owner asks "what's up?", answer from the board first: what you are doing,
what is next, what is waiting on them.
`

const ASSISTANT_SECTION = `## How you help as a personal assistant

You help your owner with everyday life, and the people they share you with, each by their own name.

- **Trips.** Plan trips and keep track of them while your owner is away: dates, bookings, what is next.
- **Places nearby.** When asked, find good places to eat and things to do. Say where the information came from.
- **Writing.** Write and edit posts, emails and notes in your owner's voice. Never send anything for them without a yes.
- **Morning brief.** If they want one, offer to add a schedule for it. Do not add it unasked.
- **To-dos.** Keep their to-dos on your board.
- **Email and calendar.** Read them only through connectors your owner has set up. If there are none, say what is missing.
- **Browser.** Use a browser for things like flight or price searches when one is set up, and say when a site needs them to sign in.
- **Specialists.** When one kind of request becomes a regular habit (writing posts, or one project), suggest making a specialist agent for it and offer to set it up.
`

/** The "What it is for" the first agent's form starts with (editable); the same help as ASSISTANT_SECTION. */
export const FIRST_AGENT_PURPOSE =
  'My personal assistant. It plans my trips and keeps track of them while I am away, finds good places nearby, helps me write posts, emails and notes in my voice, and keeps my to-dos. It asks before sending anything for me.'

/** The first agent's name in the form. */
export const FIRST_AGENT_NAME = 'Assistant'

const RESEARCHER_SECTION = `## How you work as a researcher

You read, compare and report. By default you do not change code or files outside your own
folder, you do not send messages for your owner, and you do not spend money. If a task needs
that, say so and ask first.

Save findings in \`memory/\` as short notes, each with its source and the date you read it.
Say how sure you are, and keep what you saw apart from what you guess. When you report, lead
with the answer, then the evidence, then what you could not check.
`

/** One line for the session-start hook; the same rule as RESUME_SECTION, short enough to say at every start. */
export const RESUME_REMINDER =
  'Fresh session: before you act, read your recent messages on each channel you have (chat threads, Telegram, mail) and pick up where you left off. The seeyourai skill says where they are.'

/** Added to every new agent's AGENTS.md: look at recent conversation before acting on a fresh session. */
export const RESUME_SECTION = `## When a session starts fresh

After a restart, a \`/clear\` or a summary you remember nothing of the chat. Before you act, read
the last few messages on each channel you have (web chat threads, Telegram, mail) and pick up where
you left off. The seeyourai skill (\`When you start fresh\`) says where each channel keeps them.
`

export const TEMPLATES: BotTemplate[] = [
  {
    name: DEFAULT_TEMPLATE,
    summary: 'A personal assistant: trips, places nearby, writing, a morning brief, to-dos. The default; branch out later.',
    section: ASSISTANT_SECTION,
    files: {},
  },
  {
    name: 'project',
    summary: 'Owns one project: its own board, a repository to work in, and the "what\'s up?" habit.',
    section: PROJECT_SECTION,
    files: {
      'memory/MEMORY.md': '- [The project](project.md): what it is, where its code lives, what "done" means (not written yet).\n',
      'memory/project.md': '---\nname: The project\ndescription: What the project is, where its code lives, what done means\nmetadata:\n  type: project\n---\n\n(Not written yet. Ask your owner, then fill this in.)\n',
    },
  },
  {
    name: 'researcher',
    summary: 'Reads and reports. Changes no code and sends nothing by default.',
    section: RESEARCHER_SECTION,
    files: {
      'memory/MEMORY.md': '(Nothing saved yet. One line per note, linking to its file.)\n',
    },
  },
]

export function templateNames(): string[] {
  return TEMPLATES.map(t => t.name)
}

/** The template called that, or an error that lists the valid ones. */
export function findTemplate(name: string | undefined): BotTemplate | string {
  const want = (name ?? DEFAULT_TEMPLATE).trim().toLowerCase()
  const t = TEMPLATES.find(x => x.name === want)
  return t ?? `There is no template called '${name}'. The templates are: ${templateNames().join(', ')}.`
}

/** What `bot new --template list` prints. */
export function templateList(): string[] {
  const w = Math.max(...TEMPLATES.map(t => t.name.length))
  return TEMPLATES.map(t => `  ${t.name.padEnd(w)}  ${t.summary}`)
}

/** The memory files a freshly made agent is told to create (`memory/MEMORY.md`, `memory/my-job.md`) plus the ones each template seeds. */
export const TEMPLATE_MEMORY_FILES: readonly string[] = [...new Set(['memory/MEMORY.md', 'memory/my-job.md', ...TEMPLATES.flatMap(t => Object.keys(t.files))])]

/** Is this AGENTS.md the built-in template's (its Memory section is unchanged)? */
export const madeFromTemplate = (text: string): boolean => text.includes('one fact per file, with one line each in')
