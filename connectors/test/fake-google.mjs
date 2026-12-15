// A fake Google for tests: the OAuth token endpoint, a Pub/Sub subscription and the Chat
// API's create-message and get-message calls. It runs in-process as a (Request) -> Response function, so
// no port is opened and no real credential or account is used. The key pair is made fresh
// for each fake; nothing secret is stored in the repo.
import { createVerify, generateKeyPairSync } from 'node:crypto'

export function makeServiceAccount() {
  const { privateKey, publicKey } = generateKeyPairSync('rsa', { modulusLength: 2048 })
  const key = {
    type: 'service_account',
    project_id: 'demo-project',
    private_key_id: 'demo-key-1',
    private_key: privateKey.export({ type: 'pkcs8', format: 'pem' }),
    client_email: 'helperbot-connector@demo-project.iam.gserviceaccount.com',
    client_id: '100000000000000000001',
    token_uri: 'https://oauth2.googleapis.com/token',
  }
  return { key, publicKeyPem: publicKey.export({ type: 'spki', format: 'pem' }) }
}

function json(status, body) {
  return new Response(JSON.stringify(body), { status, headers: { 'content-type': 'application/json' } })
}

// Tokens are shared by every fake in the process, like one real Google: the plugin caches
// its access token across hosts in the same process, and that token must stay valid.
const issued = new Map() // token -> scope
let tokenCount = 0

export function createFakeGoogle({ publicKeyPem, subscription }) {
  let ackSeq = 0
  let msgSeq = 0
  const queue = [] // { messageId, data, acked }
  const sent = []
  const requests = []
  const messages = new Map() // Chat's own copy of each message, by name

  function verifyAssertion(assertion) {
    const [h, c, s] = String(assertion).split('.')
    const ok = createVerify('RSA-SHA256').update(`${h}.${c}`).verify(publicKeyPem, Buffer.from(s, 'base64url'))
    if (!ok) return null
    return JSON.parse(Buffer.from(c, 'base64url').toString('utf8'))
  }

  function bearer(req) {
    const m = /^Bearer (.+)$/.exec(req.headers.get('authorization') ?? '')
    return m ? issued.get(m[1]) : undefined
  }

  async function transport(req) {
    const url = new URL(req.url)
    requests.push(`${req.method} ${url.host}${url.pathname}`)

    if (url.href === 'https://oauth2.googleapis.com/token' && req.method === 'POST') {
      const form = new URLSearchParams(await req.text())
      const claims = verifyAssertion(form.get('assertion'))
      if (!claims || claims.aud !== 'https://oauth2.googleapis.com/token') return json(400, { error: 'invalid_grant' })
      const token = `fake-token-${++tokenCount}`
      issued.set(token, String(claims.scope ?? ''))
      return json(200, { access_token: token, expires_in: 3600, token_type: 'Bearer' })
    }

    if (url.host === 'pubsub.googleapis.com') {
      if (!bearer(req)?.includes('auth/pubsub')) return json(401, { error: 'no pubsub token' })
      const m = /^\/v1\/(.+):(pull|acknowledge)$/.exec(url.pathname)
      if (!m || m[1] !== subscription) return json(404, { error: 'no such subscription' })
      const body = await req.json()
      if (m[2] === 'pull') {
        // Every unacked message comes back on every pull, like an expired ack deadline.
        const out = queue.filter(q => !q.acked).slice(0, body.maxMessages ?? 10)
        return json(200, {
          receivedMessages: out.map(q => {
            const ackId = `ack-${++ackSeq}`
            q.ackIds.add(ackId)
            return { ackId, message: { messageId: q.messageId, data: q.data, publishTime: new Date().toISOString() } }
          }),
        })
      }
      for (const id of body.ackIds ?? []) for (const q of queue) if (q.ackIds.has(id)) q.acked = true
      return json(200, {})
    }

    if (url.host === 'chat.googleapis.com') {
      if (!bearer(req)?.includes('auth/chat.bot')) return json(401, { error: 'no chat token' })
      const got = /^\/v1\/(spaces\/[^/]+\/messages\/[^/]+)$/.exec(url.pathname)
      if (got && req.method === 'GET') return messages.has(got[1]) ? json(200, messages.get(got[1])) : json(404, { error: 'no such message' })
      const m = /^\/v1\/(spaces\/[^/]+)\/messages$/.exec(url.pathname)
      if (!m || req.method !== 'POST') return json(404, { error: 'not faked' })
      const body = await req.json()
      const n = sent.length + 1
      const thread = body.thread?.name ?? `${m[1]}/threads/t${n}`
      sent.push({ space: m[1], text: body.text, thread: body.thread?.name, replyOption: url.searchParams.get('messageReplyOption') })
      return json(200, { name: `${m[1]}/messages/out-${n}`, thread: { name: thread } })
    }

    return json(404, { error: `fake google does not serve ${url.href}` })
  }

  return {
    transport,
    sent,
    requests,
    /**
     * Put a Chat event on the subscription, as Chat does for a Pub/Sub app. Chat keeps its
     * own copy of the message; `forged: true` publishes an event Chat never saw, as someone
     * else with publish rights on the topic could.
     */
    publish(event, { forged = false } = {}) {
      if (!forged && event.message?.name) {
        // Chat's copy, as an app reads it back: sender without display name or email.
        const { sender, ...rest } = event.message
        messages.set(event.message.name, { ...rest, sender: { name: sender.name, type: sender.type } })
      }
      const messageId = `pubsub-${++msgSeq}`
      queue.push({ messageId, data: Buffer.from(JSON.stringify(event)).toString('base64'), acked: false, ackIds: new Set() })
      return messageId
    },
    unacked: () => queue.filter(q => !q.acked).length,
  }
}

/** A Chat MESSAGE event as a non-add-on Chat app receives it. Invented ids. */
export function chatMessageEvent({ space = 'spaces/DEMO-DM', spaceType = 'DIRECT_MESSAGE', user = 'users/100000000000000000011', name = 'Demo Person', text = 'hello', id = 'm1', thread, mentionApp = false }) {
  const message = {
    name: `${space}/messages/${id}`,
    sender: { name: user, displayName: name, type: 'HUMAN' },
    createTime: '2026-01-01T12:00:00Z',
    text: mentionApp ? `@helperbot ${text}` : text,
    argumentText: mentionApp ? ` ${text}` : text,
    thread: { name: thread ?? `${space}/threads/th-${id}` },
    space: { name: space, spaceType },
    ...(mentionApp
      ? { annotations: [{ type: 'USER_MENTION', startIndex: 0, length: 10, userMention: { user: { name: 'users/app', type: 'BOT' }, type: 'MENTION' } }] }
      : {}),
  }
  return {
    type: 'MESSAGE',
    eventTime: '2026-01-01T12:00:00Z',
    space: { name: space, spaceType, ...(spaceType === 'SPACE' ? { displayName: 'Demo Team' } : {}) },
    message,
    user: message.sender,
  }
}
