// Where tmux, Claude Code, bun and git are when they are not on PATH, and how to get one that
// is missing. One list: the command (botPath), doctor, the tick and install.sh look in these.
// install.sh keeps a copy in bash (TOOL_HOME_DIRS / TOOL_DIRS); a test holds the two equal.

import { homedir } from 'node:os'
import { basename, dirname, join } from 'node:path'

/** The folders under `home`, in the order they are looked in. */
export const TOOL_HOME_DIRS = ['.local/bin', '.bun/bin', '.linuxbrew/bin'] as const

/** The folders anywhere: Homebrew (Apple silicon, then Intel), Linuxbrew. */
export const TOOL_SYSTEM_DIRS = ['/opt/homebrew/bin', '/usr/local/bin', '/home/linuxbrew/.linuxbrew/bin'] as const

/** All of them, for this account. */
export function toolDirs(home: string = homedir()): string[] {
  return [...TOOL_HOME_DIRS.map(d => join(home, d)), ...TOOL_SYSTEM_DIRS]
}

/**
 * The folders the `seeyourai` command is in, for a bot's PATH: the home's bin, where the
 * installer puts it, and the folder of the running binary when that is the compiled
 * `seeyourai` (it may have been installed elsewhere). No profile file is needed for either.
 */
export function selfBinDirs(seeyouraiHome: string, execPath: string = process.execPath): string[] {
  const own = execPath && /^seeyourai(\.exe)?$/.test(basename(execPath)) ? [dirname(execPath)] : []
  return [...new Set([join(seeyouraiHome, 'bin'), ...own])]
}

export type Tool = 'tmux' | 'claude' | 'git' | 'bun'

/** Homebrew's own install command, from https://brew.sh. */
export const HOMEBREW_INSTALL = '/bin/bash -c "$(curl -fsSL https://raw.githubusercontent.com/Homebrew/install/HEAD/install.sh)"'

type InstallOn = { platform?: NodeJS.Platform; arch?: string; has: (cmd: string) => boolean }

/** A Mac with no Homebrew: what the command also installs, to say beside it. Otherwise nothing. */
export function installNote(tool: Tool, o: InstallOn): string {
  if (tool !== 'tmux' || (o.platform ?? process.platform) !== 'darwin' || o.has('brew')) return ''
  return 'Homebrew (the package manager for macOS, https://brew.sh) is not installed: this command installs it and then tmux, and Homebrew asks for your Mac password.'
}

/**
 * The one command that installs `tool` here. On a Mac with no Homebrew, Homebrew's comes first. On Linux: Homebrew when there is one (no sudo),
 * else the package manager there is. `has` says whether a command is on the PATH looked in.
 */
export function howToInstall(tool: Tool, o: InstallOn): string {
  if (tool === 'claude') return 'curl -fsSL https://claude.ai/install.sh | bash'
  if (tool === 'bun') return 'curl -fsSL https://bun.sh/install | bash'
  const mac = (o.platform ?? process.platform) === 'darwin'
  if (mac) {
    if (tool === 'git') return 'xcode-select --install'
    if (o.has('brew')) return 'brew install tmux'
    // By its full path: a fresh Homebrew is not on this terminal's PATH yet.
    return `${HOMEBREW_INSTALL} && ${(o.arch ?? process.arch) === 'arm64' ? '/opt/homebrew' : '/usr/local'}/bin/brew install tmux`
  }
  if (o.has('brew')) return `brew install ${tool}`
  const managers: [string, string][] = [['apt-get', 'sudo apt-get install -y'], ['dnf', 'sudo dnf install -y'], ['yum', 'sudo yum install -y'], ['pacman', 'sudo pacman -S --noconfirm'], ['zypper', 'sudo zypper install -y'], ['apk', 'sudo apk add']]
  const m = managers.find(([cmd]) => o.has(cmd))
  return m ? `${m[1]} ${tool}` : `install ${tool} with your package manager`
}
