package com.seeyourai.app

import kotlin.test.Test
import kotlin.test.assertEquals
import kotlin.test.assertFalse
import kotlin.test.assertNull
import kotlin.test.assertTrue

internal class FakePlatform(var canCall: Boolean = true) : CallPlatform {
    val starts = mutableListOf<String>()
    val rings = mutableListOf<Boolean>()
    val stopReasons = mutableListOf<String?>()
    val stops get() = stopReasons.size
    var answers = 0
    var pending: ((String?) -> Unit)? = null
    val routeAsks = mutableListOf<AudioRoute>()
    var routes = true
    val shown = mutableListOf<CallAudio>()
    override fun available() = canCall
    override fun requestRoute(route: AudioRoute): Boolean { if (routes) routeAsks += route; return routes }
    override fun showAudio(audio: CallAudio) { shown += audio }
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
    @Test fun appComputersOnlyOpensTheSwitcherAndNothingElseIsOldNamed() {
        var opened = 0
        var reply: BridgeReply? = null
        val d = BridgeDispatcher(CallController(FakePlatform()), openSwitcher = { opened++ })
        // The version-1 call is app.computers: it only opens the switcher and ignores its args. These other names are not calls (and computers.* needs a host).
        for (n in listOf("app.computers.add", "app.computers.switch", "computers.add", "app.switchComputer")) {
            d.handle(n, mapOf("url" to "https://example.com", "id" to "d1")) { reply = it }
            assertEquals("unsupported", (reply as BridgeReply.Err).code, n)
        }
        assertEquals(0, opened)
        d.handle("app.computers", mapOf("url" to "https://example.com", "switchTo" to "d1", "add" to true)) { reply = it }
        assertEquals(BridgeReply.Ok(mapOf("opened" to true)), reply)
        assertEquals(1, opened)
    }

    @Test fun pageCanOpenTheSwitcherThroughTheBridge() {
        var opened = 0
        var reply: BridgeReply? = null
        BridgeDispatcher(CallController(FakePlatform()), openSwitcher = { opened++ }).handle("app.computers", emptyMap()) { reply = it }
        assertEquals(BridgeReply.Ok(mapOf("opened" to true)), reply)
        assertEquals(1, opened)
        BridgeDispatcher(CallController(FakePlatform())).handle("app.computers", emptyMap()) { reply = it }
        assertEquals("unsupported", (reply as BridgeReply.Err).code)
    }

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
        assertTrue(s.contains("""Object.freeze({"call":4,"update":2,"notify":1,"computers":2,"auth":2})"""))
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

class SpeakerAndMuteTest {
    private val phone = setOf(AudioRoute.Earpiece, AudioRoute.Speaker)
    private val phoneAndHeadset = setOf(AudioRoute.Earpiece, AudioRoute.Speaker, AudioRoute.Bluetooth)

    private fun onCall(pageMutes: Boolean = true): Triple<FakePlatform, CallController, MutableList<Pair<String, Map<String, Any?>>>> {
        val p = FakePlatform()
        val c = CallController(p)
        val events = mutableListOf<Pair<String, Map<String, Any?>>>()
        c.onPageEvent = { e, d -> events += e to d }
        c.start("mybot", pageMutes = pageMutes) {}
        p.answer()
        return Triple(p, c, events)
    }

    @Test fun routeBackPrefersWhereItCameFrom() {
        assertEquals(AudioRoute.Bluetooth, routeBack(AudioRoute.Bluetooth, phoneAndHeadset))
        assertEquals(AudioRoute.Earpiece, routeBack(AudioRoute.Bluetooth, phone)) // the headset went away
        assertEquals(AudioRoute.Earpiece, routeBack(null, phoneAndHeadset))
        assertEquals(AudioRoute.Wired, routeBack(null, setOf(AudioRoute.Speaker, AudioRoute.Wired, AudioRoute.Earpiece)))
        assertEquals(AudioRoute.Earpiece, routeBack(AudioRoute.Speaker, phone))
        assertNull(routeBack(null, setOf(AudioRoute.Speaker)))
    }

    @Test fun speakerAvailableNeedsAKnownRouteTheSpeakerAndSomewhereElse() {
        assertFalse(CallAudio().speakerAvailable)
        assertFalse(CallAudio(route = AudioRoute.Speaker, available = setOf(AudioRoute.Speaker)).speakerAvailable) // a tablet
        assertFalse(CallAudio(route = AudioRoute.Earpiece, available = setOf(AudioRoute.Earpiece)).speakerAvailable)
        assertTrue(CallAudio(route = AudioRoute.Earpiece, available = phone).speakerAvailable)
        assertEquals(
            mapOf("speaker" to true, "speakerAvailable" to true, "route" to "speaker"),
            CallAudio(route = AudioRoute.Speaker, available = phone).toPage(),
        )
    }

    @Test fun aRouteReportedWhileStartingIsToldOnceTheCallIsOn() {
        val p = FakePlatform()
        val c = CallController(p)
        val events = mutableListOf<Pair<String, Map<String, Any?>>>()
        c.onPageEvent = { e, d -> events += e to d }
        c.start("mybot") {}
        c.routeChanged(RouteInfo(AudioRoute.Earpiece, phone))
        assertEquals(emptyList(), events)
        p.answer()
        assertEquals(listOf(CallController.EVENT_AUDIO to mapOf<String, Any?>("speaker" to false, "speakerAvailable" to true, "route" to "earpiece")), events)
        assertEquals(AudioRoute.Earpiece, p.shown.last().route)
    }

    @Test fun speakerOnThenOffGoesBackToBluetooth() {
        val (p, c, events) = onCall()
        c.routeChanged(RouteInfo(AudioRoute.Bluetooth, phoneAndHeadset))
        assertTrue(c.speaker(true))
        assertEquals(listOf(AudioRoute.Speaker), p.routeAsks)
        assertFalse(c.audio.speaker) // asked, not moved: the platform says when it has
        c.routeChanged(RouteInfo(AudioRoute.Speaker, phoneAndHeadset))
        assertTrue(c.audio.speaker)
        assertTrue(c.speakerTapped()) // off, from the notification
        assertEquals(listOf(AudioRoute.Speaker, AudioRoute.Bluetooth), p.routeAsks)
        c.routeChanged(RouteInfo(AudioRoute.Bluetooth, phoneAndHeadset))
        assertEquals(listOf(true, true, true), events.map { it.first == CallController.EVENT_AUDIO })
        assertEquals(listOf<Any?>("bluetooth", "speaker", "bluetooth"), events.map { it.second["route"] })
    }

    @Test fun speakerOffWithoutTheHeadsetGoesToTheEarpiece() {
        val (p, c, _) = onCall()
        c.routeChanged(RouteInfo(AudioRoute.Bluetooth, phoneAndHeadset))
        c.routeChanged(RouteInfo(AudioRoute.Speaker, phoneAndHeadset))
        c.routeChanged(RouteInfo(AudioRoute.Speaker, phone)) // the headset was switched off
        assertTrue(c.speaker(false))
        assertEquals(listOf(AudioRoute.Earpiece), p.routeAsks)
    }

    @Test fun nothingToSwitchIsFalseAndAsksNothing() {
        val p = FakePlatform()
        val c = CallController(p)
        assertFalse(c.speaker(true)) // no call
        c.start("mybot") {}
        p.answer()
        assertFalse(c.speaker(true)) // no route known (a call without Telecom)
        c.routeChanged(RouteInfo(AudioRoute.Speaker, setOf(AudioRoute.Speaker)))
        assertFalse(c.speaker(false)) // nowhere else to go
        c.routeChanged(RouteInfo(AudioRoute.Earpiece, phone))
        assertTrue(c.speaker(false)) // already so
        p.routes = false
        assertFalse(c.speaker(true)) // the platform refused
        assertEquals(emptyList(), p.routeAsks)
    }

    @Test fun muteFollowsThePageAndTheNotificationAsksThePage() {
        val (p, c, events) = onCall(pageMutes = true)
        assertTrue(c.muteTapped())
        assertEquals(CallController.EVENT_MUTE to mapOf<String, Any?>("muted" to true), events.last())
        assertFalse(c.audio.muted) // only the page's answer changes it
        assertTrue(c.pageMuted(true))
        assertTrue(c.audio.muted)
        assertTrue(p.shown.last().muted)
        assertTrue(c.muteTapped())
        assertEquals(CallController.EVENT_MUTE to mapOf<String, Any?>("muted" to false), events.last())
        assertEquals(0, events.count { it.first == CallController.EVENT_AUDIO }) // mute is not the route
    }

    @Test fun anOlderPageGetsNoMuteFromTheNotification() {
        val (_, c, events) = onCall(pageMutes = false)
        assertFalse(c.muteTapped())
        assertEquals(emptyList(), events)
        assertTrue(c.pageMuted(true)) // (it may still say so)
        assertFalse(c.audio.pageMutes)
    }

    @Test fun theEndForgetsMuteAndRoute() {
        val (_, c, _) = onCall()
        c.routeChanged(RouteInfo(AudioRoute.Speaker, phone))
        c.pageMuted(true)
        c.end()
        assertEquals(CallAudio(), c.audio)
        assertFalse(c.pageMuted(true))
        assertFalse(c.muteTapped())
        c.routeChanged(RouteInfo(AudioRoute.Speaker, phone)) // late
        assertEquals(CallAudio(), c.audio)
    }

    @Test fun bridgeSpeakerMutedAndControls() {
        val p = FakePlatform()
        val c = CallController(p)
        val d = BridgeDispatcher(c)
        var reply: BridgeReply? = null
        d.handle("call.speaker", mapOf("on" to true)) { reply = it }
        assertEquals("failed", (reply as BridgeReply.Err).code) // no call
        d.handle("call.start", mapOf("bot" to "mybot", "startedAt" to 1.0, "controls" to listOf("mute", "later"))) { reply = it }
        p.answer()
        assertTrue(c.audio.pageMutes)
        d.handle("call.speaker", mapOf("on" to true)) { reply = it }
        assertEquals("failed", (reply as BridgeReply.Err).code) // no route known yet
        c.routeChanged(RouteInfo(AudioRoute.Earpiece, phone))
        d.handle("call.speaker", mapOf("on" to "yes")) { reply = it }
        assertEquals("bad-args", (reply as BridgeReply.Err).code)
        reply = null
        d.handle("call.speaker", mapOf("on" to true)) { reply = it }
        assertNull(reply) // asked, not answered: Android has not moved the sound yet
        assertEquals(listOf(AudioRoute.Speaker), p.routeAsks)
        c.routeChanged(RouteInfo(AudioRoute.Speaker, phone))
        assertEquals(BridgeReply.Ok(mapOf("speaker" to true, "speakerAvailable" to true, "route" to "speaker")), reply)
        d.handle("call.muted", mapOf("muted" to 1)) { reply = it }
        assertEquals("bad-args", (reply as BridgeReply.Err).code)
        d.handle("call.muted", mapOf("muted" to true)) { reply = it }
        assertEquals(BridgeReply.Ok(mapOf("muted" to true)), reply)
        assertTrue(c.audio.muted)
    }

    @Test fun anOlderPageStartsACallWithoutControls() {
        val p = FakePlatform()
        val c = CallController(p)
        BridgeDispatcher(c).handle("call.start", mapOf("bot" to "mybot", "controls" to "mute")) {}
        p.answer()
        assertEquals(CallState.Active, c.state)
        assertFalse(c.audio.pageMutes)
    }

    @Test fun audioEventWireFormat() {
        assertEquals(
            """{"event":"call.audio","data":{"speaker":false,"speakerAvailable":true,"route":"earpiece"}}""",
            eventJson("call.audio", CallAudio(route = AudioRoute.Earpiece, available = setOf(AudioRoute.Earpiece, AudioRoute.Speaker)).toPage()),
        )
    }
}

class SpeakerRouteTest {
    private val phone = setOf(AudioRoute.Earpiece, AudioRoute.Speaker)

    private class Clock {
        val timers = mutableListOf<Pair<Long, () -> Unit>>()
        fun after(ms: Long, run: () -> Unit) { timers += ms to run }
        fun fire() { val t = timers.toList(); timers.clear(); t.forEach { it.second() } }
    }

    private fun rig(): Triple<FakePlatform, CallController, Clock> {
        val p = FakePlatform()
        val clock = Clock()
        val c = CallController(p, clock::after)
        c.start("mybot") {}
        p.answer()
        return Triple(p, c, clock)
    }

    @Test fun aCallThatOpensOnTheSpeakerIsMovedToTheEarpieceWithoutTellingThePage() {
        val (p, c, _) = rig()
        val events = mutableListOf<Map<String, Any?>>()
        c.onPageEvent = { _, d -> events += d }
        c.routeChanged(RouteInfo(AudioRoute.Speaker, phone)) // the last call ended on the speaker
        assertEquals(listOf(AudioRoute.Earpiece), p.routeAsks)
        assertFalse(c.audio.speaker)
        assertEquals(emptyList(), events)
        c.routeChanged(RouteInfo(AudioRoute.Earpiece, phone))
        assertEquals(listOf<Any?>("earpiece"), events.map { it["route"] })
        // Only the first report is corrected: a later Speaker is the person's choice.
        c.routeChanged(RouteInfo(AudioRoute.Speaker, phone))
        assertEquals(1, p.routeAsks.size)
        assertTrue(c.audio.speaker)
    }

    @Test fun ifAndroidWillNotMoveItTheSpeakerIsShownAsItIs() {
        val (p, c, _) = rig()
        p.routes = false
        c.routeChanged(RouteInfo(AudioRoute.Speaker, phone))
        assertTrue(c.audio.speaker)
    }

    @Test fun aNewCallStartsFreshAfterOneThatEndedOnTheSpeaker() {
        val (p, c, _) = rig()
        c.routeChanged(RouteInfo(AudioRoute.Earpiece, phone))
        c.routeChanged(RouteInfo(AudioRoute.Speaker, phone))
        assertTrue(c.audio.speaker)
        c.end()
        c.start("mybot") {}
        p.answer()
        assertNull(c.audio.route)
        c.routeChanged(RouteInfo(AudioRoute.Speaker, phone))
        assertEquals(listOf(AudioRoute.Earpiece), p.routeAsks)
        assertFalse(c.audio.speaker)
    }

    @Test fun aHeadsetStartIsLeftAlone() {
        val (p, c, _) = rig()
        c.routeChanged(RouteInfo(AudioRoute.Bluetooth, phone + AudioRoute.Bluetooth))
        assertEquals(emptyList(), p.routeAsks)
        assertEquals(AudioRoute.Bluetooth, c.audio.route)
    }

    @Test fun speakerRepliesOnlyAfterTheRouteMoved() {
        val (_, c, clock) = rig()
        c.routeChanged(RouteInfo(AudioRoute.Earpiece, phone))
        var got: Boolean? = null
        var speakerAtReply: Boolean? = null
        c.speakerThen(true) { got = it; speakerAtReply = c.audio.speaker }
        assertNull(got)
        c.routeChanged(RouteInfo(AudioRoute.Speaker, phone))
        assertEquals(true, got)
        assertEquals(true, speakerAtReply) // the state as it now is, not before
        clock.fire() // the timeout later does nothing
        assertEquals(true, got)
    }

    @Test fun speakerRepliesWithWhereTheSoundIsWhenAndroidDoesNotMoveIt() {
        val (_, c, clock) = rig()
        c.routeChanged(RouteInfo(AudioRoute.Earpiece, phone))
        var calls = 0
        var speakerAtReply: Boolean? = null
        c.speakerThen(true, 1500) { calls++; speakerAtReply = c.audio.speaker }
        assertEquals(1500L, clock.timers.single().first)
        c.routeChanged(RouteInfo(AudioRoute.Earpiece, phone)) // Android refused, said so
        assertEquals(0, calls)
        clock.fire()
        assertEquals(1, calls)
        assertEquals(false, speakerAtReply)
    }

    @Test fun speakerAlreadySoOrImpossibleAnswersAtOnce() {
        val (_, c, _) = rig()
        var got: Boolean? = null
        c.speakerThen(true) { got = it }
        assertEquals(false, got) // no route known yet
        c.routeChanged(RouteInfo(AudioRoute.Earpiece, phone))
        c.speakerThen(false) { got = it }
        assertEquals(true, got) // already so
    }

    @Test fun aCallThatEndsWhileWaitingAnswersNo() {
        val (_, c, _) = rig()
        c.routeChanged(RouteInfo(AudioRoute.Earpiece, phone))
        var got: Boolean? = null
        c.speakerThen(true) { got = it }
        c.end()
        assertEquals(false, got)
    }
}

class ComputersBridgeTest {
    private class Host(var list: FrontDoorList) : ComputersHost {
        var asked = 0
        var addScreens = 0
        var busy = false
        var answer = true
        override fun doors() = list
        override fun switchTo(id: String) = true.also { list = list.switchTo(id) }
        override fun move(id: String, by: Int) = list.doors.any { it.id == id }.also { if (it) list = list.move(id, by) }
        override fun openAddScreen() { addScreens++ }
        override fun askRename(id: String, prefill: String, done: (Boolean) -> Unit): Boolean {
            if (busy) return false
            asked++
            if (answer) list = list.edit(id, prefill, list.doors.first { it.id == id }.url, "")
            done(answer); return true
        }
        override fun askRemove(id: String, done: (Boolean) -> Unit): Boolean {
            if (busy) return false
            asked++
            if (answer) list = list.remove(id)
            done(answer); return true
        }
    }
    private fun host() = Host(FrontDoorList().add("Demo Mac", "https://demo-mac.example.ts.net:4301", newId = "a").add("", "https://demo-linux.example.ts.net:4301", newId = "b"))
    private fun call(h: Host?, name: String, args: Map<String, Any?> = emptyMap()): BridgeReply {
        var r: BridgeReply? = null
        BridgeDispatcher(CallController(FakePlatform()), computers = h).handle(name, args) { r = it }
        return r!!
    }

    @Test fun listsNamesAndAddresses() {
        val r = call(host(), "computers.list") as BridgeReply.Ok
        assertEquals("a", r.result["current"])
        val rows = r.result["computers"] as List<*>
        assertEquals(2, rows.size)
        assertEquals("demo-linux.example.ts.net:4301", (rows[1] as Map<*, *>)["name"])
    }

    @Test fun noHostMeansUnsupported() {
        assertEquals("unsupported", (call(null, "computers.list") as BridgeReply.Err).code)
    }

    @Test fun switchAndMoveWork() {
        val h = host()
        call(h, "computers.switch", mapOf("id" to "b"))
        assertEquals("b", h.list.currentId)
        call(h, "computers.move", mapOf("id" to "b", "by" to -1))
        assertEquals("b", h.list.doors.first().id)
        assertEquals("bad-args", (call(h, "computers.move", mapOf("id" to "b", "by" to 5)) as BridgeReply.Err).code)
        assertEquals("failed", (call(h, "computers.switch", mapOf("id" to "zz")) as BridgeReply.Err).code)
    }

    @Test fun addNeverTakesAnAddressFromThePage() {
        val h = host()
        val r = call(h, "computers.add", mapOf("url" to "https://demo-new.example.ts.net:4301", "name" to "New"))
        assertEquals(BridgeReply.Ok(mapOf("opened" to true)), r)
        assertEquals(1, h.addScreens)
        assertEquals(2, h.list.doors.size)
        assertEquals(0, h.asked)
    }

    @Test fun renameAndRemoveAskThePersonAndCanBeDeclined() {
        val h = host()
        h.answer = false
        assertEquals("declined", (call(h, "computers.rename", mapOf("id" to "a", "name" to "Home")) as BridgeReply.Err).code)
        assertEquals("declined", (call(h, "computers.remove", mapOf("id" to "a")) as BridgeReply.Err).code)
        assertEquals("Demo Mac", h.list.doors.first().name)
        assertEquals(2, h.list.doors.size)
        h.answer = true
        call(h, "computers.rename", mapOf("id" to "a", "name" to "Home"))
        assertEquals("Home", h.list.doors.first().name)
        call(h, "computers.remove", mapOf("id" to "a"))
        assertEquals(1, h.list.doors.size)
    }

    @Test fun aSecondQuestionWhileOneIsOpenIsBusy() {
        val h = host()
        h.busy = true
        assertEquals("busy", (call(h, "computers.remove", mapOf("id" to "a")) as BridgeReply.Err).code)
        assertEquals("busy", (call(h, "computers.rename", mapOf("id" to "a")) as BridgeReply.Err).code)
        assertEquals(2, h.list.doors.size)
    }

    @Test fun theQuestionSlotRefusesASecondAndIgnoresEarlyTaps() {
        var t = 0L
        val slot = AskSlot { t }
        val first = Ask.Remove("a") {}
        assertTrue(slot.open(first))
        assertFalse(slot.open(Ask.Remove("b") {}))
        assertEquals(first, slot.current)
        assertFalse(slot.canConfirm())
        t = CONFIRM_DELAY_MS - 1
        assertFalse(slot.canConfirm())
        t = CONFIRM_DELAY_MS
        assertTrue(slot.canConfirm())
        slot.close()
        assertFalse(slot.canConfirm())
        t = 10_000
        assertTrue(slot.open(Ask.Rename("a", "x") {}))
        assertFalse(slot.canConfirm()) // the clock restarts with each question
    }
}

class DoorNamesTest {
    @Test fun labelsLoseControlFormatAndBidiCharacters() {
        val evil = "Home\u202Egnp.exe\u0000\u200B\u2066x\u2029\n"
        val l = FrontDoorList().add(evil, "https://demo-mac.example.ts.net:4301", newId = "a")
        assertEquals("Homegnp.exex", l.doors.first().name)
        assertEquals("Fine", FrontDoorList().add("a", "https://demo-linux.example.ts.net", note = "\u202EFine\u0007", newId = "b").doors.first().note)
        assertEquals("demo-mac.example.ts.net:4301", FrontDoorList().add("\u200B\u202E", "https://demo-mac.example.ts.net:4301", newId = "c").doors.first().name)
        val e = l.edit("a", "\u202Ex", "https://demo-mac.example.ts.net:4301", "")
        assertEquals("x", e.doors.first().name)
    }

    @Test fun defaultPortsAreTheSameComputer() {
        assertEquals("https://demo-host.example.ts.net", originOf("https://demo-host.example.ts.net:443/x"))
        assertEquals("http://demo-host", originOf("http://demo-host:80"))
        assertEquals("https://demo-host:80", originOf("https://demo-host:80"))
        assertEquals("http://demo-host:443", originOf("http://demo-host:443"))
        val l = FrontDoorList().add("", "https://demo-host.example.ts.net", newId = "a")
        assertEquals(l, l.add("", "https://demo-host.example.ts.net:443", newId = "b"))
        assertEquals(l, l.add("", "HTTPS://Demo-Host.example.ts.net:443/", newId = "c"))
        assertEquals(2, l.add("", "https://demo-host.example.ts.net:4301", newId = "d").doors.size)
    }
}
