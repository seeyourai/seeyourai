package com.seeyourai.app

import android.app.NotificationChannel
import android.app.NotificationManager
import android.app.PendingIntent
import android.content.Context
import android.content.Intent
import android.graphics.Bitmap
import android.graphics.Canvas
import android.graphics.Paint
import android.graphics.Typeface
import android.os.Build
import android.os.Bundle
import androidx.core.app.NotificationCompat
import androidx.core.app.NotificationManagerCompat
import android.app.NotificationChannelGroup
import androidx.core.app.Person
import androidx.core.app.RemoteInput
import androidx.core.content.pm.ShortcutInfoCompat
import androidx.core.content.pm.ShortcutManagerCompat
import androidx.core.graphics.drawable.IconCompat
import com.seeyourai.shared.R

/**
 * The message notifications: like a text from a friend. One conversation per chat, a bot's
 * or one of its clones' (MessagingStyle, the bot as a Person with its initials in its colour, a conversation shortcut so
 * Android files it under Conversations), all in one group. Each bot has its own channel (named after
 * it, in the channel group "Agents"; high importance: it sounds and peeks) plus one for what it marks
 * urgent, and what it marks low goes to a shared quiet one, so the person can tune each bot in
 * Android's own settings (channels: [channelFor]). Tap = that very chat; Reply right from the
 * notification; Mark as read. Main thread (NotifyHub).
 *
 * THE WATCH. Android bridges a phone's notifications to a paired Wear OS watch by itself, unless
 * one is local-only, ongoing-silent or minimum importance. These are none of those (the plan says
 * `localOnly = false`), so they reach the watch, grouped under the summary, each bot replacing its
 * own on the watch (bridge tag) and dismissed there when dismissed here (dismissal id). A short line
 * is the content text (the watch's collapsed view); tapping it on the watch opens the chat on the
 * phone (`setContentIntentAvailableOffline(false)`, "Open on phone"). Reply and Mark as read are
 * actions the watch offers too. The connection line is local-only (MessageService).
 *
 * A picture reads "Sent a picture" (with its caption). No thumbnail in this version: the image is
 * on the computer, and fetching it for the notification is a second download per message.
 */
internal object MessageNotifier {
    /** The channel that existed before one per bot: deleted when found. */
    private const val LEGACY_CHANNEL = "messages"
    private const val GROUP = "com.seeyourai.app.MESSAGES"
    private const val MESSAGE_ID = 1
    private const val SUMMARY_TAG = "summary"
    const val KEY_REPLY = "reply"
    const val ACTION_REPLY = "com.seeyourai.app.MESSAGE_REPLY"
    const val ACTION_READ = "com.seeyourai.app.MESSAGE_READ"
    const val ACTION_DISMISSED = "com.seeyourai.app.MESSAGE_DISMISSED"
    const val ACTION_OPEN_CHAT = "com.seeyourai.app.OPEN_CHAT"
    const val EXTRA_BOT = "bot"
    const val EXTRA_SERVER = "server"
    const val EXTRA_THREAD = "thread"
    const val EXTRA_LABEL = "label"
    const val EXTRA_THREAD_LABEL = "threadLabel"
    const val EXTRA_PATH = "path"
    /** Up to where the notification showed, two lists side by side: the threads, and the newest message's id in each. */
    const val EXTRA_READ_THREADS = "readThreads"
    const val EXTRA_READ_IDS = "readIds"
    /** In the notification itself: every message it shows, for a mark that comes after this process was restarted. */
    private const val SHOWN_THREADS = "seeyourai.threads"
    private const val SHOWN_IDS = "seeyourai.ids"
    private const val SHOWN_TIMES = "seeyourai.times"

    /** The channel group and the shared quiet channel (the summary's too); a bot's own are made when it first writes. */
    fun ensureChannel(context: Context) {
        if (Build.VERSION.SDK_INT < Build.VERSION_CODES.O) return
        val nm = context.getSystemService(NotificationManager::class.java)
        if (nm.getNotificationChannel(LEGACY_CHANNEL) != null) nm.deleteNotificationChannel(LEGACY_CHANNEL)
        nm.createNotificationChannelGroup(NotificationChannelGroup(CHANNEL_GROUP, CHANNEL_GROUP_NAME))
        make(nm, QUIET_CHANNEL)
    }

    /** Create the channel if it is not there (an existing one keeps what the person set). */
    private fun make(nm: NotificationManager, spec: ChannelSpec) {
        if (nm.getNotificationChannel(spec.id) != null) return
        val importance = if (spec.level == ChannelLevel.Loud) NotificationManager.IMPORTANCE_HIGH else NotificationManager.IMPORTANCE_LOW
        nm.createNotificationChannel(
            NotificationChannel(spec.id, spec.name, importance).apply {
                description = spec.description
                if (spec.group.isNotEmpty()) group = spec.group
            },
        )
    }

    internal fun ensureFor(context: Context, spec: ChannelSpec) {
        if (Build.VERSION.SDK_INT < Build.VERSION_CODES.O) return
        ensureChannel(context)
        make(context.getSystemService(NotificationManager::class.java), spec)
    }

    private val me by lazy { Person.Builder().setName("You").setKey("me").build() }

    private fun botPerson(context: Context, c: Inbox.Conversation): Person =
        Person.Builder()
            .setName(c.title)
            .setKey("bot:${c.key}")
            .setIcon(IconCompat.createWithAdaptiveBitmap(avatar(context, c.bot)))
            .setImportant(true)
            .build()

    /** The bot's initials on its colour: its picture in the notification (bots have no 2D picture). */
    private fun avatar(context: Context, bot: String): Bitmap {
        // Adaptive: drawn at 108dp-equivalent with the letters inside the middle 72.
        val size = (108 * context.resources.displayMetrics.density).toInt().coerceIn(96, 432)
        val b = Bitmap.createBitmap(size, size, Bitmap.Config.ARGB_8888)
        val canvas = Canvas(b)
        canvas.drawColor(botColor(bot))
        val text = initials(bot)
        val paint = Paint(Paint.ANTI_ALIAS_FLAG).apply {
            color = 0xFFFFFFFF.toInt()
            typeface = Typeface.create(Typeface.DEFAULT, Typeface.BOLD)
            textAlign = Paint.Align.CENTER
            textSize = size * (if (text.length > 1) 0.26f else 0.32f)
        }
        val y = size / 2f - (paint.descent() + paint.ascent()) / 2f
        canvas.drawText(text, size / 2f, y, paint)
        return b
    }

    /** The intent that opens a chat (MainActivity handles ACTION_OPEN_CHAT): the page [path]. */
    internal fun openIntent(context: Context, bot: String, thread: String = MAIN_THREAD, path: String = chatPath(bot, thread)): Intent? {
        val launch = context.packageManager.getLaunchIntentForPackage(context.packageName) ?: return null
        return Intent(ACTION_OPEN_CHAT)
            .setComponent(launch.component)
            .putExtra(EXTRA_BOT, bot)
            .putExtra(EXTRA_THREAD, thread)
            .putExtra(EXTRA_PATH, path)
            // The front door the message came from: the tap opens the chat there, not on whichever door is current.
            .putExtra(EXTRA_SERVER, serverOf(context))
            .addFlags(Intent.FLAG_ACTIVITY_NEW_TASK or Intent.FLAG_ACTIVITY_SINGLE_TOP)
    }

    internal fun code(key: String, which: Int) = (key.hashCode() and 0x0FFFFFFF) * 4 + which

    private fun broadcast(context: Context, c: Inbox.Conversation, action: String, which: Int, mutable: Boolean): PendingIntent =
        PendingIntent.getBroadcast(
            context, code(c.key, which),
            Intent(context, MessageActionReceiver::class.java)
                .setAction(action)
                .putExtra(EXTRA_BOT, c.bot)
                .putExtra(EXTRA_THREAD, c.thread)
                .putExtra(EXTRA_LABEL, c.label)
                .putExtra(EXTRA_THREAD_LABEL, c.threadLabel)
                .putExtra(EXTRA_PATH, c.path)
                .putExtra(EXTRA_READ_THREADS, c.shown.map { it.thread }.toTypedArray())
                .putExtra(EXTRA_READ_IDS, c.shown.map { it.id }.toTypedArray()),
            // RemoteInput fills the reply in, so Reply's intent must be mutable (it is explicit: only our receiver gets it).
            (if (mutable) PendingIntent.FLAG_MUTABLE else PendingIntent.FLAG_IMMUTABLE) or PendingIntent.FLAG_UPDATE_CURRENT,
        )

    private fun shortcutId(key: String) = "bot:$key"

    private fun pushShortcut(context: Context, c: Inbox.Conversation, person: Person) {
        val open = openIntent(context, c.bot, c.thread, c.path) ?: return
        runCatching {
            ShortcutManagerCompat.pushDynamicShortcut(
                context,
                ShortcutInfoCompat.Builder(context, shortcutId(c.key))
                    .setShortLabel(c.title)
                    .setLongLived(true)
                    .setPerson(person)
                    .setIcon(IconCompat.createWithAdaptiveBitmap(avatar(context, c.bot)))
                    .setIntent(open)
                    .build(),
            )
        }
    }

    /** Post (or update) a chat's conversation. [newMessage]: sound and peek (unless it is low priority); else silent (an update). */
    fun show(context: Context, c: Inbox.Conversation, newMessage: Boolean) {
        val nm = NotificationManagerCompat.from(context)
        if (!NotifyHub.permissionHeld(context)) return
        val plan = planFor(c.bot, c.label, c.priority)
        ensureFor(context, plan.channel)
        val bot = botPerson(context, c)
        pushShortcut(context, c, bot)
        val style = NotificationCompat.MessagingStyle(me)
        for (m in c.messages) style.addMessage(m.text, tsMillis(m.ts), if (m.fromMe) null else bot)
        val reply = NotificationCompat.Action.Builder(R.drawable.ic_notify_message, "Reply", broadcast(context, c, ACTION_REPLY, 0, mutable = true))
            .addRemoteInput(RemoteInput.Builder(KEY_REPLY).setLabel("Message ${c.title}").build())
            .setSemanticAction(NotificationCompat.Action.SEMANTIC_ACTION_REPLY)
            .setShowsUserInterface(false)
            .setAllowGeneratedReplies(true)
            .build()
        val read = NotificationCompat.Action.Builder(0, "Mark as read", broadcast(context, c, ACTION_READ, 1, mutable = false))
            .setSemanticAction(NotificationCompat.Action.SEMANTIC_ACTION_MARK_AS_READ)
            .setShowsUserInterface(false)
            .build()
        val open = openIntent(context, c.bot, c.thread, c.path)?.let {
            PendingIntent.getActivity(context, code(c.key, 2), it, PendingIntent.FLAG_IMMUTABLE or PendingIntent.FLAG_UPDATE_CURRENT)
        }
        val alert = newMessage && plan.alert
        val theirs = c.messages.filter { !it.fromMe }
        val shown = Bundle().apply {
            putStringArray(SHOWN_THREADS, theirs.map { it.thread }.toTypedArray())
            putStringArray(SHOWN_IDS, theirs.map { it.id }.toTypedArray())
            putStringArray(SHOWN_TIMES, theirs.map { it.ts }.toTypedArray())
        }
        val n = NotificationCompat.Builder(context, plan.channel.id)
            .setSmallIcon(R.drawable.ic_notify_message)
            .setContentTitle(c.title)
            .setContentText(watchText(c.messages.lastOrNull()?.text ?: ""))
            .setStyle(style)
            .setShortcutId(shortcutId(c.key))
            .setCategory(NotificationCompat.CATEGORY_MESSAGE)
            .setPriority(NotificationCompat.PRIORITY_HIGH)
            .setColor(botColor(c.bot))
            .setGroup(GROUP)
            .setLocalOnly(plan.localOnly)
            .extend(
                NotificationCompat.WearableExtender()
                    .setBridgeTag("bot:${c.key}")
                    .setDismissalId("bot:${c.key}")
                    .setContentIntentAvailableOffline(false),
            )
            .addExtras(shown)
            .setAutoCancel(true)
            .setOnlyAlertOnce(!alert)
            .setSilent(!alert)
            .setNumber(c.unread)
            .setWhen(c.messages.lastOrNull()?.let { tsMillis(it.ts) } ?: System.currentTimeMillis())
            .addAction(reply)
            .addAction(read)
            .setDeleteIntent(broadcast(context, c, ACTION_DISMISSED, 3, mutable = false))
            .apply { if (open != null) setContentIntent(open) }
            .build()
        try {
            nm.notify(c.key, MESSAGE_ID, n)
            summary(context)
        } catch (_: SecurityException) { /* the permission was taken away a moment ago */ }
    }

    /** The group's summary (Android folds several conversations under it). [gone]: the chat just cancelled, which Android may still list. */
    private fun summary(context: Context, gone: String? = null) {
        val nm = NotificationManagerCompat.from(context)
        val active = NotifyHub.inbox.active()
        if (active.isEmpty()) {
            // After a restart the app remembers none, but chats from before may still be showing: taking the summary away takes them too.
            val others = runCatching { nm.activeNotifications.any { it.id == MESSAGE_ID && it.tag != null && it.tag != SUMMARY_TAG && it.tag != gone } }.getOrDefault(false)
            if (!others) nm.cancel(SUMMARY_TAG, MESSAGE_ID)
            return
        }
        val n = NotificationCompat.Builder(context, QUIET_CHANNEL.id)
            .setSmallIcon(R.drawable.ic_notify_message)
            .setContentTitle(if (active.size == 1) active[0].title else "${active.size} chats have messages")
            .setContentText(watchText(active.joinToString(", ") { it.title }))
            .setStyle(NotificationCompat.InboxStyle().also { s -> active.forEach { s.addLine("${it.title}: ${watchText(it.messages.lastOrNull()?.text ?: "")}") } })
            .setLocalOnly(false)
            .extend(NotificationCompat.WearableExtender().setBridgeTag("summary"))
            .setGroup(GROUP)
            .setGroupSummary(true)
            .setGroupAlertBehavior(NotificationCompat.GROUP_ALERT_CHILDREN)
            .setSilent(true)
            .setAutoCancel(true)
            .build()
        try { nm.notify(SUMMARY_TAG, MESSAGE_ID, n) } catch (_: SecurityException) { }
    }

    /** Take a chat's notification away, by its [chatKey]. */
    fun cancel(context: Context, key: String) {
        val nm = NotificationManagerCompat.from(context)
        nm.cancel(key, MESSAGE_ID)
        summary(context, gone = key)
    }

    /** A chat's notification from before this process started: it goes only when the mark covers every message it shows. */
    fun cancelIfRead(context: Context, m: ReadMark) {
        val key = chatKey(m.bot, m.thread)
        val extras = runCatching { NotificationManagerCompat.from(context).activeNotifications.firstOrNull { it.id == MESSAGE_ID && it.tag == key }?.notification?.extras }.getOrNull() ?: return
        val threads = extras.getStringArray(SHOWN_THREADS) ?: return
        val ids = extras.getStringArray(SHOWN_IDS) ?: return
        val times = extras.getStringArray(SHOWN_TIMES) ?: return
        if (ids.isEmpty() || ids.size != threads.size || ids.size != times.size) return
        if (ids.indices.all { markCovers(m, threads[it], ids[it], times[it]) }) cancel(context, key)
    }

    fun cancelAll(context: Context) {
        val nm = NotificationManagerCompat.from(context)
        runCatching { nm.activeNotifications.filter { it.id == MESSAGE_ID && it.tag != null }.forEach { nm.cancel(it.tag, it.id) } }
        nm.cancel(SUMMARY_TAG, MESSAGE_ID)
        runCatching { context.getSystemService(NotificationManager::class.java).cancel(SIGNED_OUT_ID) }
    }

    private const val SIGNED_OUT_ID = 44

    /** One quiet line when the dashboard refuses the session: sign in again in the app. */
    fun signedOut(context: Context, computer: String) {
        if (!NotifyHub.permissionHeld(context)) return
        MessageService.ensureChannels(context)
        val open = context.packageManager.getLaunchIntentForPackage(context.packageName)?.let {
            PendingIntent.getActivity(context, 12, it, PendingIntent.FLAG_IMMUTABLE or PendingIntent.FLAG_UPDATE_CURRENT)
        }
        val n = NotificationCompat.Builder(context, MessageService.CONNECTION_CHANNEL)
            .setSmallIcon(R.drawable.ic_notify_message)
            .setContentTitle("Message notifications paused")
            .setContentText("Open the app and sign in to $computer again.")
            .setLocalOnly(CONNECTION_PLAN.localOnly)
            .setSilent(true)
            .setAutoCancel(true)
            .apply { if (open != null) setContentIntent(open) }
            .build()
        try { NotificationManagerCompat.from(context).notify(SIGNED_OUT_ID, n) } catch (_: SecurityException) { }
    }

    fun clearSignedOut(context: Context) {
        runCatching { context.getSystemService(NotificationManager::class.java).cancel(SIGNED_OUT_ID) }
    }

    private fun tsMillis(ts: String): Long = runCatching {
        val f = java.text.SimpleDateFormat("yyyy-MM-dd'T'HH:mm:ss.SSS'Z'", java.util.Locale.US)
        f.timeZone = java.util.TimeZone.getTimeZone("UTC")
        f.parse(ts)!!.time
    }.getOrDefault(System.currentTimeMillis())
}
