package com.seeyourai.app

// Updating the app from the dashboard it is connected to. The dashboard offers its newest build
// at GET /api/android/latest ({versionCode, versionName, sha256, size, file}) and the APK at
// GET /api/android/apk (seeyourai: src/commands/android-routes.ts). The pure rules live here,
// shared and tested on the host; the download and the install are platform code (Android:
// AppUpdater, PackageInstaller).
//
// The rules:
//  - Only from the origin the person connected to (https, or the plain-http localhost a debug build
//    allows), and never through a redirect: a 3xx is a refusal, not a hop.
//  - Only a build whose versionCode is higher than the installed one.
//  - At most MAX_UPDATE_BYTES, and exactly the size latest.json says, with exactly its SHA-256.
//  - Android itself installs it only over a build signed with the same key.

/** The paths on the dashboard. */
const val LATEST_PATH = "/api/android/latest"
const val APK_PATH = "/api/android/apk"

/** No build of this app is anywhere near this; a bigger one is refused before it is downloaded. */
const val MAX_UPDATE_BYTES: Long = 200L * 1024 * 1024

/** What the dashboard offers. */
data class LatestBuild(val versionCode: Long, val versionName: String, val sha256: String, val size: Long)

private val NAME_RE = Regex("^[A-Za-z0-9][A-Za-z0-9._+-]{0,63}$")
private val SHA_RE = Regex("^[0-9a-f]{64}$")

/** A whole number from decoded JSON (org.json gives Int, Long or Double), else null. */
private fun whole(v: Any?): Long? = when (v) {
    is Int -> v.toLong()
    is Long -> v
    is Double -> if (v == kotlin.math.floor(v) && v >= 0 && v < 9.0e15) v.toLong() else null
    else -> null
}

/** latest.json, decoded into a map by the platform, checked field by field; null if anything is off. */
fun parseLatest(json: Map<String, Any?>): LatestBuild? {
    val code = whole(json["versionCode"]) ?: return null
    val name = json["versionName"] as? String ?: return null
    val sha = json["sha256"] as? String ?: return null
    val size = whole(json["size"]) ?: return null
    if (code < 1 || !NAME_RE.matches(name) || !SHA_RE.matches(sha) || size < 1 || size > MAX_UPDATE_BYTES) return null
    return LatestBuild(code, name, sha, size)
}

/** Is [offered] an update for an app at [installed]? Only strictly higher: never a downgrade or a reinstall. */
fun isUpdate(offered: Long, installed: Long): Boolean = offered > installed

/**
 * May the app fetch [url] for an update while connected to [server]? Only the same origin, and
 * only https unless the person connected over plain http (a debug build's localhost; a release
 * build allows no cleartext at all).
 */
fun updateUrlAllowed(server: String, url: String): Boolean {
    val s = originOf(server) ?: return false
    val u = originOf(url) ?: return false
    return s == u
}

/** The update URLs on [server]; null when it is not a usable address. */
fun updateUrls(server: String): Pair<String, String>? {
    val o = originOf(server) ?: return null
    return (o + LATEST_PATH) to (o + APK_PATH)
}

/** A download's bytes against what latest.json promised: null = fine, else why not. */
fun checkDownload(build: LatestBuild, size: Long, sha256: String): String? = when {
    size != build.size -> "the download is $size bytes, the dashboard said ${build.size}"
    !sha256.equals(build.sha256, ignoreCase = true) -> "the download's SHA-256 is not the one the dashboard gave"
    else -> null
}

/** Bytes as lowercase hex (for a digest). */
fun hexOf(bytes: ByteArray): String = bytes.joinToString("") { (it.toInt() and 0xff).toString(16).padStart(2, '0') }

/** What the page hears in `app.update` and as the answer to `app.checkUpdate`. */
fun updateToPage(build: LatestBuild?, installed: Long): Map<String, Any?> =
    if (build != null && isUpdate(build.versionCode, installed)) {
        mapOf("available" to true, "versionName" to build.versionName, "versionCode" to build.versionCode)
    } else {
        mapOf("available" to false)
    }

/** What `app.install` (the page's Update) came to. */
sealed interface InstallStart {
    /** The same flow as the app's own Update button is under way for [build]; its dialog shows the rest. */
    data class Started(val build: LatestBuild) : InstallStart
    /** No newer build is on offer (none found yet, or it is installed already). */
    data object NoUpdate : InstallStart
    /** An update is already downloading. */
    data object Busy : InstallStart
    /** This app cannot install from the page. */
    data object Unsupported : InstallStart
}

/**
 * May the page start installing now? [offered]: the build the last check found (null: none);
 * [installed]: this app's versionCode; [busy]: an update is downloading. Busy wins (whatever is on
 * offer, one install at a time), then only a strictly newer build starts.
 */
fun installDecision(offered: LatestBuild?, installed: Long, busy: Boolean): InstallStart = when {
    busy -> InstallStart.Busy
    offered == null || !isUpdate(offered.versionCode, installed) -> InstallStart.NoUpdate
    else -> InstallStart.Started(offered)
}

/** `app.install`'s answer: ok when started, else an error code and words for a person. */
fun installReply(start: InstallStart): BridgeReply = when (start) {
    is InstallStart.Started -> BridgeReply.Ok(mapOf("started" to true, "versionName" to start.build.versionName, "versionCode" to start.build.versionCode))
    InstallStart.NoUpdate -> BridgeReply.Err("no-update", "no newer build is on offer")
    InstallStart.Busy -> BridgeReply.Err("busy", "an update is already under way")
    InstallStart.Unsupported -> BridgeReply.Err("unsupported", "this app cannot install from the page")
}

/** What the page hears on `app.install` as the install progresses or stops. */
fun installEventToPage(state: String, message: String? = null): Map<String, Any?> =
    if (message.isNullOrBlank()) mapOf("state" to state) else mapOf("state" to state, "message" to message)

/** What happens on resume when an install had paused to open "Install unknown apps" settings. */
sealed interface PermissionResume {
    /** Nothing was waiting for install permission, or an install is already running. */
    data object Nothing : PermissionResume
    /** Permission is now granted for [build]: continue downloading and installing it. */
    data class Continue(val build: LatestBuild) : PermissionResume
    /** Permission is still off: stop waiting and tell the person why. */
    data object Denied : PermissionResume
    /** The build we were waiting on is no longer newer than the installed app. */
    data object AlreadyInstalled : PermissionResume
}

/**
 * Pure decision on `ON_RESUME` for an install that was paused to ask for
 * `REQUEST_INSTALL_PACKAGES`.
 */
fun resumeAfterPermission(
    awaitingPermission: LatestBuild?,
    canInstall: Boolean,
    installed: Long,
    busy: Boolean,
): PermissionResume = when {
    awaitingPermission == null || busy -> PermissionResume.Nothing
    !isUpdate(awaitingPermission.versionCode, installed) -> PermissionResume.AlreadyInstalled
    canInstall -> PermissionResume.Continue(awaitingPermission)
    else -> PermissionResume.Denied
}

/** After Later, the app does not ask about an update by itself for this long. */
const val UPDATE_LATER_MS: Long = 24L * 60 * 60 * 1000

/** Where the time of the last Later is kept, one per dashboard (Android: SharedPreferences). */
interface LaterStore {
    fun load(dashboard: String): Long?
    fun save(dashboard: String, at: Long)
}

/**
 * May the question "Update available" open by itself on [server]'s dashboard? Not within
 * [UPDATE_LATER_MS] of a Later there, whichever build is on offer by then: at most one unasked
 * question a day. A Later dated after [now] (the clock was set back) does not count, so it cannot
 * silence the question for longer than that. The person asking for the update never comes here.
 */
class UpdateQuestion(server: String, private val store: LaterStore, private val now: () -> Long) {
    private val dashboard = originOf(server) ?: server

    /** The person pressed Later, or closed the question. */
    fun later() = store.save(dashboard, now())

    fun mayOpen(): Boolean {
        val at = store.load(dashboard) ?: return true
        return now() - at !in 0 until UPDATE_LATER_MS
    }

    /**
     * The build the question shows after a check that [found] one (null: none), when it showed
     * [open] before (null: it was closed). An open question follows the check; a closed one opens
     * only if it [mayOpen].
     */
    fun afterCheck(open: LatestBuild?, found: LatestBuild?): LatestBuild? =
        if (open != null || mayOpen()) found else null
}

/** The platform's updater, as the bridge sees it. */
interface AppUpdates {
    /** Ask the dashboard; [done] gets the `app.update` map (also when the check failed: available false). */
    fun check(done: (Map<String, Any?>) -> Unit)

    /**
     * The page's Update (`app.install`, capability `update` 2): start the same flow as the app's own
     * Update button for the build on offer (download, verify, PackageInstaller). Main thread.
     */
    fun installOffered(): InstallStart = InstallStart.Unsupported
}

/** After a failed check (no answer, a sign-in page's 403), the next page load may retry this soon. */
const val UPDATE_RETRY_MS: Long = 60_000
/** Coming back to the app re-checks once the last answered check is this old. */
const val UPDATE_RECHECK_MS: Long = 6L * 60 * 60 * 1000

/**
 * When the app asks the dashboard for an update. A check counts as done only when the dashboard
 * answered it (200: a build, or 404: none); a failed one is retried on a later page load, at most
 * once per [UPDATE_RETRY_MS]. Coming back to the foreground re-checks when the last answered check
 * is older than [UPDATE_RECHECK_MS]. One check at a time. [now] is the clock (epoch ms); not thread
 * safe: call it from one thread.
 */
class UpdateSchedule(private val now: () -> Long) {
    private var lastAnswered: Long? = null
    private var lastTried: Long? = null
    private var inFlight = false

    private fun retryDue(t: Long) = lastTried.let { it == null || t - it >= UPDATE_RETRY_MS }

    /** A page finished loading: check now? */
    fun onPageLoaded(): Boolean = !inFlight && lastAnswered == null && retryDue(now())

    /** The app came back to the foreground: check now? */
    fun onForeground(): Boolean {
        if (inFlight) return false
        val t = now()
        val answered = lastAnswered ?: return retryDue(t)
        return t - answered >= UPDATE_RECHECK_MS
    }

    /** A check is starting (also one the page asked for). */
    fun started() { inFlight = true; lastTried = now() }

    /** It ended; [answered]: the dashboard said 200 or 404. */
    fun finished(answered: Boolean) {
        inFlight = false
        if (answered) lastAnswered = now()
    }
}
