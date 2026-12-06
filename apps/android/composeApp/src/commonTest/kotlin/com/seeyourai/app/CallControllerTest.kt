package com.seeyourai.app

import kotlin.test.Test
import kotlin.test.assertEquals
import kotlin.test.assertFalse
import kotlin.test.assertNull
import kotlin.test.assertTrue

private class FakePlatform(var canCall: Boolean = true) : CallPlatform {
    val starts = mutableListOf<String>()
    val rings = mutableListOf<Boolean>()
    val stopReasons = mutableListOf<String?>()
    val stops get() = stopReasons.size
    var answers = 0
    var pending: ((String?) -> Unit)? = null
    override fun available() = canCall
    override fun start(bot: String, ring: Boolean, done: (String?) -> Unit) { starts += bot; rings += ring; pending = done }
    override fun answered() { answers++ }
    override fun stop(reason: String?) { stopReasons += reason }
    fun answer(err: String? = null) { val p = pending; pending = null; p?.invoke(err) }
}

class CallControllerTest {
    private fun rig(): Triple<FakePlatform, CallController, MutableList<CallState>> {
        val p = FakePlatform()
        val c = CallController(p)
        val states = mutableListOf<CallState>()
        c.onStateChange = { states += it }
        return Triple(p, c, states)
    }

    @Test fun startGoesThroughStartingToActive() {
        val (p, c, states) = rig()
        var result: String? = "unset"
        c.start("mybot") { result = it }
        assertEquals(CallState.Starting, c.state)
        p.answer(null)
        assertEquals(CallState.Active, c.state)
        assertNull(result)
        assertEquals("mybot", c.bot)
        assertEquals(listOf(CallState.Starting, CallState.Active), states)
    }

    @Test fun aFailedStartIsIdleAgainAndSaysWhy() {
        val (p, c, _) = rig()
        var result: String? = null
        c.start("mybot") { result = it }
        p.answer("no mic")
        assertEquals(CallState.Idle, c.state)
        assertEquals("no mic", result)
        assertNull(c.bot)
        assertEquals(listOf<String?>(EndReason.FAILED), p.stopReasons)
    }

    @Test fun pageEndStopsThePlatformWithoutTellingThePage() {
        val (p, c, states) = rig()
        var told: String? = null
        c.onEndedNatively = { told = it }
        c.start("mybot") {}
        p.answer()
        assertTrue(c.end())
        assertEquals(CallState.Idle, c.state)
        assertEquals(1, p.stops)
        assertNull(told)
        assertEquals(listOf(CallState.Starting, CallState.Active, CallState.Ending, CallState.Idle), states)
        assertFalse(c.end()) // nothing on any more
    }

    @Test fun nativeHangUpTellsThePageOnce() {
        val (p, c, _) = rig()
        val told = mutableListOf<String>()
        c.onEndedNatively = { told += it }
        c.start("mybot") {}
        p.answer()
        c.endedNatively("hangup")
        c.endedNatively("stopped") // the service's onDestroy, after the hang up
        assertEquals(listOf("hangup"), told)
        assertEquals(CallState.Idle, c.state)
    }

    @Test fun nativeEndWhileIdleIsIgnored() {
        val (p, c, _) = rig()
        var told = false
        c.onEndedNatively = { told = true }
        c.endedNatively("stopped")
        assertFalse(told)
        assertEquals(0, p.stops)
    }

    @Test fun endingWhileStartingAnswersTheStartAndIgnoresTheLateAnswer() {
        val (p, c, _) = rig()
        var result: String? = "unset"
        c.start("mybot") { result = it }
        assertTrue(c.end())
        assertEquals("the call was ended", result)
        p.answer(null) // the service came up late
        assertEquals(CallState.Idle, c.state)
    }

    @Test fun aSecondStartForTheSameBotIsFineAnotherBotIsRefused() {
        val (p, c, _) = rig()
        c.start("mybot") {}
        p.answer()
        var same: String? = "unset"
        c.start("mybot") { same = it }
        assertNull(same)
        var other: String? = null
        c.start("otherbot") { other = it }
        assertEquals("a call with mybot is on", other)
        assertEquals(1, p.starts.size)
    }
}

class RingAndEndTest {
    @Test fun aRingingCallIsActiveButWaitsForTheBotToPickUp() {
        val p = FakePlatform()
        val c = CallController(p)
        c.start("mybot", ring = true) {}
        assertEquals(listOf(true), p.rings)
        p.answer()
        assertEquals(CallState.Active, c.state)
        assertTrue(c.ringing)
        assertTrue(c.answered())
        assertTrue(c.answered()) // twice is fine, and tells the platform once
        assertFalse(c.ringing)
        assertEquals(1, p.answers)
    }

    @Test fun answeredWithoutRingingIsANoOpAndWithoutACallIsFalse() {
        val p = FakePlatform()
        val c = CallController(p)
        assertFalse(c.answered())
        c.start("mybot") {}
        assertFalse(c.answered()) // still starting
        p.answer()
        assertFalse(c.ringing)
        assertTrue(c.answered())
        assertEquals(0, p.answers)
    }

    @Test fun theEndReasonReachesThePlatformAndANativeEndIsFiledAsItsReason() {
        val p = FakePlatform()
        val c = CallController(p)
        c.start("mybot") {}
        p.answer()
        assertTrue(c.end(EndReason.BOT))
        c.start("mybot") {}
        p.answer()
        c.endedNatively(EndReason.OTHER_CALL)
        assertEquals(listOf<String?>(EndReason.BOT, EndReason.OTHER_CALL), p.stopReasons)
    }

    @Test fun endingWhileRingingForgetsTheRing() {
        val p = FakePlatform()
        val c = CallController(p)
        c.start("mybot", ring = true) {}
        p.answer()
        c.end(EndReason.NO_ANSWER)
        assertFalse(c.ringing)
        assertFalse(c.answered())
        assertEquals(0, p.answers)
    }

    @Test fun endCauses() {
        assertEquals(EndCause.Local, endCauseFor(null))
        assertEquals(EndCause.Local, endCauseFor(EndReason.HANGUP))
        assertEquals(EndCause.Remote, endCauseFor(EndReason.BOT))
        assertEquals(EndCause.Remote, endCauseFor(EndReason.OTHER_CALL))
        assertEquals(EndCause.Busy, endCauseFor(EndReason.NO_ANSWER))
        assertEquals(EndCause.Error, endCauseFor(EndReason.FAILED))
        assertEquals(EndCause.Local, endCauseFor("something new"))
    }
}

class FallbackTest {
    @Test fun usesThePrimaryWhenItCan() {
        val a = FakePlatform(); val b = FakePlatform()
        val f = FallbackCallPlatform(a, b)
        var result: String? = "unset"
        f.start("mybot", true) { result = it }
        a.answer()
        assertNull(result)
        assertEquals(listOf("mybot"), a.starts)
        assertEquals(emptyList<String>(), b.starts)
        f.answered(); f.stop(EndReason.BOT)
        assertEquals(1, a.answers)
        assertEquals(listOf<String?>(EndReason.BOT), a.stopReasons)
        assertEquals(0, b.stops)
    }

    @Test fun usesTheFallbackWhenThePrimaryCannot() {
        val a = FakePlatform(canCall = false); val b = FakePlatform()
        val f = FallbackCallPlatform(a, b)
        f.start("mybot", false) {}
        assertEquals(emptyList<String>(), a.starts)
        assertEquals(listOf(false), b.rings)
        f.stop(null)
        assertEquals(1, b.stops)
    }

    @Test fun aPrimaryThatLearnsItCannotIsRetriedAsTheFallbackAndAnswersOnce() {
        val a = FakePlatform(); val b = FakePlatform()
        val f = FallbackCallPlatform(a, b)
        val results = mutableListOf<String?>()
        f.start("mybot", true) { results += it }
        a.canCall = false
        a.answer("no phone account")
        assertEquals(listOf<String?>(EndReason.FAILED), a.stopReasons)
        assertEquals(listOf(true), b.rings)
        assertEquals(emptyList<String?>(), results) // waits for the fallback
        b.answer()
        assertEquals(listOf<String?>(null), results)
        f.stop(null)
        assertEquals(1, b.stops)
    }

    @Test fun aRefusalWhileStillAvailableIsTheAnswer() {
        val a = FakePlatform(); val b = FakePlatform()
        val f = FallbackCallPlatform(a, b)
        var result: String? = null
        f.start("mybot", false) { result = it }
        a.answer("another call is on")
        assertEquals("another call is on", result)
        assertEquals(emptyList<String>(), b.starts)
    }

    @Test fun aLateFailureAfterStopStartsNothing() {
        val a = FakePlatform(); val b = FakePlatform()
        val f = FallbackCallPlatform(a, b)
        f.start("mybot", false) {}
        f.stop(null)
        a.canCall = false
        a.answer("too late")
        assertEquals(emptyList<String>(), b.starts)
    }

    @Test fun throughTheControllerAFallbackCallIsOneNormalCall() {
        val a = FakePlatform(); val b = FakePlatform()
        val c = CallController(FallbackCallPlatform(a, b))
        var result: String? = "unset"
        c.start("mybot") { result = it }
        a.canCall = false
        a.answer("no telecom")
        assertEquals(CallState.Starting, c.state)
        b.answer()
        assertEquals(CallState.Active, c.state)
        assertNull(result)
        assertTrue(c.end())
        assertEquals(1, b.stops)
    }
}

class BridgeTest {
    @Test fun dispatcherStartsAndEndsACall() {
        val p = FakePlatform()
        val d = BridgeDispatcher(CallController(p))
        var reply: BridgeReply? = null
        d.handle("call.start", mapOf("bot" to "mybot")) { reply = it }
        assertNull(reply) // waits for the platform
        p.answer()
        assertEquals(BridgeReply.Ok(mapOf("state" to "active", "bot" to "mybot", "ringing" to false)), reply)
        d.handle("call.end", emptyMap()) { reply = it }
        assertEquals(BridgeReply.Ok(mapOf("ended" to true)), reply)
    }

    @Test fun dispatcherRingsAnswersAndFilesTheEnd() {
        val p = FakePlatform()
        val d = BridgeDispatcher(CallController(p))
        var reply: BridgeReply? = null
        d.handle("call.answered", emptyMap()) { reply = it }
        assertEquals(BridgeReply.Ok(mapOf("answered" to false)), reply)
        d.handle("call.start", mapOf("bot" to "mybot", "ring" to true)) { reply = it }
        p.answer()
        assertEquals(BridgeReply.Ok(mapOf("state" to "active", "bot" to "mybot", "ringing" to true)), reply)
        d.handle("call.answered", emptyMap()) { reply = it }
        assertEquals(BridgeReply.Ok(mapOf("answered" to true)), reply)
        assertEquals(1, p.answers)
        d.handle("call.end", mapOf("reason" to "bot")) { reply = it }
        assertEquals(BridgeReply.Ok(mapOf("ended" to true)), reply)
        assertEquals(listOf<String?>("bot"), p.stopReasons)
    }

    @Test fun dispatcherRefusesABadRingOrEndReason() {
        val d = BridgeDispatcher(CallController(FakePlatform()))
        var reply: BridgeReply? = null
        d.handle("call.start", mapOf("bot" to "mybot", "ring" to "yes")) { reply = it }
        assertEquals("bad-args", (reply as BridgeReply.Err).code)
        d.handle("call.end", mapOf("reason" to "stopped")) { reply = it } // the OS's word, not the page's
        assertEquals("bad-args", (reply as BridgeReply.Err).code)
        d.handle("call.end", mapOf("reason" to 3)) { reply = it }
        assertEquals("bad-args", (reply as BridgeReply.Err).code)
    }

    @Test fun dispatcherRefusesUnknownNamesAndBadArgs() {
        val d = BridgeDispatcher(CallController(FakePlatform()))
        var reply: BridgeReply? = null
        d.handle("fetch.anything", emptyMap()) { reply = it }
        assertEquals("unsupported", (reply as BridgeReply.Err).code)
        d.handle("call.start", mapOf("bot" to 7)) { reply = it }
        assertEquals("bad-args", (reply as BridgeReply.Err).code)
        d.handle("call.start", mapOf("bot" to "a\nb")) { reply = it }
        assertEquals("bad-args", (reply as BridgeReply.Err).code)
    }

    @Test fun wireFormat() {
        assertEquals("""{"id":3,"result":{"ended":false}}""", replyJson(3, BridgeReply.Ok(mapOf("ended" to false))))
        assertEquals(
            """{"id":4,"error":{"code":"failed","message":"no \"mic\""}}""",
            replyJson(4, BridgeReply.Err("failed", "no \"mic\"")),
        )
        assertEquals("""{"event":"call.ended","data":{"reason":"hangup"}}""", eventJson("call.ended", mapOf("reason" to "hangup")))
        assertEquals("\"\\u003c/script>\"", jsonOf("</script>"))
    }

    @Test fun scriptCarriesVersionAndCapabilities() {
        val s = bridgeScript()
        assertTrue(s.contains("shellVersion: \"$SHELL_VERSION\""))
        assertTrue(s.contains("bridgeVersion: $BRIDGE_VERSION"))
        assertTrue(s.contains("""Object.freeze({"call":2})"""))
        assertTrue(s.contains("window.$BRIDGE_NATIVE_NAME"))
    }

    @Test fun origins() {
        assertEquals("https://demo-host.example.ts.net:4301", originOf("https://Demo-Host.example.ts.net:4301/talk?bot=x"))
        assertEquals("http://localhost:4399", originOf("http://localhost:4399"))
        assertNull(originOf("file:///sdcard/x.html"))
        assertNull(originOf("https://user@host/"))
        assertNull(originOf("https:///x"))
    }
}
