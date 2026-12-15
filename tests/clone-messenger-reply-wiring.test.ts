// Reply in a clone's chat and in the member's messenger: "Reply" in a message's menu, as on the Chat tab and the Talk page.
// No DOM here, so the wiring is read from the source (as talk-reply-wiring.test.ts does) and the send calls are driven for real.

import { afterEach, describe, expect, test } from 'bun:test'
import { readFileSync } from 'node:fs'

// api.ts is browser code: loaded by a computed path so the DOM-free test program does not type-check it (as ui-api-request.test.ts does).
const { api } = (await import(`../src/ui/${'api.ts'}`)) as {
  api: { sayToInstance(bot: string, thread: string, text: string, replyTo?: string): Promise<unknown>; sendFilesToInstance(bot: string, thread: string, files: File[], caption?: string, replyTo?: string): Promise<unknown> }
}

const src = (p: string) => readFileSync(new URL(`../src/ui/${p}`, import.meta.url), 'utf8')

describe('reply wiring', () => {
  test('the clone chat and the messenger turn replies on, jump to a quoted message and focus it', () => {
    for (const f of ['components/CloneChat.tsx', 'views/MessengerView.tsx']) {
      const s = src(f)
      expect(s).toMatch(/\n\s+replies\n/)
      expect(s).toContain('onJumpTo={goTo}')
      expect(s).toContain('focus={focus}')
      expect(s).toContain('useJumpTo(t.loadUntil)')
    }
  })
  test('the clone chat sender hands the reply id on, text and files alike', () => {
    const s = src('components/CloneChat.tsx')
    expect(s).toContain('api.sayToInstance(bot, id, text, replyTo)')
    expect(s).toContain('api.sendFilesToInstance(bot, id, files, caption, replyTo)')
  })
  test('the messenger has no sender of its own: the default send carries replyTo', () => {
    expect(src('views/MessengerView.tsx')).not.toContain('sender=')
    expect(src('components/ChatThread.tsx')).toContain('api.chatSend(bot, thread, text, replyTo)')
  })
})

describe('the instance send calls carry replyTo', () => {
  const real = globalThis.fetch
  afterEach(() => { globalThis.fetch = real })
  test('say: replyTo is in the body, and absent when not a reply', async () => {
    const bodies: Record<string, unknown>[] = []
    globalThis.fetch = (async (_u: unknown, init?: RequestInit) => { bodies.push(JSON.parse(String(init?.body))); return Response.json({ ok: true }) }) as unknown as typeof fetch
    await api.sayToInstance('helperbot', 'i-0a1b2c3d', 'hi', 'ab12cd34')
    await api.sayToInstance('helperbot', 'i-0a1b2c3d', 'hi')
    expect(bodies[0]).toMatchObject({ text: 'hi', replyTo: 'ab12cd34' })
    expect('replyTo' in bodies[1]!).toBe(false)
  })
  test('files: replyTo is a form field', async () => {
    const forms: FormData[] = []
    globalThis.fetch = (async (_u: unknown, init?: RequestInit) => { forms.push(init?.body as FormData); return Response.json({ ok: true, id: 'x' }) }) as unknown as typeof fetch
    await api.sendFilesToInstance('helperbot', 'i-0a1b2c3d', [new File(['x'], 'a.png', { type: 'image/png' })], 'cap', 'ab12cd34')
    expect(forms[0]!.get('replyTo')).toBe('ab12cd34')
  })
})
