package com.seeyourai.app

import android.app.PendingIntent
import androidx.core.app.NotificationCompat
import androidx.core.app.NotificationManagerCompat
import android.content.Context
import com.seeyourai.shared.R

/**
 * The notification for an agent that asks to use a tool (or waits on a question in its terminal):
 * "<agent> wants to use <tool>" and one short line of what it would run (the dashboard cut it and
 * took secrets out). NO Allow or Deny on it and nothing answers from the lock screen: tapping opens
 * the agent's chat, where the card is. One per prompt (tag = `perm-<pid>`): a repeat of the same
 * prompt replaces it, and when the prompt ends (answered anywhere) the dashboard sends a closing
 * notice and it is removed. Main thread (NotifyHub).
 */
internal object PermissionNotifier {
    private const val NOTICE_ID = 3

    fun show(context: Context, item: FeedItem) {
        if (!NotifyHub.permissionHeld(context)) return
        val plan = planFor(item.bot, item.botLabel, PRIORITY_URGENT)
        MessageNotifier.ensureFor(context, plan.channel)
        val pid = item.pid ?: return
        val open = MessageNotifier.openIntent(context, noticeBot(item))?.let {
            PendingIntent.getActivity(context, MessageNotifier.code(noticeTag(pid), 3), it, PendingIntent.FLAG_IMMUTABLE or PendingIntent.FLAG_UPDATE_CURRENT)
        }
        // On a hidden lock screen only the public version shows: no tool preview there.
        val publicVersion = NotificationCompat.Builder(context, plan.channel.id)
            .setSmallIcon(R.drawable.ic_notify_message)
            .setContentTitle("${item.botLabel} wants to use a tool")
            .build()
        val n = NotificationCompat.Builder(context, plan.channel.id)
            .setSmallIcon(R.drawable.ic_notify_message)
            .setVisibility(NotificationCompat.VISIBILITY_PRIVATE)
            .setPublicVersion(publicVersion)
            .setContentTitle(noticeTitle(item))
            .setContentText(noticeText(item))
            .setStyle(NotificationCompat.BigTextStyle().bigText(noticeText(item)))
            .setCategory(NotificationCompat.CATEGORY_STATUS)
            .setPriority(NotificationCompat.PRIORITY_HIGH)
            .setLocalOnly(plan.localOnly)
            .setOnlyAlertOnce(true)
            .setAutoCancel(true)
            .apply { if (open != null) setContentIntent(open) }
            .build()
        try { NotificationManagerCompat.from(context).notify(noticeTag(pid), NOTICE_ID, n) } catch (_: SecurityException) { /* permission taken away a moment ago */ }
    }

    /** The prompt ended: its notification goes. */
    fun cancel(context: Context, item: FeedItem) {
        val pid = item.pid ?: return
        NotificationManagerCompat.from(context).cancel(noticeTag(pid), NOTICE_ID)
    }
}
