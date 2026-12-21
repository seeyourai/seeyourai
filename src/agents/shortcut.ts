// A bot's shortcut: a `<bot>` command next to `seeyourai` that runs `seeyourai bot run <bot>`.
// Where it goes, making and removing it, and the note of where it went.

import { devCliRun } from '../lib/core/dev-run.ts'
import { existsSync } from 'node:fs'
import { chmod, lstat, mkdir, readFile, readlink, rm, unlink, writeFile } from 'node:fs/promises'
import { basename, dirname, isAbsolute, join } from 'node:path'
import { isCompiledPath } from '../lib/core/harness-root.ts'
import { assertBotName } from './declaration.ts'

/** Where `<bot>` shortcuts go: next to the seeyourai command. */
export function shortcutTarget(seeyouraiHome: string, harnessDir: string): { bindir: string; runner: string[] } {
  const onPath = Bun.which('seeyourai')
  const launcher = join(harnessDir, 'bin', 'seeyourai')
  return {
    bindir: onPath ? dirname(onPath) : join(seeyouraiHome, 'bin'),
    runner: existsSync(launcher) ? [launcher] : isCompiledPath(import.meta.path) ? [process.execPath] : devCliRun(process.execPath, harnessDir),
  }
}

/** Render the wrapper script an alias installs. */
export function renderAliasWrapper(runner: string[], name: string): string {
  const quoted = runner.map(a => `'${a.replace(/'/g, "'\\''")}'`).join(' ')
  return `#!/bin/sh\n# seeyourai alias for '${name}' — join the agent from any terminal.\nexec ${quoted} run '${name}' "$@"\n`
}

/** Make a `<name>` command on PATH that runs `seeyourai bot run <name>`. A small script, not
 *  a symlink: Bun resolves argv[1] through a symlink, so the CLI could not see its name.
 *  `runner` is the argv prefix that invokes this CLI (e.g. [bunPath, cliPath]). Returns
 *  the path. */
export async function aliasBot(runner: string[], bindir: string, name: string): Promise<string> {
  assertBotName(name)
  await mkdir(bindir, { recursive: true })
  const link = join(bindir, name)
  // The bindir can hold the user's other commands: replace only a shortcut of ours.
  if (await lstat(link).catch(() => null)) {
    if (!(await isShortcut(link))) throw new Error(`${link} exists and is not a seeyourai shortcut, so it was left alone`)
    await unlink(link)
  }
  await writeFile(link, renderAliasWrapper(runner, name))
  await chmod(link, 0o755)
  return link
}

// Where a bot's shortcut went. Removing looks there, not where the PATH of whoever
// removes it (the dashboard's is short) would have put one.
const shortcutNote = (home: string, name: string) => join(home, 'shortcuts', name)

export async function noteShortcut(home: string, name: string, link: string): Promise<void> {
  await mkdir(join(home, 'shortcuts'), { recursive: true })
  await writeFile(shortcutNote(home, name), `${link}\n`)
}

export async function notedShortcut(home: string, name: string): Promise<string | null> {
  const at = (await readFile(shortcutNote(home, name), 'utf8').catch(() => '')).replace(/\n$/, '')
  return basename(at) === name && isAbsolute(at) ? at : null
}

export async function forgetShortcut(home: string, name: string): Promise<void> {
  await rm(shortcutNote(home, name), { force: true })
}

/** aliasBot, noted down for removing later. */
export async function addShortcut(home: string, runner: string[], bindir: string, name: string): Promise<string> {
  const link = await aliasBot(runner, bindir, name)
  await noteShortcut(home, name, link).catch(() => {})
  return link
}

/** addShortcut, for a caller to whom a missing shortcut is not a failure. */
export async function makeShortcut(home: string, runner: string[], bindir: string, name: string): Promise<{ link: string } | { why: string }> {
  try {
    return { link: await addShortcut(home, runner, bindir, name) }
  } catch (err) {
    return { why: err instanceof Error ? err.message : String(err) }
  }
}

/** Is this file a `<bot>` shortcut: the wrapper script, or the link older versions made? */
export async function isShortcut(path: string): Promise<boolean> {
  const target = await readlink(path).catch(() => null)
  if (target !== null) return target.endsWith('/bin/seeyourai')
  return (await readFile(path, 'utf8').catch(() => '')).startsWith("#!/bin/sh\n# seeyourai alias for '")
}

/** Remove a bot's shortcut, if the file there is one `aliasBot` wrote for it. */
export async function removeAlias(bindir: string, name: string): Promise<string | null> {
  const link = join(bindir, name)
  const text = await readFile(link, 'utf8').catch(() => '')
  if (!text.startsWith(`#!/bin/sh\n# seeyourai alias for '${name}' `)) return null
  await unlink(link)
  return link
}

/** Remove a bot's shortcut where it was noted down, or else in `bindir`, and the note. Answers the file removed. */
export async function removeShortcut(home: string, name: string, bindir: string | null): Promise<string | null> {
  const noted = await notedShortcut(home, name)
  const at = noted ? dirname(noted) : bindir
  const alias = at ? await removeAlias(at, name) : null
  await forgetShortcut(home, name)
  return alias
}
