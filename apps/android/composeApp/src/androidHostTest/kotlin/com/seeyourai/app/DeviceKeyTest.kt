package com.seeyourai.app

import kotlin.test.Test
import kotlin.test.assertEquals
import kotlin.test.assertNotEquals

/** The parts of DeviceKey that need no Keystore: the alias's hash and the prompt's error numbers. */
class DeviceKeyTest {
    @Test fun aliasIsTheSha256OfTheOriginInHex() {
        // SHA-256("abc"), the standard test vector.
        assertEquals("ba7816bf8f01cfea414140de5dae2223b00361a396177a9cb410ff61f20015ad", DeviceKey.sha256Hex("abc"))
        val a = deviceKeyAlias("https://demo-host.example:4301") { DeviceKey.sha256Hex(it) }
        assertEquals(7 + 64, a.length)
        assertEquals(true, a.startsWith("sya-dk-"))
        assertNotEquals(a, deviceKeyAlias("https://demo-host.example") { DeviceKey.sha256Hex(it) })
    }

    @Test fun promptErrorsBecomeThePagesCodes() {
        assertEquals("cancelled", DeviceKey.promptErrorCode(13)) // ERROR_NEGATIVE_BUTTON: "Use PIN"
        assertEquals("cancelled", DeviceKey.promptErrorCode(10)) // ERROR_USER_CANCELED
        assertEquals("locked", DeviceKey.promptErrorCode(7)) // ERROR_LOCKOUT
        assertEquals("locked", DeviceKey.promptErrorCode(9)) // ERROR_LOCKOUT_PERMANENT
        assertEquals("no-biometric", DeviceKey.promptErrorCode(11)) // ERROR_NO_BIOMETRICS
        assertEquals("unsupported", DeviceKey.promptErrorCode(1000))
    }
}
