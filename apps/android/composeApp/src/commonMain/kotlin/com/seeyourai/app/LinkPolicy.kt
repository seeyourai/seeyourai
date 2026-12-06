package com.seeyourai.app

/** Where a link the page asks to open goes. */
enum class LinkTarget {
    /** The dashboard itself: stays in the app's web view. */
    InApp,
    /** Another site, or a mail, phone, map or text link: the system's apps and browser. */
    External,
    /** Never handed to anything (intent:, file:, content:, javascript:, data:, unknown schemes). */
    Block,
}

/**
 * Decides where [url] opens, given the addresses the connected dashboard is known by [known]
 * (each a full URL or an origin). Same scheme + host + port as one of them is [LinkTarget.InApp];
 * the host is compared case-insensitively and a default port equals the explicit one. Other
 * http/https is [LinkTarget.External], as are mailto:, tel:, geo: and sms:. Anything else a page
 * can name is [LinkTarget.Block]: a page must never hand the system an intent: URL of its choosing.
 */
fun linkTarget(url: String, known: List<String>): LinkTarget {
    val u = url.trim()
    val scheme = u.substringBefore(':', "").lowercase()
    if (scheme.isEmpty() || !scheme.all { it.isLetterOrDigit() || it == '+' || it == '-' || it == '.' }) return LinkTarget.Block
    if (scheme in EXTERNAL_SCHEMES) return LinkTarget.External
    if (scheme != "http" && scheme != "https") return LinkTarget.Block
    val here = originParts(u) ?: return if (u.startsWith("$scheme://", ignoreCase = true)) LinkTarget.External else LinkTarget.Block
    return if (known.any { originParts(it) == here }) LinkTarget.InApp else LinkTarget.External
}

private val EXTERNAL_SCHEMES = setOf("mailto", "tel", "geo", "sms")

/** (scheme, host, port) with defaults filled in; null if there is no usable host or the authority carries a login. */
private fun originParts(url: String): Triple<String, String, Int>? {
    val u = url.trim()
    val scheme = u.substringBefore("://", "").lowercase()
    if (scheme != "http" && scheme != "https") return null
    val authority = u.substringAfter("://").substringBefore('/').substringBefore('?').substringBefore('#')
    if (authority.isEmpty() || authority.contains('@') || authority.contains('\\')) return null
    val host: String
    val portText: String
    if (authority.startsWith("[")) {
        val close = authority.indexOf(']')
        if (close < 0) return null
        host = authority.substring(0, close + 1)
        portText = authority.substring(close + 1).removePrefix(":")
    } else {
        host = authority.substringBefore(':')
        portText = if (authority.contains(':')) authority.substringAfter(':') else ""
    }
    if (host.isEmpty()) return null
    val port = if (portText.isEmpty()) (if (scheme == "https") 443 else 80) else portText.toIntOrNull() ?: return null
    return Triple(scheme, host.lowercase().trimEnd('.'), port)
}
