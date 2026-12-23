package com.seeyourai.app

import android.app.PendingIntent
import android.content.BroadcastReceiver
import android.content.Context
import android.content.Intent
import android.content.pm.PackageInstaller
import android.net.Uri
import android.os.Build
import android.os.Handler
import android.os.Looper
import android.provider.Settings
import android.util.Log
import android.webkit.CookieManager
import androidx.core.content.pm.PackageInfoCompat
import org.json.JSONObject
import java.io.File
import java.io.IOException
import java.net.HttpURLConnection
import java.net.URL
import java.security.MessageDigest

/**
 * Updates the app from the dashboard it is connected to (the rules: AppUpdate.kt).
 *
 * check(): GET /api/android/latest with the web view's own session cookie (CookieManager), so the
 * app gets in exactly as its page does. install(): the permission to install apps first (asked
 * once, in Android's settings), then GET /api/android/apk into the app's private cache, counted
 * and hashed as it arrives, checked against latest.json and against the APK's own package name
 * and versionCode, and handed to a PackageInstaller session. Android installs it only over a build
 * signed with the same key. Redirects are never followed; only the connected origin is asked.
 *
 * The session asks for no tap (USER_ACTION_NOT_REQUIRED, Android 12+, with
 * UPDATE_PACKAGES_WITHOUT_USER_ACTION): an app updating itself may then install silently. Android
 * still asks when it wants to (the first update, if another app installed this one; updates in
 * quick succession), and the confirmation it sends back is shown (Result). Installing replaces the
 * running app: it closes, and the person opens it again.
 */
class AppUpdater(context: Context, private val server: String) : AppUpdates {
    private val app = context.applicationContext
    private val main = Handler(Looper.getMainLooper())

    /** A newer build than the installed one, once a check found it; null otherwise. Main thread. */
    var onOffer: ((LatestBuild?) -> Unit)? = null

    @Volatile private var busy = false

    /** Whether the prompt may open by itself; Later is kept in the app's preferences. */
    val question = UpdateQuestion(
        server,
        object : LaterStore {
            private val prefs = app.getSharedPreferences("seeyourai", Context.MODE_PRIVATE)
            override fun load(dashboard: String) = prefs.getLong("update_later:$dashboard", 0L).takeIf { it > 0 }
            override fun save(dashboard: String, at: Long) = prefs.edit().putLong("update_later:$dashboard", at).apply()
        },
    ) { System.currentTimeMillis() }

    /** The newer build the last answered check found (null: none). Main thread. */
    private var offered: LatestBuild? = null

    /** A build whose install paused to open Android's "install unknown apps" settings. Main thread. */
    private var awaitingPermission: LatestBuild? = null
    private var awaitingStep: ((Step) -> Unit)? = null

    /** The screen's way to run an install the page asked for (shows its prompt, then [install]). Main thread. */
    var onInstall: ((LatestBuild) -> Unit)? = null

    /** When to ask (AppUpdate.kt UpdateSchedule). Main thread only. */
    private val schedule = UpdateSchedule { System.currentTimeMillis() }

    /** A page finished loading: check if no check has been answered yet (retry at most once a minute). */
    fun pageLoaded() { if (schedule.onPageLoaded()) check {} }

    /** The app came back to the foreground: check if the last answer is over 6 hours old. */
    fun foreground() { if (schedule.onForeground()) check {} }

    fun installedVersion(): Long = runCatching {
        PackageInfoCompat.getLongVersionCode(app.packageManager.getPackageInfo(app.packageName, 0))
    }.getOrDefault(Long.MAX_VALUE) // unknown: never offer anything

    /** Main thread. */
    override fun check(done: (Map<String, Any?>) -> Unit) {
        schedule.started()
        Thread {
            var answered = false
            val build = try { fetchLatest().also { answered = true } } catch (e: Exception) { Log.i(TAG, "no update: ${e.message}"); null }
            main.post {
                schedule.finished(answered)
                val installed = installedVersion()
                val newer = build?.takeIf { isUpdate(it.versionCode, installed) }
                if (answered) offered = newer
                onOffer?.invoke(newer)
                done(updateToPage(build, installed))
            }
        }.start()
    }

    /** The page's Update (`app.install`): the build on offer, through the screen's prompt. */
    override fun installOffered(): InstallStart {
        val d = installDecision(offered, installedVersion(), busy)
        if (d is InstallStart.Started) onInstall?.invoke(d.build) ?: install(d.build) {}
        return d
    }

    /** What install() is doing, for the prompt. */
    sealed interface Step {
        data object Downloading : Step
        /** Android's "install unknown apps" switch is off for this app: its settings page was opened. */
        data object NeedsPermission : Step
        /** Handed to Android; it may ask to confirm, then the app closes and is replaced. */
        data object Installing : Step
        data class Failed(val why: String) : Step
    }

    fun cancelPendingPermission() {
        awaitingPermission = null
        awaitingStep = null
    }

    /** The app came back to the foreground: continue an install that was waiting for permission. Main thread. */
    fun resumeInstall() {
        val build = awaitingPermission
        val step = awaitingStep
        when (val decision = resumeAfterPermission(build, app.packageManager.canRequestPackageInstalls(), installedVersion(), busy)) {
            PermissionResume.Nothing -> Unit
            PermissionResume.AlreadyInstalled -> {
                cancelPendingPermission()
                step?.invoke(Step.Failed("this version is already installed"))
            }
            is PermissionResume.Continue -> {
                cancelPendingPermission()
                install(decision.build, step ?: {})
            }
            PermissionResume.Denied -> {
                cancelPendingPermission()
                step?.invoke(Step.Failed("install permission was not granted"))
            }
        }
    }

    /** Download, check and install [build]. [step] runs on the main thread. */
    fun install(build: LatestBuild, step: (Step) -> Unit) {
        if (busy) return
        cancelPendingPermission()
        if (!isUpdate(build.versionCode, installedVersion())) { step(Step.Failed("this version is already installed")); return }
        if (!app.packageManager.canRequestPackageInstalls()) {
            awaitingPermission = build
            awaitingStep = step
            step(Step.NeedsPermission)
            val opened = runCatching {
                app.startActivity(
                    Intent(Settings.ACTION_MANAGE_UNKNOWN_APP_SOURCES, Uri.parse("package:${app.packageName}"))
                        .addFlags(Intent.FLAG_ACTIVITY_NEW_TASK),
                )
            }.isSuccess
            if (!opened) {
                cancelPendingPermission()
                step(Step.Failed("could not open Android's install settings"))
            }
            return
        }
        busy = true
        step(Step.Downloading)
        Thread {
            val result: Step = try {
                val apk = download(build)
                verifyArchive(apk, build)
                commit(apk)
                Step.Installing
            } catch (e: Exception) {
                Log.w(TAG, "update failed: $e")
                Step.Failed(e.message ?: e.javaClass.simpleName)
            } finally {
                busy = false
            }
            main.post { step(result) }
        }.start()
    }

    private fun open(url: String): HttpURLConnection {
        if (!updateUrlAllowed(server, url)) throw IOException("not the dashboard's address")
        val h = URL(url).openConnection() as HttpURLConnection
        h.instanceFollowRedirects = false // a redirect is refused, never followed (to another host or not)
        h.connectTimeout = 10_000
        h.readTimeout = 60_000
        CookieManager.getInstance().getCookie(url)?.let { h.setRequestProperty("Cookie", it) }
        return h
    }

    private fun fetchLatest(): LatestBuild? {
        val (latestUrl, _) = updateUrls(server) ?: return null
        val h = open(latestUrl)
        try {
            if (h.responseCode == 404) return null // older dashboards answer 404 when no build is offered
            if (h.responseCode != 200) throw IOException("the dashboard answered ${h.responseCode}")
            val text = h.inputStream.use { i -> String(readAtMost(i, 64 * 1024), Charsets.UTF_8) }
            val o = JSONObject(text)
            if (o.opt("available") == false) return null
            val map = o.keys().asSequence().associateWith { k -> o.opt(k).takeUnless { it == JSONObject.NULL } }
            return parseLatest(map) ?: throw IOException("the dashboard's latest.json is not usable")
        } finally {
            h.disconnect()
        }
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

    private fun download(build: LatestBuild): File {
        val (_, apkUrl) = updateUrls(server) ?: throw IOException("no dashboard address")
        val dir = File(app.cacheDir, "update").apply { mkdirs() }
        val file = File(dir, "update.apk")
        val h = open(apkUrl)
        try {
            if (h.responseCode != 200) throw IOException("the download answered ${h.responseCode}")
            val declared = h.contentLengthLong
            if (declared >= 0 && declared != build.size) throw IOException("the download is $declared bytes, the dashboard said ${build.size}")
            val sha = MessageDigest.getInstance("SHA-256")
            var total = 0L
            h.inputStream.use { i ->
                file.outputStream().use { o ->
                    val chunk = ByteArray(64 * 1024)
                    while (true) {
                        val n = i.read(chunk)
                        if (n < 0) break
                        total += n
                        if (total > build.size || total > MAX_UPDATE_BYTES) throw IOException("the download is bigger than the dashboard said")
                        sha.update(chunk, 0, n)
                        o.write(chunk, 0, n)
                    }
                }
            }
            checkDownload(build, total, hexOf(sha.digest()))?.let { throw IOException(it) }
            return file
        } catch (e: Exception) {
            file.delete()
            throw e
        } finally {
            h.disconnect()
        }
    }

    /** The APK itself must be this app, at the versionCode offered, and newer than what runs. */
    private fun verifyArchive(apk: File, build: LatestBuild) {
        val info = app.packageManager.getPackageArchiveInfo(apk.path, 0)
        val why = when {
            info == null -> "the download is not an Android app"
            info.packageName != app.packageName -> "the download is another app (${info.packageName})"
            PackageInfoCompat.getLongVersionCode(info) != build.versionCode -> "the download's version is not the one the dashboard named"
            !isUpdate(PackageInfoCompat.getLongVersionCode(info), installedVersion()) -> "the download is not newer than this app"
            else -> null
        }
        if (why != null) { apk.delete(); throw IOException(why) }
    }

    private fun commit(apk: File) {
        val pi = app.packageManager.packageInstaller
        val params = PackageInstaller.SessionParams(PackageInstaller.SessionParams.MODE_FULL_INSTALL)
        params.setAppPackageName(app.packageName)
        params.setSize(apk.length())
        if (Build.VERSION.SDK_INT >= 31) params.setRequireUserAction(PackageInstaller.SessionParams.USER_ACTION_NOT_REQUIRED)
        val id = pi.createSession(params)
        try {
            pi.openSession(id).use { s ->
                apk.inputStream().use { i -> s.openWrite("update.apk", 0, apk.length()).use { o -> i.copyTo(o); s.fsync(o) } }
                // Explicit, to our own non-exported receiver. Mutable: the installer fills in the status.
                val intent = Intent(app, Result::class.java).setAction(ACTION_RESULT).setPackage(app.packageName)
                val flags = PendingIntent.FLAG_UPDATE_CURRENT or PendingIntent.FLAG_MUTABLE
                s.commit(PendingIntent.getBroadcast(app, id, intent, flags).intentSender)
            }
        } catch (e: Exception) {
            runCatching { pi.abandonSession(id) }
            throw e
        } finally {
            apk.delete()
        }
    }

    /** Not exported: Android reports the session's outcome here. */
    class Result : BroadcastReceiver() {
        override fun onReceive(c: Context, i: Intent) {
            val status = i.getIntExtra(PackageInstaller.EXTRA_STATUS, PackageInstaller.STATUS_FAILURE)
            val message = i.getStringExtra(PackageInstaller.EXTRA_STATUS_MESSAGE)
            Log.i(TAG, "install status=$status $message")
            when (status) {
                PackageInstaller.STATUS_PENDING_USER_ACTION -> {
                    @Suppress("DEPRECATION")
                    val ask = i.getParcelableExtra<Intent>(Intent.EXTRA_INTENT) ?: return
                    ask.addFlags(Intent.FLAG_ACTIVITY_NEW_TASK)
                    // In the background Android would not show it (and says nothing): keep it for
                    // when the app comes back (resumed()).
                    if (foreground) confirm(c, ask) else pendingConfirm = ask
                }
                PackageInstaller.STATUS_SUCCESS -> Unit // this process is replaced
                else -> onFailure?.invoke(
                    if (status == PackageInstaller.STATUS_FAILURE_CONFLICT || status == PackageInstaller.STATUS_FAILURE_INCOMPATIBLE) {
                        "Android refused it: it is not signed with the same key as this app ($message)"
                    } else "Android did not install it (${message ?: "status $status"})",
                )
            }
        }
    }

    companion object {
        const val TAG = "seeyourai-update"
        const val ACTION_RESULT = "com.seeyourai.app.UPDATE_RESULT"

        /** The prompt on screen, told when Android refuses an install. Main thread. */
        var onFailure: ((String) -> Unit)? = null

        /** The app's screen is in the foreground (set by the web view's lifecycle). Main thread. */
        var foreground = false
        /** Android's install confirmation, received while the app was in the background: not shown yet. */
        private var pendingConfirm: Intent? = null

        /** The app came to the foreground: show a confirmation that arrived while it was away, once. */
        fun resumed(c: Context) {
            foreground = true
            pendingConfirm?.let { pendingConfirm = null; confirm(c, it) }
        }

        private fun confirm(c: Context, ask: Intent) {
            try { c.startActivity(ask) } catch (e: Exception) { Log.w(TAG, "could not show Android's confirmation: $e") }
        }
    }
}
