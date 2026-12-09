// The New bot page on a machine with no bot yet. Nothing on the real machine is asked: the
// "This machine" checks get stand-ins (each program there, at a version that passes), and whether
// Claude is signed in is the stage's arg ('signed-in' | 'signed-out', a stand-in
// `claude auth status`). No bot is made: the pictures are of the filled-in form.

import { mkdirSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { startExample, type StageCtx } from '../lib/serve-kit.ts'

export async function serve(ctx: StageCtx): Promise<void> {
  const { root } = ctx
  const signedIn = ctx.arg === 'signed-in' || ctx.arg === 'codex'
  const hasCodex = ctx.arg === 'codex'
  const home = join(root, '.seeyourai')
  mkdirSync(join(home, 'bots'), { recursive: true })
  mkdirSync(join(home, '.watchdog'), { recursive: true })
  writeFileSync(join(home, '.watchdog', 'last_tick'), '')
  writeFileSync(join(root, 'unit.plist'), '')

  const claude = { which: () => '/usr/local/bin/claude', path: async () => null }
  const versions: Record<string, string> = { claude: '2.1.400 (Claude Code)', tmux: 'tmux 3.6a', bun: '1.4.5', git: 'git version 2.50.0' }
  const exec = async (cmd: string[]) => {
    const bin = cmd[0]!.split('/').pop()!
    if (bin === 'claude' && cmd[1] === 'auth') return { code: 0, stdout: JSON.stringify({ loggedIn: signedIn }), stderr: '' }
    return { code: 0, stdout: versions[bin] ?? `${bin} 1.0`, stderr: '' }
  }
  await startExample({
    ctx,
    hasSession: () => false,
    transcribe: false,
    machine: {
      platform: 'darwin', which: (bin: string) => `/usr/local/bin/${bin}`, exec, newestTurn: () => null, ollama: async () => ({ ok: false }), owner: async () => 'ours',
      tmuxPath: async () => null, unitPath: () => join(root, 'unit.plist'), unitDir: join(root, 'units'), exists: () => true, env: { PATH: '/usr/local/bin' }, home: root, binary: null,
    },
    botAdmin: {
      hostName: () => ctx.host,
      harnessProbe: { which: (bin: string) => ((hasCodex ? ['claude', 'grok', 'codex'] : ['claude', 'grok']).includes(bin) ? `/usr/local/bin/${bin}` : null), ollama: async () => true },
      create: { ready: claude, channelDeps: async () => null },
    },
  })
}
