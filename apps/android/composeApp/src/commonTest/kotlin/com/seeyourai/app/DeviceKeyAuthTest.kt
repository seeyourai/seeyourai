package com.seeyourai.app

import kotlin.test.Test
import kotlin.test.assertEquals
import kotlin.test.assertFalse
import kotlin.test.assertNull
import kotlin.test.assertTrue

private class FakeAuth : AppAuth {
    val calls = mutableListOf<String>()
    override fun status(reply: (BridgeReply) -> Unit) { calls += "status"; reply(BridgeReply.Ok(mapOf("available" to true, "hasKey" to false))) }
    override fun enroll(challenge: String, reply: (BridgeReply) -> Unit) { calls += "enroll:$challenge"; reply(BridgeReply.Ok(mapOf("publicKey" to "pk"))) }
    override fun sign(challenge: String, reply: (BridgeReply) -> Unit) { calls += "sign:$challenge"; reply(BridgeReply.Ok(mapOf("signature" to "sg"))) }
    override fun forget(reply: (BridgeReply) -> Unit) { calls += "forget"; reply(BridgeReply.Ok(mapOf("forgotten" to true))) }
    override fun commit(reply: (BridgeReply) -> Unit) { calls += "commit"; reply(BridgeReply.Ok(mapOf("committed" to true))) }
    override fun discard(reply: (BridgeReply) -> Unit) { calls += "discard"; reply(BridgeReply.Ok(mapOf("discarded" to true))) }
}

class DeviceKeyAuthTest {
    private val good = "A".repeat(43)

    private fun call(a: AppAuth?, name: String, args: Map<String, Any?> = emptyMap()): BridgeReply {
        var r: BridgeReply? = null
        BridgeDispatcher(CallController(FakePlatform()), auth = a).handle(name, args) { r = it }
        return r!!
    }

    @Test fun theShellOffersTheFingerprintAtVersionTwo() {
        assertEquals(2, SHELL_CAPABILITIES["auth"])
        // The page sees it in window.seeyourai.capabilities.
        assertTrue(bridgeScript().contains("\"auth\":2"))
    }

    @Test fun theMessageIsBuiltByTheAppFromItsOwnOrigin() {
        assertEquals("seeyourai-device-key-v1|enroll|https://demo-host.example:4301|$good", deviceKeyMessage(DeviceKeyPurpose.Enroll, "https://demo-host.example:4301", good))
        assertEquals("seeyourai-device-key-v1|proof|https://demo-host.example|$good", deviceKeyMessage(DeviceKeyPurpose.Proof, "https://demo-host.example", good))
    }

    @Test fun aliasNamesTheComputerByAHashOfItsOrigin() {
        val seen = mutableListOf<String>()
        val alias = deviceKeyAlias("https://demo-host.example:4301") { seen += it; "00ff" }
        assertEquals("sya-dk-00ff", alias)
        assertEquals(listOf("https://demo-host.example:4301"), seen)
    }

    @Test fun onlyBase64urlChallengesAreSigned() {
        assertTrue(validChallenge(good))
        assertTrue(validChallenge("a-b_c".repeat(5)))
        for (bad in listOf<Any?>(null, 5, "", "short", "A".repeat(129), "A".repeat(42) + "|", "A".repeat(42) + " ", "A".repeat(42) + "\n", "A".repeat(42) + "=", "A".repeat(42) + "é")) {
            assertFalse(validChallenge(bad), bad.toString())
        }
    }

    @Test fun argumentChecks() {
        val a = FakeAuth()
        assertEquals("bad-args", (call(a, "auth.enroll") as BridgeReply.Err).code)
        assertEquals("bad-args", (call(a, "auth.sign", mapOf("challenge" to "x|y")) as BridgeReply.Err).code)
        assertEquals("bad-args", (call(a, "auth.sign", mapOf("challenge" to 7)) as BridgeReply.Err).code)
        assertEquals("bad-args", (call(a, "auth.status", mapOf("keyId" to 7)) as BridgeReply.Err).code)
        assertEquals("bad-args", (call(a, "auth.status", mapOf("keyId" to "a\u0000b")) as BridgeReply.Err).code)
        assertEquals(emptyList(), a.calls)
        assertEquals(true, (call(a, "auth.status", mapOf("keyId" to "dk_demo")) as BridgeReply.Ok).result["available"])
        assertEquals("sg", (call(a, "auth.sign", mapOf("challenge" to good)) as BridgeReply.Ok).result["signature"])
        assertEquals("pk", (call(a, "auth.enroll", mapOf("challenge" to good)) as BridgeReply.Ok).result["publicKey"])
        assertEquals(true, (call(a, "auth.forget") as BridgeReply.Ok).result["forgotten"])
        assertEquals(true, (call(a, "auth.commit") as BridgeReply.Ok).result["committed"])
        assertEquals(true, (call(a, "auth.discard") as BridgeReply.Ok).result["discarded"])
        assertEquals(listOf("status", "sign:$good", "enroll:$good", "forget", "commit", "discard"), a.calls)
    }

    @Test fun anUnknownCallAndAShellWithoutAFingerprintAreUnsupported() {
        assertEquals("unsupported", (call(FakeAuth(), "auth.other") as BridgeReply.Err).code)
        for (n in listOf("auth.status", "auth.enroll", "auth.sign", "auth.forget", "auth.commit", "auth.discard")) assertEquals("unsupported", (call(null, n, mapOf("challenge" to good)) as BridgeReply.Err).code, n)
    }

    @Test fun onlyTheSavedComputersOwnOriginMayCall() {
        assertTrue(authSourceAllowed("https://demo-host.example:4301", "https://demo-host.example:4301/chat?x=1"))
        assertTrue(authSourceAllowed("https://DEMO-HOST.example:443", "https://demo-host.example"))
        for (src in listOf<String?>(null, "null", "", "https://other.example:4301", "http://demo-host.example:4301", "https://demo-host.example:4302", "https://demo-host.example.other.example:4301")) {
            assertFalse(authSourceAllowed(src, "https://demo-host.example:4301"), src.toString())
        }
        assertFalse(authSourceAllowed("https://demo-host.example", "not a url"))
        assertNull(originOf("not a url"))
    }
}
