// A fake Telegram Bot API for tests. It runs in-process as a (Request) -> Response function,
// so no port is opened and no real bot token or account is used. The token is invented.
//
// getUpdates is a real long poll: with `timeout` > 0 it waits until an update is pushed or
// the timeout passes. Every getUpdates call is recorded with its timeout, so tests can
// check that the host never short-polls.

export const FAKE_TOKEN = '1000001:fake-test-token'
export const BOT = { id: 1000001, is_bot: true, first_name: 'Helper', username: 'helperbot_demo_bot', can_join_groups: true, can_read_all_group_messages: false, supports_inline_queries: false }

function ok(result) {
  return new Response(JSON.stringify({ ok: true, result }), { status: 200, headers: { 'content-type': 'application/json' } })
}
function fail(status, description, extra = {}) {
  return new Response(JSON.stringify({ ok: false, error_code: status, description, ...extra }), { status, headers: { 'content-type': 'application/json' } })
}

async function readParams(req) {
  const type = req.headers.get('content-type') ?? ''
  if (req.method === 'GET') return Object.fromEntries(new URL(req.url).searchParams)
  if (type.includes('application/json')) return req.json()
  if (type.includes('multipart/form-data') || type.includes('application/x-www-form-urlencoded')) {
    const form = await req.formData()
    const out = {}
    for (const [k, v] of form) out[k] = typeof v === 'string' ? v : { file: true, name: v.name, size: v.size, type: v.type }
    return out
  }
  const text = await req.text()
  return text ? JSON.parse(text) : {}
}

function parseMaybeJson(v) {
  if (typeof v !== 'string') return v
  try {
    return JSON.parse(v)
  } catch {
    return v
  }
}

export function createFakeTelegram({ token = FAKE_TOKEN } = {}) {
  let nextUpdateId = 500
  let nextMessageId = 9000
  const pending = [] // updates not yet confirmed by an offset
  const waiters = new Set()
  const calls = [] // { method, params }
  const getUpdates = [] // { timeout, offset }
  const sent = [] // outgoing messages
  const files = new Map() // file_id -> { file_path, bytes }

  function wake() {
    for (const w of waiters) w()
    waiters.clear()
  }

  async function transport(req) {
    const url = new URL(req.url)
    if (url.host !== 'api.telegram.org') return fail(404, `fake telegram does not serve ${url.host}`)
    const fileMatch = /^\/file\/bot([^/]+)\/(.+)$/.exec(url.pathname)
    if (fileMatch) {
      if (fileMatch[1] !== token) return fail(401, 'Unauthorized')
      const f = [...files.values()].find(x => x.file_path === fileMatch[2])
      calls.push({ method: 'downloadFile', params: { path: fileMatch[2] } })
      return f ? new Response(f.bytes, { status: 200, headers: { 'content-type': f.mime } }) : fail(404, 'Not Found')
    }
    const m = /^\/bot([^/]+)\/([A-Za-z]+)$/.exec(url.pathname)
    if (!m) return fail(404, 'Not Found')
    if (m[1] !== token) return fail(401, 'Unauthorized')
    const method = m[2]
    const params = await readParams(req)
    calls.push({ method, params })
    switch (method) {
      case 'getMe':
        return ok(BOT)
      case 'deleteWebhook':
      case 'setMyCommands':
      case 'deleteMyCommands':
      case 'setChatMenuButton':
      case 'setMessageReaction':
      case 'sendChatAction':
      case 'answerCallbackQuery':
        return ok(true)
      case 'getWebhookInfo':
        return ok({ url: '', has_custom_certificate: false, pending_update_count: pending.length })
      case 'getMyCommands':
        return ok([])
      case 'getChat':
        return ok({ id: Number(params.chat_id), type: Number(params.chat_id) < 0 ? 'supergroup' : 'private' })
      case 'getFile': {
        const f = files.get(params.file_id)
        return f ? ok({ file_id: params.file_id, file_unique_id: `u-${params.file_id}`, file_size: f.bytes.length, file_path: f.file_path }) : fail(400, 'Bad Request: invalid file_id')
      }
      case 'getUpdates': {
        const timeout = Number(params.timeout ?? 0)
        const offset = params.offset === undefined ? null : Number(params.offset)
        getUpdates.push({ timeout, offset })
        if (offset !== null) {
          while (pending.length && pending[0].update_id < offset) pending.shift()
        }
        if (req.signal?.aborted) throw req.signal.reason ?? new Error('aborted')
        if (!pending.length && timeout > 0) {
          await new Promise(resolve => {
            const t = setTimeout(done, timeout * 1000)
            t.unref?.()
            function done() {
              clearTimeout(t)
              waiters.delete(done)
              resolve()
            }
            waiters.add(done)
            req.signal?.addEventListener('abort', done, { once: true })
          })
        }
        if (req.signal?.aborted) throw req.signal.reason ?? new Error('aborted')
        return ok(pending.slice(0, Number(params.limit ?? 100)))
      }
      case 'sendMessage':
      case 'sendPhoto':
      case 'sendDocument': {
        const message_id = ++nextMessageId
        const chatId = Number(params.chat_id)
        sent.push({
          method,
          chat_id: chatId,
          text: params.text ?? params.caption,
          parse_mode: params.parse_mode,
          message_thread_id: params.message_thread_id === undefined ? undefined : Number(params.message_thread_id),
          reply_parameters: parseMaybeJson(params.reply_parameters),
          file: params.photo ?? params.document,
        })
        return ok({ message_id, date: Math.floor(Date.now() / 1000), chat: { id: chatId, type: chatId < 0 ? 'supergroup' : 'private' }, from: BOT, text: params.text })
      }
      default:
        return ok(true)
    }
  }

  return {
    transport,
    calls,
    getUpdates,
    sent,
    /** Queue an update, as if a user sent something. Returns its update_id. */
    push(update) {
      const update_id = ++nextUpdateId
      pending.push({ update_id, ...update })
      wake()
      return update_id
    },
    /** Queue an update with a given id, as Telegram does again when an offset was not confirmed. */
    pushRaw(update) {
      pending.push(update)
      pending.sort((a, b) => a.update_id - b.update_id)
      wake()
      return update.update_id
    },
    unconfirmed: () => pending.length,
    addFile(file_id, { file_path, bytes, mime = 'application/octet-stream' }) {
      files.set(file_id, { file_path, bytes, mime })
    },
    methods: () => calls.map(c => c.method),
  }
}

let nextId = 100
const USERS = {
  owner: { id: 111111111, is_bot: false, first_name: 'Demo', last_name: 'Person', username: 'demo_person' },
  stranger: { id: 999999999, is_bot: false, first_name: 'Someone', username: 'someone_else' },
}
export const DEMO_USERS = USERS
export const DEMO_GROUP = { id: -1001000000001, type: 'supergroup', title: 'Demo Team', is_forum: true }

/** A message update, as Telegram sends it. Invented ids. */
export function messageUpdate({ from = USERS.owner, chat, text, threadId, mention = false, photo, caption, document, replyTo } = {}) {
  const c = chat ?? { id: from.id, type: 'private', first_name: from.first_name, username: from.username }
  const message = {
    message_id: ++nextId,
    from,
    chat: c,
    date: Math.floor(Date.now() / 1000),
    ...(threadId ? { message_thread_id: threadId, is_topic_message: true } : {}),
    ...(replyTo ? { reply_to_message: replyTo } : {}),
  }
  if (text !== undefined) {
    message.text = mention ? `@${BOT.username} ${text}` : text
    if (mention) message.entities = [{ type: 'mention', offset: 0, length: BOT.username.length + 1 }]
  }
  if (photo) {
    message.photo = photo
    if (caption) message.caption = caption
  }
  if (document) {
    message.document = document
    if (caption) message.caption = caption
  }
  return { message }
}
