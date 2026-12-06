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
import androidx.core.app.NotificationCompat
import androidx.core.app.NotificationManagerCompat
import androidx.core.app.Person
import androidx.core.app.RemoteInput
import androidx.core.content.pm.ShortcutInfoCompat
import androidx.core.content.pm.ShortcutManagerCompat
import androidx.core.graphics.drawable.IconCompat
import com.seeyourai.shared.R

/**
 * The message notifications: like a text from a friend. One conversation per bot
 * (MessagingStyle, the bot as a Person with its initials in its colour, a conversation shortcut so
 * Android files it under Conversations), all in one group, on the "Messages" channel (high
 * importance: it sounds and peeks). Tap = that bot's chat; Reply right from the notification;
 * Mark as read. Main thread (NotifyHub).
 *
 * A picture reads "Sent a picture" (with its caption). No thumbnail in this version: the image is
 * on the computer, and fetching it for the notification is a second download per message.
 */
internal object MessageNotifier {
    const val CHANNEL = "messages"
    private const val GROUP = "com.seeyourai.app.MESSAGES"
    private const val MESSAGE_ID = 1
    private const val SUMMARY_TAG = "summary"
    const val KEY_REPLY = "reply"
    const val ACTION_REPLY = "com.seeyourai.app.MESSAGE_REPLY"
    const val ACTION_READ = "com.seeyourai.app.MESSAGE_READ"
    const val ACTION_DISMISSED = "com.seeyourai.app.MESSAGE_DISMISSED"
    const val ACTION_OPEN_CHAT = "com.seeyourai.app.OPEN_CHAT"
    const val EXTRA_BOT = "bot"
    const val EXTRA_THREAD = "thread"
    const val EXTRA_LABEL = "label"

    fun ensureChannel(context: Context) {
        if (Build.VERSION.SDK_INT < Build.VERSION_CODES.O) return
        val nm = context.getSystemService(NotificationManager::class.java)
        if (nm.getNotificationChannel(CHANNEL) != null) return
        nm.createNotificationChannel(
            NotificationChannel(CHANNEL, "Messages", NotificationManager.IMPORTANCE_HIGH).apply {
                description = "When a bot writes to you"
            },
        )
    }

    private val me by lazy { Person.Builder().setName("You").setKey("me").build() }

    private fun botPerson(context: Context, c: Inbox.Conversation): Person =
        Person.Builder()
            .setName(c.label)
            .setKey("bot:${c.bot}")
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

    /** The intent that opens a bot's chat (MainActivity handles ACTION_OPEN_CHAT). */
    private fun openIntent(context: Context, bot: String): Intent? {
        val launch = context.packageManager.getLaunchIntentForPackage(context.packageName) ?: return null
        return Intent(ACTION_OPEN_CHAT)
            .setComponent(launch.component)
            .putExtra(EXTRA_BOT, bot)
            .addFlags(Intent.FLAG_ACTIVITY_NEW_TASK or Intent.FLAG_ACTIVITY_SINGLE_TOP)
    }

    private fun code(bot: String, which: Int) = (bot.hashCode() and 0x0FFFFFFF) * 4 + which

    private fun broadcast(context: Context, c: Inbox.Conversation, action: String, which: Int, mutable: Boolean): PendingIntent =
        PendingIntent.getBroadcast(
            context, code(c.bot, which),
            Intent(context, MessageActionReceiver::class.java)
                .setAction(action)
                .putExtra(EXTRA_BOT, c.bot)
                .putExtra(EXTRA_THREAD, c.thread)
                .putExtra(EXTRA_LABEL, c.label),
            // RemoteInput fills the reply in, so Reply's intent must be mutable (it is explicit: only our receiver gets it).
            (if (mutable) PendingIntent.FLAG_MUTABLE else PendingIntent.FLAG_IMMUTABLE) or PendingIntent.FLAG_UPDATE_CURRENT,
        )

    private fun shortcutId(bot: String) = "bot:$bot"

    private fun pushShortcut(context: Context, c: Inbox.Conversation, person: Person) {
        val open = openIntent(context, c.bot) ?: return
        runCatching {
            ShortcutManagerCompat.pushDynamicShortcut(
                context,
                ShortcutInfoCompat.Builder(context, shortcutId(c.bot))
                    .setShortLabel(c.label)
                    .setLongLived(true)
                    .setPerson(person)
                    .setIcon(IconCompat.createWithAdaptiveBitmap(avatar(context, c.bot)))
                    .setIntent(open)
                    .build(),
            )
        }
    }

    /** Post (or update) a bot's conversation. [alert]: sound and peek (a new message); else silent (an update). */
    fun show(context: Context, c: Inbox.Conversation, alert: Boolean) {
        val nm = NotificationManagerCompat.from(context)
        if (!NotifyHub.permissionHeld(context)) return
        ensureChannel(context)
        val bot = botPerson(context, c)
        pushShortcut(context, c, bot)
        val style = NotificationCompat.MessagingStyle(me)
        for (m in c.messages) style.addMessage(m.text, tsMillis(m.ts), if (m.fromMe) null else bot)
        val reply = NotificationCompat.Action.Builder(R.drawable.ic_notify_message, "Reply", broadcast(context, c, ACTION_REPLY, 0, mutable = true))
            .addRemoteInput(RemoteInput.Builder(KEY_REPLY).setLabel("Message ${c.label}").build())
            .setSemanticAction(NotificationCompat.Action.SEMANTIC_ACTION_REPLY)
            .setShowsUserInterface(false)
            .setAllowGeneratedReplies(true)
            .build()
        val read = NotificationCompat.Action.Builder(0, "Mark as read", broadcast(context, c, ACTION_READ, 1, mutable = false))
            .setSemanticAction(NotificationCompat.Action.SEMANTIC_ACTION_MARK_AS_READ)
            .setShowsUserInterface(false)
            .build()
        val open = openIntent(context, c.bot)?.let {
            PendingIntent.getActivity(context, code(c.bot, 2), it, PendingIntent.FLAG_IMMUTABLE or PendingIntent.FLAG_UPDATE_CURRENT)
        }
        val n = NotificationCompat.Builder(context, CHANNEL)
            .setSmallIcon(R.drawable.ic_notify_message)
            .setStyle(style)
            .setShortcutId(shortcutId(c.bot))
            .setCategory(NotificationCompat.CATEGORY_MESSAGE)
            .setPriority(NotificationCompat.PRIORITY_HIGH)
            .setColor(botColor(c.bot))
            .setGroup(GROUP)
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
            nm.notify(c.bot, MESSAGE_ID, n)
            summary(context)
        } catch (_: SecurityException) { /* the permission was taken away a moment ago */ }
    }

    /** The group's summary (Android folds several conversations under it). */
    private fun summary(context: Context) {
        val nm = NotificationManagerCompat.from(context)
        val active = NotifyHub.inbox.active()
        if (active.isEmpty()) { nm.cancel(SUMMARY_TAG, MESSAGE_ID); return }
        val n = NotificationCompat.Builder(context, CHANNEL)
            .setSmallIcon(R.drawable.ic_notify_message)
            .setContentTitle(if (active.size == 1) active[0].label else "${active.size} bots wrote")
            .setStyle(NotificationCompat.InboxStyle().also { s -> active.forEach { s.addLine("${it.label}: ${it.messages.lastOrNull()?.text ?: ""}") } })
            .setGroup(GROUP)
            .setGroupSummary(true)
            .setGroupAlertBehavior(NotificationCompat.GROUP_ALERT_CHILDREN)
            .setSilent(true)
            .setAutoCancel(true)
            .build()
        try { nm.notify(SUMMARY_TAG, MESSAGE_ID, n) } catch (_: SecurityException) { }
    }

    fun cancel(context: Context, bot: String) {
        val nm = NotificationManagerCompat.from(context)
        nm.cancel(bot, MESSAGE_ID)
        summary(context)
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
