package com.seeyourai.app

import android.Manifest
import android.content.Context
import android.content.Intent
import android.content.pm.PackageManager
import android.net.Uri
import android.os.Build
import android.os.Handler
import android.os.Looper
import android.os.PowerManager
import android.provider.Settings
import android.webkit.CookieManager
import androidx.core.app.NotificationManagerCompat
import androidx.core.content.ContextCompat

/**
 * What the app keeps for message notifications: off by default; the dashboard's session cookie
 * (copied from the web view when a page loads, so the service never needs a web view); the feed's
 * cursor; and the time of the newest message notified (`since`, for after a restart).
 * App-private (MODE_PRIVATE, and the app allows no backup).
 */
internal class NotifyPrefs(context: Context) {
    private val p = context.applicationContext.getSharedPreferences("seeyourai_notify", Context.MODE_PRIVATE)
    var enabled: Boolean
        get() = p.getBoolean("enabled", false)
        set(v) { p.edit().putBoolean("enabled", v).apply() }
    var cookie: String?
        get() = p.getString("cookie", null)
        set(v) { p.edit().putString("cookie", v).apply() }
    var cursor: String?
        get() = p.getString("cursor", null)
        set(v) { p.edit().putString("cursor", v).apply() }
    var since: String?
        get() = p.getString("since", null)
        set(v) { p.edit().putString("since", v).apply() }
    /** Read here with no way to tell the dashboard then: bot, thread and id, one to a line, each, told when the connection is back. */
    var untoldReads: Set<String>
        get() = p.getStringSet("untold_reads", emptySet()).orEmpty().toSet()
        set(v) { p.edit().putStringSet("untold_reads", v).apply() }
    var state: FeedState
        get() = FeedState.of(p.getString("state", null))
        set(v) { p.edit().putString("state", v.wire).apply() }

    fun forget() { p.edit().clear().apply() }
}

/**
 * The dashboard message notifications belong to: the front door they were turned on for
 * ("notify_server"), else the current one (AndroidServerStore's "server_url"). Switching front doors
 * leaves them on the door they came from.
 */
internal fun serverOf(context: Context): String? {
    val p = context.applicationContext.getSharedPreferences("seeyourai", Context.MODE_PRIVATE)
    return p.getString("notify_server", null) ?: p.getString("server_url", null)
}

/** UTC now as the feed writes times ("2026-01-01T12:00:00.000Z"). */
internal fun isoNow(): String {
    val f = java.text.SimpleDateFormat("yyyy-MM-dd'T'HH:mm:ss.SSS'Z'", java.util.Locale.US)
    f.timeZone = java.util.TimeZone.getTimeZone("UTC")
    return f.format(java.util.Date())
}

/**
 * Process-wide glue for message notifications: the [Inbox] (what is showing), the connection's
 * state, the screen (which chat is open, whether the app is on screen), and opening a chat from a
 * notification. Main thread only; the service and the receivers post here.
 */
object NotifyHub {
    internal val inbox = Inbox()
    private val main by lazy { Handler(Looper.getMainLooper()) }

    /** Tells the page's status line that something changed (set while a web view is up). */
    internal var onChange: (() -> Unit)? = null

    /** Opens a chat's page (a path) in the web view on screen; null while there is none. */
    internal var openInView: ((String) -> Unit)? = null
    private var pendingChat: String? = null

    internal var state: FeedState = FeedState.Off
        private set

    internal fun post(f: () -> Unit) { if (Looper.myLooper() == Looper.getMainLooper()) f() else main.post(f) }

    internal fun setState(context: Context, s: FeedState) = post {
        if (state == s) return@post
        state = s
        NotifyPrefs(context).state = s
        onChange?.invoke()
    }

    /** What the feed brought: what was read on another device goes first, then the new messages' notifications. */
    internal fun deliver(context: Context, items: List<FeedItem>, reads: List<ReadMark> = emptyList()) = post {
        if (!NotifyPrefs(context).enabled) return@post
        // The app was restarted since: Android still shows chats this process never heard of.
        for (m in reads) if (inbox.conversation(chatKey(m.bot, m.thread)) == null) MessageNotifier.cancelIfRead(context, m)
        for (s in inbox.read(reads)) s.left?.let { MessageNotifier.show(context, it, newMessage = false) } ?: MessageNotifier.cancel(context, s.key)
        // An agent asking for something is not a message: its own notification, per prompt, replaced or removed with it.
        val (notices, messages) = items.partition { it.kind != null }
        for (n in notices) if (n.isNotice()) { if (n.isNoticeClosed()) PermissionNotifier.cancel(context, n) else PermissionNotifier.show(context, n) }
        for (c in inbox.add(messages)) MessageNotifier.show(context, c, newMessage = true)
    }

    /** The page's notify.viewing, and the activity's resume/pause. */
    internal fun viewing(context: Context, key: String?, foreground: Boolean) = post {
        inbox.viewing(key, foreground)?.let { MessageNotifier.cancel(context, it) }
    }

    internal fun foreground(context: Context, on: Boolean) {
        viewing(context, inbox.viewingChat, on)
        if (on) MessageService.appOpened() // what was read elsewhere meanwhile goes now
    }

    /** Read, swiped away, or opened: the chat's notification goes ([key]: its [chatKey]). */
    internal fun clear(context: Context, key: String) = post {
        inbox.clear(key)
        MessageNotifier.cancel(context, key)
    }

    /**
     * From a notification's tap (MainActivity): show the chat it is from, the page [path] (null or not a page of the
     * dashboard: where [chatPath] says). [afterSwitch]: the tap switched to another front door, so it opens once that door's page loads.
     */
    fun openChat(context: Context, bot: String, thread: String?, path: String?, afterSwitch: Boolean = false) {
        if (!BridgeDispatcher.validBot(bot)) return
        val from = thread ?: MAIN_THREAD
        clear(context, chatKey(bot, from))
        val page = path?.takeIf(::isPagePath) ?: chatPath(bot, from)
        val view = openInView
        if (view != null && !afterSwitch) view(page) else pendingChat = page
    }

    /** The chat's page to open when the web view first loads (a tap that started the app). */
    internal fun takePendingChat(): String? = pendingChat.also { pendingChat = null }

    internal fun permissionHeld(context: Context): Boolean =
        (Build.VERSION.SDK_INT < 33 ||
            ContextCompat.checkSelfPermission(context, Manifest.permission.POST_NOTIFICATIONS) == PackageManager.PERMISSION_GRANTED) &&
            NotificationManagerCompat.from(context).areNotificationsEnabled()

    internal fun batteryLimited(context: Context): Boolean =
        !(context.getSystemService(Context.POWER_SERVICE) as PowerManager).isIgnoringBatteryOptimizations(context.packageName)

    internal fun status(context: Context): Map<String, Any?> {
        val prefs = NotifyPrefs(context)
        return mapOf(
            "enabled" to prefs.enabled,
            "permission" to if (permissionHeld(context)) "granted" else "off",
            "state" to (if (prefs.enabled) state else FeedState.Off).wire,
            "computer" to (serverOf(context)?.let(::computerName) ?: ""),
            "batteryLimited" to batteryLimited(context),
        )
    }

    /** The session cookie of the page just loaded, for the service; and a signed-out feed starts again. */
    internal fun pageLoaded(context: Context, url: String) {
        val origin = originOf(url) ?: return
        if (origin != serverOf(context)?.let(::originOf)) return
        val prefs = NotifyPrefs(context)
        val cookie = runCatching { CookieManager.getInstance().getCookie(origin) }.getOrNull()
        val changed = cookie != prefs.cookie
        if (changed) prefs.cookie = cookie
        if (prefs.enabled && (changed || state == FeedState.SignedOut || state == FeedState.Off)) {
            MessageNotifier.clearSignedOut(context)
            MessageService.start(context)
        }
    }

    /** Turn on (the permission is already there): from now on, not the history before. */
    internal fun enable(context: Context, pageUrl: String?) {
        val prefs = NotifyPrefs(context)
        if (prefs.since == null) prefs.since = isoNow()
        prefs.enabled = true
        (pageUrl ?: serverOf(context))?.let(::originOf)?.let { o ->
            context.applicationContext.getSharedPreferences("seeyourai", Context.MODE_PRIVATE).edit().putString("notify_server", o).apply()
        }
        if (pageUrl != null) originOf(pageUrl)?.let { o ->
            runCatching { CookieManager.getInstance().getCookie(o) }.getOrNull()?.let { prefs.cookie = it }
        }
        MessageService.start(context)
    }

    /** Turn off: the connection stops, what is showing goes, and nothing is kept but "off". */
    fun disable(context: Context) {
        NotifyPrefs(context).forget()
        context.applicationContext.getSharedPreferences("seeyourai", Context.MODE_PRIVATE).edit().remove("notify_server").apply()
        MessageService.stop(context)
        post {
            inbox.clearAll()
            MessageNotifier.cancelAll(context)
            state = FeedState.Off
            onChange?.invoke()
        }
    }

    /** Android's battery settings for the app, where it may be let run unrestricted. */
    internal fun openBatterySettings(context: Context): Boolean {
        val tries = listOf(
            Intent(Settings.ACTION_IGNORE_BATTERY_OPTIMIZATION_SETTINGS),
            Intent(Settings.ACTION_APPLICATION_DETAILS_SETTINGS, Uri.parse("package:${context.packageName}")),
        )
        for (i in tries) {
            try {
                context.startActivity(i.addFlags(Intent.FLAG_ACTIVITY_NEW_TASK)); return true
            } catch (_: Exception) { /* next */ }
        }
        return false
    }
}
