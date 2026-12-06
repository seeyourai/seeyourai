package com.seeyourai.app

import kotlin.test.Test
import kotlin.test.assertEquals
import kotlin.test.assertFalse
import kotlin.test.assertTrue

class CallNoticeTest {
    private val both = setOf(AudioRoute.Earpiece, AudioRoute.Speaker)

    @Test fun theStateIsInTheTextNotTheButtons() {
        assertEquals("In call", callNotice("mybot", false, CallAudio(route = AudioRoute.Earpiece, available = both)).text)
        assertEquals("In call", callNotice("mybot", false, CallAudio()).text) // route not known yet
        assertEquals("On speaker", callNotice("mybot", false, CallAudio(route = AudioRoute.Speaker, available = both)).text)
        assertEquals("Muted", callNotice("mybot", false, CallAudio(muted = true, route = AudioRoute.Earpiece)).text)
        assertEquals("On speaker · muted", callNotice("mybot", false, CallAudio(muted = true, route = AudioRoute.Speaker)).text)
        assertEquals("On Bluetooth", callNotice("mybot", false, CallAudio(route = AudioRoute.Bluetooth)).text)
        assertEquals("On headset · muted", callNotice("mybot", false, CallAudio(muted = true, route = AudioRoute.Wired)).text)
        assertEquals("Calling mybot…", callNotice("mybot", true, CallAudio(route = AudioRoute.Speaker)).text)
    }

    @Test fun speakerOnAndOffDifferInStateNotInAClippedWord() {
        val off = callNotice("mybot", false, CallAudio(route = AudioRoute.Earpiece, available = both))
        val on = callNotice("mybot", false, CallAudio(route = AudioRoute.Speaker, available = both))
        assertEquals("Speaker", off.speakerLabel)
        assertEquals(off.speakerLabel, on.speakerLabel)
        assertFalse(off.speakerOn)
        assertTrue(on.speakerOn)
        assertTrue(off.text != on.text)
    }

    @Test fun muteSaysWhatATapDoes() {
        assertEquals("Mute", callNotice("b", false, CallAudio()).muteLabel)
        val m = callNotice("b", false, CallAudio(muted = true))
        assertEquals("Unmute", m.muteLabel)
        assertTrue(m.muted)
    }

    @Test fun everyButtonWordFitsAThirdOfANarrowPhone() {
        for (muted in listOf(false, true)) for (route in AudioRoute.entries + listOf(null)) {
            val n = callNotice("a-bot-with-a-long-name", false, CallAudio(muted = muted, route = route, available = both))
            assertTrue(n.muteLabel.length <= CALL_ACTION_MAX_CHARS, n.muteLabel)
            assertTrue(n.speakerLabel.length <= CALL_ACTION_MAX_CHARS, n.speakerLabel)
        }
    }
}
