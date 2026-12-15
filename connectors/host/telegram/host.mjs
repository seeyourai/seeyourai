// The connector host for Telegram: runs OpenClaw's Telegram plugin (vendored TypeScript
// source, unchanged) with no OpenClaw Gateway.
//
//   Telegram getUpdates (long poll, the plugin's own loop) -> plugin's grammy bot
//     -> our access rules -> plugin builds the message context -> mail file
//   agent send_mail -> our mailbox -> plugin's outbound sendText -> Telegram Bot API
//
// What is ours: config, the token handling, who runs the long poll and when an update is
// confirmed, access rules, the mail mapping and the outbox. What is OpenClaw's: the
// getUpdates loop, update parsing, mentions, topics, media download, Markdown to Telegram
// HTML, splitting long replies, and the Bot API client.
import { readFileSync, statSync, watch } from 'node:fs'
import { join, resolve } from 'node:path'
import { createAccessResolver, loadAgentRules, matchRule, SCHEMES } from '../access.mjs'
import { installShims } from '../hooks.mjs'
import { isolateOpenClaw } from '../isolate.mjs'
import { MailBridge } from '../mail.mjs'
import { hostState } from '../shims/state.mjs'

const CHANNEL = 'telegram'
const CHANNEL_LABEL = 'Telegram'
const SECRET_KEYS = /^(botToken|tokenFile|token|webhookSecret|credentials|privateKey)$/i
// Plugin settings a config file may pass through. Secrets, access policy and transport are not among them.
const PASSTHROUGH = ['textChunkLimit', 'mediaMaxMb', 'linkPreview', 'replyToMode', 'name']
export const ENV_TOKEN = 'TELEGRAM_BOT_TOKEN'
export const ENV_TOKEN_FILE = 'TELEGRAM_BOT_TOKEN_FILE'

function findSecrets(obj, path = '') {
  if (!obj || typeof obj !== 'object') return []
  return Object.entries(obj).flatMap(([k, v]) => [...(SECRET_KEYS.test(k) ? [`${path}${k}`] : []), ...findSecrets(v, `${path}${k}.`)])
}

/** Check a parsed config file. Throws with a plain message. */
export function checkTelegramConfig(config) {
  const secrets = findSecrets(config)
  if (secrets.length) throw new Error(`secrets do not go in the config file (found ${secrets.join(', ')}); put the bot token in the environment`)
  if (config.channel !== CHANNEL) throw new Error(`this host runs the ${CHANNEL} channel; set "channel": "${CHANNEL}"`)
  for (const k of ['mailDir', 'stateDir']) if (!config[k]) throw new Error(`config.${k} is required`)
  for (const k of ['webhookUrl', 'webhookPath', 'apiRoot', 'proxy']) {
    if (config.telegram?.[k] !== undefined) throw new Error(`config.telegram.${k} is not supported: this host long-polls api.telegram.org directly`)
  }
  const t = config.pollTimeoutSeconds
  if (t !== undefined && !(Number.isInteger(t) && t >= 10 && t <= 50)) throw new Error('pollTimeoutSeconds must be a whole number from 10 to 50 (a long poll)')
  return config
}

/** The bot token, from the environment only. A token file must be readable by its owner only. */
export function telegramTokenFromEnv(env) {
  let raw
  if (env[ENV_TOKEN]) raw = env[ENV_TOKEN]
  else if (env[ENV_TOKEN_FILE]) {
    const mode = statSync(env[ENV_TOKEN_FILE]).mode
    if (mode & 0o077) throw new Error(`the bot token file can be read by group or others (mode ${(mode & 0o777).toString(8)}); run chmod 600 on it`)
    raw = readFileSync(env[ENV_TOKEN_FILE], 'utf8')
  } else throw new Error(`no bot token: set ${ENV_TOKEN} or ${ENV_TOKEN_FILE} (a path to it)`)
  const token = raw.trim()
  if (!/^[0-9]{1,20}:[A-Za-z0-9_-]{1,100}$/.test(token)) throw new Error('the bot token does not look like a Telegram bot token (<digits>:<letters>)')
  return token
}

export async function createTelegramHost({ config, env = process.env, transport = null, log = msg => process.stderr.write(`connectors: ${msg}\n`), baseDir = process.cwd() }) {
  checkTelegramConfig(config)
  const rules = loadAgentRules(config.agents, SCHEMES.telegram)
  const agents = new Set(rules.map(r => r.agent))
  const accountId = config.accountId ?? 'default'
  const token = telegramTokenFromEnv(env)
  const mailDir = resolve(baseDir, config.mailDir)
  const stateDir = resolve(baseDir, config.stateDir)
  // Before any OpenClaw module loads: its SDK must use our stateDir, never ~/.openclaw.
  isolateOpenClaw(stateDir)
  const mail = new MailBridge({ mailDir, mailbox: config.mailbox ?? CHANNEL, stateDir, log })
  const offsetPath = join(stateDir, 'telegram-offset.json')

  installShims()
  hostState.transport = transport

  const { createTelegramRuntime, setRuntimeConfigSnapshot } = await import('./runtime.mjs')
  const { setTelegramRuntime } = await import('../../vendor/telegram/runtime-setter-api.ts')
  const { telegramPlugin: plugin } = await import('../../vendor/telegram/channel-plugin-api.ts')
  const { createTelegramBot } = await import('../../vendor/telegram/src/bot.ts')
  const { runWithTelegramUpdateProcessingFrame } = await import('../../vendor/telegram/src/bot-processing-outcome.ts')
  const { createTelegramIngressWorker } = await import('./ingress-worker.mjs')

  const pluginSettings = Object.fromEntries(PASSTHROUGH.filter(k => config.telegram?.[k] !== undefined).map(k => [k, config.telegram[k]]))
  const groups = Object.fromEntries([...new Set(rules.flatMap(r => [...r.spaces]))].map(id => [id, { requireMention: rules.find(r => r.spaces.has(id)).requireMention }]))
  const cfg = {
    channels: {
      telegram: {
        enabled: true,
        ...pluginSettings,
        botToken: token,
        dmPolicy: 'allowlist',
        allowFrom: [...new Set(rules.flatMap(r => [...r.allowFrom]))],
        groupPolicy: 'allowlist',
        groupAllowFrom: [...new Set(rules.flatMap(r => [...r.allowFrom]))],
        groups,
        // No OpenClaw slash commands or command menus: the agent gets plain text.
        commands: { native: false, nativeSkills: false },
      },
    },
    commands: { native: false, nativeSkills: false },
    // No debounce: the plugin finishes an update inside handleUpdate, so the host can
    // confirm it to Telegram only after its mail file exists.
    messages: { inbound: { debounceMs: 0 } },
  }
  setRuntimeConfigSnapshot(cfg)

  // OpenClaw would start an agent turn here. We write the mail; the agent answers later.
  async function dispatchReplyFromConfig({ ctx }) {
    const isDirect = ctx.conversation?.kind === 'direct'
    const chatId = String(ctx.conversation?.id ?? '')
    const agent = matchRule(rules, { senderId: ctx.sender?.id, spaceId: chatId, isGroup: !isDirect })?.agent
    if (!agent) throw new Error('message reached delivery without an allowed agent')
    const threadId = ctx.conversation?.threadId ?? ctx.reply?.threadId ?? undefined
    mail.deliverInbound({
      agent,
      msg: {
        channel: CHANNEL,
        channelLabel: CHANNEL_LABEL,
        accountId,
        messageId: `${chatId}/${ctx.messageId}`,
        replyToId: isDirect ? undefined : String(ctx.messageId),
        timestampMs: ctx.timestamp,
        text: ctx.message?.bodyForAgent ?? ctx.message?.rawBody ?? '',
        sender: { id: String(ctx.sender?.id ?? ''), name: ctx.sender?.name },
        space: { id: chatId, kind: isDirect ? 'direct' : 'group', label: ctx.conversation?.label },
        thread: threadId == null ? undefined : String(threadId),
        attachments: (ctx.media ?? []).filter(m => m?.path).map(m => ({ path: m.path, contentType: m.contentType })),
      },
    })
    return { queuedFinal: false, counts: { tool: 0, block: 0, final: 0 } }
  }

  const runtime = createTelegramRuntime({
    stateDir,
    log,
    verbose: config.verbose === true,
    resolver: createAccessResolver(rules),
    // The plugin builds its context object; we keep it as is and read it in dispatch.
    buildContext: params => params,
  })
  setTelegramRuntime(runtime)

  let bot = null
  let worker = null
  let abort = null
  let stopping = false
  let lastConfirmed = null
  let failures = 0

  function savedOffset() {
    try {
      const v = JSON.parse(readFileSync(offsetPath, 'utf8')).updateId
      return Number.isSafeInteger(v) ? v : null
    } catch {
      return null
    }
  }

  /** Hand one update to the plugin. Throws when it was not handled (it will come again). */
  async function handleUpdate(update) {
    const key = `${accountId}|${update.update_id}`
    if (mail.hasInbound(key)) return 'duplicate'
    const { result } = await runWithTelegramUpdateProcessingFrame(async () => {
      await bot.handleUpdate(update)
    })
    if (result && !['completed', 'skipped', 'dropped'].includes(result.kind)) throw new Error(`update ${update.update_id} not finished (${result.kind})`)
    mail.markInbound(key)
    return result?.kind ?? 'completed'
  }

  /** One batch from the long poll. Returns the update id Telegram may forget up to. */
  async function handleBatch(updates) {
    let confirmed = lastConfirmed
    for (const update of updates) {
      try {
        await handleUpdate(update)
        confirmed = update.update_id
      } catch (e) {
        failures++
        log(`update ${update.update_id} not handled, it will come again: ${e?.message ?? e}`)
        // Wait before asking again, so a failing update cannot spin the poll.
        await new Promise(r => setTimeout(r, Math.min(30_000, 500 * 2 ** Math.min(failures, 6))).unref?.())
        return confirmed ?? update.update_id - 1
      }
    }
    failures = 0
    return confirmed
  }

  const confirmWaiters = []
  async function start() {
    abort = new AbortController()
    bot = await createTelegramBot({
      token,
      accountId,
      config: cfg,
      runtime: { log: config.verbose ? log : () => {}, error: log },
      buildContext: runtime.channel.inbound.buildContext,
      dispatchReplyFromConfig,
      fetchAbortSignal: abort.signal,
      accountAbortSignal: abort.signal,
      mediaAbortSignal: abort.signal,
    })
    await bot.init(abort.signal) // getMe
    lastConfirmed = savedOffset()
    worker = createTelegramIngressWorker({
      token,
      accountId,
      initialUpdateId: lastConfirmed,
      timeoutSeconds: config.pollTimeoutSeconds ?? 30,
    })
    worker.onMessage = message => {
      if (message.type === 'poll-error') log(`getUpdates: ${message.message}`)
      if (message.type !== 'updates') return
      handleBatch(message.updates)
        .then(updateId => {
          if (updateId != null && updateId !== lastConfirmed) {
            lastConfirmed = updateId
            mail.writeState(offsetPath, { updateId })
          }
          worker.ackSpooledUpdate(message.requestId, { ok: true, updateId: updateId ?? message.updates[0].update_id - 1 })
          for (const w of [...confirmWaiters]) w()
        })
        .catch(e => log(`batch: ${e?.message ?? e}`))
    }
    worker
      .task()
      .catch(e => {
        if (!stopping) log(`long poll stopped: ${e?.message ?? e}`)
      })
    mail.heartbeat()
  }

  /** Resolves once Telegram updates up to `updateId` have been handled and confirmed. */
  const confirmed = updateId =>
    new Promise(resolve => {
      const check = () => {
        if (lastConfirmed !== null && lastConfirmed >= updateId) {
          confirmWaiters.splice(confirmWaiters.indexOf(check), 1)
          resolve()
        }
      }
      confirmWaiters.push(check)
      check()
    })

  // Replies each agent may send per minute. Past it, a reply waits in the outbox.
  const rateLimit = Number.isInteger(config.replyRateLimitPerMinute) && config.replyRateLimitPerMinute > 0 ? config.replyRateLimitPerMinute : 30
  const recentSends = new Map()
  function overLimit(agent, now = Date.now()) {
    const recent = (recentSends.get(agent) ?? []).filter(t => now - t < 60_000)
    recentSends.set(agent, recent)
    return recent.length >= rateLimit
  }

  /** Send every waiting reply through the plugin's own outbound send. */
  async function processOutboxOnce() {
    mail.heartbeat()
    const out = { sent: 0, failed: 0, retry: 0, limited: 0 }
    for (const { file, rec, error } of mail.pendingReplies()) {
      if (!rec) {
        mail.markFailed(file, null, error, agents)
        out.failed++
        continue
      }
      const route = mail.routeReply(rec, agents)
      if (route.error) {
        mail.markFailed(file, rec, route.error, agents)
        out.failed++
        continue
      }
      if (overLimit(route.conv.agent)) {
        out.limited++
        continue
      }
      try {
        // OpenClaw's own formatting: Markdown to Telegram HTML, split to Telegram's limit.
        const receipt = await plugin.outbound.sendText({
          cfg,
          to: route.conv.chat_id,
          text: route.text,
          accountId,
          ...(route.conv.thread_id ? { threadId: route.conv.thread_id } : {}),
          ...(route.conv.reply_to_id ? { replyToId: route.conv.reply_to_id } : {}),
        })
        mail.markSent(file, rec, { chat_id: route.conv.chat_id, message_ids: [String(receipt?.messageId ?? '')] })
        recentSends.get(route.conv.agent).push(Date.now())
        out.sent++
      } catch (e) {
        const status = Number(e?.error_code ?? e?.status)
        const permanent = status >= 400 && status < 500 && status !== 429
        if (permanent || mail.noteAttempt(file)) {
          mail.markFailed(file, rec, `telegram send failed: ${e?.message ?? e}`, agents)
          out.failed++
        } else {
          log(`reply ${file} will be retried: ${e?.message ?? e}`)
          out.retry++
        }
      }
    }
    if (out.limited) log(`${out.limited} repl${out.limited === 1 ? 'y' : 'ies'} held back: over ${rateLimit} per minute for an agent`)
    return out
  }

  /** Run until stop(): the long poll runs on its own; send replies when they arrive. */
  async function run() {
    let outboxBusy = false
    const drainOutbox = () => {
      if (outboxBusy) return
      outboxBusy = true
      processOutboxOnce()
        .catch(e => log(`outbox: ${e?.message ?? e}`))
        .finally(() => {
          outboxBusy = false
        })
    }
    const watcher = watch(mail.outbox, drainOutbox)
    const timer = setInterval(drainOutbox, 20_000)
    drainOutbox()
    try {
      await worker.task().catch(() => {})
    } finally {
      watcher.close()
      clearInterval(timer)
    }
  }

  async function stop() {
    stopping = true
    abort?.abort()
    await worker?.stop()
  }

  return { start, stop, run, confirmed, processOutboxOnce, mail, plugin, cfg }
}
