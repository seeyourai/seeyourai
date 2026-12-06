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
