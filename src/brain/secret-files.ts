// Which files are secrets: by their name (no disk), and by what a text holds. Kinds are words for a
// person ('env file', 'GitHub token'); a value never leaves these functions.

import { lstat, readFile } from 'node:fs/promises'
import { eachSureSecret, sureSecretKinds, sureSecrets } from '../lib/core/mask-secrets.ts'

const BY_NAME: { kind: string; is: (name: string, folders: string[]) => boolean }[] = [
  // .env, .env.local, helperbot.env; not the sample forms (.env.example, example.env).
  { kind: 'env file', is: n => (/^\.env(\..+)?$/i.test(n) && !/\.(example|sample|template)$/i.test(n)) || (/.\.env$/i.test(n) && !/(^|\.)(example|sample|template)\.env$/i.test(n)) },
  { kind: 'private key or key store', is: n => /\.(pem|p12|pfx|key|keystore|jks|ppk)(\.(bak|old|orig))?$/i.test(n) || /^id_(rsa|dsa|ecdsa|ed25519)(_[a-z0-9-]+)*(\.(bak|old|orig))?$/i.test(n) },
  // Chromium, Firefox and Safari profiles.
  { kind: 'browser cookie or login database', is: n => /^(Cookies|Login Data|Login Data For Account|cookies\.sqlite|signons\.sqlite|key4\.db)(-journal|-wal|-shm)?$/.test(n) || n === 'logins.json' || n === 'Cookies.binarycookies' },
  // This framework's own sign-in files (<home>/auth/), and Claude Code's. apps.json is an ordinary name elsewhere.
  { kind: 'sign-in file', is: (n, folders) => /^(auth|short-signin|device-requests|\.credentials)\.json$/.test(n) || (n === 'apps.json' && folders.some(f => /^auth([-_.]|$)/.test(f))) },
]

/** The kind of secret a file's NAME says it is, or null. `rel` is a path with `/`. */
export function secretByName(rel: string): string | null {
  const folders = rel.split('/')
  const name = folders.pop()!
  return BY_NAME.find(r => r.is(name, folders))?.kind ?? null
}

/** Names that often hold a sign-in in a code repository. Only for work that nobody looked at: elsewhere such a file may be there on purpose. */
const IN_WORK = /^(\.npmrc|[._]netrc|\.git-credentials|\.envrc)$/i
/** secretByName, and the names above: for what a job had not committed (workers/job-unfinished.ts). */
export const secretByNameInWork = (rel: string): string | null =>
  secretByName(rel) ?? (IN_WORK.test(rel.split('/').at(-1)!) || /(^|\/)\.aws\/credentials$/i.test(rel) ? 'sign-in file' : null)

/** The sure secrets of a text one at a time, and Google API keys: a web page's key is public by design, so a brain may hold one, but nobody can tell which it is in work that was not looked at. */
export function* secretsInWork(text: string): Generator<{ kind: string; value: string }> {
  yield* eachSureSecret(text)
  for (const [value] of text.matchAll(/\bAIza[A-Za-z0-9_-]{35}/g)) if (/\d/.test(value)) yield { kind: 'Google API key', value }
}

/** The kinds of secret a text holds, only the sure ones, joined for a message; null for none. */
export function secretInText(text: string): string | null {
  return sureSecretKinds(text).join(', ') || null
}

/** The kinds `added` holds with a value `removed` did not have: an old secret on a changed line is not a new one. */
export function newSecretInText(added: string, removed: string): string | null {
  const old = new Set(sureSecrets(removed).map(f => f.value))
  return [...new Set(sureSecrets(added).filter(f => !old.has(f.value)).map(f => f.kind))].join(', ') || null
}

/** The same for a file on disk. Only a regular text file of at most `maxBytes` is read (a link is stored as its target, not followed). */
export async function secretInFile(path: string, maxBytes: number): Promise<string | null> {
  const s = await lstat(path).catch(() => null)
  if (!s?.isFile() || s.size > maxBytes) return null
  const bytes = await readFile(path).catch(() => null)
  if (!bytes || bytes.subarray(0, 8000).includes(0)) return null
  return secretInText(bytes.toString('utf8'))
}
