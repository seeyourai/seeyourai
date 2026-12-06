package com.seeyourai.app

import kotlin.test.Test
import kotlin.test.assertEquals
import kotlin.test.assertFalse
import kotlin.test.assertTrue

class PermissionGateTest {
    private class Rig {
        var granted = false
        var asks = 0
        val gate = PermissionGate(held = { granted }).also { g -> g.ask = { asks++ } }
    }

    @Test fun heldAlreadyAnswersAtOnceWithoutAsking() {
        val r = Rig().apply { granted = true }
        var got: Boolean? = null
        r.gate.request { got = it }
        assertEquals(true, got)
        assertEquals(0, r.asks)
    }

    // The fresh-install case: the page's getUserMedia and call.start both need the mic while the
    // one dialog is up. One question; both wait; both hear "granted".
    @Test fun twoAtOnceShareOneQuestionAndBothGetTheGrant() {
        val r = Rig()
        val got = mutableListOf<String>()
        r.gate.request { got += "web $it" }
        r.gate.request { got += "call $it" }
        assertEquals(1, r.asks)
        assertTrue(r.gate.asking)
        assertEquals(emptyList(), got) // nobody is answered before the person is
        r.granted = true
        r.gate.answered(true)
        assertEquals(listOf("web true", "call true"), got)
        assertFalse(r.gate.asking)
    }

    @Test fun refusedTellsEveryoneNo() {
        val r = Rig()
        val got = mutableListOf<Boolean>()
        r.gate.request { got += it }
        r.gate.request { got += it }
        r.gate.answered(false)
        assertEquals(listOf(false, false), got)
    }

    @Test fun afterAnAnswerTheNextRequestAsksAgain() {
        val r = Rig()
        r.gate.request { }
        r.gate.answered(false)
        r.gate.request { }
        assertEquals(2, r.asks)
    }

    @Test fun noWayToAskIsANo() {
        val gate = PermissionGate(held = { false })
        var got: Boolean? = null
        gate.request { got = it }
        assertEquals(false, got)
        assertFalse(gate.asking)
    }

    @Test fun anAskThatThrowsIsANoAndDoesNotStickTheGate() {
        val gate = PermissionGate(held = { false })
        gate.ask = { throw IllegalStateException("no activity") }
        var got: Boolean? = null
        gate.request { got = it }
        assertEquals(false, got)
        assertFalse(gate.asking)
    }

    @Test fun aWaiterThatAsksAgainFromItsAnswerIsNotLost() {
        val r = Rig()
        val got = mutableListOf<Boolean>()
        r.gate.request { first -> got += first; if (!first) r.gate.request { got += it } }
        r.gate.answered(false)
        assertEquals(listOf(false), got)
        assertEquals(2, r.asks)
        r.granted = true
        r.gate.answered(true)
        assertEquals(listOf(false, true), got)
    }
}

class CallPreflightTest {
    private class Rig {
        var mic: ((Boolean) -> Unit)? = null
        var notif: (() -> Unit)? = null
        val log = mutableListOf<String>()
        val pre = CallPreflight(mic = { mic = it }, notifications = { notif = it })
        fun start(tag: String) = pre.run(denied = { log += "$tag denied" }, go = { log += "$tag go" })
    }

    @Test fun micThenNotificationsThenGo() {
        val r = Rig()
        r.start("a")
        assertEquals(null, r.notif) // notifications only after the mic
        r.mic!!(true)
        assertEquals(emptyList(), r.log)
        r.notif!!()
        assertEquals(listOf("a go"), r.log)
    }

    @Test fun micRefusedIsDeniedAndNotificationsAreNotAsked() {
        val r = Rig()
        r.start("a")
        r.mic!!(false)
        assertEquals(listOf("a denied"), r.log)
        assertEquals(null, r.notif)
    }

    @Test fun cancelledWhileTheMicQuestionIsUpNothingHappens() {
        val r = Rig()
        r.start("a")
        r.pre.cancel()
        r.mic!!(true)
        assertEquals(null, r.notif)
        assertEquals(emptyList(), r.log)
    }

    @Test fun cancelledWhileTheNotificationQuestionIsUpTheCallIsNotPlaced() {
        val r = Rig()
        r.start("a")
        r.mic!!(true)
        r.pre.cancel()
        r.notif!!()
        assertEquals(emptyList(), r.log)
    }

    @Test fun aNewerStartReplacesAnOlderOneStillWaiting() {
        val r = Rig()
        r.start("a")
        val first = r.mic!!
        r.start("b")
        val second = r.mic!!
        first(true)
        assertEquals(null, r.notif)
        second(true)
        r.notif!!()
        assertEquals(listOf("b go"), r.log)
    }

    @Test fun micHeldAlreadyGoesStraightThrough() {
        val gate = PermissionGate(held = { true })
        val log = mutableListOf<String>()
        CallPreflight(mic = gate::request, notifications = { it() }).run(denied = { log += "denied" }, go = { log += "go" })
        assertEquals(listOf("go"), log)
    }
}
