// A command as its words, without running a shell.

import { basename } from 'node:path'

/** Words of a command as they are written, quotes and all. null = not plainly splittable. */
export function words(cmd: string): string[] | null {
  const re = /(?:'[^']*'|"(?:\\.|[^"\\])*"|\\.|[^\s'"\\])+/g
  return cmd.replace(re, '').trim() === '' ? (cmd.match(re) ?? []) : null
}

/** `VAR=value … claude flags`, which is all the checks below can judge. */
export function plainClaude(cmd: string): boolean {
  if (/[;|&<>\n`#]|\$/.test(cmd.replace(/\$(HOME\b|\{HOME\})/g, ''))) return false
  const run = words(cmd)?.find(w => !/^[A-Za-z_][A-Za-z0-9_]*=/.test(w))
  return /^claude[\w.-]*$/.test(basename((run ?? '').replace(/['"]/g, '')))
}
