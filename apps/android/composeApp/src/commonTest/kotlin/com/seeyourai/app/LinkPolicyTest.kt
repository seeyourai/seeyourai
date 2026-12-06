package com.seeyourai.app

import kotlin.test.Test
import kotlin.test.assertEquals

class LinkPolicyTest {
    private val known = listOf("https://dashboard.example:4301/talk", "http://demo-host.example:4300")

    private fun t(url: String) = linkTarget(url, known)

    @Test fun theDashboardItselfStaysInTheApp() {
        assertEquals(LinkTarget.InApp, t("https://dashboard.example:4301/bot/helperbot?x=1#top"))
        assertEquals(LinkTarget.InApp, t("https://dashboard.example:4301"))
        assertEquals(LinkTarget.InApp, t("http://demo-host.example:4300/task/12"))
    }

    @Test fun hostAndSchemeCaseDoNotMatter() {
        assertEquals(LinkTarget.InApp, t("HTTPS://Dashboard.Example:4301/x"))
    }

    @Test fun defaultPortsEqualExplicitOnes() {
        val k = listOf("https://dashboard.example")
        assertEquals(LinkTarget.InApp, linkTarget("https://dashboard.example:443/a", k))
        assertEquals(LinkTarget.InApp, linkTarget("https://dashboard.example/a", listOf("https://dashboard.example:443")))
        assertEquals(LinkTarget.External, linkTarget("http://dashboard.example/a", k))
        assertEquals(LinkTarget.External, linkTarget("https://dashboard.example:8443/a", k))
    }

    @Test fun otherSitesGoToTheBrowser() {
        assertEquals(LinkTarget.External, t("https://example.org/page"))
        assertEquals(LinkTarget.External, t("http://example.org"))
        assertEquals(LinkTarget.External, t("https://dashboard.example:4300/x"))
        assertEquals(LinkTarget.External, t("http://dashboard.example:4301/x"))
    }

    @Test fun lookAlikesAreNotTheDashboard() {
        assertEquals(LinkTarget.External, t("https://dashboard.example.evil.test:4301/"))
        assertEquals(LinkTarget.External, t("https://evil-dashboard.example:4301/"))
        assertEquals(LinkTarget.External, t("https://sub.dashboard.example:4301/"))
        assertEquals(LinkTarget.External, t("https://dashboard.example:4301@evil.test/"))
        assertEquals(LinkTarget.External, t("https://dashboard.example:4301.evil.test/"))
        assertEquals(LinkTarget.External, t("https://evil.test/https://dashboard.example:4301/"))
        assertEquals(LinkTarget.External, t("https://evil.test?u=https://dashboard.example:4301/"))
        assertEquals(LinkTarget.External, t("https://evil.test\\@dashboard.example:4301/"))
    }

    @Test fun mailPhoneMapAndTextGoToTheirApps() {
        assertEquals(LinkTarget.External, t("mailto:someone@example.com"))
        assertEquals(LinkTarget.External, t("tel:+15555550100"))
        assertEquals(LinkTarget.External, t("geo:0,0?q=somewhere"))
        assertEquals(LinkTarget.External, t("sms:+15555550100"))
        assertEquals(LinkTarget.External, t("MAILTO:someone@example.com"))
    }

    @Test fun nothingElseIsEverHandedToTheSystem() {
        for (u in listOf(
            "intent://scan/#Intent;scheme=zxing;end", "file:///etc/hosts", "content://media/external/images/1",
            "javascript:alert(1)", "data:text/html,hi", "ftp://example.org/x", "market://details?id=x",
            "android-app://com.example", "about:blank", "blob:https://dashboard.example:4301/1", "/relative/path", "", "   ",
            "jav\u0000ascript:x", "1http://x", "://x",
        )) assertEquals(LinkTarget.Block, t(u), u)
    }

    @Test fun anAddressWithNoHostIsNotTheDashboard() {
        assertEquals(LinkTarget.External, t("https:///x"))
        assertEquals(LinkTarget.InApp, linkTarget("https://[::1]:4301/x", listOf("https://[::1]:4301")))
        assertEquals(LinkTarget.External, linkTarget("https://[::2]:4301/x", listOf("https://[::1]:4301")))
    }

    @Test fun noKnownAddressMeansEveryWebLinkIsExternal() {
        assertEquals(LinkTarget.External, linkTarget("https://dashboard.example:4301/", emptyList()))
    }
}
