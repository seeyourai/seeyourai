// The connector host: runs OpenClaw's Google Chat plugin with no OpenClaw Gateway.
//
//   Google Chat -> Pub/Sub -> (we pull) -> plugin intake -> our access rules -> mail file
//   agent send_mail -> our mailbox -> plugin's outbound sendText -> Google Chat API
//
// What is ours: config, the service-account key handling, the Pub/Sub pull, access rules,
// the mail mapping and the outbox. What is OpenClaw's: event parsing, mention detection,
// message formatting and chunking, the Chat API client and its auth.
import { watch } from 'node:fs'
import { resolve } from 'node:path'
import { loadAgentRules, matchRule } from './access.mjs'
import { createTokenSource, pluginKeyFields, serviceAccountFromEnv } from './google-auth.mjs'
import { installShims } from './hooks.mjs'
import { isolateOpenClaw } from './isolate.mjs'
import { MailBridge } from './mail.mjs'
import { createPuller, PUBSUB_SCOPE } from './pubsub.mjs'
import { createPluginRuntime } from './runtime.mjs'
import { hostState } from './shims/state.mjs'

const CHANNEL = 'googlechat'
const CHAT_SCOPE = 'https://www.googleapis.com/auth/chat.bot'
const CHAT_MESSAGE_NAME = /^spaces\/[^/\s]+\/messages\/[^/\s]+$/
const CHANNEL_LABEL = 'Google Chat'
const SECRET_KEYS = /^(serviceAccount|serviceAccountFile|serviceAccountRef|credentials|credentialsFile|token|privateKey)$/i
// Plugin settings a config file may pass through. Secrets and access policy are not among them.
const PASSTHROUGH = ['botUser', 'allowBots', 'textChunkLimit', 'mediaMaxMb', 'replyToMode', 'name']

function findSecrets(obj, path = '') {
  if (!obj || typeof obj !== 'object') return []
  return Object.entries(obj).flatMap(([k, v]) => [...(SECRET_KEYS.test(k) ? [`${path}${k}`] : []), ...findSecrets(v, `${path}${k}.`)])
}

/** Check a parsed config file. Throws with a plain message. */
export function checkConfig(config) {
  const secrets = findSecrets(config)
  if (secrets.length) throw new Error(`secrets do not go in the config file (found ${secrets.join(', ')}); put the key in the environment`)
  if ((config.channel ?? CHANNEL) !== CHANNEL) throw new Error(`this host runs the ${CHANNEL} channel only, not "${config.channel}"`)
  for (const k of ['mailDir', 'stateDir']) if (!config[k]) throw new Error(`config.${k} is required`)
  if (!config.pubsub?.subscription) throw new Error('config.pubsub.subscription is required (this host takes Google Chat events from Pub/Sub only)')
  return config
}

export async function createHost({ config, env = process.env, transport = null, log = msg => process.stderr.write(`connectors: ${msg}\n`), baseDir = process.cwd() }) {
  checkConfig(config)
  const rules = loadAgentRules(config.agents)
  const agents = new Set(rules.map(r => r.agent))
  const accountId = config.accountId ?? 'default'
  const key = serviceAccountFromEnv(env)
  const mailDir = resolve(baseDir, config.mailDir)
  const stateDir = resolve(baseDir, config.stateDir)
  // Before any OpenClaw module loads: its SDK must use our stateDir, never ~/.openclaw.
  isolateOpenClaw(stateDir)
  const mail = new MailBridge({ mailDir, mailbox: config.mailbox ?? CHANNEL, stateDir, log })

  // Egress: the test transport when one is given, otherwise the network.
  installShims()
  hostState.transport = transport
  const egress = req => (hostState.transport ? hostState.transport(req) : fetch(req))

  // The plugin's intake. It calls this when it starts; receive() runs the plugin's own
  // processing to the end (access check, then our run() writes the mail) before it returns.
  hostState.ingressFactory = options => {
    let running = false
    const lifecycle = () => ({
      abortSignal: new AbortController().signal,
      onAdopted: async () => {},
      onDeferred: () => {},
      onDeferredHeartbeat: () => {},
      onAdoptionFinalizing: () => {},
      onFailed: async () => {},
      onAbandoned: async () => {},
    })
    return {
      start: () => {
        running = true
      },
      stop: async () => {
        running = false
      },
      waitForIdle: async () => {},
      receive: async raw => {
        if (!running) throw options.createStoppedError?.() ?? new Error('intake stopped')
        let facts
        try {
          facts = options.inspect(raw)
        } catch (e) {
          const message = options.classifyAdmissionError?.(e)
          if (message === undefined) throw e
          return { kind: 'invalid', message }
        }
        if (!facts) return { kind: 'ignored' }
        const ledgerKey = `${accountId}|${facts.eventId}`
        if (mail.hasInbound(ledgerKey)) return { kind: 'durable', duplicate: true }
        const claim = { id: facts.eventId }
        const event = options.payload.deserialize(options.payload.serialize(raw), { claim })
        await options.deliver(event, lifecycle(), claim)
        mail.markInbound(ledgerKey)
        return { kind: 'durable' }
      },
    }
  }

  const runtime = createPluginRuntime({
    rules,
    stateDir,
    log,
    verbose: config.verbose === true,
    onTurn: async ({ ctx }) => {
      // The plugin passed our access check to get here; the same rules pick the agent.
      const isDirect = ctx.conversation?.kind === 'direct'
      const agent = matchRule(rules, { senderId: ctx.sender?.id, spaceId: ctx.conversation?.id, isGroup: !isDirect })?.agent
      if (!agent) throw new Error('message reached delivery without an allowed agent')
      mail.deliverInbound({
        agent,
        msg: {
          channel: CHANNEL,
          channelLabel: CHANNEL_LABEL,
          accountId,
          messageId: ctx.messageId,
          timestampMs: ctx.timestamp,
          text: ctx.message?.bodyForAgent ?? ctx.message?.rawBody ?? '',
          sender: { id: ctx.sender?.id, name: ctx.sender?.name },
          space: { id: ctx.conversation?.id, kind: isDirect ? 'direct' : 'group', label: ctx.conversation?.label },
          thread: ctx.reply?.replyToId || undefined,
          attachments: (ctx.media ?? []).filter(m => m?.path).map(m => ({ path: m.path, contentType: m.contentType })),
        },
      })
    },
  })

  // The modules the plugin's entry (dist/index.js) names. We import them as plain ES modules
  // rather than through OpenClaw's entry loader, which loads them a second time outside
  // Node's import hooks (so our shims would not apply). scripts/check-upgrade-contract.mjs
  // checks that the entry still names these files and exports.
  const { setGoogleChatRuntime } = await import('@openclaw/googlechat/dist/runtime-api.js')
  const { googlechatPlugin: plugin } = await import('@openclaw/googlechat/dist/channel-plugin-api.js')
  setGoogleChatRuntime(runtime)

  const pluginSettings = Object.fromEntries(PASSTHROUGH.filter(k => config.googlechat?.[k] !== undefined).map(k => [k, config.googlechat[k]]))
  const cfg = {
    channels: {
      googlechat: {
        enabled: true,
        ...pluginSettings,
        serviceAccount: pluginKeyFields(key),
        // Webhook-only settings the plugin insists on. No webhook is served: events come from Pub/Sub.
        audienceType: 'project-number',
        audience: 'pubsub-only',
        typingIndicator: 'none',
        dmPolicy: 'allowlist',
        allowFrom: [...new Set(rules.flatMap(r => [...r.allowFrom]))],
        groupPolicy: 'allowlist',
      },
    },
  }
  const account = plugin.config.resolveAccount(cfg, accountId)
  const puller = createPuller({
    subscription: config.pubsub.subscription,
    getToken: createTokenSource({ key, scope: PUBSUB_SCOPE, fetchImpl: egress }),
    fetchImpl: egress,
  })

  // Pub/Sub events are not signed: anyone who may publish to the topic could write any
  // sender. So each MESSAGE event is checked against Chat itself: the host reads the message
  // back with the app's own credentials, and the sender and space must match. The content
  // the plugin sees is Chat's copy, not the event's.
  const verify = config.verifyWithChatApi !== false
  const chatToken = createTokenSource({ key, scope: CHAT_SCOPE, fetchImpl: egress })
  async function verifyEvent(event, signal) {
    if (!verify || event?.type !== 'MESSAGE') return { ok: true, event }
    const name = String(event.message?.name ?? '')
    if (!CHAT_MESSAGE_NAME.test(name)) return { ok: false, reason: 'event has no Chat message name to check' }
    const res = await egress(new Request(`https://chat.googleapis.com/v1/${name}`, { headers: { authorization: `Bearer ${await chatToken()}` }, signal }))
    if (res.status >= 500 || res.status === 429) throw new Error(`Chat API ${res.status} while checking ${name}`)
    if (!res.ok) return { ok: false, reason: `Chat has no message ${name} for this app (${res.status})` }
    const real = await res.json()
    const sender = real.sender?.name
    const space = real.space?.name ?? name.split('/messages/')[0]
    if (!sender || sender !== event.message?.sender?.name || sender !== (event.user?.name ?? sender)) return { ok: false, reason: `sender does not match Chat's copy of ${name}` }
    if (space !== event.space?.name || space !== (event.message?.space?.name ?? space)) return { ok: false, reason: `space does not match Chat's copy of ${name}` }
    const content = ['text', 'argumentText', 'formattedText', 'annotations', 'attachment', 'thread', 'createTime']
    const message = { ...event.message }
    for (const k of content) {
      if (real[k] !== undefined) message[k] = real[k]
      else delete message[k]
    }
    return { ok: true, event: { ...event, message } }
  }

  let abort = null
  let accountTask = null
  let stopping = false

  async function start() {
    abort = new AbortController()
    const silent = { info: () => {}, warn: log, error: log, debug: () => {} }
    accountTask = plugin.gateway.startAccount({
      account,
      accountId,
      cfg,
      abortSignal: abort.signal,
      runtime: { log: config.verbose ? log : () => {}, error: log },
      log: silent,
      setStatus: () => {},
      getStatus: () => ({}),
    })
    accountTask.catch(e => log(`plugin stopped with an error: ${e?.message ?? e}`))
    for (let i = 0; i < 200 && !hostState.targets.has(accountId); i++) await new Promise(r => setTimeout(r, 10))
    if (!hostState.targets.has(accountId)) throw new Error('the plugin did not start its intake')
    mail.heartbeat()
  }

  /** One Pub/Sub pull: hand each event to the plugin, ack what is done. */
  async function pullOnce(signal) {
    const target = hostState.targets.get(accountId)
    if (!target) throw new Error('not started')
    const messages = await puller.pull(10, signal)
    const done = []
    const result = { pulled: messages.length, acked: 0, failed: 0 }
    for (const m of messages) {
      if (!m.event) {
        log(`Pub/Sub message ${m.messageId}: ${m.error}; dropped`)
        done.push(m.ackId)
        continue
      }
      try {
        const checked = await verifyEvent(m.event, signal)
        if (!checked.ok) {
          log(`Pub/Sub message ${m.messageId} dropped: ${checked.reason}`)
          result.unverified = (result.unverified ?? 0) + 1
          done.push(m.ackId)
          continue
        }
        const admission = await target.ingress.receive(checked.event)
        if (admission.kind === 'invalid') log(`Pub/Sub message ${m.messageId}: ${admission.message}`)
        done.push(m.ackId)
      } catch (e) {
        result.failed++
        log(`Pub/Sub message ${m.messageId} not handled, left for redelivery: ${e?.message ?? e}`)
      }
    }
    await puller.ack(done)
    result.acked = done.length
    return result
  }

  // Replies each agent may send per minute. Past it, a reply waits in the outbox for a later
  // pass (it is not failed), so a looping agent cannot flood a chat.
  const rateLimit = Number.isInteger(config.replyRateLimitPerMinute) && config.replyRateLimitPerMinute > 0 ? config.replyRateLimitPerMinute : 30
  const recentSends = new Map() // agent -> [epochMs]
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
        // OpenClaw's own formatting: Markdown to Chat's markup, split to Chat's size limit.
        const outbound = plugin.outbound
        const clean = outbound.sanitizeText ? outbound.sanitizeText({ text: route.text }) : route.text
        const chunks = outbound.chunker(clean, config.googlechat?.textChunkLimit ?? 4000).filter(c => c.trim())
        const ids = []
        for (const text of chunks) {
          const receipt = await outbound.sendText({
            cfg,
            to: route.conv.chat_id,
            text,
            accountId,
            ...(route.conv.thread_id ? { threadId: route.conv.thread_id } : {}),
          })
          ids.push(receipt?.messageId ?? '')
        }
        mail.markSent(file, rec, { chat_id: route.conv.chat_id, message_ids: ids })
        recentSends.get(route.conv.agent).push(Date.now())
        out.sent++
      } catch (e) {
        const status = Number(e?.status)
        const permanent = status >= 400 && status < 500 && status !== 429
        if (permanent || mail.noteAttempt(file)) {
          mail.markFailed(file, rec, `chat send failed: ${e?.message ?? e}`, agents)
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

  /** Run until stop(): pull events, send replies when they arrive, heartbeat. */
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
      while (!stopping) {
        try {
          await pullOnce(abort.signal)
        } catch (e) {
          if (stopping) break
          log(`pull: ${e?.message ?? e}; retrying in 5s`)
          await new Promise(r => setTimeout(r, 5000))
        }
      }
    } finally {
      watcher.close()
      clearInterval(timer)
    }
  }

  async function stop() {
    stopping = true
    abort?.abort()
    await accountTask?.catch(() => {})
    hostState.targets.delete(accountId)
  }

  return { start, stop, run, pullOnce, processOutboxOnce, mail, plugin, cfg }
}
