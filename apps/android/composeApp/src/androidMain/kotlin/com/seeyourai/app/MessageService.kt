package com.seeyourai.app

import android.app.Notification
import android.app.NotificationChannel
import android.app.NotificationManager
import android.app.PendingIntent
import android.app.Service
import android.content.Context
import android.content.Intent
import android.content.pm.ServiceInfo
import android.net.ConnectivityManager
import android.net.Network
import android.os.Build
import android.os.IBinder
import android.os.PowerManager
import android.os.SystemClock
import android.util.Log
import androidx.core.app.NotificationCompat
import androidx.core.app.ServiceCompat
import androidx.core.content.ContextCompat
import com.seeyourai.shared.R
import java.io.IOException
import java.net.HttpURLConnection
import java.net.URL

/**
 * The one quiet connection to the dashboard while message notifications are on: a long poll of
 * GET /api/notify/feed on one background thread, nothing else. No third-party push.
 *
 * Foreground service type `remoteMessaging` (Android 14+): "transferring text messages from one
 * device to another", which is what this is (the computer's bots to the phone). Unlike `dataSync`
 * it has no 6-hour daily limit (Android 15), and Android 15 still lets it start from
 * BOOT_COMPLETED. It needs FOREGROUND_SERVICE_REMOTE_MESSAGING, a normal permission (no prompt).
 *
 * Battery: one connection; the thread sleeps in the read (the dashboard holds it up to
 * [FEED_WAIT_MS]); an answer with nothing in it is never followed by another ask sooner than
 * [FEED_MIN_CYCLE_MS] after the last began; after a failure it waits [Backoff] (2 s doubling to
 * 5 min, with jitter), and a new network wakes it at once. With no usable network (none, or this
 * app's blocked by Doze or battery saver) it does not try at all: it waits for Android to say the
 * network is back. No wake lock while waiting: only a short one (10 s) while it posts what arrived.
 * The web view is paused while the app is off screen (Background.kt), so this is the app's only
 * traffic in the background.
 *
 * Swiped from recents: it keeps running (that is what a foreground service is for). Killed by
 * the system: START_STICKY brings it back. Phone restarted or app updated: MessageReceivers starts
 * it again, only if notifications are on. Turned off or signed out: it stops and stays stopped.
 */
class MessageService : Service() {
    @Volatile private var running = false
    private var thread: Thread? = null
    private val lock = java.lang.Object()
    @Volatile private var current: HttpURLConnection? = null
    @Volatile private var wakeEarly = false
    private val backoff = Backoff()
    private var network: ConnectivityManager.NetworkCallback? = null
    /** This app may use the network now (a default network, not blocked by Doze or battery saver). */
    @Volatile private var usable = true

    override fun onBind(intent: Intent?): IBinder? = null

    override fun onStartCommand(intent: Intent?, flags: Int, startId: Int): Int {
        if (intent?.action == ACTION_STOP) { NotifyHub.disable(this); stopSelf(); return START_NOT_STICKY }
        val prefs = NotifyPrefs(this)
        val server = serverOf(this)
        if (!prefs.enabled || server == null || originOf(server) == null) { stopSelf(); return START_NOT_STICKY }
        try {
            ensureChannels(this)
            ServiceCompat.startForeground(this, ONGOING_ID, ongoing(this, connectionText(FeedState.Connecting, computerName(server))), serviceType())
        } catch (e: Exception) {
            // Android refused a foreground start from the background (ForegroundServiceStartNotAllowedException
            // and kin). Nothing to do but wait for the app to be opened, which starts it again.
            Log.w(TAG, "message service could not start: ${e.message}")
            stopSelf()
            return START_NOT_STICKY
        }
        if (!running) begin(server)
        else wake() // started again (a new cookie): ask now
        return START_STICKY
    }

    private fun begin(server: String) {
        running = true
        live = this
        NotifyHub.setState(this, FeedState.Connecting)
        val cm = getSystemService(ConnectivityManager::class.java)
        usable = runCatching { cm.activeNetwork != null }.getOrDefault(true)
        network = object : ConnectivityManager.NetworkCallback() {
            override fun onAvailable(n: Network) {
                // A network (back, or a new one): the read in progress may be on the old one.
                usable = true
                backoff.reset()
                current?.disconnect()
                wake()
            }
            override fun onLost(n: Network) {
                // The default network went; a new default comes with onAvailable.
                usable = false
            }
            override fun onBlockedStatusChanged(n: Network, blocked: Boolean) {
                // Doze or battery saver: Android blocks this app's network. Wait for it, do not knock.
                val was = usable
                usable = !blocked
                if (!blocked && !was) { backoff.reset(); wake() }
            }
        }.also { runCatching { cm.registerDefaultNetworkCallback(it) } }
        thread = Thread({ loop(server) }, "seeyourai-messages").apply { isDaemon = true; start() }
    }

    private fun wake() {
        synchronized(lock) { wakeEarly = true; lock.notifyAll() }
    }

    /** When the read in progress was asked (elapsed time, which a clock change does not move). */
    @Volatile private var askedAt = 0L

    /** The app came to the screen: ask again now, unless a read asked a moment ago is open. One held for longer may be on a connection that died while the phone slept. */
    private fun freshen() {
        if (!running) return
        val held = current
        if (held != null && SystemClock.elapsedRealtime() - askedAt < FRESH_MS) return
        backoff.reset()
        wake()
        // Closing a connection can touch the network, which the main thread may not.
        if (held != null) Thread({ runCatching { held.disconnect() } }, "seeyourai-freshen").start()
    }

    /** Sleep [ms], or less if [wake] is called. */
    private fun pause(ms: Long) {
        synchronized(lock) {
            if (!wakeEarly && running) lock.wait(ms)
            wakeEarly = false
        }
    }

    private fun loop(server: String) {
        val origin = originOf(server) ?: return
        val name = computerName(server)
        val prefs = NotifyPrefs(this)
        val pm = getSystemService(Context.POWER_SERVICE) as PowerManager
        while (running) {
            val started = System.currentTimeMillis()
            var got = 0
            var wasReset = false
            try {
                if (prefs.untoldReads.isNotEmpty()) ReadTeller.flush(this)
                askedAt = SystemClock.elapsedRealtime()
                val cursor = prefs.cursor
                // since: only used by the dashboard when the cursor is stale (it restarted), to fill the gap.
                val h = open(feedUrl(origin, cursor, prefs.since, notices = true, reads = true), prefs.cookie)
                current = h
                val code = h.responseCode
                when (code) {
                    200 -> {
                        val text = h.inputStream.use { String(readAtMost(it, 512 * 1024), Charsets.UTF_8) }
                        val page = parseFeedPage(text) ?: throw IOException("not a feed answer")
                        backoff.reset()
                        wasReset = page.reset
                        show(FeedState.Connected, name)
                        if (page.items.isNotEmpty() || page.reads.isNotEmpty()) {
                            got = page.items.size + page.reads.size
                            val wl = pm.newWakeLock(PowerManager.PARTIAL_WAKE_LOCK, "seeyourai:messages").apply { setReferenceCounted(false); acquire(10_000) }
                            NotifyHub.deliver(this, page.items, page.reads)
                            NotifyHub.post { if (wl.isHeld) wl.release() }
                            page.items.maxOfOrNull { it.ts }?.takeIf { it.isNotEmpty() }?.let { newest ->
                                if (prefs.since == null || newest > prefs.since!!) prefs.since = newest
                            }
                        }
                        prefs.cursor = page.cursor
                    }
                    401, 403 -> {
                        // Signed out (or this device's access was taken away). Sign in again in the app:
                        // the next page load copies the new cookie and starts this again.
                        h.disconnect()
                        prefs.cursor = null
                        NotifyHub.setState(this, FeedState.SignedOut)
                        MessageNotifier.signedOut(this, name)
                        running = false
                        break
                    }
                    404 -> {
                        h.disconnect()
                        NotifyHub.setState(this, FeedState.Unsupported)
                        running = false
                        break
                    }
                    else -> { h.disconnect(); throw IOException("the dashboard answered $code") }
                }
                h.disconnect()
            } catch (e: Exception) {
                if (!running) break
                val wait = retryDelayMs(backoff.next(), usable)
                Log.i(TAG, "feed: ${e.message}; again in ${wait / 1000}s")
                show(FeedState.Retrying, name, wait)
                pause(wait)
                continue
            } finally {
                current = null
            }
            // An answer that came early with nothing in it (it should have been held): not a tight loop.
            val delay = nextAskDelayMs(System.currentTimeMillis() - started, gotItems = got > 0, reset = wasReset)
            if (delay > 0) pause(delay)
        }
        if (NotifyHub.state == FeedState.SignedOut || NotifyHub.state == FeedState.Unsupported) stopSelf()
    }

    private var lastShown: String? = null
    private fun show(state: FeedState, name: String, retryIn: Long? = null) {
        NotifyHub.setState(this, state)
        val text = connectionText(state, name, retryIn)
        if (text == lastShown) return
        lastShown = text
        runCatching { getSystemService(NotificationManager::class.java).notify(ONGOING_ID, ongoing(this, text)) }
    }

    private fun open(url: String, cookie: String?): HttpURLConnection {
        val h = URL(url).openConnection() as HttpURLConnection
        h.instanceFollowRedirects = false // a sign-in redirect is an answer, not somewhere to go
        h.connectTimeout = 15_000
        h.readTimeout = FEED_READ_TIMEOUT_MS
        h.setRequestProperty("Accept", "application/json")
        if (!cookie.isNullOrEmpty()) h.setRequestProperty("Cookie", cookie)
        return h
    }

    private fun readAtMost(i: java.io.InputStream, max: Int): ByteArray {
        val buf = java.io.ByteArrayOutputStream()
        val chunk = ByteArray(8192)
        while (true) {
            val n = i.read(chunk)
            if (n < 0) break
            buf.write(chunk, 0, n)
            if (buf.size() > max) throw IOException("the answer is too big")
        }
        return buf.toByteArray()
    }

    override fun onDestroy() {
        if (live === this) live = null
        running = false
        wake()
        current?.disconnect()
        network?.let { n -> runCatching { getSystemService(ConnectivityManager::class.java).unregisterNetworkCallback(n) } }
        network = null
        ServiceCompat.stopForeground(this, ServiceCompat.STOP_FOREGROUND_REMOVE)
        if (NotifyHub.state != FeedState.SignedOut && NotifyHub.state != FeedState.Unsupported) NotifyHub.setState(this, FeedState.Off)
        super.onDestroy()
    }

    companion object {
        private const val TAG = "seeyourai"
        const val ACTION_STOP = "com.seeyourai.app.MESSAGES_STOP"
        internal const val CONNECTION_CHANNEL = "connection"
        private const val ONGOING_ID = 43
        /** A read asked this recently is as good as a new one. */
        private const val FRESH_MS = 30_000L
        /** The service while it listens. */
        @Volatile private var live: MessageService? = null

        /** The app came to the screen: the shade shows what is still unread (nothing when notifications are off). */
        internal fun appOpened() { live?.freshen() }

        private fun serviceType(): Int =
            if (Build.VERSION.SDK_INT >= 34) ServiceInfo.FOREGROUND_SERVICE_TYPE_REMOTE_MESSAGING else 0

        /** Start (or nudge) the service; false when Android refused. */
        fun start(context: Context): Boolean = try {
            ContextCompat.startForegroundService(context, Intent(context, MessageService::class.java))
            true
        } catch (e: Exception) {
            Log.w(TAG, "message service not started: ${e.message}")
            false
        }

        fun stop(context: Context) {
            context.stopService(Intent(context, MessageService::class.java))
        }

        internal fun ensureChannels(context: Context) {
            if (Build.VERSION.SDK_INT < Build.VERSION_CODES.O) return
            val nm = context.getSystemService(NotificationManager::class.java)
            if (nm.getNotificationChannel(CONNECTION_CHANNEL) == null) {
                nm.createNotificationChannel(
                    NotificationChannel(CONNECTION_CHANNEL, "Connection", NotificationManager.IMPORTANCE_MIN).apply {
                        description = "The quiet line that shows the app is listening for messages. Turn this category off to hide it; messages still come."
                        setSound(null, null)
                        setShowBadge(false)
                    },
                )
            }
            MessageNotifier.ensureChannel(context)
        }

        /** The quiet ongoing line: "Connected to <computer>", tap to open the app, Turn off. */
        private fun ongoing(context: Context, text: String): Notification {
            val open = context.packageManager.getLaunchIntentForPackage(context.packageName)?.let {
                PendingIntent.getActivity(context, 10, it, PendingIntent.FLAG_IMMUTABLE or PendingIntent.FLAG_UPDATE_CURRENT)
            }
            val off = PendingIntent.getService(
                context, 11, Intent(context, MessageService::class.java).setAction(ACTION_STOP),
                PendingIntent.FLAG_IMMUTABLE or PendingIntent.FLAG_UPDATE_CURRENT,
            )
            return NotificationCompat.Builder(context, CONNECTION_CHANNEL)
                .setSmallIcon(R.drawable.ic_notify_message)
                .setContentTitle(text)
                .setOngoing(true)
                .setLocalOnly(CONNECTION_PLAN.localOnly) // about this phone only: never on the watch
                .setSilent(true)
                .setShowWhen(false)
                .setPriority(NotificationCompat.PRIORITY_MIN)
                .setCategory(NotificationCompat.CATEGORY_SERVICE)
                .setForegroundServiceBehavior(NotificationCompat.FOREGROUND_SERVICE_DEFERRED)
                .addAction(0, "Turn off", off)
                .apply { if (open != null) setContentIntent(open) }
                .build()
        }
    }
}
