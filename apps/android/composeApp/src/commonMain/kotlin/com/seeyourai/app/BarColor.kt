package com.seeyourai.app

/**
 * The colour of the page's top and bottom edge, which the app paints behind the system bars (status
 * and navigation) so they look like part of the page. The page already says it: its
 * `<meta name="theme-color">` follows Light / Dark / System live (src/ui/theme.ts), and the bridge
 * script reports every value of it as `{bars: "<css colour>"}` (Bridge.kt).
 */

/** "#rgb" or "#rrggbb" as opaque ARGB; anything else (including an alpha, a name, rgb()) is null. */
fun parseBarColor(css: String?): Int? {
    val s = css?.trim() ?: return null
    if (!s.startsWith("#")) return null
    val hex = s.substring(1)
    if (hex.any { it !in '0'..'9' && it !in 'a'..'f' && it !in 'A'..'F' }) return null
    val rrggbb = when (hex.length) {
        3 -> hex.map { "$it$it" }.joinToString("")
        6 -> hex
        else -> return null
    }
    return (0xFF000000L or rrggbb.toLong(16)).toInt()
}

/** A light page needs dark icons in the bars; a dark one, light icons. */
fun barIsLight(argb: Int): Boolean {
    val r = (argb shr 16) and 0xFF
    val g = (argb shr 8) and 0xFF
    val b = argb and 0xFF
    // Perceived brightness (ITU-R BT.601), 0..255; the midpoint splits light from dark.
    return (299 * r + 587 * g + 114 * b) / 1000 >= 140
}
