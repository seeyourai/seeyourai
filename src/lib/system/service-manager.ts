// What the OS service managers are asked before something is stopped.

import { execCapture, type ExecResult } from './proc.ts'

export type Exec = (cmd: string[]) => Promise<ExecResult>

/** Loaded right now, so it would start what it runs again. */
export async function serviceLoaded(s: { manager: 'launchd' | 'systemd'; id: string }, o: { uid?: number; exec?: Exec } = {}): Promise<boolean> {
  const exec = o.exec ?? (cmd => execCapture(cmd))
  if (s.manager === 'launchd') return (await exec(['launchctl', 'print', `gui/${o.uid ?? process.getuid?.() ?? 0}/${s.id}`])).code === 0
  const r = await exec(['systemctl', '--user', 'is-active', s.id])
  return r.code === 0 || /^(activating|reloading|deactivating)/.test(r.stdout.trim())
}

/** Throws when stopping or restarting this systemd unit could end more than it: with
 *  another KillMode systemd ends all the unit ever started, and that can be the tmux
 *  server every bot is in. Not knowing is a no. */
export async function assertUnitKeepsTmux(unit: string, o: { exec?: Exec; file?: string } = {}): Promise<void> {
  const r = await (o.exec ?? (cmd => execCapture(cmd)))(['systemctl', '--user', 'show', '-p', 'ActiveState', '-p', 'KillMode', unit])
  const said = (k: string) => (r.code === 0 ? new RegExp(`^${k}=(.+)$`, 'm').exec(r.stdout)?.[1]?.trim() : undefined)
  // Not running, or there is none: nothing of it to end.
  if (['inactive', 'failed'].includes(said('ActiveState') ?? '')) return
  const mode = said('KillMode')
  if (mode === 'process' || mode === 'none') return
  const why = mode ? `has KillMode=${mode}` : `could not be asked for its KillMode${r.stderr ? ` (${r.stderr})` : ''}`
  throw new Error(`its unit '${unit}' ${why}, so stopping it could end every bot on this machine. Nothing was stopped. Add KillMode=process under [Service] in ${o.file ?? `~/.config/systemd/user/${unit}.service`}, then run: systemctl --user daemon-reload`)
}
