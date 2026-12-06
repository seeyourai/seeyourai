package com.seeyourai.app

/** The longest link this app reads at all, and the longest address it will load from one (characters). */
private const val MAX_LINK = 4096
private const val MAX_ADDRESS = 2048

/**
 * The page a `seeyourai://open?url=<url-encoded dashboard address>` link asks for, or null.
 *
 * Another app (a chat app, say) hands the app this link, so it is untrusted input. It opens a page
 * only if it is the dashboard this app is connected to: the address inside must pass the same
 * [linkTarget] rule as a tap in the page and come out [LinkTarget.InApp] (same scheme, host and port
 * as one of [known]). Every other case is null, and the app then just opens as it usually does: a
 * different site, a look-alike host, an address with a login in it, a scheme that is not http(s)
 * (javascript:, intent:, file:), a missing or garbled `url`, an address encoded twice, one too long,
 * or no dashboard connected yet ([known] empty). The returned address keeps its path, query and fragment.
 */
fun openLinkTarget(uri: String, known: List<String>): String? {
    if (known.isEmpty() || uri.length > MAX_LINK) return null
    val head = "seeyourai://open"
    if (!uri.startsWith(head, ignoreCase = true)) return null
    val rest = uri.substring(head.length).substringBefore('#')
    if (!rest.startsWith("?")) return null
    var raw: String? = null
    for (pair in rest.substring(1).split('&')) {
        if (pair.substringBefore('=') == "url" && pair.contains('=')) { raw = pair.substringAfter('='); break }
    }
    val address = percentDecode(raw ?: return null) ?: return null
    if (address.isEmpty() || address.length > MAX_ADDRESS) return null
    if (address.any { it <= ' ' || it == '\u007f' || it == '\\' }) return null
    val scheme = address.substringBefore("://", "").lowercase()
    if (scheme != "http" && scheme != "https") return null
    return if (linkTarget(address, known) == LinkTarget.InApp) address else null
}

/** One round of %XX decoding as UTF-8 ('+' stays a plus, as encodeURIComponent writes it); null on a bad escape. */
private fun percentDecode(s: String): String? {
    if (!s.contains('%')) return s
    val out = ArrayList<Byte>(s.length)
    var i = 0
    while (i < s.length) {
        val c = s[i]
        if (c == '%') {
            if (i + 3 > s.length) return null
            val hi = hexValue(s[i + 1]); val lo = hexValue(s[i + 2])
            if (hi < 0 || lo < 0) return null
            out.add((hi * 16 + lo).toByte())
            i += 3
        } else {
            out.addAll(c.toString().encodeToByteArray().toList())
            i++
        }
    }
    val bytes = out.toByteArray()
    val text = bytes.decodeToString()
    // Bytes that were not valid UTF-8 come back as U+FFFD: not an address anyone meant.
    return if (text.contains('�')) null else text
}

private fun hexValue(c: Char): Int = when (c) {
    in '0'..'9' -> c - '0'
    in 'a'..'f' -> c - 'a' + 10
    in 'A'..'F' -> c - 'A' + 10
    else -> -1
}
