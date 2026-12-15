// Service-account access tokens for the host's own Google calls (Pub/Sub pull).
// The key comes from the environment only, never from the config file. The signed
// assertion is only ever sent to Google's token endpoint, whatever the key file says.
import { createSign } from 'node:crypto'
import { readFileSync, statSync } from 'node:fs'

export const GOOGLE_TOKEN_URI = 'https://oauth2.googleapis.com/token'
export const ENV_INLINE = 'GOOGLE_CHAT_SERVICE_ACCOUNT'
export const ENV_FILE = 'GOOGLE_CHAT_SERVICE_ACCOUNT_FILE'

/** Read the service-account key from the environment. Throws with a plain message if it is missing or wrong. */
export function serviceAccountFromEnv(env) {
  let raw
  if (env[ENV_INLINE]) raw = env[ENV_INLINE]
  else if (env[ENV_FILE]) {
    const mode = statSync(env[ENV_FILE]).mode
    if (mode & 0o077) throw new Error(`the service account key file can be read by group or others (mode ${(mode & 0o777).toString(8)}); run chmod 600 on it`)
    raw = readFileSync(env[ENV_FILE], 'utf8')
  }
  else throw new Error(`no service account: set ${ENV_INLINE} (the key JSON) or ${ENV_FILE} (a path to it)`)
  let key
  try {
    key = JSON.parse(raw)
  } catch {
    throw new Error('the service account key is not valid JSON')
  }
  if (key?.type !== 'service_account' || !key.client_email || !key.private_key) {
    throw new Error('the service account key needs type "service_account", client_email and private_key')
  }
  if (key.token_uri && key.token_uri !== GOOGLE_TOKEN_URI) throw new Error(`unexpected token_uri in the service account key: ${key.token_uri}`)
  return key
}

/** Only the key fields the plugin's Chat client needs. Project ids and the like stay with us. */
export function pluginKeyFields(key) {
  const out = { type: 'service_account', client_email: key.client_email, private_key: key.private_key, token_uri: GOOGLE_TOKEN_URI }
  if (key.private_key_id) out.private_key_id = key.private_key_id
  return out
}

function b64url(input) {
  return Buffer.from(input).toString('base64url')
}

/** A cached token source for one key and scope. `fetchImpl(Request)` is the host's egress. */
export function createTokenSource({ key, scope, fetchImpl, now = () => Date.now() }) {
  let cached = null
  return async function getToken() {
    if (cached && cached.expiresAt - 60_000 > now()) return cached.token
    const iat = Math.floor(now() / 1000)
    const header = { alg: 'RS256', typ: 'JWT', ...(key.private_key_id ? { kid: key.private_key_id } : {}) }
    const claims = { iss: key.client_email, scope, aud: GOOGLE_TOKEN_URI, iat, exp: iat + 3600 }
    const unsigned = `${b64url(JSON.stringify(header))}.${b64url(JSON.stringify(claims))}`
    const signature = createSign('RSA-SHA256').update(unsigned).sign(key.private_key).toString('base64url')
    const res = await fetchImpl(
      new Request(GOOGLE_TOKEN_URI, {
        method: 'POST',
        headers: { 'content-type': 'application/x-www-form-urlencoded' },
        body: new URLSearchParams({ grant_type: 'urn:ietf:params:oauth:grant-type:jwt-bearer', assertion: `${unsigned}.${signature}` }),
      }),
    )
    if (!res.ok) throw new Error(`Google token request failed: ${res.status}`)
    const j = await res.json()
    if (!j.access_token) throw new Error('Google token response had no access_token')
    cached = { token: j.access_token, expiresAt: now() + Number(j.expires_in ?? 3600) * 1000 }
    return cached.token
  }
}
