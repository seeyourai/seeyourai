package com.seeyourai.app

import kotlin.test.Test
import kotlin.test.assertEquals
import kotlin.test.assertNull

class OpenLinkTest {
    private val known = listOf("https://dashboard.example.test:4301/talk")

    private fun enc(s: String): String = buildString {
        for (b in s.encodeToByteArray()) {
            val c = b.toInt() and 0xff
            if (c.toChar() in 'A'..'Z' || c.toChar() in 'a'..'z' || c.toChar() in '0'..'9' || c.toChar() in "-_.!~*'()") append(c.toChar())
            else append('%').append("0123456789ABCDEF"[c shr 4]).append("0123456789ABCDEF"[c and 15])
        }
    }
    private fun link(url: String) = "seeyourai://open?url=" + enc(url)
    private fun open(uri: String) = openLinkTarget(uri, known)

    @Test fun aGoodLinkOpensThatPage() {
        assertEquals("https://dashboard.example.test:4301/bot/helperbot", open(link("https://dashboard.example.test:4301/bot/helperbot")))
    }

    @Test fun pathQueryAndFragmentAreKept() {
        val u = "https://dashboard.example.test:4301/task/12?tab=notes&x=a%20b#top"
        assertEquals(u, open(link(u)))
    }

    @Test fun hostCaseAndDefaultPortFollowTheLinkRule() {
        assertEquals("HTTPS://Dashboard.Example.Test:4301/x", open(link("HTTPS://Dashboard.Example.Test:4301/x")))
        assertEquals("https://dashboard.example.test/x", openLinkTarget(link("https://dashboard.example.test/x"), listOf("https://dashboard.example.test:443")))
    }

    @Test fun anotherSiteIsIgnored() {
        assertNull(open(link("https://example.org/page")))
        assertNull(open(link("http://dashboard.example.test:4301/x")))
        assertNull(open(link("https://dashboard.example.test:4302/x")))
    }

    @Test fun lookAlikeHostsAreIgnored() {
        assertNull(open(link("https://dashboard.example.test.evil.example:4301/x")))
        assertNull(open(link("https://evil-dashboard.example.test:4301/x")))
        assertNull(open(link("https://dashboard.example.test.:4301.evil.example/x")))
        assertNull(open(link("https://sub.dashboard.example.test:4301/x")))
    }

    @Test fun anAddressWithALoginInItIsIgnored() {
        assertNull(open(link("https://dashboard.example.test:4301@evil.example/x")))
        assertNull(open(link("https://evil.example@dashboard.example.test:4301/x")))
        assertNull(open(link("https://evil.example\\@dashboard.example.test:4301/x")))
        assertNull(open(link("https://dashboard.example.test:4301\\.evil.example/x")))
    }

    @Test fun theCustomLinkItselfMustBeExactlyOurs() {
        val inner = "url=" + enc("https://dashboard.example.test:4301/x")
        assertNull(open("https://open?$inner"))
        assertNull(open("seeyourai://other?$inner"))
        assertNull(open("seeyourai://open/x?$inner"))
        assertNull(open("seeyourai://openx?$inner"))
        assertNull(open("seeyourai://open#$inner"))
        assertNull(open("otherapp://open?$inner"))
        assertEquals("https://dashboard.example.test:4301/x", open("SeeYourAI://OPEN?$inner"))
    }

    @Test fun aMissingOrEmptyOrGarbledParamIsIgnored() {
        assertNull(open("seeyourai://open"))
        assertNull(open("seeyourai://open?"))
        assertNull(open("seeyourai://open?url="))
        assertNull(open("seeyourai://open?url"))
        assertNull(open("seeyourai://open?u=" + enc("https://dashboard.example.test:4301/x")))
        assertNull(open("seeyourai://open?url=%zz"))
        assertNull(open("seeyourai://open?url=https%3A%2F%2Fdashboard.example.test%2"))
        assertNull(open("seeyourai://open?url=%FF%FE"))
        assertNull(open(""))
    }

    @Test fun anAddressEncodedTwiceIsIgnored() {
        assertNull(open("seeyourai://open?url=" + enc(enc("https://dashboard.example.test:4301/x"))))
    }

    @Test fun otherSchemesInsideAreIgnored() {
        for (u in listOf(
            "javascript:alert(1)", "intent://dashboard.example.test:4301/#Intent;scheme=https;end",
            "file:///data/data/x", "content://x/y", "data:text/html,hi", "mailto:a@example.com",
            "seeyourai://open?url=x", "//dashboard.example.test:4301/x", "dashboard.example.test:4301/x",
        )) assertNull(open(link(u)), u)
    }

    @Test fun controlCharactersAndSpacesInsideAreIgnored() {
        assertNull(open(link("https://dashboard.example.test:4301/x\r\nHost: evil")))
        assertNull(open(link(" https://dashboard.example.test:4301/x")))
        assertNull(open(link("https://dashboard.example.test:4301/a b")))
    }

    @Test fun veryLongInputIsIgnored() {
        assertNull(open(link("https://dashboard.example.test:4301/" + "a".repeat(5000))))
        assertNull(open(link("https://dashboard.example.test:4301/" + "a".repeat(2100))))
        assertEquals("https://dashboard.example.test:4301/" + "a".repeat(1000), open(link("https://dashboard.example.test:4301/" + "a".repeat(1000))))
    }

    @Test fun noDashboardConnectedYetIsIgnored() {
        assertNull(openLinkTarget(link("https://dashboard.example.test:4301/x"), emptyList()))
    }

    @Test fun theFirstUrlParamWins() {
        val good = enc("https://dashboard.example.test:4301/x")
        assertEquals("https://dashboard.example.test:4301/x", open("seeyourai://open?url=$good&url=" + enc("https://example.org/")))
        assertNull(open("seeyourai://open?url=" + enc("https://example.org/") + "&url=$good"))
    }
}
