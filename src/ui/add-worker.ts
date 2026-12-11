// Add worker, the parts with no DOM (components/AddWorker.tsx draws them): what stands between
// the owner and a join code (sign-in must be required first), and what to run on the worker.

import type { AccessInfo } from './access-banner.ts'

/** The install script's release link, pinned to `version` (a release) so the worker gets the primary's own version; the latest release when it is not one. */
const installUrl = (version?: string): string =>
  `https://github.com/seeyourai/seeyourai/releases/${version && /^20\d\d\.\d{1,2}\.\d+(-beta\.\d+)?$/.test(version) ? `download/v${version}` : 'latest/download'}/install.sh`

/**
 * What the dialog shows before it asks for a worker's name:
 *  - `ready`: sign-in is required, so a worker can only ever answer its own jobs;
 *  - `set-pin`: nothing to sign in with yet, and a PIN is only ever set at this computer's terminal;
 *  - `sign-in`: a way exists but this browser has not used it, so it signs in here first (the owner's sheet);
 *  - `require`: signed in as owner, one tap turns the requirement on.
 */
export type AddWorkerStep =
  | { kind: 'ready' }
  | { kind: 'set-pin'; command: string }
  | { kind: 'sign-in' }
  | { kind: 'require' }

export function addWorkerStep(a: AccessInfo): AddWorkerStep {
  if (a.signIn === 'on' && !a.damaged) return { kind: 'ready' }
  if (!a.configured || (a.passkeys > 0 && !a.pin && !a.password && !a.recovery)) return { kind: 'set-pin', command: 'seeyourai auth pin' }
  return a.owner ? { kind: 'require' } : { kind: 'sign-in' }
}

/**
 * The worker's own command, whole: the primary, the one-time code and the certificate fingerprint, so pasting it joins
 * with nothing more to type. The code works once and ends within the hour, which is why it may sit in the command.
 */
export const workerJoinCommand = (o: { address: string; code: string; fingerprint: string }): string =>
  `seeyourai worker join ${o.address} ${o.code} --fingerprint ${o.fingerprint}`

/** Not installed yet: install (this computer's version, from the release; never from here, which has a self-signed certificate), then join. It holds no secret. */
export function workerInstallCommand(version?: string): string {
  return `curl -fsSL ${installUrl(version)} | bash -s -- --worker`
}
