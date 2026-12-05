/**
 * The small part of the Telegram Bot API the Telegram channel uses, shaped like the grammY
 * library that upstream's server.ts is written against (Bot, Context, InlineKeyboard,
 * InputFile, GrammyError). That keeps telegram.ts close to upstream, so a new upstream
 * release diffs cleanly, while the channel imports no packages: nothing is installed when it
 * starts, it fits in the compiled binary, and its process stays small
 * (tests/lean-processes.test.ts).
 *
 * Only what upstream calls is here. One deliberate difference from grammY: `start()` throws
 * EVERY polling error to its caller, which owns the retry and the backoff (telegram.ts), so
 * there is exactly one place that decides how loud a failure is.
 *
 * `fetch` and `apiRoot` are options so tests run against a fake Bot API.
 */
import { readFileSync } from 'fs'
import { basename } from 'path'

export type FetchLike = (url: string, init?: RequestInit) => Promise<Response>

export interface User {
  id: number
  is_bot?: boolean
  first_name?: string
  username?: string
}

export interface Chat {
  id: number
  type: 'private' | 'group' | 'supergroup' | 'channel'
}

export interface MessageEntity {
  type: string
  offset: number
  length: number
  user?: User
}

interface FileBase {
  file_id: string
  file_unique_id: string
  file_size?: number
}

export interface Message {
  message_id: number
  date: number
  chat: Chat
  from?: User
  text?: string
  caption?: string
  entities?: MessageEntity[]
  caption_entities?: MessageEntity[]
  reply_to_message?: Message
  photo?: (FileBase & { width?: number; height?: number })[]
  document?: FileBase & { file_name?: string; mime_type?: string }
  voice?: FileBase & { mime_type?: string }
  audio?: FileBase & { file_name?: string; title?: string; mime_type?: string }
  video?: FileBase & { file_name?: string; mime_type?: string }
  video_note?: FileBase
  sticker?: FileBase & { emoji?: string }
}

export interface CallbackQuery {
  id: string
  from: User
  data?: string
  message?: Message
}

export interface Update {
  update_id: number
  message?: Message
  callback_query?: CallbackQuery
}

export interface UserFromGetMe extends User {
  username: string
}

export interface ReactionTypeEmoji {
  type: 'emoji'
  emoji: string
}

export interface TelegramFile {
  file_id: string
  file_unique_id?: string
  file_size?: number
  file_path?: string
}

/** A Bot API call answered `ok: false`. As grammY's: `error_code` is the HTTP-like code (409 = another poller). */
export class GrammyError extends Error {
  constructor(
    readonly method: string,
    readonly error_code: number,
    readonly description: string,
    readonly parameters: { retry_after?: number } = {},
  ) {
    super(`Call to '${method}' failed! (${error_code}: ${description})`)
    this.name = 'GrammyError'
  }
}

/** The call never got a Bot API answer: network, DNS, a body that is not JSON. */
export class HttpError extends Error {
  constructor(message: string, readonly cause?: unknown) {
    super(message)
    this.name = 'HttpError'
  }
}

/** A local file to upload. */
export class InputFile {
  constructor(readonly path: string) {}
}

export class InlineKeyboard {
  readonly inline_keyboard: { text: string; callback_data: string }[][] = [[]]

  text(text: string, data: string): this {
    this.inline_keyboard[this.inline_keyboard.length - 1]!.push({ text, callback_data: data })
    return this
  }

  row(): this {
    this.inline_keyboard.push([])
    return this
  }
}

type Params = Record<string, unknown>
type ChatId = string | number

export const DEFAULT_API_ROOT = 'https://api.telegram.org'

export class Api {
  private readonly fetch: FetchLike
  private readonly root: string

  constructor(private readonly token: string, opts: { fetch?: FetchLike; apiRoot?: string } = {}) {
    this.fetch = opts.fetch ?? ((url, init) => fetch(url, init))
    this.root = (opts.apiRoot ?? DEFAULT_API_ROOT).replace(/\/+$/, '')
  }

  /** Where a file from getFile is downloaded from. */
  fileUrl(filePath: string): string {
    return `${this.root}/file/bot${this.token}/${filePath}`
  }

  /** GET of a file URL, with the same fetch (tests serve files from the fake API). */
  download(filePath: string): Promise<Response> {
    return this.fetch(this.fileUrl(filePath))
  }

  async call<T>(method: string, params: Params = {}, signal?: AbortSignal): Promise<T> {
    const hasFile = Object.values(params).some(v => v instanceof InputFile)
    let body: FormData | string
    const headers: Record<string, string> = {}
    if (hasFile) {
      const form = new FormData()
      for (const [k, v] of Object.entries(params)) {
        if (v === undefined) continue
        if (v instanceof InputFile) form.append(k, new Blob([readFileSync(v.path)]), basename(v.path))
        else form.append(k, typeof v === 'object' ? JSON.stringify(v) : String(v))
      }
      body = form
    } else {
      body = JSON.stringify(params)
      headers['content-type'] = 'application/json'
    }
    let res: Response
    try {
      res = await this.fetch(`${this.root}/bot${this.token}/${method}`, { method: 'POST', body, headers, signal })
    } catch (e) {
      if (signal?.aborted) throw e
      throw new HttpError(`Network request for '${method}' failed: ${e instanceof Error ? e.message : e}`, e)
    }
    let json: { ok?: boolean; result?: T; error_code?: number; description?: string; parameters?: { retry_after?: number } }
    try {
      json = (await res.json()) as typeof json
    } catch (e) {
      throw new HttpError(`'${method}' answered HTTP ${res.status} with a body that is not JSON`, e)
    }
    if (!json.ok) throw new GrammyError(method, json.error_code ?? res.status, json.description ?? `HTTP ${res.status}`, json.parameters)
    return json.result as T
  }

  getMe(): Promise<UserFromGetMe> {
    return this.call('getMe')
  }
  deleteWebhook(): Promise<true> {
    return this.call('deleteWebhook')
  }
  getUpdates(params: { offset?: number; timeout?: number }, signal?: AbortSignal): Promise<Update[]> {
    return this.call('getUpdates', params, signal)
  }
  sendMessage(chat_id: ChatId, text: string, other: Params = {}): Promise<Message> {
    return this.call('sendMessage', { chat_id, text, ...other })
  }
  sendPhoto(chat_id: ChatId, photo: InputFile | string, other: Params = {}): Promise<Message> {
    return this.call('sendPhoto', { chat_id, photo, ...other })
  }
  sendDocument(chat_id: ChatId, document: InputFile | string, other: Params = {}): Promise<Message> {
    return this.call('sendDocument', { chat_id, document, ...other })
  }
  setMessageReaction(chat_id: ChatId, message_id: number, reaction: ReactionTypeEmoji[]): Promise<true> {
    return this.call('setMessageReaction', { chat_id, message_id, reaction })
  }
  getFile(file_id: string): Promise<TelegramFile> {
    return this.call('getFile', { file_id })
  }
  editMessageText(chat_id: ChatId, message_id: number, text: string, other: Params = {}): Promise<Message | true> {
    return this.call('editMessageText', { chat_id, message_id, text, ...other })
  }
  sendChatAction(chat_id: ChatId, action: string): Promise<true> {
    return this.call('sendChatAction', { chat_id, action })
  }
  setMyCommands(commands: { command: string; description: string }[], other: Params = {}): Promise<true> {
    return this.call('setMyCommands', { commands, ...other })
  }
  answerCallbackQuery(callback_query_id: string, other: Params = {}): Promise<true> {
    return this.call('answerCallbackQuery', { callback_query_id, ...other })
  }
}

export class Context {
  constructor(readonly update: Update, readonly api: Api, readonly me: UserFromGetMe) {}

  get message(): Message | undefined {
    return this.update.message
  }
  get callbackQuery(): CallbackQuery | undefined {
    return this.update.callback_query
  }
  get from(): User | undefined {
    return this.update.message?.from ?? this.update.callback_query?.from
  }
  get chat(): Chat | undefined {
    return this.update.message?.chat ?? this.update.callback_query?.message?.chat
  }

  reply(text: string, other: Params = {}): Promise<Message> {
    return this.api.sendMessage(this.chat!.id, text, other)
  }
  answerCallbackQuery(other: Params = {}): Promise<true> {
    return this.api.answerCallbackQuery(this.callbackQuery!.id, other)
  }
  editMessageText(text: string, other: Params = {}): Promise<Message | true> {
    const m = this.callbackQuery?.message ?? this.message!
    return this.api.editMessageText(m.chat.id, m.message_id, text, other)
  }
}

type MessageKey = 'text' | 'photo' | 'document' | 'voice' | 'audio' | 'video' | 'video_note' | 'sticker'
export type Filter = `message:${MessageKey}` | 'callback_query:data'

/** The context a filter's handler gets: the field it matched is there. */
export type Filtered<F extends Filter> = F extends `message:${infer K extends MessageKey}`
  ? Context & { message: Message & { [P in K]-?: NonNullable<Message[P]> }; from: User; chat: Chat }
  : Context & { callbackQuery: CallbackQuery & { data: string }; from: User }

type Handler = (ctx: Context) => unknown

/**
 * Long polling and routing, as grammY's Bot: handlers run in the order they were added, the
 * first one that matches an update handles it, and an error in one goes to `catch()` without
 * stopping the polling.
 */
export class Bot {
  readonly api: Api
  botInfo?: UserFromGetMe
  private readonly routes: { match: (u: Update) => boolean; fn: Handler }[] = []
  private onError: (err: { error: unknown; ctx: Context }) => unknown = e => { throw e.error }
  private abort?: AbortController
  private running = false
  // Kept across start() calls, so a retry after an error does not deliver an update twice.
  private offset = 0

  constructor(token: string, opts: { client?: { fetch?: FetchLike; apiRoot?: string } } = {}) {
    this.api = new Api(token, opts.client)
  }

  /** `/name` (or `/name@thisbot`) at the start of a text message. */
  command(name: string, fn: (ctx: Context) => unknown): void {
    this.routes.push({
      match: u => {
        const m = /^\/([A-Za-z0-9_]+)(?:@([A-Za-z0-9_]+))?(?:\s|$)/.exec(u.message?.text ?? '')
        if (!m || m[1]!.toLowerCase() !== name.toLowerCase()) return false
        return !m[2] || m[2].toLowerCase() === (this.botInfo?.username ?? '').toLowerCase()
      },
      fn,
    })
  }

  on<F extends Filter>(filter: F, fn: (ctx: Filtered<F>) => unknown): void {
    const [kind, field] = filter.split(':') as [string, string]
    const match = kind === 'message'
      ? (u: Update) => (u.message as Record<string, unknown> | undefined)?.[field] !== undefined
      : (u: Update) => typeof u.callback_query?.data === 'string'
    this.routes.push({ match, fn: fn as Handler })
  }

  catch(fn: (err: { error: unknown; ctx: Context }) => unknown): void {
    this.onError = fn
  }

  async handleUpdate(update: Update): Promise<void> {
    const route = this.routes.find(r => r.match(update))
    if (!route) return
    const ctx = new Context(update, this.api, this.botInfo ?? { id: 0, username: '' })
    try {
      await route.fn(ctx)
    } catch (error) {
      await this.onError({ error, ctx })
    }
  }

  /**
   * getMe, drop any webhook (it would make getUpdates fail), then poll until stop(). Resolves
   * on stop(); rejects on any Bot API or network error, for the caller to retry.
   *  - onStart: after getMe, before the first poll.
   *  - onPolled: after every getUpdates that answered (the poll is healthy again).
   *  - beforePoll: awaited before each getUpdates (e.g. hold off while the bot goes to sleep).
   */
  async start(opts: {
    onStart?: (me: UserFromGetMe) => void
    onPolled?: () => void
    beforePoll?: () => Promise<void>
    timeout?: number
  } = {}): Promise<void> {
    this.running = true
    this.abort = new AbortController()
    const signal = this.abort.signal
    try {
      this.botInfo = await this.api.getMe()
      if (!this.running) return
      await this.api.deleteWebhook()
      opts.onStart?.(this.botInfo)
      while (this.running) {
        await opts.beforePoll?.()
        if (!this.running) return
        const updates = await this.api.getUpdates({ offset: this.offset, timeout: opts.timeout ?? 30 }, signal)
        opts.onPolled?.()
        for (const u of updates) {
          this.offset = u.update_id + 1
          if (!this.running) return
          await this.handleUpdate(u)
        }
      }
    } catch (e) {
      if (!this.running || signal.aborted) return
      throw e
    } finally {
      if (this.abort?.signal === signal) this.running = false
    }
  }

  stop(): void {
    this.running = false
    this.abort?.abort()
  }

  isRunning(): boolean {
    return this.running
  }
}
