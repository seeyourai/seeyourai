import { expect, test } from 'bun:test'
import { createElement, type ReactElement } from 'react'
import { renderToStaticMarkup } from 'react-dom/server'
import { finishOwnerSignIn, signInWith, watchOwnerSignIn, type OwnerRefusal } from '../src/ui/owner-signin.ts'

// As with other dashboard render tests, keep DOM types out of the server tsconfig.
const ui = (file: string) => import(`../src/ui/${file}`)
type ReadOptions = { confirmFresh: () => boolean }
const { api } = (await ui('api.ts')) as {
  api: {
    termSessions: (o?: ReadOptions) => Promise<unknown>
    termPane: (name: string, o?: ReadOptions) => Promise<unknown>
    termAccess: (o?: ReadOptions) => Promise<unknown>
    sdkTranscript: (name: string, o?: ReadOptions) => Promise<unknown>
  }
}
const { OwnerSignInView } = (await ui('components/OwnerSignInSheet.tsx')) as {
  OwnerSignInView: (props: { refusal: OwnerRefusal; passkeys: boolean }) => ReactElement
}

const freshProof = {
  error: 'Sign in again to open Terminal.',
  reason: 'confirm-it-is-you',
  signIn: { methods: ['pin'], setUp: { pin: true, password: false, passkeys: 0 }, text: 'Use your PIN.' },
}

const reads = [
  { path: '/api/terminal/sessions', read: api.termSessions, data: { bots: [{ name: 'helperbot', running: true }], adhoc: [] } },
  { path: '/api/terminal/helperbot', read: (o?: ReadOptions) => api.termPane('helperbot', o),
    data: { bot: 'helperbot', session: 'helperbot', running: true, text: '', attach: { host: 'demo-host' } } },
  { path: '/api/terminal-access', read: api.termAccess, data: { allowed: true } },
  { path: '/api/bot/helperbot/sdk-transcript', read: (o?: ReadOptions) => api.sdkTranscript('helperbot', o),
    data: { bot: 'helperbot', entries: [] } },
]

for (const { path, read, data } of reads) {
  test(`${path} opens the owner PIN view and retries after sign-in`, async () => {
    const fetchBefore = globalThis.fetch
    const calls: string[] = []
    let signedIn = false
    globalThis.fetch = (async (input: unknown) => {
      calls.push(String(input))
      if (input === '/auth/pin') {
        signedIn = true
        return new Response(null, { status: 204 })
      }
      return signedIn ? Response.json(data) : Response.json(freshProof, { status: 403 })
    }) as typeof fetch
    const { promise: shown, resolve } = Promise.withResolvers<OwnerRefusal>()
    const stop = watchOwnerSignIn(refusal => { if (refusal) resolve(refusal) })
    try {
      const opening = read({ confirmFresh: () => true })
      const refusal = await Promise.race([
        shown,
        opening.then(() => { throw new Error('Terminal opened before sign-in') }),
      ])
      expect(refusal).toMatchObject({ reason: 'confirm-it-is-you' })
      const html = renderToStaticMarkup(createElement(OwnerSignInView, { refusal, passkeys: false }))
      expect(html).toContain('>PIN</label>')
      expect(html).toContain('inputMode="numeric"')
      expect(calls).toEqual([path])
      await signInWith('pin', '123456')
      finishOwnerSignIn(true)
      expect(await opening).toEqual(data)
      expect(calls).toEqual([path, '/auth/pin', path])
    } finally {
      stop()
      finishOwnerSignIn(false)
      globalThis.fetch = fetchBefore
    }
  })
}

test('a background poll or a device-off refusal leaves the sign-in sheet closed', async () => {
  const fetchBefore = globalThis.fetch
  let body = freshProof
  globalThis.fetch = (async () => Response.json(body, { status: 403 })) as unknown as typeof fetch
  const shown: OwnerRefusal[] = []
  const stop = watchOwnerSignIn(refusal => {
    if (refusal) {
      shown.push(refusal)
      finishOwnerSignIn(false)
    }
  })
  try {
    await expect(api.termSessions()).rejects.toThrow(freshProof.error)
    body = { ...freshProof, reason: 'device-off', error: 'Terminal is off for this device.' }
    await expect(api.termAccess({ confirmFresh: () => true })).rejects.toThrow(body.error)
    expect(shown).toEqual([])
  } finally {
    stop()
    globalThis.fetch = fetchBefore
  }
})
