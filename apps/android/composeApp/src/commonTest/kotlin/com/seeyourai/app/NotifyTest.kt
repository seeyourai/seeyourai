package com.seeyourai.app

import kotlin.test.Test
import kotlin.test.assertEquals
import kotlin.test.assertFailsWith
import kotlin.test.assertFalse
import kotlin.test.assertNull
import kotlin.test.assertTrue

class NotifyTest {
    private fun item(id: String, bot: String = "helperbot", text: String = "hi", attachment: String? = null) =
        FeedItem(seq = 1, bot = bot, botLabel = bot, thread = "voice", id = id, ts = "2026-01-01T12:00:00.000Z", text = text, attachment = attachment)

    // --- the feed's answers

    @Test fun parsesAFeedPage() {
        val p = parseFeedPage(
            """{"cursor":"e1.4","items":[{"seq":4,"bot":"helperbot","botLabel":"helperbot","thread":"voice","id":"m9","ts":"2026-01-01T12:00:00.000Z","text":"Done ✓\nsee below","attachment":"image"}],"gap":true}""",
        )!!
        assertEquals("e1.4", p.cursor)
        assertEquals(true, p.gap)
        assertEquals(false, p.reset)
        assertEquals(item("m9", text = "Done ✓\nsee below", attachment = "image").copy(seq = 4), p.items.single())
    }

    @Test fun dropsBrokenItemsAndRejectsWhatIsNotAFeed() {
        val p = parseFeedPage("""{"cursor":"e1.0","items":[{"bot":"","id":"x"},{"bot":"ok"},{"bot":"ok","id":"a"}],"reset":true}""")!!
        assertEquals(listOf("a"), p.items.map { it.id })
        assertEquals("voice", p.items[0].thread)
        assertEquals("ok", p.items[0].botLabel)
        for (bad in listOf("", "[]", "{}", """{"cursor":1,"items":[]}""", "<html>sign in</html>", """{"cursor":"c"}""")) assertNull(parseFeedPage(bad), bad)
    }

    @Test fun jsonReader() {
        assertEquals(mapOf("a" to listOf(1L, 2.5, true, null, "x\"y")), parseJson(""" { "a" : [1, 2.5, true, null, "x\"y"] } """))
        assertEquals("é😀", parseJson("\"\\u00e9\\ud83d\\ude00\""))
        for (bad in listOf("{", "[1,]", "{\"a\" 1}", "tru", "1 2", "\"open")) assertFailsWith<IllegalArgumentException>(bad) { parseJson(bad) }
    }

    @Test fun feedAddress() {
        assertEquals("https://demo-host:4301/api/notify/feed", feedUrl("https://demo-host:4301", null, null))
        assertEquals("https://demo-host:4301/api/notify/feed?since=2026-01-01T12%3A00%3A00.000Z", feedUrl("https://demo-host:4301", null, "2026-01-01T12:00:00.000Z"))
        assertEquals("https://demo-host:4301/api/notify/feed?cursor=e1.4&waitMs=210000", feedUrl("https://demo-host:4301", "e1.4", null))
        assertTrue(FEED_READ_TIMEOUT_MS > FEED_WAIT_MS)
        assertTrue(FEED_WAIT_MS < 240_000) // the dashboard holds at most 240 s
    }

    @Test fun noticesOfAnAgentAsking() {
        val page = parseFeedPage("""{"cursor":"e.2","items":[
            {"seq":1,"bot":"helperbot","botLabel":"Helper","thread":"voice","id":"permission:p1","ts":"","text":"ls -la","priority":"urgent","kind":"permission","pid":"p1","tool":"Bash","href":"/talk?bot=helperbot"},
            {"seq":2,"bot":"helperbot","botLabel":"Helper","thread":"voice","id":"permission-closed:p1","ts":"","text":"","kind":"permission-closed","pid":"p1"},
            {"seq":3,"bot":"helperbot","botLabel":"Helper","thread":"voice","id":"m1","ts":"","text":"hi"}]}""")!!
        val (open, closed, message) = page.items
        assertTrue(open.isNotice() && !open.isNoticeClosed())
        assertTrue(closed.isNotice() && closed.isNoticeClosed())
        assertFalse(message.isNotice())
        assertEquals("Helper wants to use Bash", noticeTitle(open))
        assertEquals("ls -la", noticeText(open))
        assertEquals("perm-p1", noticeTag(open.pid!!))
        assertEquals("https://demo-host:4301/api/notify/feed?kinds=permission&cursor=e1.4&waitMs=210000", feedUrl("https://demo-host:4301", "e1.4", null, notices = true))
    }

    // --- what a notification says

    @Test fun pictureAndFileMessages() {
        assertEquals("Sent a picture", messageText(item("1", text = "", attachment = "image")))
        assertEquals("Sent a picture: the chart", messageText(item("2", text = "the chart", attachment = "image")))
        assertEquals("Sent a file", messageText(item("3", text = " ", attachment = "file")))
        assertEquals("Sent a voice message", messageText(item("4", text = "", attachment = "audio")))
        assertEquals("plain words", messageText(item("5", text = "plain words")))
        assertEquals("New message", messageText(item("6", text = "")))
    }

    @Test fun initialsColourAndNames() {
        assertEquals("H", initials("helperbot"))
        assertEquals("NB", initials("notes-bot"))
        assertEquals("?", initials("--"))
        assertEquals(botColor("helperbot"), botColor("helperbot"))
        assertTrue(botColor("helperbot") != botColor("notesbot"))
        assertEquals(0xFF, botColor("helperbot") ushr 24)
        assertEquals(0xFFFF0000.toInt(), hslToArgb(0, 1.0, 0.5))
        assertEquals("demo-host", computerName("https://demo-host.example.com:4301/talk"))
        assertEquals("/talk?bot=notes%20bot", chatPath("notes bot"))
        assertEquals("Connected to demo-host", connectionText(FeedState.Connected, "demo-host"))
        assertEquals("Can't reach demo-host. Trying again in 4s", connectionText(FeedState.Retrying, "demo-host", 3_200))
        assertEquals("Can't reach demo-host. Trying again in 5 min", connectionText(FeedState.Retrying, "demo-host", 300_000))
    }

    // --- grouping and suppression

    @Test fun oneConversationPerBotNewestLast() {
        val inbox = Inbox(keepPerChat = 3)
        val changed = inbox.add(listOf(item("1"), item("2", bot = "notesbot"), item("3"), item("4"), item("5")))
        assertEquals(listOf("notesbot", "helperbot"), changed.map { it.bot })
        assertEquals(listOf("3", "4", "5"), inbox.conversation("helperbot")!!.messages.map { it.id })
        assertEquals(3, inbox.conversation("helperbot")!!.unread)
        assertEquals(listOf("notesbot", "helperbot"), inbox.active().map { it.bot })
    }

    @Test fun aMessageAlreadyShownIsNotShownAgain() {
        val inbox = Inbox()
        assertEquals(1, inbox.add(listOf(item("1"))).size)
        assertEquals(0, inbox.add(listOf(item("1"))).size)
        inbox.clear("helperbot")
        assertEquals(0, inbox.add(listOf(item("1"))).size) // e.g. a backfill after a restart
    }

    @Test fun noNotificationWhileThatChatIsOnScreen() {
        val inbox = Inbox()
        inbox.add(listOf(item("1")))
        // Its chat comes on screen: its notification goes.
        assertEquals("helperbot", inbox.viewing("helperbot", foreground = true))
        assertNull(inbox.conversation("helperbot"))
        assertTrue(inbox.add(listOf(item("2"))).isEmpty())
        // Another bot still notifies.
        assertEquals(1, inbox.add(listOf(item("3", bot = "notesbot"))).size)
        // The app in the background: the open chat notifies again.
        assertNull(inbox.viewing("helperbot", foreground = false))
        assertEquals(1, inbox.add(listOf(item("4"))).size)
        // Chat closed, app on screen: notifies.
        inbox.viewing(null, foreground = true)
        assertEquals(1, inbox.add(listOf(item("5"))).size)
    }

    @Test fun aReplyJoinsTheConversationAndResetsUnread() {
        val inbox = Inbox()
        inbox.add(listOf(item("1"), item("2")))
        val c = inbox.replied(inbox.conversation("helperbot")!!, "thanks", "2026-01-01T12:01:00.000Z")
        assertEquals(listOf(false, false, true), c.messages.map { it.fromMe })
        assertEquals(0, c.unread)
    }

    // --- read on another device

    private fun at(s: Int) = "2026-01-01T12:00:${s.toString().padStart(2, '0')}.000Z"
    private fun msg(s: Int, bot: String = "helperbot", thread: String = "voice") = item("m$s", bot).copy(ts = at(s), thread = thread)
    private fun readTo(s: Int, bot: String = "helperbot", thread: String = "voice") = ReadMark(bot, thread, "m$s", at(s))

    @Test fun theFeedSaysWhatWasReadOnOtherDevices() {
        val p = parseFeedPage("""{"cursor":"e1.4.2","items":[],"reads":[{"bot":"helperbot","thread":"voice","id":"m1","ts":"${at(1)}"},{"bot":"","thread":"voice","id":"x"},{"bot":"helperbot","id":"y"}]}""")!!
        assertEquals(listOf(readTo(1)), p.reads)
        assertTrue(parseFeedPage("""{"cursor":"e1.4","items":[]}""")!!.reads.isEmpty()) // an older dashboard
        assertEquals("https://demo-host:4301/api/notify/feed?reads=1&cursor=e1.4.2&waitMs=210000", feedUrl("https://demo-host:4301", "e1.4.2", null, reads = true))
        assertEquals("""{"marks":[{"bot":"helperbot","thread":"voice","id":"m1"}]}""", readBody(listOf(readTo(1))))
    }

    @Test fun readElsewhereItGoesAndWhatCameAfterStays() {
        val inbox = Inbox()
        inbox.add(listOf(msg(1), msg(2), msg(3), msg(9, bot = "notesbot")))
        val some = inbox.read(listOf(readTo(2))).single()
        assertEquals(listOf("m3"), some.left!!.messages.map { it.id })
        assertEquals(1, some.left!!.unread)
        // An older mark that comes late, and the same one again: nothing changes.
        assertTrue(inbox.read(listOf(readTo(1), readTo(2))).isEmpty())
        assertEquals(listOf(Inbox.Settled("helperbot", null)), inbox.read(listOf(readTo(3))))
        assertEquals(listOf("notesbot"), inbox.active().map { it.key }) // another chat keeps its own
        // Read messages are not shown again; a new one is.
        assertEquals(listOf("m4"), inbox.add(listOf(msg(3), msg(4))).single().messages.map { it.id })
    }

    @Test fun twoThreadsUnderOneNotificationAreReadEachOnItsOwn() {
        val inbox = Inbox()
        inbox.add(listOf(msg(1, thread = "main"), msg(2)))
        assertEquals(listOf(ReadMark("helperbot", "main", "m1", at(1)), readTo(2)), inbox.conversation("helperbot")!!.shown)
        assertEquals(listOf("m1"), inbox.read(listOf(readTo(9))).single().left!!.messages.map { it.id })
        // A clone's chat is another notification.
        inbox.add(listOf(msg(5, thread = "i-0a1b2c3d")))
        assertTrue(inbox.read(listOf(readTo(9))).isEmpty())
        assertEquals("helperbot/i-0a1b2c3d", inbox.read(listOf(readTo(5, thread = "i-0a1b2c3d"))).single().key)
    }

    @Test fun inDoubtItStays() {
        val m = readTo(5)
        assertTrue(markCovers(m, "voice", "m5", "")) // the message itself, whatever its time
        assertTrue(markCovers(m, "voice", "m4", at(4)))
        assertFalse(markCovers(m, "voice", "other", at(5))) // the same moment, another message
        assertFalse(markCovers(m, "main", "m4", at(4)))
        for (odd in listOf("", "2026", "2026-01-01T12:00:04Z", "2026-01-01 12:00:04.000Z", "yesterday, at some time.")) {
            assertFalse(markCovers(m, "voice", "m4", odd), odd)
            assertFalse(markCovers(m.copy(ts = odd), "voice", "m4", at(4)), odd)
        }
    }

    @Test fun theOrderInTheChatDecidesWhenTheMessageIsThere() {
        val inbox = Inbox()
        // The second came later but says an earlier time (the computer's clock was set back).
        inbox.add(listOf(msg(5), msg(2)))
        assertEquals(listOf("m2"), inbox.read(listOf(readTo(5))).single().left!!.messages.map { it.id })
    }

    @Test fun ownLinesGoWithWhatTheyAnswered() {
        val inbox = Inbox()
        inbox.add(listOf(msg(1)))
        inbox.replied(inbox.conversation("helperbot")!!, "thanks", at(2))
        inbox.add(listOf(msg(3)))
        assertEquals(listOf("me-${at(2)}", "m3"), inbox.read(listOf(readTo(1))).single().left!!.messages.map { it.id })
        assertNull(inbox.read(listOf(readTo(3))).single().left)
        assertTrue(inbox.active().isEmpty())
    }

    // --- a clone's chat

    @Test fun aClonesMessageOpensTheClonesChat() {
        assertEquals("/bot/notes%20bot/clone/i-0a1b2c3d", chatPath("notes bot", "i-0a1b2c3d"))
        assertEquals("/talk?bot=helperbot", chatPath("helperbot", "voice"))
        assertEquals("/talk?bot=helperbot", chatPath("helperbot", "main")) // any other thread shows on the bot's page
        val p = parseFeedPage(
            """{"cursor":"e1.2","items":[
            {"seq":1,"bot":"helperbot","botLabel":"Helper","thread":"i-0a1b2c3d","threadLabel":"Plan the trip","href":"/bot/helperbot/clone/i-0a1b2c3d","id":"c1","ts":"","text":"hi"},
            {"seq":2,"bot":"helperbot","botLabel":"Helper","thread":"i-0a1b2c3e","href":"//elsewhere.example.com/x","id":"c2","ts":"","text":"an odd address"}]}""")!!
        val shown = Inbox().add(p.items)
        assertEquals(listOf("/bot/helperbot/clone/i-0a1b2c3d", "/bot/helperbot/clone/i-0a1b2c3e"), shown.map { it.path })
        assertEquals(listOf("Helper: Plan the trip", "Helper"), shown.map { it.title })
    }

    @Test fun aCloneAndItsAgentAreTwoNotifications() {
        val inbox = Inbox()
        val clone = item("2").copy(thread = "i-0a1b2c3d")
        assertEquals(listOf("helperbot", "helperbot/i-0a1b2c3d"), inbox.add(listOf(item("1"), clone)).map { it.key })
        // A reply goes to the chat it was typed on, even when the app was closed since (nothing remembered).
        val from = inbox.conversation("helperbot/i-0a1b2c3d")!!
        assertEquals("i-0a1b2c3d", Inbox().replied(from.copy(messages = emptyList()), "ok", "2026-01-01T12:01:00.000Z").thread)
        // Looking at the agent's chat leaves the clone's notification, and new ones from it, alone.
        assertEquals("helperbot", inbox.viewing("helperbot", foreground = true))
        assertEquals(1, inbox.add(listOf(clone.copy(id = "3"))).size)
        assertEquals("helperbot/i-0a1b2c3d", inbox.viewing("helperbot/i-0a1b2c3d", foreground = true))
        assertTrue(inbox.active().isEmpty())
    }

    @Test fun onlyAPageOfTheDashboardIsOpened() {
        assertTrue(isPagePath("/bot/helperbot/clone/i-0a1b2c3d"))
        assertTrue(isPagePath("/talk?bot=notes%20bot"))
        for (bad in listOf("", "talk", "//elsewhere.example.com", "/\\elsewhere.example.com", "https://elsewhere.example.com", "/api/bots", "/a b", "/a\nb", "/" + "a".repeat(600)))
            assertFalse(isPagePath(bad), bad)
    }

    // --- backoff

    @Test fun backoffDoublesToFiveMinutesAndStartsOver() {
        val b = Backoff(random = { 0.5 }) // no jitter
        assertEquals(listOf(2_000L, 4_000, 8_000, 16_000, 32_000, 64_000, 128_000, 256_000, 300_000, 300_000), List(10) { b.next() })
        b.reset()
        assertEquals(2_000L, b.next())
    }

    @Test fun backoffJitterStaysInBounds() {
        val low = Backoff(random = { 0.0 })
        val high = Backoff(random = { 1.0 })
        assertEquals(1_600L, low.next())
        assertEquals(2_400L, high.next())
        repeat(20) { high.next() }
        assertEquals(300_000L, high.next()) // never past the cap
    }

    // --- pacing: how often the phone asks

    @Test fun anEarlyEmptyAnswerWaitsOutTheMinimumCycle() {
        // Answered at once with nothing (should have been held): wait the rest of the cycle, not a tight loop.
        assertEquals(FEED_MIN_CYCLE_MS, nextAskDelayMs(0, gotItems = false, reset = false))
        assertEquals(FEED_MIN_CYCLE_MS - 5_000, nextAskDelayMs(5_000, gotItems = false, reset = false))
        // A normal held read that ran its time: ask again at once (the hold is the interval).
        assertEquals(0L, nextAskDelayMs(FEED_WAIT_MS, gotItems = false, reset = false))
        assertEquals(0L, nextAskDelayMs(FEED_MIN_CYCLE_MS, gotItems = false, reset = false))
        // A clock that went backwards never makes it longer than one cycle.
        assertEquals(FEED_MIN_CYCLE_MS, nextAskDelayMs(-10_000, gotItems = false, reset = false))
    }

    @Test fun aFreshCursorAsksAgainAtOnce() {
        assertEquals(0L, nextAskDelayMs(100, gotItems = false, reset = true)) // the first read only fetches a cursor
    }

    @Test fun messagesThatComeQuicklyAreCollectedNotAskedForOneByOne() {
        // A message after a long quiet hold: ask again at once (the cycle has long run out).
        assertEquals(0L, nextAskDelayMs(FEED_WAIT_MS, gotItems = true, reset = false))
        // A message 2 s into the ask: the next ask waits out the cycle, and brings whatever came meanwhile.
        assertEquals(FEED_MIN_CYCLE_MS - 2_000, nextAskDelayMs(2_000, gotItems = true, reset = false))
        // An agent writing a line every 5 s for an hour: about two asks a minute, not twelve.
        var t = 0L
        var asks = 0
        while (t < 3_600_000L) { asks++; val took = 5_000L - (t % 5_000L); t += took + nextAskDelayMs(took, gotItems = true, reset = false) }
        assertTrue(asks <= 3_600_000 / FEED_MIN_CYCLE_MS, "asks=$asks")
    }

    @Test fun aSlowDashboardHasMoreThanAMinuteToStartAnswering() {
        // Measured: a dashboard 30 s slow to answer made every held read time out (hold + 30 s) and retry.
        assertTrue(FEED_READ_TIMEOUT_MS - FEED_WAIT_MS >= 90_000L)
        assertTrue(FEED_READ_TIMEOUT_MS > 240_000) // past the longest hold the dashboard allows
    }

    @Test fun theSteadyStateIsAboutOneAskPerHold() {
        // Nothing to say for an hour: one ask per held read (about 17), never one per second.
        var t = 0L
        var asks = 0
        while (t < 3_600_000L) { asks++; t += FEED_WAIT_MS + nextAskDelayMs(FEED_WAIT_MS, gotItems = false, reset = false) }
        assertTrue(asks <= 18, "asks=$asks")
        // An answer that always comes back early and empty (a proxy cutting it after 1 s): at most 120 an hour.
        t = 0L; asks = 0
        while (t < 3_600_000L) { asks++; t += 1_000 + nextAskDelayMs(1_000, gotItems = false, reset = false) }
        assertTrue(asks <= 3_600_000 / FEED_MIN_CYCLE_MS, "asks=$asks")
    }

    @Test fun withNoUsableNetworkItWaitsForTheNetworkNotTheBackoff() {
        assertEquals(4_000L, retryDelayMs(4_000, networkUsable = true))
        assertEquals(FEED_OFFLINE_WAIT_MS, retryDelayMs(4_000, networkUsable = false))
        assertTrue(FEED_OFFLINE_WAIT_MS >= 300_000) // never shorter than the longest backoff
    }

    @Test fun backoffWithJitterNeverRetriesFasterThanHalfTheFirstStep() {
        val b = Backoff(random = { 0.0 })
        val waits = List(12) { b.next() }
        assertTrue(waits.all { it >= 1_000 })
        assertTrue(waits.zipWithNext().all { (a, z) -> z >= a }, "grows: $waits")
        assertEquals(240_000L, waits.last()) // the cap, less a fifth
    }

    // --- the bridge

    private class FakeNotifications : AppNotifications {
        var enabled = false
        var viewing: String? = "unset"
        var permit = true
        override fun status() = mapOf("enabled" to enabled, "permission" to "granted", "state" to if (enabled) "connected" else "off", "computer" to "demo-host", "batteryLimited" to false)
        override fun enable(reply: (BridgeReply) -> Unit) {
            if (!permit) { reply(BridgeReply.Err("denied", "no")); return }
            enabled = true; reply(BridgeReply.Ok(status()))
        }
        override fun disable(): Map<String, Any?> { enabled = false; return status() }
        override fun viewing(bot: String?, thread: String) { viewing = bot?.let { chatKey(it, thread) } }
        override fun battery() = true
    }

    private val noCalls = object : CallPlatform {
        override fun start(bot: String, ring: Boolean, done: (String?) -> Unit) = done("no")
        override fun stop(reason: String?) {}
    }

    private fun call(d: BridgeDispatcher, name: String, args: Map<String, Any?> = emptyMap()): BridgeReply {
        var r: BridgeReply? = null
        d.handle(name, args) { r = it }
        return r!!
    }

    @Test fun bridgeMessages() {
        val n = FakeNotifications()
        val d = BridgeDispatcher(CallController(noCalls), null, n)
        assertEquals(false, (call(d, "notify.status") as BridgeReply.Ok).result["enabled"])
        assertEquals("connected", (call(d, "notify.enable") as BridgeReply.Ok).result["state"])
        assertEquals(true, n.enabled)
        call(d, "notify.viewing", mapOf("bot" to "helperbot"))
        assertEquals("helperbot", n.viewing)
        call(d, "notify.viewing", mapOf("bot" to "helperbot", "thread" to "i-0a1b2c3d"))
        assertEquals("helperbot/i-0a1b2c3d", n.viewing)
        call(d, "notify.viewing", mapOf("bot" to null))
        assertNull(n.viewing)
        assertEquals("bad-args", (call(d, "notify.viewing", mapOf("bot" to 3)) as BridgeReply.Err).code)
        assertEquals(true, (call(d, "notify.battery") as BridgeReply.Ok).result["opened"])
        assertEquals(false, (call(d, "notify.disable") as BridgeReply.Ok).result["enabled"])
        n.permit = false
        assertEquals("denied", (call(d, "notify.enable") as BridgeReply.Err).code)
        assertEquals("unsupported", (call(d, "notify.other") as BridgeReply.Err).code)
        // A platform without notifications.
        assertEquals("unsupported", (call(BridgeDispatcher(CallController(noCalls)), "notify.status") as BridgeReply.Err).code)
        assertEquals(2, SHELL_CAPABILITIES["notify"])
    }
}
