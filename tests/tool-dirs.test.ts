// One list of where tools are (src/lib/system/tool-dirs.ts): the command's PATH, doctor, the
// tick and install.sh all look in it, Linuxbrew included. install.sh keeps a bash copy.

import { describe, expect, test } from 'bun:test'
import { readFileSync } from 'node:fs'
import { join } from 'node:path'
import { homedir } from 'node:os'
import { HOMEBREW_INSTALL, howToInstall, installNote, TOOL_HOME_DIRS, TOOL_SYSTEM_DIRS, toolDirs } from '../src/lib/system/tool-dirs.ts'
import { botPath } from '../src/agents/config.ts'

const installSh = readFileSync(join(import.meta.dir, '..', 'install.sh'), 'utf8')
const bashList = (name: string) => /^(\w+)="([^"]*)"$/m.exec(installSh.split('\n').find(l => l.startsWith(`${name}=`)) ?? '')?.[2]?.split(' ')

describe('where tools are looked for', () => {
  test('install.sh looks in the same folders as the command', () => {
    expect(bashList('TOOL_HOME_DIRS')).toEqual([...TOOL_HOME_DIRS])
    expect(bashList('TOOL_DIRS')).toEqual([...TOOL_SYSTEM_DIRS])
  })

  test('Linuxbrew is in it, system-wide and per user', () => {
    expect(toolDirs('/h')).toContain('/home/linuxbrew/.linuxbrew/bin')
    expect(toolDirs('/h')).toContain('/h/.linuxbrew/bin')
  })

  test('the PATH the command and its bots run with has every one of them, before what it was given', () => {
    const dirs = botPath('/usr/bin:/bin').split(':')
    for (const d of toolDirs(homedir())) expect(dirs.indexOf(d)).toBeLessThan(dirs.indexOf('/usr/bin'))
  })
})

describe('how to install a missing tool', () => {
  const has = (...cmds: string[]) => (c: string) => cmds.includes(c)
  test('macOS: Homebrew, and the command line tools for git', () => {
    expect(howToInstall('tmux', { platform: 'darwin', has: has('brew') })).toBe('brew install tmux')
    // No Homebrew: its own official command first, never `brew` alone.
    expect(howToInstall('tmux', { platform: 'darwin', arch: 'arm64', has: has() })).toBe(`${HOMEBREW_INSTALL} && /opt/homebrew/bin/brew install tmux`)
    expect(howToInstall('tmux', { platform: 'darwin', arch: 'x64', has: has() })).toBe(`${HOMEBREW_INSTALL} && /usr/local/bin/brew install tmux`)
    expect(installNote('tmux', { platform: 'darwin', has: has() })).toContain('Homebrew (the package manager for macOS')
    expect(installNote('tmux', { platform: 'darwin', has: has('brew') })).toBe('')
    expect(howToInstall('git', { platform: 'darwin', has: has() })).toBe('xcode-select --install')
  })
  test('Linux: Homebrew first (no sudo), else the package manager that is there', () => {
    expect(howToInstall('tmux', { platform: 'linux', has: has('brew', 'apt-get') })).toBe('brew install tmux')
    expect(howToInstall('tmux', { platform: 'linux', has: has('apt-get') })).toBe('sudo apt-get install -y tmux')
    expect(howToInstall('git', { platform: 'linux', has: has('dnf') })).toBe('sudo dnf install -y git')
    expect(howToInstall('tmux', { platform: 'linux', has: has('apk') })).toBe('sudo apk add tmux')
    expect(howToInstall('tmux', { platform: 'linux', has: has() })).toBe('install tmux with your package manager')
  })
  test('Claude Code and bun: their own installers, anywhere', () => {
    for (const platform of ['darwin', 'linux'] as const) {
      expect(howToInstall('claude', { platform, has: has('brew') })).toBe('curl -fsSL https://claude.ai/install.sh | bash')
      expect(howToInstall('bun', { platform, has: has('apt-get') })).toBe('curl -fsSL https://bun.sh/install | bash')
    }
  })
})
