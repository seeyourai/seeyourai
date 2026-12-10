package com.seeyourai.app

import kotlin.test.Test
import kotlin.test.assertFalse
import kotlin.test.assertTrue

class BackgroundTest {
    @Test fun thePageRunsOnlyOnScreenOrInACall() {
        assertTrue(webViewRuns(onScreen = true, inCall = false))
        assertTrue(webViewRuns(onScreen = true, inCall = true))
        assertTrue(webViewRuns(onScreen = false, inCall = true)) // a call with the screen off keeps talking
        assertFalse(webViewRuns(onScreen = false, inCall = false)) // in the background: paused
    }
}
