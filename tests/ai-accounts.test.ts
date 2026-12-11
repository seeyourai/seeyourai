import { describe, expect, test } from 'bun:test'
import { createHash } from 'node:crypto'
import { mkdirSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { ClaudeLogin } from '../src/commands/claude-login.ts'
import {
  codexAccount, grokAccount, jwtClaims, maskAccount, mergeSignIn, readCodexAccount, readGrokAccount,
} from '../src/lib/ai-setup/accounts.ts'
import type { AiSetup } from '../src/lib/ai-setup/types.ts'
import { parseAiSetup, withoutAccounts } from '../src/lib/ai-setup/validate.ts'
import { mkdtempSync } from './tmp'

// Made-up sign-ins. The token strings are markers: no result may ever contain one.
const SECRET = ['example-access-token-AAAA', 'example-refresh-token-BBBB', 'example-signature-CCCC', 'example-api-key-DDDD']
const b64 = (v: object) => Buffer.from(JSON.stringify(v)).toString('base64url')
const idToken = (claims: object) => `${b64({ alg: 'none' })}.${b64(claims)}.${SECRET[2]}`
const noSecrets = (v: unknown) => {
  const text = JSON.stringify(v)
  for (const s of SECRET) expect(text).not.toContain(s)
  expect(text).not.toContain('eyJ')
}

const codexFile = (claims: object) => JSON.stringify({
  auth_mode: 'chatgpt',
  OPENAI_API_KEY: null,
  tokens: { id_token: idToken(claims), access_token: SECRET[0], refresh_token: SECRET[1], account_id: 'acct-example' },
  last_refresh: '2026-12-01T00:00:00Z',
})

const CODEX_CLAIMS = {
  email: 'person@example.com',
  name: 'Example Person',
  'https://api.openai.com/auth': {
    chatgpt_plan_type: 'plus',
    organizations: [
      { id: 'org-other', title: 'Other Org', role: 'reader', is_default: false },
      { id: 'org-example', title: 'Example Org', role: 'owner', is_default: true },
    ],
  },
}

const grokFile = (entries: Record<string, object>) => JSON.stringify(Object.fromEntries(Object.entries(entries).map(([k, v]) => [k, {
  key: SECRET[0], refresh_token: SECRET[1], auth_mode: 'oidc', team_id: 'team-example', ...v,
}])))

describe('AI tool accounts', () => {
  test('Codex: the id token gives the email, plan and default organisation, and no token leaves', () => {
    const account = codexAccount(codexFile(CODEX_CLAIMS))
    expect(account).toEqual({ account: 'person@example.com', plan: 'Plus', org: 'Example Org' })
    noSecrets(account)
  })

  test('Codex: an API-key sign-in names no account; signed out and unreadable are told apart', () => {
    const key = codexAccount(JSON.stringify({ auth_mode: 'apikey', OPENAI_API_KEY: SECRET[3] }))
    expect(key).toEqual({ account: null, plan: 'API key', org: null })
    noSecrets(key)
    expect(codexAccount(JSON.stringify({ OPENAI_API_KEY: null }))).toBeNull()
    expect(codexAccount('not json')).toBeUndefined()
    expect(codexAccount(JSON.stringify({ tokens: { id_token: 'not-a-jwt' } }))).toBeUndefined()
    // A claim that is not an email is not shown as one.
    expect(codexAccount(codexFile({ ...CODEX_CLAIMS, email: SECRET[0] }))).toMatchObject({ account: null })
  })

  test('Grok: the newest sign-in entry gives the email, and no token leaves', () => {
    const account = grokAccount(grokFile({
      'https://auth.example::client-a': { email: 'old@example.com', create_time: '2026-01-01T00:00:00Z' },
      'https://auth.example::client-b': { email: 'person@example.com', create_time: '2026-11-01T00:00:00Z' },
    }))
    expect(account).toEqual({ account: 'person@example.com', plan: null, org: null })
    noSecrets(account)
    expect(grokAccount('{}')).toBeNull()
    expect(grokAccount('[]')).toBeUndefined()
    expect(grokAccount(grokFile({ x: { create_time: '2026-11-01T00:00:00Z' } }))).toEqual({ account: null, plan: null, org: null })
  })

  test('reads each tool\'s own file, and a missing file says nothing rather than "signed out"', async () => {
    const home = mkdtempSync(join(tmpdir(), 'ai-accounts-'))
    mkdirSync(join(home, '.codex'))
    writeFileSync(join(home, '.codex', 'auth.json'), codexFile(CODEX_CLAIMS))
    expect(await readCodexAccount({ env: {}, userHome: home })).toMatchObject({ account: 'person@example.com' })
    expect(await readGrokAccount({ env: {}, userHome: home })).toBe('unknown')
    const grokHome = join(home, 'elsewhere')
    mkdirSync(grokHome)
    writeFileSync(join(grokHome, 'auth.json'), grokFile({ a: { email: 'person@example.com' } }))
    expect(await readGrokAccount({ env: { GROK_HOME: grokHome }, userHome: home })).toMatchObject({ account: 'person@example.com' })
  })

  test('a JWT is decoded for its claims only', () => {
    expect(jwtClaims(idToken({ email: 'person@example.com' }))).toEqual({ email: 'person@example.com' })
    expect(jwtClaims('one-part')).toBeNull()
    expect(jwtClaims(42)).toBeNull()
  })

  test('masks an account by local-part length, plus a fingerprint', () => {
    const fp = (v: string) => createHash('sha256').update(v.toLowerCase().trim()).digest('hex').slice(0, 4)
    expect(maskAccount('sammy@example.com')).toBe(`s•••y@example.com · ${fp('sammy@example.com')}`)
    expect(maskAccount('person@example.com')).toBe(`pe•••on@example.com · ${fp('person@example.com')}`)
    expect(maskAccount('sam@example.com')).toBe(`s•••m@example.com · ${fp('sam@example.com')}`)
    expect(maskAccount('ab@example.com')).toBe(`a•••@example.com · ${fp('ab@example.com')}`)
    expect(maskAccount('a@example.com')).toBe(`a•••@example.com · ${fp('a@example.com')}`)
    expect(maskAccount('Example Person')).toBe(`E••• · ${fp('Example Person')}`)
    expect(maskAccount('p•••@example.com · 1234')).toBe('p•••@example.com · 1234')
  })

  test('the fingerprint ignores case and spaces, and tells look-alikes apart', () => {
    expect(maskAccount(' Person@Example.com ').split(' · ')[1]).toBe(maskAccount('person@example.com').split(' · ')[1])
    expect(maskAccount('sa1my@example.com')).not.toBe(maskAccount('sa2my@example.com'))
    expect(maskAccount('sammy@example.com')).not.toBe(maskAccount('sam@example.com'))
  })

  test('the file and the usage lookup together decide the sign-in', () => {
    const file = { account: 'person@example.com', plan: null, org: null }
    expect(mergeSignIn(file, true, 'SuperGrok')).toEqual({ ...file, plan: 'SuperGrok' })
    expect(mergeSignIn('unknown', true)).toEqual({ account: null, plan: null, org: null })
    expect(mergeSignIn('unknown', false)).toBe('unknown')
    expect(mergeSignIn(null, true)).toEqual({ account: null, plan: null, org: null })
    expect(mergeSignIn(null, false)).toBeNull()
  })

  test('below Owner: accounts masked, organisation left out, plan kept; old reports still parse', () => {
    const setup: AiSetup = {
      computer: 'demo-host', readAt: '2026-12-02T14:53:00.000Z',
      tools: [
        { id: 'claude-code', installed: { version: '2.1.10' }, signedIn: { account: 'person@example.com', plan: 'Max', org: 'Example Org' }, usage: null, models: [] },
        { id: 'codex', installed: { version: '0.90.0' }, signedIn: { account: 'person@example.com', plan: 'Plus' }, usage: null, models: [] },
        { id: 'antigravity', installed: null, signedIn: 'unknown', usage: null, models: [] },
        { id: 'ollama', installed: null, signedIn: null, usage: null, models: [] },
        { id: 'grok', installed: { version: '1.0.0' }, signedIn: { account: null, plan: null, org: null }, usage: null, models: [] },
      ],
    }
    const masked = withoutAccounts(setup)
    expect(masked.tools.map(t => t.signedIn)).toEqual([
      { account: maskAccount('person@example.com'), plan: 'Max', org: null },
      { account: maskAccount('person@example.com'), plan: 'Plus' },
      'unknown', null,
      { account: null, plan: null, org: null },
    ])
    expect(JSON.stringify(masked)).not.toContain('person@')
    expect(JSON.stringify(masked)).not.toContain('Example Org')
    expect(withoutAccounts(masked)).toEqual(masked)
    expect(parseAiSetup(setup)).toEqual(setup)
    const badOrg = { ...setup, tools: [{ ...setup.tools[0], signedIn: { account: null, plan: null, org: 42 } }, ...setup.tools.slice(1)] }
    expect(parseAiSetup(badOrg)).toBeNull()
  })

  test('Claude: the organisation comes with the account, and only with it', async () => {
    const status = (stdout: object) => new ClaudeLogin({
      which: () => '/example/bin/claude',
      path: async () => '/example/bin',
      botsEnv: async () => ({}),
      exec: async () => ({ code: 0, stdout: JSON.stringify(stdout), stderr: '' }),
    })
    const out = { loggedIn: true, email: 'person@example.com', orgName: 'Example Org', orgId: 'org-example', accessToken: SECRET[0] }
    const withAccount = await status(out).status(true)
    expect(withAccount).toEqual({ installed: true, loggedIn: true, account: 'person@example.com', org: 'Example Org' })
    noSecrets(withAccount)
    expect(await status(out).status()).toEqual({ installed: true, loggedIn: true })
  })
})
