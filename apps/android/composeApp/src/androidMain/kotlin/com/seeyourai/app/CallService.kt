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
import android.os.Handler
import android.os.Looper
import android.os.IBinder
import android.os.PowerManager
import androidx.core.app.NotificationCompat
import androidx.core.app.Person
import androidx.core.app.ServiceCompat
import androidx.core.content.ContextCompat
import com.seeyourai.shared.R

/**
 * Process-wide glue between [CallService] and the Telecom [BotConnection] (both started and
 * stopped by the OS) and the [CallController] of the web view on screen. Main thread only.
 */
/** A call is on right now (switching front doors would end it, so the app asks first). */
fun callIsLive(): Boolean = CallHub.controller?.state?.let { it != CallState.Idle } ?: false

internal object CallHub {
    /** The platform's start() waiting for the service to be in the foreground. */
    var pendingStart: ((String?) -> Unit)? = null

    /** The controller's endedNatively, while a web view owns one. */
    var onNativeEnd: ((String) -> Unit)? = null

    /** The Telecom side of the call on now; null for a call without Telecom (or none). */
    var connection: BotConnection? = null

    /** The web view's controller, for the notification's Mute and Speaker, and Telecom's route reports. */
    var controller: CallController? = null

    private val main by lazy { Handler(Looper.getMainLooper()) }

    /**
     * Telecom's route report. ConnectionService delivers its Connection callbacks on the main
     * thread today; should one ever come on another (a binder thread), it is moved to the main
     * thread here, the one door Telecom's reports come in by, since the controller, the
     * notification and the web view (call.audio) are main-thread only.
     */
    fun routeChanged(info: RouteInfo) {
        if (Looper.myLooper() == Looper.getMainLooper()) controller?.routeChanged(info)
        else main.post { controller?.routeChanged(info) }
    }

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
                intent.getStringExtra(EXTRA_BOT) ?: "your agent",
                telecom = intent.getBooleanExtra(EXTRA_TELECOM, false),
                dialing = intent.getBooleanExtra(EXTRA_DIALING, false),
            )
            // (Nothing happens without a controller: no page, no call to mute.)
            // A stale notification's button with no call on (this service was started just for it): stop again.
            ACTION_MUTE -> if (running === this && shown != null) CallHub.controller?.muteTapped() else stopSelf()
            ACTION_SPEAKER -> if (running === this && shown != null) CallHub.controller?.speakerTapped() else stopSelf()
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
            val call = Shown(bot, dialing, System.currentTimeMillis(), CallAudio())
            shown = call
            running = this
            ServiceCompat.startForeground(this, NOTIFICATION_ID, notification(this, call), serviceType(telecom))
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

    /** On the speaker the phone is held away: the screen must not blank when a hand is near the sensor. */
    private fun earLock(speaker: Boolean) {
        if (partial == null) return // not started
        if (speaker) {
            proximity?.let { if (it.isHeld) it.release() }
            proximity = null
        } else acquireLocks()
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
        if (running === this) { running = null; shown = null }
        releaseLocks()
        ServiceCompat.stopForeground(this, ServiceCompat.STOP_FOREGROUND_REMOVE)
        CallHub.serviceGone()
        super.onDestroy()
    }

    companion object {
        const val ACTION_START = "com.seeyourai.app.CALL_START"
        const val ACTION_HANG_UP = "com.seeyourai.app.CALL_HANG_UP"
        const val ACTION_MUTE = "com.seeyourai.app.CALL_MUTE"
        const val ACTION_SPEAKER = "com.seeyourai.app.CALL_SPEAKER"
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

        /** What the call notification shows; null while no call service runs (nothing to update then). */
        private data class Shown(val bot: String, val dialing: Boolean, val since: Long, val audio: CallAudio)
        private var shown: Shown? = null
        private var running: CallService? = null

        private fun show(context: Context, call: Shown) {
            shown = call
            runCatching { context.getSystemService(NotificationManager::class.java).notify(NOTIFICATION_ID, notification(context, call)) }
        }

        /** The bot picked up: the notification stops saying "Calling…" and starts its clock. */
        fun showAnswered(context: Context, bot: String) {
            val call = shown ?: return
            show(context, call.copy(bot = bot, dialing = false, since = System.currentTimeMillis()))
        }

        /** Mute or the route changed: the buttons say so (and the screen stops blanking at the ear on the speaker). */
        fun showAudio(context: Context, audio: CallAudio) {
            val call = shown ?: return
            running?.earLock(audio.speaker)
            if (call.audio != audio) show(context, call.copy(audio = audio))
        }

        private fun action(context: Context, code: Int, act: String): PendingIntent = PendingIntent.getService(
            context, code,
            Intent(context, CallService::class.java).setAction(act),
            PendingIntent.FLAG_IMMUTABLE or PendingIntent.FLAG_UPDATE_CURRENT,
        )

        /**
         * A call-style notification: Hang up, then up to two more buttons, which is exactly what
         * CallStyle shows (three buttons in all for an ongoing call; any more are dropped). Mute only
         * for a page that answers call.mute, Speaker only where the sound can be switched. The
         * buttons are a third of the width each, so their words stay short and fixed (callNotice);
         * the state is in the text line ("On speaker · muted") and in their icons (a speaker with or
         * without sound waves, a microphone crossed out or not), from what the page and Telecom last
         * reported.
         */
        private fun notification(context: Context, call: Shown): Notification {
            val (bot, dialing, since, audio) = call
            val words = callNotice(bot, dialing, audio)
            val hangUp = action(context, 1, ACTION_HANG_UP)
            val open = context.packageManager.getLaunchIntentForPackage(context.packageName)?.let {
                PendingIntent.getActivity(context, 2, it, PendingIntent.FLAG_IMMUTABLE or PendingIntent.FLAG_UPDATE_CURRENT)
            }
            val who = Person.Builder().setName(bot).setImportant(true).build()
            return NotificationCompat.Builder(context, CHANNEL_ID)
                .setSmallIcon(android.R.drawable.ic_btn_speak_now)
                // Shown like a phone call: in the shade, on the lock screen, as the status bar chip.
                .setStyle(NotificationCompat.CallStyle.forOngoingCall(who, hangUp))
                .setContentText(words.text)
                .setOngoing(true)
                .setCategory(NotificationCompat.CATEGORY_CALL)
                .setPriority(NotificationCompat.PRIORITY_LOW)
                .setOnlyAlertOnce(true)
                .setUsesChronometer(!dialing)
                .setWhen(since)
                .setShowWhen(!dialing)
                .apply {
                    if (audio.pageMutes) addAction(
                        NotificationCompat.Action.Builder(
                            if (words.muted) R.drawable.ic_call_mic_off else R.drawable.ic_call_mic,
                            words.muteLabel,
                            action(context, 3, ACTION_MUTE),
                        ).build(),
                    )
                    if (audio.speakerAvailable) addAction(
                        NotificationCompat.Action.Builder(
                            if (words.speakerOn) R.drawable.ic_call_speaker_on else R.drawable.ic_call_speaker_off,
                            words.speakerLabel,
                            action(context, 4, ACTION_SPEAKER),
                        ).build(),
                    )
                }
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
                    description = "Shown while a call with an agent is on"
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
    /** Ask for RECORD_AUDIO if it is missing ([PermissionGate]); then the answer. */
    askMic: (then: (granted: Boolean) -> Unit) -> Unit,
    /** Ask for POST_NOTIFICATIONS if it is needed and missing; then run the callback (granted or not). */
    askNotifications: (then: () -> Unit) -> Unit,
) : CallPlatform {
    /** The bot of the call on now, for the notification. */
    private var currentBot: String? = null
    private val preflight = CallPreflight(askMic, askNotifications)

    override fun start(bot: String, ring: Boolean, done: (String?) -> Unit) {
        currentBot = bot
        preflight.run(denied = { done(MIC_REFUSED) }) {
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

    // No requestRoute: without Telecom nothing reports or moves the sound (no Speaker button).
    // Mute is the page's, so the notification can still offer it.
    override fun showAudio(audio: CallAudio) { CallService.showAudio(context, audio) }

    override fun stop(reason: String?) {
        preflight.cancel()
        currentBot = null
        context.stopService(Intent(context, CallService::class.java))
    }
}
