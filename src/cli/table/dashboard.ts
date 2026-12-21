// `seeyourai dashboard|daemon|tls`: the dashboard, in this terminal or as a service.
// What the commands are: their words, help and checks. What they do is loaded when one runs.

import type { Command } from '../command.ts'

const code = () => import('../dashboard.ts')

const dashboard: Command = {
  name: 'dashboard',
  startsDaemon: false,
  help: [
    '  seeyourai dashboard [--port N] [--bots-dir DIR] [whole computer] run the daemon (dashboard + /api + /mcp) in this terminal',
    '                                       never starts the dashboard service; when that is installed and down on this',
    '                                       port, says how to start it. The app API (4302) only on the default port and',
    '                                       only when it is free, unless SEEYOURAI_APP_PORT asks for it',
  ],
  run: (args, daemon) => code().then(m => m.dashboard(args, daemon)),
}

const daemon: Command = {
  name: 'daemon',
  startsDaemon: false,
  help: [
    '  seeyourai daemon [status|start|stop|restart]   [whole computer] the always-on dashboard: as a service, or as a background',
    '                                       process where a service cannot be installed. Start installs a missing service.',
    '                                       status exits 3 when it is not running',
  ],
  run: (args, daemon) => code().then(m => m.daemon(args, daemon)),
}

const tls: Command = {
  name: 'tls',
  help: [
    '  seeyourai tls [status|setup] [--self-signed] [--force]   [whole computer] enable HTTPS',
    '                                       default uses Tailscale (verified cert, passkeys + installable app).',
    '                                       --self-signed: LAN fallback without Tailscale — encrypted on the network,',
    '                                       but the device cannot verify the server (warns once, no passkeys); Tailscale is better',
  ],
  run: (args, daemon) => code().then(m => m.tls(args, daemon)),
}

export const dashboardCommands: Command[] = [dashboard, daemon, tls]
