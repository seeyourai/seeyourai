package com.seeyourai.app

import kotlin.test.Test
import kotlin.test.assertFalse
import kotlin.test.assertTrue

class LoadDeadlineTest {
    @Test fun waitsUntilTheLimit() {
        assertFalse(firstPageTimedOut(1_000, 15_999, shown = false, failed = false))
        assertTrue(firstPageTimedOut(1_000, 16_000, shown = false, failed = false))
    }

    @Test fun aPageShownOrAnErrorEndsTheWait() {
        assertFalse(firstPageTimedOut(0, 60_000, shown = true, failed = false))
        assertFalse(firstPageTimedOut(0, 60_000, shown = false, failed = true))
    }

    @Test fun aSlowButFastEnoughDashboardIsNotCut() {
        assertFalse(firstPageTimedOut(0, 4_800, shown = true, failed = false))
    }
}
