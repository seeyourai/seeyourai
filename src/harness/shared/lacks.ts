// What a program does not do for an agent, in the Settings page's words (docs/AGENT-TOOLS.md, "what works"). Pure.

import type { Lack } from '../adapter.ts'

export const TELEGRAM: Lack = { key: 'telegram', text: 'Telegram stops working for this agent.' }
export const USAGE: Lack = { key: 'usage', text: 'Cost, token use, plan limits and the signed-out alert are not shown.' }
export const PROMPTS: Lack = { key: 'prompts', text: 'Permission prompts do not reach the chat.' }

/** The words the permissions page says for a program whose own launch flags set what it may do. */
export const ownPermissions = (label: string, anchor: string): string =>
  `This agent runs ${label}, not Claude Code: its own launch flags set what it may do (docs/AGENT-TOOLS.md#${anchor}), and auto mode does not apply. It is not changed here.`
