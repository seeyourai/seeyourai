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
 *     capabilities: { call: 4, update: 2, notify: 2, computers: 2, auth: 2 }, // name -> version; additive
 *     call(name, args) -> Promise,    // rejects an Error with .code ("unsupported", "failed", "bad-args")
 *     on(event, handler) -> off()     // "call.ended" {reason}, "call.mute", "call.audio"
 *   }
 *
 * Calls (capability `call`):
 *   call.start {bot, ring?}   v1. A real phone call where Android has Telecom (call-style
 *                             notification, lock screen, headset and car buttons, call log),
 *                             else a microphone foreground service. Resolves {state, bot, ringing}.
 *                             Without the microphone permission it asks (one question shared with
 *                             the page's getUserMedia, PermissionGate) and waits; refused = "failed".
 *                             v2: ring: true shows "Calling <bot>…" until call.answered.
 *   call.answered {}          v2. The bot picked up. Resolves {answered: false} when no call is on.
 *   call.end {reason?}        v1. Hang up. v2: reason "bot" (the bot hung up) or "no-answer"
 *                             files the call that way. Resolves {ended}.
 *   event call.ended {reason} hangup, another-call, aborted, stopped, app-closed, page-reloaded
 *   call.muted {muted}        v3. The page's microphone is muted or not (it owns it); the
 *                             notification's Mute button shows it. Resolves {muted}.
 *   event call.mute {muted}   v3. Mute in the notification: the page should mute (or unmute) and
 *                             answer with call.muted. Only for a page that said controls: ["mute"].
 *   call.start {controls?}    v4. controls: ["mute"] = the page answers call.mute (an older page
 *                             sends none, and its notification has no Mute).
 *   call.speaker {on}         v4. Sound to the speaker, or back to where it was (earpiece, wired or
 *                             Bluetooth headset). Resolves {speaker, speakerAvailable, route} as it
 *                             is once Android has moved the sound (or 1.5 s passed); rejects "failed" when it cannot switch now.
 * Updates (capability `update`, AppUpdate.kt; 1 = check only, 2 = the page may also install):
 *   app.checkUpdate {}        Ask the dashboard for a newer build now (the app also asks once a
 *                             page has loaded). Resolves {available, versionName?, versionCode?}.
 *   app.install {}            update 2. Start installing the build on offer: the same flow as the
 *                             app's own Update button (download, verify, PackageInstaller); the app's
 *                             dialog shows its progress and outcome. Resolves {started: true,
 *                             versionName, versionCode} once started; rejects "no-update" (nothing
 *                             newer on offer), "busy" (an update is already downloading) or
 *                             "unsupported". A page must check `capabilities.update >= 2` first; at 1
 *                             it is unknown ("unsupported").
 *   event app.update {available, versionName?, versionCode?}
 *                             A newer build is on offer. The app shows its own "Update available"
 *                             prompt; the page need not show anything.
 *   event app.install {state, message?}
 *                             Progress or outcome of an install: "downloading", "installing",
 *                             "failed" (with message), or "idle" (dismissed).
 *
 * Message notifications (capability `notify`, Notify.kt; the app keeps one quiet connection to
 * this dashboard and posts a notification when a bot writes in web chat; off until turned on):
 *   notify.status {}          Resolves {enabled, permission: "granted"|"off", state, computer,
 *                             batteryLimited}. state: off, connecting, connected, retrying,
 *                             signed-out (sign in again; it starts by itself then), unsupported.
 *   notify.enable {}          Asks for the notification permission (Android 13+) if needed, then
 *                             starts. Resolves the status; rejects "denied" when it is refused.
 *   notify.disable {}         Stops, and clears what is showing. Resolves the status.
 *   notify.viewing {bot, thread?}  The chat open on the page (bot: null when none; thread: a clone's,
 *                             notify 2). While the app is on screen that chat's messages are not
 *                             notified, and its notification goes.
 *   notify.battery {}         Opens Android's battery settings for the app, where the person may let
 *                             it run unrestricted (delivery is late otherwise). Resolves {opened}.
 *   event notify.status {...} The status above, whenever the connection's state changes.
 *
 * Computers (capability `computers`, FrontDoors.kt, Computers.kt): the app keeps a list of saved front doors
 * (your own computer, another install, a website) and shows one at a time.
 *   app.computers {}          Version 1, in every version. Opens the app's own switcher over the page, where the
 *                             PERSON picks another saved front door, or adds, renames, reorders or removes one.
 *                             It only opens that screen; any args are ignored. Resolves {opened: true}.
 *   computers.list {}         v2. For the page's own sheet. Resolves {current, max, computers: [{id, name, url,
 *                             current, encrypted}]}; every call below resolves the same, as it is after. NOTE: a
 *                             saved computer's page therefore sees the addresses of the OTHER saved computers (and
 *                             could switch to one of them). Pages on a saved computer are trusted with that.
 *   computers.switch {id}     v2. Open a saved computer ("failed": no such id; the app asks first when a call is on).
 *   computers.move {id, by}   v2. by: -1 or 1.
 *   computers.rename {id, name?}  v2. The APP asks the person on a dialog of its own, the box starting at `name`
 *                             (or the current one); "declined" when they cancel. The page cannot set a label itself.
 *   computers.add {}          v2. Opens the app's own add screen, where the person types the address; resolves
 *                             {opened: true}. The page can never hand over an address (args are ignored).
 *   computers.remove {id}     v2. The app asks the person first, natively ("declined" when they say no).
 *                             rename and remove: one question at a time ("busy" while another is open), and taps in
 *                             the first half second after one appears are ignored.
 *                             Only the app's WebView on a SAVED computer's origin can call any of this (the
 *                             message listener is limited to the current computer's origin).
 *
 *   event call.audio {speaker, speakerAvailable, route}
 *                             v4. Where the sound is: once the call is on (if known), and on every
 *                             change, also one made from the notification or by the system.
 *
 * Fingerprint (capability `auth`, DeviceKeyAuth.kt, DeviceKey.kt): "Confirm it's you" with a key in the phone's secure
 * hardware instead of the PIN. Only the main frame of the computer's own origin may call these.
 *   auth.status {keyId?}      Resolves {available, hasKey}.
 *   auth.enroll {challenge}   Makes this computer's key and signs the challenge. Resolves {publicKey, signature, keyId, attestation}.
 *   auth.sign {challenge}     Asks for the fingerprint, resolves {signature}. Rejects "invalidated" when the phone's fingerprints changed.
 *   auth.forget {}            Deletes the key. Resolves {forgotten}.
 *   auth.commit {} / auth.discard {}   (version 2) Keep / drop a key just made by auth.enroll (the old one stays until commit).
 *                             Errors: unsupported, no-biometric, cancelled, invalidated, busy, bad-args. The app builds the signed
 *                             message (seeyourai-device-key-v1|<enroll|proof>|<origin>|<challenge>); the page passes only the challenge.
 *
 * System bars: the shell itself reads the page's `<meta name="theme-color">` (no call; an older
 * page works too) and paints the status and navigation bars that colour, icons dark or light to match.
 *
 * Wire format (JSON strings both ways):
 *   page -> shell  {"hello":1}                          once per document: gives the shell a way back
 *   script -> shell {"bars":"#f5f5f6"}                   the theme-color, at load and on every change
 *   page -> shell  {"id":7,"name":"call.start","args":{"bot":"mybot"}}
 *   shell -> page  {"id":7,"result":{...}}  or  {"id":7,"error":{"code":"...","message":"..."}}
 *   shell -> page  {"event":"call.ended","data":{"reason":"hangup"}}
 */
/** Fallback only: Android reports the installed versionName. */
const val SHELL_VERSION = "0.5.0"
const val BRIDGE_VERSION = 1
const val BRIDGE_PLATFORM = "android"

/** The JS name of the native transport object the platform injects. */
const val BRIDGE_NATIVE_NAME = "seeyouraiNative"

/** Capability name -> version. Add a name when a native feature lands; bump one when it changes. */
val SHELL_CAPABILITIES: Map<String, Int> = mapOf("call" to 4, "update" to 2, "notify" to 2, "computers" to 2, "auth" to 2)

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
  // The page's edge colour (its theme-color, which follows Light/Dark live) for the system bars.
  function bars() {
    var m = document.querySelector('meta[name="theme-color"]');
    if (m && m.content) N.postMessage(JSON.stringify({ bars: m.content }));
  }
  document.addEventListener('DOMContentLoaded', function () {
    bars();
    var m = document.querySelector('meta[name="theme-color"]');
    if (m) new MutationObserver(bars).observe(m, { attributes: true, attributeFilter: ['content'] });
  });
})();
""".trim()
}

/** "https://host:4301/talk?x" -> "https://host:4301" (the allowed-origin rule); null if unusable. */
fun originOf(url: String): String? {
    val scheme = url.substringBefore("://", "").lowercase()
    if (scheme != "https" && scheme != "http") return null
    val authority = url.substringAfter("://").substringBefore('/').substringBefore('?').substringBefore('#')
    if (authority.isEmpty() || authority.contains('@')) return null
    // The default port is no different from none: https://host:443 is https://host.
    val host = authority.lowercase().removeSuffix(if (scheme == "https") ":443" else ":80")
    return "$scheme://$host"
}

/**
 * What the app runs in the dashboard's page when the app comes back to the front: one event on
 * `document` that the page treats like `online` (read again, replace its socket, check the version;
 * never a reload, so a draft stays). Kept here as a constant so the name cannot drift from the page's
 * (src/ui/resume.ts), and so a test can pin it.
 */
const val RESUME_SCRIPT = "document.dispatchEvent(new Event('seeyourai:resume'))"

/** Run [RESUME_SCRIPT] only in the dashboard's own origin ([current] is the view's address now). */
fun resumeScriptFor(dashboard: String, current: String?): String? {
    val origin = originOf(dashboard) ?: return null
    return if (current != null && originOf(current) == origin) RESUME_SCRIPT else null
}

/** One reply to a page call. */
sealed interface BridgeReply {
    data class Ok(val result: Map<String, Any?> = emptyMap()) : BridgeReply
    data class Err(val code: String, val message: String) : BridgeReply
}

/** The page's messages, decoded by the platform into plain maps (strings, numbers, booleans, maps, lists). */
class BridgeDispatcher(
    private val call: CallController,
    private val updates: AppUpdates? = null,
    private val notifications: AppNotifications? = null,
    /** Opens the front-door switcher over the page (capability `computers`); null where the shell has none. */
    private val openSwitcher: (() -> Unit)? = null,
    /** The saved computers for the page's own sheet (capability `computers` 2, Computers.kt). */
    private val computers: ComputersHost? = null,
    /** The fingerprint for "Confirm it's you" (capability `auth`, DeviceKeyAuth.kt); null where the shell has none. */
    private val auth: AppAuth? = null,
) {
    fun handle(name: String, args: Map<String, Any?>, reply: (BridgeReply) -> Unit) {
        when (name) {
            "call.start" -> {
                val bot = args["bot"]
                val ring = args["ring"] ?: false
                if (bot !is String || !validBot(bot) || ring !is Boolean) {
                    reply(BridgeReply.Err("bad-args", "call.start needs {bot: <name>, ring?: boolean}")); return
                }
                // v4: the page answers call.mute. Anything else in controls is for later and ignored.
                val pageMutes = (args["controls"] as? List<*>)?.contains("mute") == true
                call.start(bot, ring, pageMutes) { err ->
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
            "call.muted" -> {
                val muted = args["muted"]
                if (muted !is Boolean) { reply(BridgeReply.Err("bad-args", "call.muted needs {muted: boolean}")); return }
                call.pageMuted(muted)
                reply(BridgeReply.Ok(mapOf("muted" to call.audio.muted)))
            }
            "call.speaker" -> {
                val on = args["on"]
                if (on !is Boolean) { reply(BridgeReply.Err("bad-args", "call.speaker needs {on: boolean}")); return }
                when {
                    call.state != CallState.Active -> reply(BridgeReply.Err("failed", "no call is on"))
                    !call.audio.speakerAvailable -> reply(BridgeReply.Err("failed", "the speaker cannot be switched now"))
                    else -> call.speakerThen(on) { ok ->
                        reply(if (ok) BridgeReply.Ok(call.audio.toPage()) else BridgeReply.Err("failed", "Android would not switch the sound"))
                    }
                }
            }
            "app.checkUpdate" -> {
                val u = updates ?: run { reply(BridgeReply.Err("unsupported", "this app cannot update itself")); return }
                u.check { reply(BridgeReply.Ok(it)) }
            }
            "app.install" -> {
                val u = updates ?: run { reply(BridgeReply.Err("unsupported", "this app cannot update itself")); return }
                reply(installReply(u.installOffered()))
            }
            "app.computers" -> {
                val open = openSwitcher ?: run { reply(BridgeReply.Err("unsupported", "this app has no computer switcher")); return }
                open()
                reply(BridgeReply.Ok(mapOf("opened" to true)))
            }
            else ->
                if (name.startsWith("auth.")) handleAuth(auth, name, args, reply)
                else if (name.startsWith("computers.")) handleComputers(computers, name, args, reply)
                else if (name.startsWith("notify.")) handleNotify(notifications, name, args, reply)
                else reply(BridgeReply.Err("unsupported", "the app does not know $name"))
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
