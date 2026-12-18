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
 *  - Mark as read, and swiping it away: the notification and its history go.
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
            MessageNotifier.ACTION_READ, MessageNotifier.ACTION_DISMISSED -> NotifyHub.clear(context, chat.key)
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
                        pending.finish()
                    }
                }, "seeyourai-reply").start()
            }
        }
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
