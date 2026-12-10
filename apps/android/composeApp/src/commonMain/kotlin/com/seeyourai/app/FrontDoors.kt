package com.seeyourai.app

/**
 * The front doors the app knows: addresses of a dashboard (your own computer, another install, a
 * website), like the workspaces of a chat app. One is current; the web view shows it. Plain data and
 * pure rules, so every platform keeps the same list the same way and it can be tested on the host.
 * Nothing secret lives here: a name, an address, a note. Sessions stay in the web view's cookies,
 * which are kept per host, so two doors on different hosts never share a sign-in.
 */
data class FrontDoor(val id: String, val name: String, val url: String, val note: String = "")

/** How an address checks out. */
sealed interface DoorUrl {
    /** [url] is the cleaned address; [plainHttp] means the traffic is not encrypted (private addresses only). */
    data class Ok(val url: String, val plainHttp: Boolean) : DoorUrl
    data class Bad(val why: String) : DoorUrl
}

const val MAX_DOORS = 20
const val NOT_ENCRYPTED_WARNING = "Not encrypted: anyone on this network can read what you send. Only use it at home or on your own tailnet."

/**
 * Cleans and checks an address a person typed. https by default ("host:4301" becomes https://host:4301);
 * http only for addresses that never leave a private network (home LAN, tailnet, localhost, .local);
 * never javascript:, file:, intent:, data: or any other scheme; no login in the address.
 */
fun checkDoorUrl(input: String): DoorUrl {
    val t = input.trim()
    if (t.isEmpty()) return DoorUrl.Bad("Enter an address like https://demo-host:4301")
    if (t.length > 2048 || t.any { it <= ' ' || it == '\u007f' || it == '\\' }) return DoorUrl.Bad("That address has characters it cannot have")
    val scheme: String
    val rest: String
    if (t.contains("://")) {
        scheme = t.substringBefore("://").lowercase()
        rest = t.substringAfter("://")
        if (scheme != "http" && scheme != "https") return DoorUrl.Bad("Only http and https addresses work")
    } else {
        // "host:4301" is an address; "javascript:alert(1)" or "intent:#Intent" is a scheme.
        val head = t.substringBefore('/')
        if (head.contains(':') && !head.startsWith("[")) {
            val after = head.substringAfter(':')
            if (after.isEmpty() || !after.all { it.isDigit() }) return DoorUrl.Bad("Only http and https addresses work")
        }
        scheme = "https"
        rest = t
    }
    val authority = rest.substringBefore('/').substringBefore('?').substringBefore('#')
    val tail = rest.substring(authority.length).substringBefore('#')
    if (authority.isEmpty() || authority.contains('@')) return DoorUrl.Bad("Leave out any login; sign in on the page")
    val host: String
    val portText: String
    if (authority.startsWith("[")) {
        val close = authority.indexOf(']')
        if (close < 0) return DoorUrl.Bad("That address is not valid")
        host = authority.substring(0, close + 1)
        portText = authority.substring(close + 1).removePrefix(":")
    } else {
        host = authority.substringBefore(':')
        portText = if (authority.contains(':')) authority.substringAfter(':') else ""
    }
    if (host.isEmpty() || host == "." || host.startsWith(".")) return DoorUrl.Bad("That address has no computer name")
    if (portText.isNotEmpty()) {
        val p = portText.toIntOrNull()
        if (p == null || p !in 1..65535) return DoorUrl.Bad("That port is not valid")
    }
    val lowHost = host.lowercase().trimEnd('.')
    val plain = scheme == "http"
    if (plain && !isPrivateHost(lowHost)) return DoorUrl.Bad("Use https for addresses on the internet; http is only for your own network")
    val path = if (tail == "/" ) "" else tail
    val port = if (portText.isEmpty()) "" else ":$portText"
    return DoorUrl.Ok("$scheme://$lowHost$port$path", plain)
}

/** An address that stays on a private network: LAN, tailnet, loopback, link-local, .local and friends. */
fun isPrivateHost(host: String): Boolean {
    val h = host.lowercase().removePrefix("[").removeSuffix("]")
    if (h == "localhost" || h.endsWith(".localhost")) return true
    if (h.contains(':')) { // IPv6
        return h == "::1" || h.startsWith("fc") || h.startsWith("fd") || h.startsWith("fe80")
    }
    val parts = h.split('.')
    if (parts.size == 4 && parts.all { p -> p.isNotEmpty() && p.length <= 3 && p.all { it.isDigit() } && p.toInt() <= 255 }) {
        val a = parts[0].toInt(); val b = parts[1].toInt()
        return a == 10 || a == 127 || (a == 172 && b in 16..31) || (a == 192 && b == 168) ||
            (a == 169 && b == 254) || (a == 100 && b in 64..127)
    }
    if (!h.contains('.')) return true // a bare name such as "demo-host" only resolves on a private network
    return PRIVATE_SUFFIXES.any { h.endsWith(it) }
}

private val PRIVATE_SUFFIXES = listOf(".local", ".lan", ".home.arpa", ".internal", ".ts.net")

/** The list, the current door, and every change to it as a new list. Out-of-range or unknown ids change nothing. */
data class FrontDoorList(val doors: List<FrontDoor> = emptyList(), val currentId: String? = null) {
    val current: FrontDoor? get() = doors.firstOrNull { it.id == currentId }

    /** Adds a door (its address already checked). Returns the same list when the address is already there. */
    fun add(name: String, url: String, note: String = "", makeCurrent: Boolean = false, newId: String = freshId()): FrontDoorList {
        if (doors.size >= MAX_DOORS || doors.any { sameDoor(it.url, url) }) return this
        val door = FrontDoor(newId, cleanName(name, url), url, cleanNote(note))
        return copy(doors = doors + door, currentId = if (makeCurrent || currentId == null) door.id else currentId)
    }

    fun edit(id: String, name: String, url: String, note: String): FrontDoorList {
        if (doors.none { it.id == id }) return this
        if (doors.any { it.id != id && sameDoor(it.url, url) }) return this
        val new = FrontDoor(id, cleanName(name, url), url, cleanNote(note))
        return copy(doors = doors.map { if (it.id == id) new else it })
    }

    /** Removes a door; when it was current, the first one left becomes current (null when none). */
    fun remove(id: String): FrontDoorList {
        if (doors.none { it.id == id }) return this
        val left = doors.filterNot { it.id == id }
        return FrontDoorList(left, if (currentId == id) left.firstOrNull()?.id else currentId)
    }

    /** Moves a door by [by] places (negative = up), stopping at the ends. */
    fun move(id: String, by: Int): FrontDoorList {
        val from = doors.indexOfFirst { it.id == id }
        if (from < 0) return this
        val to = (from + by).coerceIn(0, doors.lastIndex)
        if (to == from) return this
        val m = doors.toMutableList()
        m.add(to, m.removeAt(from))
        return copy(doors = m)
    }

    fun switchTo(id: String): FrontDoorList = if (doors.any { it.id == id }) copy(currentId = id) else this

    /** The saved door whose address is on the same origin as [url], if any. */
    fun doorFor(url: String): FrontDoor? {
        val o = originOf(url) ?: return null
        return doors.firstOrNull { originOf(it.url) == o }
    }

    companion object {
        /** The old single saved server becomes a list of one; no server is an empty list. */
        fun fromLegacy(url: String?, newId: String = freshId()): FrontDoorList {
            val u = url?.trim().orEmpty()
            if (u.isEmpty()) return FrontDoorList()
            val d = FrontDoor(newId, nameFromUrl(u), u)
            return FrontDoorList(listOf(d), d.id)
        }

        private var counter = 0
        fun freshId(): String = "d${++counter}${(0..5).map { "abcdefghijklmnopqrstuvwxyz0123456789".random() }.joinToString("")}"
    }
}

/** The same computer: the same origin (default ports dropped) and path, however it was typed. */
private fun sameDoor(a: String, b: String): Boolean {
    fun canon(u: String): String {
        val o = originOf(u) ?: return u.trimEnd('/').lowercase()
        val rest = u.substringAfter("://").substringAfter('/', "").trimEnd('/')
        return "$o/$rest"
    }
    return canon(a).equals(canon(b), ignoreCase = true)
}

/** A label or note as the app keeps it: no control, format (including bidi) or line/paragraph separator characters, so it cannot disguise itself in a dialog or a list. */
fun cleanLabel(s: String): String =
    s.filter { c ->
        val cat = c.category
        cat != CharCategory.CONTROL && cat != CharCategory.FORMAT && cat != CharCategory.LINE_SEPARATOR &&
            cat != CharCategory.PARAGRAPH_SEPARATOR
    }.trim()
private fun cleanName(name: String, url: String) = cleanLabel(name).take(60).trim().ifEmpty { nameFromUrl(url) }
private fun cleanNote(note: String) = cleanLabel(note).take(200).trim()

/** "https://demo-host:4301/x" -> "demo-host:4301". */
fun nameFromUrl(url: String): String = url.substringAfter("://").substringBefore('/').substringBefore('?').ifEmpty { url }

/**
 * The list as text for preferences: first line `current=<id>`, then one line per door,
 * `id TAB name TAB url TAB note`, with backslash, tab and newline escaped. No secrets in it.
 */
fun encodeDoors(list: FrontDoorList): String =
    buildString {
        append("current=").append(esc(list.currentId.orEmpty()))
        for (d in list.doors) append('\n').append(listOf(d.id, d.name, d.url, d.note).joinToString("\t") { esc(it) })
    }

/** Reads [encodeDoors]; anything unreadable is skipped, a bad current falls back to the first door. */
fun decodeDoors(text: String?): FrontDoorList {
    if (text.isNullOrBlank()) return FrontDoorList()
    val lines = text.split('\n')
    val cur = lines.first().takeIf { it.startsWith("current=") }?.let { unesc(it.removePrefix("current=")) }
    val doors = lines.drop(1).mapNotNull { line ->
        val f = line.split('\t').map { unesc(it) }
        if (f.size < 4 || f[0].isEmpty() || checkDoorUrl(f[2]) !is DoorUrl.Ok) null else FrontDoor(f[0], f[1], f[2], f[3])
    }.distinctBy { it.id }
    return FrontDoorList(doors, if (doors.any { it.id == cur }) cur else doors.firstOrNull()?.id)
}

private fun esc(s: String) = s.replace("\\", "\\\\").replace("\t", "\\t").replace("\n", "\\n")
private fun unesc(s: String): String {
    val o = StringBuilder()
    var i = 0
    while (i < s.length) {
        val c = s[i]
        if (c == '\\' && i + 1 < s.length) {
            when (s[i + 1]) { 't' -> o.append('\t'); 'n' -> o.append('\n'); else -> o.append(s[i + 1]) }
            i += 2
        } else { o.append(c); i++ }
    }
    return o.toString()
}

/** Loads the list; with none saved, the old single server (if any) becomes a list of one. */
fun loadDoors(saved: String?, legacyUrl: String?): FrontDoorList {
    val l = decodeDoors(saved)
    return if (l.doors.isNotEmpty() || saved != null) l else FrontDoorList.fromLegacy(legacyUrl)
}
