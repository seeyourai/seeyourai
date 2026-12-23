package com.seeyourai.app

import kotlin.test.Test
import kotlin.test.assertEquals
import kotlin.test.assertFalse
import kotlin.test.assertNotNull
import kotlin.test.assertNull
import kotlin.test.assertTrue

class AppUpdateTest {
    private val sha = "0123456789abcdef".repeat(4)
    private val good = mapOf<String, Any?>("versionCode" to 7, "versionName" to "0.4.0", "sha256" to sha, "size" to 4096, "file" to "app.apk")

    @Test fun parsesAGoodLatest() {
        assertEquals(LatestBuild(7, "0.4.0", sha, 4096), parseLatest(good))
        assertEquals(LatestBuild(7, "0.4.0", sha, 4096), parseLatest(good + ("versionCode" to 7L) + ("size" to 4096.0)))
    }

    @Test fun refusesABadLatest() {
        val bad = listOf(
            "versionCode" to 0, "versionCode" to "7", "versionCode" to 7.5, "versionCode" to null,
            "versionName" to "", "versionName" to "a b", "versionName" to "\"x", "versionName" to 4,
            "sha256" to sha.uppercase(), "sha256" to "abc", "sha256" to null,
            "size" to 0, "size" to MAX_UPDATE_BYTES + 1, "size" to "4096", "size" to -1,
        )
        for (b in bad) assertNull(parseLatest(good + b), "should refuse $b")
        assertNull(parseLatest(emptyMap()))
    }

    @Test fun onlyAStrictlyHigherVersionIsAnUpdate() {
        assertTrue(isUpdate(6, 5))
        assertFalse(isUpdate(5, 5))
        assertFalse(isUpdate(4, 5))
    }

    @Test fun sameOriginOnly() {
        val server = "https://demo-host.example.ts.net:4301"
        assertTrue(updateUrlAllowed(server, "https://demo-host.example.ts.net:4301/api/android/apk"))
        assertTrue(updateUrlAllowed("$server/talk", "https://Demo-Host.example.ts.net:4301/api/android/apk"))
        assertFalse(updateUrlAllowed(server, "https://elsewhere.example:4301/api/android/apk"))
        assertFalse(updateUrlAllowed(server, "https://demo-host.example.ts.net:4302/api/android/apk")) // another port
        assertFalse(updateUrlAllowed(server, "http://demo-host.example.ts.net:4301/api/android/apk")) // https -> http
        assertFalse(updateUrlAllowed(server, "https://user@demo-host.example.ts.net:4301/"))
        assertFalse(updateUrlAllowed("not a url", "https://demo-host.example.ts.net:4301/"))
        assertTrue(updateUrlAllowed("http://localhost:4300", "http://localhost:4300/api/android/apk")) // the debug build's local test
        assertEquals("https://demo-host.example.ts.net:4301/api/android/latest" to "https://demo-host.example.ts.net:4301/api/android/apk", updateUrls("$server/talk?x=1"))
        assertNull(updateUrls("ftp://x"))
    }

    @Test fun theDownloadMustBeWhatWasPromised() {
        val b = LatestBuild(7, "0.4.0", sha, 4096)
        assertNull(checkDownload(b, 4096, sha))
        assertNull(checkDownload(b, 4096, sha.uppercase()))
        assertNotNull(checkDownload(b, 4095, sha))
        assertNotNull(checkDownload(b, 4096, "f".repeat(64)))
        assertEquals("00ff10", hexOf(byteArrayOf(0, -1, 16)))
    }

    @Test fun whatThePageHears() {
        val b = LatestBuild(7, "0.4.0", sha, 4096)
        assertEquals(mapOf<String, Any?>("available" to true, "versionName" to "0.4.0", "versionCode" to 7L), updateToPage(b, 6))
        assertEquals(mapOf<String, Any?>("available" to false), updateToPage(b, 7))
        assertEquals(mapOf<String, Any?>("available" to false), updateToPage(null, 1))
    }

    @Test fun theBridgeAsksTheUpdater() {
        val d = BridgeDispatcher(CallController(object : CallPlatform {
            override fun start(bot: String, ring: Boolean, done: (String?) -> Unit) {}
            override fun stop(reason: String?) {}
        }), object : AppUpdates {
            override fun check(done: (Map<String, Any?>) -> Unit) = done(mapOf("available" to false))
        })
        var reply: BridgeReply? = null
        d.handle("app.checkUpdate", emptyMap()) { reply = it }
        assertEquals(BridgeReply.Ok(mapOf("available" to false)), reply)
        val none = BridgeDispatcher(CallController(object : CallPlatform {
            override fun start(bot: String, ring: Boolean, done: (String?) -> Unit) {}
            override fun stop(reason: String?) {}
        }))
        none.handle("app.checkUpdate", emptyMap()) { reply = it }
        assertEquals("unsupported", (reply as BridgeReply.Err).code)
    }
}

class AppInstallFromPageTest {
    private val build = LatestBuild(26121899, "2026.12.18", "0123456789abcdef".repeat(4), 4096)
    private val noCalls = object : CallPlatform {
        override fun start(bot: String, ring: Boolean, done: (String?) -> Unit) {}
        override fun stop(reason: String?) {}
    }

    @Test fun startsOnlyANewerBuildOnOfferAndNotWhileOneRuns() {
        assertEquals(InstallStart.Started(build), installDecision(build, installed = 7, busy = false))
        assertEquals(InstallStart.NoUpdate, installDecision(null, installed = 7, busy = false))
        assertEquals(InstallStart.NoUpdate, installDecision(build, installed = build.versionCode, busy = false))
        assertEquals(InstallStart.NoUpdate, installDecision(build, installed = build.versionCode + 1, busy = false))
        assertEquals(InstallStart.Busy, installDecision(build, installed = 7, busy = true))
        assertEquals(InstallStart.Busy, installDecision(null, installed = 7, busy = true))
    }

    @Test fun theRepliesSayWhatHappened() {
        assertEquals(
            BridgeReply.Ok(mapOf("started" to true, "versionName" to "2026.12.18", "versionCode" to 26121899L)),
            installReply(InstallStart.Started(build)),
        )
        assertEquals("no-update", (installReply(InstallStart.NoUpdate) as BridgeReply.Err).code)
        assertEquals("busy", (installReply(InstallStart.Busy) as BridgeReply.Err).code)
        assertEquals("unsupported", (installReply(InstallStart.Unsupported) as BridgeReply.Err).code)
    }

    /** An updater that runs the decision against its own state, as AppUpdater does. */
    private class FakeUpdates(var offered: LatestBuild?, var busy: Boolean = false) : AppUpdates {
        val started = mutableListOf<LatestBuild>()
        override fun check(done: (Map<String, Any?>) -> Unit) = done(mapOf("available" to (offered != null)))
        override fun installOffered(): InstallStart {
            val d = installDecision(offered, 7, busy)
            if (d is InstallStart.Started) { started += d.build; busy = true }
            return d
        }
    }

    @Test fun theBridgeStartsOnceThenSaysBusy() {
        val u = FakeUpdates(build)
        val d = BridgeDispatcher(CallController(noCalls), u)
        var reply: BridgeReply? = null
        d.handle("app.install", emptyMap()) { reply = it }
        assertTrue(reply is BridgeReply.Ok)
        d.handle("app.install", emptyMap()) { reply = it }
        assertEquals("busy", (reply as BridgeReply.Err).code)
        assertEquals(listOf(build), u.started)
    }

    @Test fun theBridgeSaysNoUpdateWithNothingOnOffer() {
        val d = BridgeDispatcher(CallController(noCalls), FakeUpdates(null))
        var reply: BridgeReply? = null
        d.handle("app.install", emptyMap()) { reply = it }
        assertEquals("no-update", (reply as BridgeReply.Err).code)
    }

    @Test fun anUpdaterThatCannotInstallAndNoUpdaterAreUnsupported() {
        val checkOnly = object : AppUpdates { override fun check(done: (Map<String, Any?>) -> Unit) = done(emptyMap()) }
        var reply: BridgeReply? = null
        BridgeDispatcher(CallController(noCalls), checkOnly).handle("app.install", emptyMap()) { reply = it }
        assertEquals("unsupported", (reply as BridgeReply.Err).code)
        BridgeDispatcher(CallController(noCalls)).handle("app.install", emptyMap()) { reply = it }
        assertEquals("unsupported", (reply as BridgeReply.Err).code)
    }

    @Test fun theShellAdvertisesInstallFromThePage() {
        assertEquals(2, SHELL_CAPABILITIES["update"])
        assertTrue(bridgeScript().contains("\"update\":2"))
    }

    @Test fun resumeAfterPermissionContinuesWhenGrantedAndStopsWhenDenied() {
        assertEquals(PermissionResume.Nothing, resumeAfterPermission(null, canInstall = true, installed = 7, busy = false))
        assertEquals(PermissionResume.Nothing, resumeAfterPermission(build, canInstall = true, installed = 7, busy = true))
        assertEquals(PermissionResume.Continue(build), resumeAfterPermission(build, canInstall = true, installed = 7, busy = false))
        assertEquals(PermissionResume.Denied, resumeAfterPermission(build, canInstall = false, installed = 7, busy = false))
        assertEquals(PermissionResume.AlreadyInstalled, resumeAfterPermission(build, canInstall = true, installed = build.versionCode, busy = false))
        assertEquals(PermissionResume.AlreadyInstalled, resumeAfterPermission(build, canInstall = false, installed = build.versionCode + 1, busy = false))
    }

    @Test fun installEventsCarryStateAndOptionalMessage() {
        assertEquals(mapOf<String, Any?>("state" to "downloading"), installEventToPage("downloading"))
        assertEquals(mapOf<String, Any?>("state" to "downloading"), installEventToPage("downloading", "  "))
        assertEquals(mapOf<String, Any?>("state" to "failed", "message" to "permission denied"), installEventToPage("failed", "permission denied"))
    }
}

class UpdateScheduleTest {
    private var t = 1_000_000L
    private val s = UpdateSchedule { t }

    @Test fun aFailedCheckIsRetriedOnALaterPageAtMostOncePerMinute() {
        assertTrue(s.onPageLoaded())
        s.started()
        assertFalse(s.onPageLoaded()) // one at a time
        s.finished(answered = false) // the sign-in page: 403
        t += 30_000
        assertFalse(s.onPageLoaded())
        t += 30_000
        assertTrue(s.onPageLoaded())
        s.started(); s.finished(answered = true)
        t += 10 * 60_000
        assertFalse(s.onPageLoaded()) // answered: page loads no longer check
    }

    @Test fun theForegroundRechecksAfterSixHours() {
        s.started(); s.finished(answered = true)
        t += UPDATE_RECHECK_MS - 1
        assertFalse(s.onForeground())
        t += 1
        assertTrue(s.onForeground())
        s.started()
        assertFalse(s.onForeground())
        s.finished(answered = false)
        t += UPDATE_RETRY_MS
        assertTrue(s.onForeground()) // still older than 6 h since the last answer
    }

    @Test fun theForegroundBeforeAnyAnswerFollowsTheRetryRule() {
        assertTrue(s.onForeground())
        s.started(); s.finished(answered = false)
        assertFalse(s.onForeground())
        t += UPDATE_RETRY_MS
        assertTrue(s.onForeground())
    }
}

class UpdateQuestionTest {
    private class Laters : LaterStore {
        val at = mutableMapOf<String, Long>()
        override fun load(dashboard: String) = at[dashboard]
        override fun save(dashboard: String, at: Long) { this.at[dashboard] = at }
    }

    private val dashboard = "https://demo-host.example.com:4301"
    private val sha = "0123456789abcdef".repeat(4)
    private val offered = LatestBuild(7, "0.4.0", sha, 4096)
    private val newer = LatestBuild(8, "0.5.0", sha, 4096)

    @Test fun asksWhenLaterWasNeverSaid() {
        val q = UpdateQuestion(dashboard, Laters()) { 1_000 }
        assertTrue(q.mayOpen())
        assertEquals(offered, q.afterCheck(null, offered))
        assertNull(q.afterCheck(null, null))
    }

    @Test fun laterLastsADayAndSurvivesARestart() {
        val store = Laters()
        var now = 1_000_000L
        UpdateQuestion(dashboard, store) { now }.later()
        val q = UpdateQuestion("$dashboard/talk", store) { now } // a new one, as after a restart
        assertNull(q.afterCheck(null, offered))
        now += UPDATE_LATER_MS - 1
        assertNull(q.afterCheck(null, offered))
        now += 1
        assertEquals(offered, q.afterCheck(null, offered))
    }

    @Test fun aNewerBuildWaitsForTheDayToo() {
        var now = 1_000_000L
        val q = UpdateQuestion(dashboard, Laters()) { now }
        q.later()
        now += UPDATE_LATER_MS / 2
        assertNull(q.afterCheck(null, newer))
        now += UPDATE_LATER_MS / 2
        assertEquals(newer, q.afterCheck(null, newer))
    }

    @Test fun anOpenQuestionFollowsTheCheck() {
        val q = UpdateQuestion(dashboard, Laters()) { 1_000_000 }
        q.later()
        assertEquals(offered, q.afterCheck(offered, offered)) // asked for again with the page's Update
        assertEquals(newer, q.afterCheck(offered, newer))
        assertNull(q.afterCheck(offered, null))
    }

    @Test fun laterIsPerDashboard() {
        val store = Laters()
        UpdateQuestion(dashboard, store) { 1_000_000 }.later()
        assertTrue(UpdateQuestion("https://demo-mac.example.com:4301", store) { 1_000_000 }.mayOpen())
    }

    @Test fun aClockSetBackDoesNotKeepItQuiet() {
        var now = 10 * UPDATE_LATER_MS
        val q = UpdateQuestion(dashboard, Laters()) { now }
        q.later()
        now -= 3 * UPDATE_LATER_MS
        assertTrue(q.mayOpen())
        q.later()
        assertFalse(q.mayOpen())
    }
}
