package com.seeyourai.app

import kotlin.test.Test
import kotlin.test.assertEquals
import kotlin.test.assertIs
import kotlin.test.assertNull
import kotlin.test.assertTrue

class FrontDoorsTest {
    private fun ok(input: String) = assertIs<DoorUrl.Ok>(checkDoorUrl(input))
    private fun bad(input: String) = assertIs<DoorUrl.Bad>(checkDoorUrl(input))

    private fun list(vararg urls: String): FrontDoorList =
        urls.foldIndexed(FrontDoorList()) { i, l, u -> l.add("n$i", u, newId = "id$i") }

    @Test fun `https is the default and the address is cleaned`() {
        assertEquals("https://demo-host:4301", ok("  demo-host:4301 ").url)
        assertEquals("https://example.com", ok("https://Example.COM/").url)
        assertEquals("https://example.com/app?x=1", ok("example.com/app?x=1#top").url)
        assertEquals(false, ok("example.com").plainHttp)
    }

    @Test fun `http only for private addresses and it is flagged`() {
        for (u in listOf("http://192.168.1.20:4301", "http://10.0.0.5", "http://172.16.3.4", "http://100.101.102.103:4300",
            "http://demo-host:4301", "http://demo-host.local", "http://demo.tail1234.ts.net:4300", "http://localhost:4300", "http://[::1]:4300", "http://127.0.0.1")) {
            assertEquals(true, ok(u).plainHttp, u)
        }
        for (u in listOf("http://example.com", "http://8.8.8.8", "http://172.32.0.1", "http://192.169.1.1", "http://100.128.0.1")) bad(u)
    }

    @Test fun `no other schemes, no logins, no junk`() {
        for (u in listOf("javascript:alert(1)", "file:///etc/passwd", "intent:#Intent;end", "data:text/html,x", "content://x/y",
            "ftp://example.com", "https://user:pw@example.com", "https://example.com\\evil", "", "   ", "https://", "http://", "host:abc",
            "https://example.com:99999", "https://example.com:0", "exa mple.com", "javascript://example.com/%0aalert(1)")) {
            bad(u)
        }
    }

    @Test fun `add keeps order, first becomes current, duplicates are ignored`() {
        val l = list("https://a.example.com", "https://b.example.com")
        assertEquals(listOf("id0", "id1"), l.doors.map { it.id })
        assertEquals("id0", l.currentId)
        assertEquals(l, l.add("again", "https://A.example.com/", newId = "x"))
        assertEquals("id1", l.add("c", "https://c.example.com", makeCurrent = true, newId = "id2").switchTo("id1").currentId)
        assertEquals("id2", l.add("c", "https://c.example.com", makeCurrent = true, newId = "id2").currentId)
    }

    @Test fun `a blank name falls back to the host`() {
        assertEquals("demo-host:4301", FrontDoorList().add("  ", "https://demo-host:4301", newId = "a").doors.single().name)
    }

    @Test fun `rename and edit, but never into another door's address`() {
        val l = list("https://a.example.com", "https://b.example.com")
        val e = l.edit("id1", "Site", "https://b2.example.com", "the website")
        assertEquals(FrontDoor("id1", "Site", "https://b2.example.com", "the website"), e.doors[1])
        assertEquals(l, l.edit("id1", "x", "https://a.example.com", ""))
        assertEquals(l, l.edit("nope", "x", "https://z.example.com", ""))
    }

    @Test fun `remove moves current to the first one left, and the last removal empties the list`() {
        val l = list("https://a.example.com", "https://b.example.com", "https://c.example.com").switchTo("id1")
        assertEquals("id1", l.remove("id2").currentId)
        val r = l.remove("id1")
        assertEquals("id0", r.currentId)
        assertEquals(listOf("id0", "id2"), r.doors.map { it.id })
        val none = r.remove("id0").remove("id2")
        assertNull(none.currentId)
        assertNull(none.current)
        assertEquals(l, l.remove("nope"))
    }

    @Test fun `reorder stops at the ends`() {
        val l = list("https://a.example.com", "https://b.example.com", "https://c.example.com")
        assertEquals(listOf("id1", "id0", "id2"), l.move("id1", -1).doors.map { it.id })
        assertEquals(l, l.move("id0", -1))
        assertEquals(listOf("id0", "id2", "id1"), l.move("id1", 1).doors.map { it.id })
        assertEquals(l, l.move("id2", 1))
        assertEquals("id0", l.move("id2", -2).currentId) // the current door does not change by moving
    }

    @Test fun `switching only to a saved door and doorFor matches by origin`() {
        val l = list("https://a.example.com", "https://b.example.com:8443")
        assertEquals("id1", l.switchTo("id1").currentId)
        assertEquals(l, l.switchTo("nope"))
        assertEquals("id1", l.doorFor("https://B.example.com:8443/chat/x")?.id)
        assertNull(l.doorFor("https://b.example.com/chat"))
        assertNull(l.doorFor("javascript:1"))
    }

    @Test fun `the list stops at the cap`() {
        var l = FrontDoorList()
        for (i in 0 until MAX_DOORS + 3) l = l.add("n$i", "https://h$i.example.com")
        assertEquals(MAX_DOORS, l.doors.size)
    }

    @Test fun `saved text round trips, including odd characters`() {
        val l = FrontDoorList(
            listOf(FrontDoor("a", "Home\tbox", "https://demo-host:4301", "line1\nline2 \\ end"), FrontDoor("b", "Site", "https://example.com", "")),
            "b",
        )
        assertEquals(l, decodeDoors(encodeDoors(l)))
        assertEquals(FrontDoorList(), decodeDoors(encodeDoors(FrontDoorList())))
    }

    @Test fun `unreadable or unsafe saved entries are dropped`() {
        val text = "current=zzz\nok\tOk\thttps://example.com\t\nbad\tBad\tjavascript:alert(1)\t\nshort\tx\nok\tDup\thttps://dup.example.com\t"
        val l = decodeDoors(text)
        assertEquals(listOf("ok"), l.doors.map { it.id })
        assertEquals("ok", l.currentId) // an unknown current falls back to the first door
        assertEquals(FrontDoorList(), decodeDoors(null))
        assertEquals(FrontDoorList(), decodeDoors("  "))
    }

    @Test fun `an older install's single server becomes a list of one`() {
        val l = loadDoors(saved = null, legacyUrl = "https://demo-host:4301")
        assertEquals(1, l.doors.size)
        assertEquals("https://demo-host:4301", l.current?.url)
        assertEquals("demo-host:4301", l.current?.name)
        assertEquals(FrontDoorList(), loadDoors(null, null))
        assertEquals(FrontDoorList(), loadDoors(null, "  "))
    }

    @Test fun `a saved list wins over the old single server, and an emptied list stays empty`() {
        val saved = encodeDoors(list("https://a.example.com"))
        assertEquals("https://a.example.com", loadDoors(saved, "https://old.example.com").current?.url)
        assertTrue(loadDoors(encodeDoors(FrontDoorList()), "https://old.example.com").doors.isEmpty())
    }

    @Test fun `normalizeUrl keeps working for the first connect`() {
        assertEquals("https://demo-host:4301", normalizeUrl("demo-host:4301"))
        assertNull(normalizeUrl("javascript:alert(1)"))
    }
}
