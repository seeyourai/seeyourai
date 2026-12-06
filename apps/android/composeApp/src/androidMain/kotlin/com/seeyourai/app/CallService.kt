package com.seeyourai.app

import android.Manifest
import android.app.Notification
import android.app.NotificationChannel
import android.app.NotificationManager
import android.app.PendingIntent
import android.app.Service
import android.content.Context
import android.content.Intent
import android.content.pm.PackageManager
import android.content.pm.ServiceInfo
import android.os.Build
import android.os.IBinder
import android.os.PowerManager
import androidx.core.app.NotificationCompat
import androidx.core.app.Person
import androidx.core.app.ServiceCompat
import androidx.core.content.ContextCompat

/**
 * Process-wide glue between [CallService] and the Telecom [BotConnection] (both started and
 * stopped by the OS) and the [CallController] of the web view on screen. Main thread only.
 */
internal object CallHub {
    /** The platform's start() waiting for the service to be in the foreground. */
    var pendingStart: ((String?) -> Unit)? = null

    /** The controller's endedNatively, while a web view owns one. */
    var onNativeEnd: ((String) -> Unit)? = null

    /** The Telecom side of the call on now; null for a call without Telecom (or none). */
    var connection: BotConnection? = null

    fun started(error: String?) {
        val p = pendingStart
        pendingStart = null
        p?.invoke(error)
    }

    fun hangUp(reason: String) { onNativeEnd?.invoke(reason) }

    fun serviceGone() {
        started("the call service stopped")
        onNativeEnd?.invoke(EndReason.STOPPED)
        // No page heard it (or it did and is gone): Android must not keep a call on.
        connection?.end(EndReason.STOPPED)
    }
}

/**
 * The Android side of a call: a foreground service that keeps the page's microphone working
 * with the screen off, a call-style "Calling <bot>…" / "Call with <bot>" notification with
 * Hang up, a partial wake lock, and a proximity wake lock so the screen blanks at the ear.
 *
 * Two kinds:
 *  - Telecom ([EXTRA_TELECOM]): Android knows a call is on (TelecomCall.kt). Type phoneCall +
 *    microphone; Telecom routes the audio (earpiece by default, Bluetooth, car).
 *  - Plain (no Telecom on this device): microphone + mediaPlayback, as in 0.2.0. Audio routing
 *    is left to the web view.
 */
class CallService : Service() {
    private var partial: PowerManager.WakeLock? = null
    private var proximity: PowerManager.WakeLock? = null

    override fun onBind(intent: Intent?): IBinder? = null

    override fun onStartCommand(intent: Intent?, flags: Int, startId: Int): Int {
        when (intent?.action) {
            ACTION_START -> begin(
                intent.getStringExtra(EXTRA_BOT) ?: "your bot",
                telecom = intent.getBooleanExtra(EXTRA_TELECOM, false),
                dialing = intent.getBooleanExtra(EXTRA_DIALING, false),
            )
            ACTION_HANG_UP -> {
                CallHub.hangUp(EndReason.HANGUP)
                CallHub.connection?.end(EndReason.HANGUP) // also when no web view is there to hear it
                stopSelf()
            }
            // Restarted by the system with no intent: there is no page to carry on with.
            else -> stopSelf()
        }
        return START_NOT_STICKY
    }

    private fun begin(bot: String, telecom: Boolean, dialing: Boolean) {
        try {
            ensureChannel(this)
            ServiceCompat.startForeground(this, NOTIFICATION_ID, notification(this, bot, dialing), serviceType(telecom))
            acquireLocks()
            CallHub.started(null)
        } catch (e: Exception) {
            CallHub.started("could not start the call: ${e.message ?: e.javaClass.simpleName}")
            stopSelf()
        }
    }

    private fun acquireLocks() {
        val pm = getSystemService(Context.POWER_SERVICE) as PowerManager
        if (partial == null) {
            partial = pm.newWakeLock(PowerManager.PARTIAL_WAKE_LOCK, "seeyourai:call").apply {
                setReferenceCounted(false)
                acquire(MAX_CALL_MS)
            }
        }
        if (proximity == null && pm.isWakeLockLevelSupported(PowerManager.PROXIMITY_SCREEN_OFF_WAKE_LOCK)) {
            proximity = pm.newWakeLock(PowerManager.PROXIMITY_SCREEN_OFF_WAKE_LOCK, "seeyourai:call-ear").apply {
                setReferenceCounted(false)
                acquire(MAX_CALL_MS)
            }
        }
    }

    private fun releaseLocks() {
        partial?.let { if (it.isHeld) it.release() }
        proximity?.let { if (it.isHeld) it.release() }
        partial = null
        proximity = null
    }

    override fun onTaskRemoved(rootIntent: Intent?) {
        // Swiped away from recents: the page is gone with it.
        CallHub.hangUp(EndReason.APP_CLOSED)
        CallHub.connection?.end(EndReason.APP_CLOSED)
        stopSelf()
    }

    override fun onDestroy() {
        releaseLocks()
        ServiceCompat.stopForeground(this, ServiceCompat.STOP_FOREGROUND_REMOVE)
        CallHub.serviceGone()
        super.onDestroy()
    }

    companion object {
        const val ACTION_START = "com.seeyourai.app.CALL_START"
        const val ACTION_HANG_UP = "com.seeyourai.app.CALL_HANG_UP"
        const val EXTRA_BOT = "bot"
        /** The call is a Telecom call (TelecomCall.kt). */
        const val EXTRA_TELECOM = "telecom"
        /** Show "Calling <bot>…" until [showAnswered]. */
        const val EXTRA_DIALING = "dialing"
        private const val CHANNEL_ID = "call"
        private const val NOTIFICATION_ID = 42

        /** A forgotten call still ends: the wake locks time out after this. */
        private const val MAX_CALL_MS = 4L * 60 * 60 * 1000

        /**
         * phoneCall is only allowed with MANAGE_OWN_CALLS and a Telecom call on; microphone keeps
         * the web view's mic open with the screen off (Android 11+); mediaPlayback for the answers.
         */
        private fun serviceType(telecom: Boolean): Int = when {
            Build.VERSION.SDK_INT >= Build.VERSION_CODES.R ->
                (if (telecom) ServiceInfo.FOREGROUND_SERVICE_TYPE_PHONE_CALL else 0) or
                    ServiceInfo.FOREGROUND_SERVICE_TYPE_MICROPHONE or ServiceInfo.FOREGROUND_SERVICE_TYPE_MEDIA_PLAYBACK
            telecom -> ServiceInfo.FOREGROUND_SERVICE_TYPE_PHONE_CALL
            else -> 0
        }

        /** The bot picked up: the notification stops saying "Calling…" and starts its clock. */
        fun showAnswered(context: Context, bot: String) {
            runCatching {
                context.getSystemService(NotificationManager::class.java)
                    .notify(NOTIFICATION_ID, notification(context, bot, dialing = false))
            }
        }

        private fun notification(context: Context, bot: String, dialing: Boolean): Notification {
            val hangUp = PendingIntent.getService(
                context, 1,
                Intent(context, CallService::class.java).setAction(ACTION_HANG_UP),
                PendingIntent.FLAG_IMMUTABLE or PendingIntent.FLAG_UPDATE_CURRENT,
            )
            val open = context.packageManager.getLaunchIntentForPackage(context.packageName)?.let {
                PendingIntent.getActivity(context, 2, it, PendingIntent.FLAG_IMMUTABLE or PendingIntent.FLAG_UPDATE_CURRENT)
            }
            val who = Person.Builder().setName(bot).setImportant(true).build()
            return NotificationCompat.Builder(context, CHANNEL_ID)
                .setSmallIcon(android.R.drawable.ic_btn_speak_now)
                // Shown like a phone call: in the shade, on the lock screen, as the status bar chip.
                .setStyle(NotificationCompat.CallStyle.forOngoingCall(who, hangUp))
                .setContentText(if (dialing) "Calling $bot…" else "Talking hands-free")
                .setOngoing(true)
                .setCategory(NotificationCompat.CATEGORY_CALL)
                .setPriority(NotificationCompat.PRIORITY_LOW)
                .setOnlyAlertOnce(true)
                .setUsesChronometer(!dialing)
                .setWhen(System.currentTimeMillis())
                .setShowWhen(!dialing)
                .setForegroundServiceBehavior(NotificationCompat.FOREGROUND_SERVICE_IMMEDIATE)
                .apply { if (open != null) setContentIntent(open) }
                .build()
        }

        private fun ensureChannel(context: Context) {
            if (Build.VERSION.SDK_INT < Build.VERSION_CODES.O) return
            val nm = context.getSystemService(NotificationManager::class.java)
            if (nm.getNotificationChannel(CHANNEL_ID) != null) return
            nm.createNotificationChannel(
                NotificationChannel(CHANNEL_ID, "Calls", NotificationManager.IMPORTANCE_LOW).apply {
                    description = "Shown while a call with a bot is on"
                    setSound(null, null)
                },
            )
        }

        /** Start the service for a call; false = Android refused (the reason is already given to CallHub). */
        internal fun launch(context: Context, bot: String, telecom: Boolean, dialing: Boolean): Boolean = try {
            ContextCompat.startForegroundService(
                context,
                Intent(context, CallService::class.java)
                    .setAction(ACTION_START)
                    .putExtra(EXTRA_BOT, bot)
                    .putExtra(EXTRA_TELECOM, telecom)
                    .putExtra(EXTRA_DIALING, dialing),
            )
            true
        } catch (e: Exception) {
            CallHub.started("could not start the call: ${e.message ?: e.javaClass.simpleName}")
            false
        }
    }
}

/** A start needs the microphone first: a microphone foreground service without it is refused (Android 14+). */
internal fun micHeld(context: Context): Boolean =
    ContextCompat.checkSelfPermission(context, Manifest.permission.RECORD_AUDIO) == PackageManager.PERMISSION_GRANTED

/** [CallPlatform] without Telecom (0.2.0's call mode): starts and stops [CallService]. */
class AndroidCallPlatform(
    private val context: Context,
    /** Ask for POST_NOTIFICATIONS if it is needed and missing; then run the callback (granted or not). */
    private val askNotifications: (then: () -> Unit) -> Unit,
) : CallPlatform {
    /** The bot of the call on now, for the notification. */
    private var currentBot: String? = null

    override fun start(bot: String, ring: Boolean, done: (String?) -> Unit) {
        if (!micHeld(context)) { done("the app may not use the microphone"); return }
        currentBot = bot
        askNotifications {
            CallHub.pendingStart?.invoke("replaced by a newer call")
            CallHub.pendingStart = done
            CallService.launch(context, bot, telecom = false, dialing = ring)
        }
    }

    override fun answered() {
        // The notification only; without Telecom there is no call state to change.
        val bot = currentBot ?: return
        CallService.showAnswered(context, bot)
    }

    override fun stop(reason: String?) {
        currentBot = null
        context.stopService(Intent(context, CallService::class.java))
    }
}
