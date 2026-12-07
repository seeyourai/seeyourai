package com.seeyourai.app

import kotlin.test.Test
import kotlin.test.assertEquals
import kotlin.test.assertFalse
import kotlin.test.assertNull
import kotlin.test.assertTrue

class BarColorTest {
    @Test fun parsesSixAndThreeDigitHex() {
        assertEquals(0xFFF5F5F6.toInt(), parseBarColor("#f5f5f6"))
        assertEquals(0xFF0A0A0A.toInt(), parseBarColor(" #0A0A0A "))
        assertEquals(0xFFFFFFFF.toInt(), parseBarColor("#fff"))
    }

    @Test fun refusesAnythingElse() {
        assertNull(parseBarColor(null))
        assertNull(parseBarColor(""))
        assertNull(parseBarColor("red"))
        assertNull(parseBarColor("rgb(1,2,3)"))
        assertNull(parseBarColor("#12345"))
        assertNull(parseBarColor("#12345678"))
        assertNull(parseBarColor("#ggg"))
    }

    @Test fun lightPagesGetDarkIcons() {
        assertTrue(barIsLight(parseBarColor("#f5f5f6")!!))
        assertFalse(barIsLight(parseBarColor("#0a0a0a")!!))
    }
}
