package com.seeyourai.app

/**
 * The page<->shell bridge, `window.seeyourai` (plan §3.5). Shared by every platform so
 * Android and iOS answer pages identically; only the transport is platform code
 * (Android: androidx.webkit document-start script + web message listener, offered to
 * the configured server origin only).
 *
 * What the page sees:
 *
 *   window.seeyourai = {
 *     shellVersion: "0.3.0",          // the app's versionName
 *     bridgeVersion: 1,               // bumped only when the envelope below changes
 *     platform: "android",
 *     capabilities: { call: 2 },      // name -> version; additive
 *     call(name, args) -> Promise,    // rejects an Error with .code ("unsupported", "failed", "bad-args")
 *     on(event, handler) -> off()     // "call.ended" {reason}
 *   }
 *
 * Calls (capability `call`):
 *   call.start {bot, ring?}   v1. A real phone call where Android has Telecom (call-style
 *                             notification, lock screen, headset and car buttons, call log),
 *                             else a microphone foreground service. Resolves {state, bot, ringing}.
 *                             v2: ring: true shows "Calling <bot>…" until call.answered.
 *   call.answered {}          v2. The bot picked up. Resolves {answered: false} when no call is on.
 *   call.end {reason?}        v1. Hang up. v2: reason "bot" (the bot hung up) or "no-answer"
 *                             files the call that way. Resolves {ended}.
 *   event call.ended {reason} hangup, another-call, aborted, stopped, app-closed, page-reloaded
 *
 * Wire format (JSON strings both ways):
 *   page -> shell  {"hello":1}                          once per document: gives the shell a way back
 *   page -> shell  {"id":7,"name":"call.start","args":{"bot":"mybot"}}
 *   shell -> page  {"id":7,"result":{...}}  or  {"id":7,"error":{"code":"...","message":"..."}}
 *   shell -> page  {"event":"call.ended","data":{"reason":"hangup"}}
 */
/** Fallback only: Android reports the installed versionName. */
const val SHELL_VERSION = "0.3.0"
const val BRIDGE_VERSION = 1
const val BRIDGE_PLATFORM = "android"

/** The JS name of the native transport object the platform injects. */
const val BRIDGE_NATIVE_NAME = "seeyouraiNative"

/** Capability name -> version. Add a name when a native feature lands; bump one when it changes. */
val SHELL_CAPABILITIES: Map<String, Int> = mapOf("call" to 2)

/** The document-start script that defines `window.seeyourai` over [BRIDGE_NATIVE_NAME]. */
fun bridgeScript(
    shellVersion: String = SHELL_VERSION,
    capabilities: Map<String, Int> = SHELL_CAPABILITIES,
    platform: String = BRIDGE_PLATFORM,
): String {
    val caps = jsonOf(capabilities)
    return """
(function () {
  if (window.seeyourai) return;
  var N = window.$BRIDGE_NATIVE_NAME;
  if (!N || typeof N.postMessage !== 'function') return;
  var seq = 0, pending = {}, handlers = {};
  N.onmessage = function (e) {
    var m;
    try { m = JSON.parse(e.data); } catch (_) { return; }
    if (!m || typeof m !== 'object') return;
    if (typeof m.id === 'number') {
      var p = pending[m.id];
      if (!p) return;
      delete pending[m.id];
      if (m.error) {
        var err = new Error(m.error.message || m.error.code || 'failed');
        err.code = m.error.code || 'failed';
        p.reject(err);
      } else p.resolve(m.result === undefined ? null : m.result);
    } else if (typeof m.event === 'string') {
      (handlers[m.event] || []).slice().forEach(function (fn) { try { fn(m.data); } catch (_) {} });
    }
  };
  window.seeyourai = Object.freeze({
    shellVersion: ${jsonOf(shellVersion)},
    bridgeVersion: $BRIDGE_VERSION,
    platform: ${jsonOf(platform)},
    capabilities: Object.freeze($caps),
    call: function (name, args) {
      return new Promise(function (resolve, reject) {
        var id = ++seq;
        pending[id] = { resolve: resolve, reject: reject };
        try { N.postMessage(JSON.stringify({ id: id, name: String(name), args: args === undefined ? null : args })); }
        catch (err) { delete pending[id]; reject(err); }
      });
    },
    on: function (event, fn) {
      (handlers[event] = handlers[event] || []).push(fn);
      return function () {
        var l = handlers[event] || [], i = l.indexOf(fn);
        if (i >= 0) l.splice(i, 1);
      };
    }
  });
  N.postMessage(JSON.stringify({ hello: $BRIDGE_VERSION }));
})();
""".trim()
}

/** "https://host:4301/talk?x" -> "https://host:4301" (the allowed-origin rule); null if unusable. */
fun originOf(url: String): String? {
    val scheme = url.substringBefore("://", "").lowercase()
    if (scheme != "https" && scheme != "http") return null
    val authority = url.substringAfter("://").substringBefore('/').substringBefore('?').substringBefore('#')
    if (authority.isEmpty() || authority.contains('@')) return null
    return "$scheme://${authority.lowercase()}"
}

/** One reply to a page call. */
sealed interface BridgeReply {
    data class Ok(val result: Map<String, Any?> = emptyMap()) : BridgeReply
    data class Err(val code: String, val message: String) : BridgeReply
}

/** The page's messages, decoded by the platform into plain maps (strings, numbers, booleans, maps, lists). */
class BridgeDispatcher(private val call: CallController) {
    fun handle(name: String, args: Map<String, Any?>, reply: (BridgeReply) -> Unit) {
        when (name) {
            "call.start" -> {
                val bot = args["bot"]
                val ring = args["ring"] ?: false
                if (bot !is String || !validBot(bot) || ring !is Boolean) {
                    reply(BridgeReply.Err("bad-args", "call.start needs {bot: <name>, ring?: boolean}")); return
                }
                call.start(bot, ring) { err ->
                    reply(
                        if (err == null) BridgeReply.Ok(mapOf("state" to "active", "bot" to bot, "ringing" to call.ringing))
                        else BridgeReply.Err("failed", err),
                    )
                }
            }
            "call.answered" -> reply(BridgeReply.Ok(mapOf("answered" to call.answered())))
            "call.end" -> {
                val reason = args["reason"]
                if (reason != null && (reason !is String || reason !in PAGE_END_REASONS)) {
                    reply(BridgeReply.Err("bad-args", "call.end reason is one of ${PAGE_END_REASONS.joinToString()}")); return
                }
                reply(BridgeReply.Ok(mapOf("ended" to call.end(reason as String?))))
            }
            else -> reply(BridgeReply.Err("unsupported", "the app does not know $name"))
        }
    }

    companion object {
        /** What a page may say ended its call. */
        val PAGE_END_REASONS = setOf(EndReason.HANGUP, EndReason.BOT, EndReason.NO_ANSWER)

        fun validBot(bot: String): Boolean =
            bot.isNotBlank() && bot.length <= 128 && bot.none { it.isISOControl() }
    }
}

fun replyJson(id: Number, reply: BridgeReply): String = when (reply) {
    is BridgeReply.Ok -> jsonOf(mapOf("id" to id, "result" to reply.result))
    is BridgeReply.Err -> jsonOf(mapOf("id" to id, "error" to mapOf("code" to reply.code, "message" to reply.message)))
}

fun eventJson(event: String, data: Map<String, Any?>): String = jsonOf(mapOf("event" to event, "data" to data))

/** A small JSON writer for the bridge's own messages. */
fun jsonOf(v: Any?): String = StringBuilder().also { it.writeJson(v) }.toString()

private fun StringBuilder.writeJson(v: Any?) {
    when (v) {
        null -> append("null")
        is String -> writeString(v)
        is Boolean -> append(v.toString())
        is Int, is Long, is Short, is Byte -> append(v.toString())
        is Double -> if (v.isFinite()) append(v.toString()) else append("null")
        is Float -> if (v.isFinite()) append(v.toString()) else append("null")
        is Map<*, *> -> {
            append('{')
            var first = true
            for ((k, value) in v) {
                if (!first) append(',')
                first = false
                writeString(k.toString())
                append(':')
                writeJson(value)
            }
            append('}')
        }
        is Iterable<*> -> {
            append('[')
            var first = true
            for (item in v) {
                if (!first) append(',')
                first = false
                writeJson(item)
            }
            append(']')
        }
        else -> writeString(v.toString())
    }
}

private fun StringBuilder.writeString(s: String) {
    append('"')
    for (c in s) {
        when {
            c == '"' -> append("\\\"")
            c == '\\' -> append("\\\\")
            c == '\n' -> append("\\n")
            c == '\r' -> append("\\r")
            c == '\t' -> append("\\t")
            // < and the line separators: safe inside a <script> and in JS source alike.
            c < ' ' || c == '<' || c == ' ' || c == ' ' -> {
                append("\\u")
                append(c.code.toString(16).padStart(4, '0'))
            }
            else -> append(c)
        }
    }
    append('"')
}
