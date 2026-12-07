package com.seeyourai.app

import kotlin.test.Test
import kotlin.test.assertEquals
import kotlin.test.assertNull

class ResumeTest {
    private val dash = "https://dash.example.com:4300/"

    @Test fun tellsTheDashboardPage() {
        assertEquals(RESUME_SCRIPT, resumeScriptFor(dash, "https://dash.example.com:4300/bot/helperbot"))
    }

    @Test fun neverRunsInAnotherSite() {
        assertNull(resumeScriptFor(dash, "https://other.example.org/"))
        assertNull(resumeScriptFor(dash, null))
        assertNull(resumeScriptFor("not a url", dash))
    }

    @Test fun theEventIsTheOnesThePageListensFor() {
        assertEquals("document.dispatchEvent(new Event('seeyourai:resume'))", RESUME_SCRIPT)
    }
}
