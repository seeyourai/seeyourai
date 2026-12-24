package com.seeyourai.app

import android.content.BroadcastReceiver
import android.content.Context
import android.content.Intent
import android.util.Log
import androidx.core.app.RemoteInput
import java.net.HttpURLConnection
import java.net.URL

/**
 * A message notification's buttons (not exported: only the app's own PendingIntents reach it).
 *  - Reply: the words typed in the notification go to the bot through the chat's own send
 *    (POST /api/chat/<bot>/threads/<thread>/send, with the session cookie), and the conversation
 *    then shows "You: …" (or that it did not go).
 *  - Mark as read, and swiping it away: the notification and its history go. Mark as read, and a reply, also tell the
 *    dashboard how far the person read ([ReadTeller]), so it goes on their other devices; swiping it away says nothing.
 */
class MessageActionReceiver : BroadcastReceiver() {
    override fun onReceive(context: Context, intent: Intent) {
        val bot = intent.getStringExtra(MessageNotifier.EXTRA_BOT)?.takeIf { BridgeDispatcher.validBot(it) } ?: return
        val thread = intent.getStringExtra(MessageNotifier.EXTRA_THREAD)?.takeIf { it.isNotBlank() } ?: MAIN_THREAD
        val chat = Inbox.Conversation(
            bot, intent.getStringExtra(MessageNotifier.EXTRA_LABEL) ?: bot, thread, emptyList(),
            intent.getStringExtra(MessageNotifier.EXTRA_THREAD_LABEL),
            intent.getStringExtra(MessageNotifier.EXTRA_PATH)?.takeIf(::isPagePath) ?: chatPath(bot, thread),
        )
        when (intent.action) {
            MessageNotifier.ACTION_DISMISSED -> NotifyHub.clear(context, chat.key)
            MessageNotifier.ACTION_READ -> {
                NotifyHub.clear(context, chat.key)
                val app = context.applicationContext
                val pending = goAsync()
                Thread({
                    try { ReadTeller.tell(app, readOf(intent, bot)) } finally { pending.finish() }
                }, "seeyourai-read").start()
            }
            MessageNotifier.ACTION_REPLY -> {
                val text = RemoteInput.getResultsFromIntent(intent)?.getCharSequence(MessageNotifier.KEY_REPLY)?.toString()?.trim()
                if (text.isNullOrEmpty()) return
                val app = context.applicationContext
                val pending = goAsync()
                Thread({
                    val error = try { send(app, bot, thread, text) } catch (e: Exception) { e.message ?: e.javaClass.simpleName }
                    NotifyHub.post {
                        val shown = if (error == null) text else "Not sent ($error): $text"
                        MessageNotifier.show(app, NotifyHub.inbox.replied(chat, shown, isoNow()), newMessage = false)
                    }
                    // After it shows: what comes back then takes the whole chat's notification away.
                    try { if (error == null) ReadTeller.tell(app, readOf(intent, bot)) } finally { pending.finish() }
                }, "seeyourai-reply").start()
            }
        }
    }

    /** What the notification showed when its button was tapped: the newest message of each thread in it. */
    private fun readOf(intent: Intent, bot: String): List<ReadMark> {
        val threads = intent.getStringArrayExtra(MessageNotifier.EXTRA_READ_THREADS) ?: return emptyList()
        val ids = intent.getStringArrayExtra(MessageNotifier.EXTRA_READ_IDS) ?: return emptyList()
        return threads.zip(ids).map { (t, id) -> ReadMark(bot, t, id, "") }
    }

    /** null when it went; else why not. */
    private fun send(context: Context, bot: String, thread: String, text: String): String? {
        val origin = serverOf(context)?.let(::originOf) ?: return "no computer"
        val h = URL("$origin/api/chat/${urlEncode(bot)}/threads/${urlEncode(thread)}/send").openConnection() as HttpURLConnection
        try {
            h.instanceFollowRedirects = false
            h.connectTimeout = 10_000
            h.readTimeout = 20_000
            h.requestMethod = "POST"
            h.doOutput = true
            h.setRequestProperty("Content-Type", "application/json")
            NotifyPrefs(context).cookie?.takeIf { it.isNotEmpty() }?.let { h.setRequestProperty("Cookie", it) }
            h.outputStream.use { it.write(jsonOf(mapOf("text" to text)).toByteArray(Charsets.UTF_8)) }
            return when (val code = h.responseCode) {
                in 200..299 -> null
                401, 403 -> "signed out"
                else -> "error $code"
            }
        } finally {
            h.disconnect()
        }
    }
}

/**
 * Tells the dashboard what the person read from a notification (POST /api/notify/read). What could not be told is kept and told
 * by [MessageService] when it has a connection again. Never on the main thread.
 */
internal object ReadTeller {
    private const val KEEP = 100

    @Synchronized
    fun tell(context: Context, marks: List<ReadMark>) {
        val prefs = NotifyPrefs(context)
        val before = prefs.untoldReads
        val all = before + marks.map { "${it.bot}\n${it.thread}\n${it.id}" }
        if (all.isEmpty()) return
        val left = if (send(context, all.mapNotNull(::markOf))) emptySet() else all.toList().takeLast(KEEP).toSet()
        if (left != before) prefs.untoldReads = left
    }

    /** What is still untold, if anything. */
    fun flush(context: Context) = tell(context, emptyList())

    private fun markOf(line: String): ReadMark? = line.split('\n').takeIf { it.size == 3 }?.let { ReadMark(it[0], it[1], it[2], "") }

    /** False when it is worth another try: no connection, or the dashboard failed. An older dashboard's 404 is final. */
    private fun send(context: Context, marks: List<ReadMark>): Boolean {
        val origin = serverOf(context)?.let(::originOf) ?: return true
        return try {
            val h = URL("$origin/api/notify/read").openConnection() as HttpURLConnection
            try {
                h.instanceFollowRedirects = false
                h.connectTimeout = 10_000
                h.readTimeout = 20_000
                h.requestMethod = "POST"
                h.doOutput = true
                h.setRequestProperty("Content-Type", "application/json")
                NotifyPrefs(context).cookie?.takeIf { it.isNotEmpty() }?.let { h.setRequestProperty("Cookie", it) }
                h.outputStream.use { it.write(readBody(marks).toByteArray(Charsets.UTF_8)) }
                // Signed out: kept until the person signs in again.
                h.responseCode.let { it < 500 && it != 401 }
            } finally {
                h.disconnect()
            }
        } catch (e: Exception) {
            Log.i("seeyourai", "read marks not sent: ${e.message}")
            false
        }
    }
}

/**
 * The phone restarted, or the app was updated (an update stops the app): start listening again,
 * only if message notifications are on. Both broadcasts may start a foreground service from the
 * background, and `remoteMessaging` is still allowed after boot on Android 15.
 */
class MessageBootReceiver : BroadcastReceiver() {
    override fun onReceive(context: Context, intent: Intent) {
        if (intent.action != Intent.ACTION_BOOT_COMPLETED && intent.action != Intent.ACTION_MY_PACKAGE_REPLACED) return
        val prefs = NotifyPrefs(context)
        if (!prefs.enabled || prefs.state == FeedState.SignedOut) return
        if (!MessageService.start(context)) Log.w("seeyourai", "messages: not started after ${intent.action}")
    }
}
