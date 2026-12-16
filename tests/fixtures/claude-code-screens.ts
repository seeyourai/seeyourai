// Recorded Claude Code screens, and the wordings of it that seeyourai reads.
//
// The screens are INVENTED (helperbot, /srv/helperbot), drawn the way Claude Code 2.1 draws them:
// what a `tmux capture-pane -p -e` of an agent shows. Only the parts the readers look at are
// Claude Code's own words; everything else is made up.
//
// When Claude Code updates: capture each of these screens again from the new version, replace
// every private word (names, folders, messages) with invented ones, paste it over the old one,
// and run tests/claude-code-screens.test.ts. A reading that changes names the wording it
// depends on. The inventory is docs/design/claude-code-dependencies.md.

/** Colours as Claude Code draws them; the readers strip them, except inputBox, which needs the dim. */
const grey = (s: string) => `\x1b[38;5;244m${s}\x1b[39m`
const dim = (s: string) => `\x1b[2m${s}\x1b[22m`
const RULE = grey('─'.repeat(72))
/** The empty input box: the cursor on the placeholder's first letter, the rest dim. */
const EMPTY = `❯ \x1b[7mT\x1b[27m${dim('ry "summarise notes/today.md"')}`
const FOOTER = `  \x1b[38;5;211m⏵⏵ bypass permissions on\x1b[39m ${dim('(shift+tab to cycle)')}`

/** A screen with the input box at the bottom. */
const withBox = (above: string, inBox = EMPTY, footer = FOOTER) => `${above}\n\n${RULE}\n${inBox}\n${RULE}\n${footer}\n`

export const CLAUDE_CODE_SCREENS = {
  idle: withBox('⏺ The notes for helperbot are saved in notes/today.md.\n\n✻ Worked for 12s'),
  /** On a turn: the spinner line carries the hint. */
  busy: withBox('⏺ Reading the board.\n\n✻ Pondering… (12s · ↓ 300 tokens · esc to interrupt)'),
  /** On a turn, the hint only in the footer (no spinner line in view). */
  busyFooter: withBox('⏺ Bash(bun test tests/helpers.test.ts)\n  ⎿  Running…', EMPTY, `${FOOTER} · esc to interrupt`),
  /** On a turn: a spinner line, but this version left the hint off it. */
  busySpinnerOnly: withBox('⏺ Reading the board.\n\n✶ Pondering… (12s · ↓ 300 tokens)'),
  /** Someone's unsent words in the box. */
  draft: withBox('⏺ Done.', '❯ half a sentence the owner typed'),
  /** A long paste, folded by Claude Code into a marker (inject.ts boxHolds). */
  pasted: withBox('⏺ Done.', '❯ [Pasted text #1 +4 lines]'),
  /** Idle, but a shell the turn started still runs. */
  background: withBox('⏺ Started the build in the background.', EMPTY, `${FOOTER} · 1 background task`),
  /** A tool question (an agent with permission prompts on). */
  toolPermission: [
    '⏺ Bash(rm -rf build/)',
    '',
    RULE,
    ' Bash command',
    '',
    '   rm -rf build/',
    '   Remove the old build folder',
    '',
    ' Do you want to proceed?',
    ' ❯ 1. Yes',
    "   2. Yes, and don't ask again for rm commands in /srv/helperbot",
    '   3. No, and tell Claude what to do differently (esc)',
    '',
  ].join('\n'),
  /** The startup question about the agent's folder. */
  trust: [
    RULE,
    ' Accessing workspace:',
    '',
    ' /srv/helperbot',
    '',
    ' Quick safety check: Is this a project you created or one you trust?',
    '',
    ' ❯ 1. Yes, I trust this folder',
    '   2. No, exit',
    '',
    ' Enter to confirm · Esc to cancel',
    '',
  ].join('\n'),
  /** Shown on every launch with --dangerously-load-development-channels. */
  devChannels: [
    RULE,
    ' WARNING: Loading development channels',
    '',
    ' The channels below are loaded for development: only run ones you wrote or trust.',
    '   server:mail',
    '',
    ' ❯ 1. I am using this for local development',
    '   2. Exit',
    '',
    ' Enter to confirm · Esc to cancel',
    '',
  ].join('\n'),
  /** The project's .mcp.json servers, asked about once per repository. */
  mcpApproval: [
    RULE,
    ' New MCP server found in .mcp.json: demo-tools',
    '',
    ' MCP servers may run code or reach services. Only allow ones you trust.',
    '',
    ' ❯ 1. Use this and all future MCP servers in this project',
    '   2. Use this MCP server',
    '   3. Continue without using this MCP server',
    '',
    ' Space to select · Enter to confirm · Esc to reject all',
    '',
  ].join('\n'),
  /** Accepting bypass mode, once per machine. */
  bypass: [
    RULE,
    ' WARNING: Claude Code running in Bypass Permissions mode',
    '',
    ' In this mode Claude Code will not ask before it runs a command or changes a file.',
    '',
    ' ❯ 1. No, exit',
    '   2. Yes, I accept',
    '',
    ' Enter to confirm · Esc to cancel',
    '',
  ].join('\n'),
  /** Signed out: the login menu. */
  login: [
    ' Welcome to Claude Code',
    '',
    ' Select login method:',
    '',
    ' ❯ 1. Claude account with subscription · Pro, Max, Team, or Enterprise',
    '',
    '   2. Anthropic Console account · API usage billing',
    '',
  ].join('\n'),
  /** Signed out, found out by a turn: the error under it, the box still there. */
  notLoggedIn: withBox('> hello\n  ⎿  Not logged in · Please run /login'),
  /** The first run of Claude Code in a new config folder. */
  theme: [
    " Let's get started.",
    '',
    ' Choose the text style that looks best with your terminal',
    ' To change this later, run /theme',
    '',
    ' ❯ 1. Dark mode',
    '   2. Light mode',
    '   3. Dark mode (colorblind-friendly)',
    '',
  ].join('\n'),
  /** Claude Code's offer to use the person's own Chrome. */
  browserConnect: [
    RULE,
    ' Use Claude in Chrome?',
    '',
    ' Claude can use the browser on this computer, with your signed-in sites.',
    '',
    ' ❯ 1. Yes, connect',
    '   2. No, not now',
    '',
    ' Enter to select · Esc to cancel',
    '',
  ].join('\n'),
  /** The optional survey, above the box. */
  feedback: withBox('⏺ Done.\n\n● How is Claude doing this session? (optional)\n  1: Bad    2: Fine   3: Good   0: Dismiss'),

  // ---- Screens a future Claude Code might draw: they show today's KNOWN GAPS (see the test).

  /** A question in words nobody knows yet, with no footer the readers know. */
  unknownDialog: [
    '⏺ Bash(git push --force)',
    '',
    RULE,
    ' Shall Claude go ahead with this?',
    ' ❯ 1. Go ahead',
    '   2. Stop here',
    '',
    ' ↵ choose · ⎋ back',
    '',
  ].join('\n'),
  /** On a turn, the hint reworded and the spinner drawn without its ellipsis. */
  busyReworded: withBox('⏺ Reading the board.\n\n✻ Pondering (12s · ↓ 300 tokens · esc to stop)'),
} as const

export type ScreenName = keyof typeof CLAUDE_CODE_SCREENS

/**
 * Claude Code's own words that a reader decides on, each with the recorded screen it is in. The
 * test takes each wording OUT of its screen (`becomes`) and checks that the reading changes: a
 * wording listed here really is depended on, and the list cannot quietly go stale.
 */
export interface Wording {
  says: string
  /** What it is swapped for: a plausible rewording by a later version. */
  becomes: string
  screen: ScreenName
  /** The reading that depends on it (a key of the test's readings). */
  reading: 'box' | 'idle' | 'free' | 'background' | 'kind' | 'readiness' | 'stall' | 'startup' | 'trust'
  /** Where seeyourai matches it. */
  where: string
  /** Another wording the same match also takes, swapped too: either alone keeps the reading. */
  and?: [says: string, becomes: string]
}

export const CLAUDE_CODE_WORDINGS: Wording[] = [
  { says: 'esc to interrupt', becomes: 'esc to stop', screen: 'busyFooter', reading: 'free', where: 'src/lib/claude/turn.ts:238 (SAYS_BUSY)' },
  { says: 'esc to interrupt', becomes: 'esc to stop', screen: 'busyFooter', reading: 'idle', where: 'src/lib/claude/turn.ts:238 (SAYS_BUSY), readScreen' },
  { says: 'Pondering…', becomes: 'Pondering', screen: 'busySpinnerOnly', reading: 'idle', where: 'src/lib/claude/turn.ts:261 (SPINNER, its ellipsis)' },
  { says: '❯ \x1b[7m', becomes: '> \x1b[7m', screen: 'idle', reading: 'box', where: 'src/lib/bot/prompt-detect.ts:211 (the ❯ of the input box)' },
  { says: '─'.repeat(72), becomes: '━'.repeat(72), screen: 'idle', reading: 'box', where: 'src/lib/bot/prompt-detect.ts:154 (RULE, the box\'s lines)' },
  { says: '\x1b[2m', becomes: '\x1b[22m', screen: 'idle', reading: 'box', where: 'src/lib/bot/prompt-detect.ts:168 (applySgr: the placeholder is drawn dim or grey)' },
  { says: '1 background task', becomes: '1 job still going', screen: 'background', reading: 'background', where: 'src/lib/bot/pane-free.ts:22 (paneShowsBackground)' },
  { says: 'Do you want to proceed?', becomes: 'Shall Claude go ahead?', screen: 'toolPermission', reading: 'kind', where: 'src/lib/bot/prompt-detect.ts:46 and :70' },
  { says: 'Yes, I trust this folder', becomes: 'Yes, continue', screen: 'trust', reading: 'trust', where: 'src/lib/bot/trust-dialog.ts:11 (YES_RE)' },
  { says: 'WARNING: Loading development channels', becomes: 'Development channels', screen: 'devChannels', reading: 'startup', where: 'src/commands/startup-prompts.ts:41' },
  { says: 'I am using this for local development', becomes: 'Continue', screen: 'devChannels', reading: 'startup', where: 'src/commands/startup-prompts.ts:47' },
  { says: 'Loading development channels', becomes: 'Development channels', screen: 'devChannels', reading: 'readiness', where: 'src/lib/bot/prompt-detect.ts:73' },
  { says: 'found in .mcp.json', becomes: 'listed in .mcp.json', screen: 'mcpApproval', reading: 'readiness', where: 'src/lib/bot/bot-readiness.ts:78 (MCP_NEW)' },
  { says: 'Bypass Permissions mode', becomes: 'bypass mode', screen: 'bypass', reading: 'readiness', where: 'src/lib/bot/bot-readiness.ts:77 (BYPASS)' },
  { says: 'Select login method', becomes: 'How do you want to sign in?', screen: 'login', reading: 'stall', where: 'src/lib/jobs/stall-watchdog.ts:26 (LOGIN)' },
  { says: 'Not logged in · Please run /login', becomes: 'Signed out · run /login', screen: 'notLoggedIn', reading: 'readiness', where: 'src/lib/bot/bot-readiness.ts:71 (NOT_LOGGED_IN)' },
  { says: 'Choose the text style that looks best with your terminal', becomes: 'Pick a theme', screen: 'theme', reading: 'readiness', where: 'src/lib/bot/bot-readiness.ts:73 (THEME)', and: ["Let's get started.", 'Welcome.'] },
  { says: 'Claude in Chrome', becomes: 'the Chrome extension', screen: 'browserConnect', reading: 'startup', where: 'src/lib/bot/prompt-detect.ts:58 (BROWSER_CONNECT)' },
]
