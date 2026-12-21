// An agent session must never block on Claude Code's own question tool (AskUserQuestion): the
// question sits in the terminal, the agent stops, and the owner, who is in the dashboard chat or on
// Telegram, has to open the terminal to answer. So every agent's launch denies the tool, and the
// channel's instructions say to ask in the chat (the web channel's `ask` card, or a plain question).
//
// Added to the LAUNCH command only; BOT_CMD as the owner wrote it is never changed, and the
// owner's own --disallowedTools / --settings stay as written (Claude Code adds up repeated
// --disallowedTools flags). Not added to an ad-hoc terminal session or a job: they do not go
// through this launch. An agent already running gets it at its next restart.

import { cmdArgs } from './command.ts'

export const TERMINAL_QUESTION_TOOL = 'AskUserQuestion'

/** Does the launch already deny the tool (its own --disallowedTools names it)? */
export function deniesTerminalQuestion(botCmd: string): boolean {
  const args = cmdArgs(botCmd)
  return args.some((a, i) => {
    const v = a === '--disallowedTools' || a === '--disallowed-tools' ? args.slice(i + 1).join(' ') : /^--disallowed-?tools=/.test(a) ? a.slice(a.indexOf('=') + 1) : ''
    return v.split(/\s--/)[0]!.split(/[\s,]+/).some(t => t === TERMINAL_QUESTION_TOOL)
  })
}

/** The launch command with the terminal question tool denied, everything else as it was. */
export function noTerminalQuestionLaunchCmd(botCmd: string): string {
  if (deniesTerminalQuestion(botCmd)) return botCmd
  return `${botCmd} --disallowedTools ${TERMINAL_QUESTION_TOOL}`
}
