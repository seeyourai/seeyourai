package com.seeyourai.app

/** Where a call's sound goes. Bluetooth, wired and the earpiece are the "not speaker" routes. */
enum class AudioRoute(val wire: String) {
    Earpiece("earpiece"), Speaker("speaker"), Bluetooth("bluetooth"), Wired("wired"), Other("other"),
}

/** What the platform reports: the route the call's sound is on, and every route it could be on now. */
data class RouteInfo(val route: AudioRoute, val available: Set<AudioRoute>)

/**
 * The call's sound as the notification and the page see it.
 *
 * [muted] is the page's microphone (the page owns it and says so with `call.muted`); [pageMutes]
 * says the page answers `call.mute`, so the notification may offer Mute. [route] is null until the
 * platform has said where the sound is (and for a call without Telecom, which cannot route).
 */
data class CallAudio(
    val muted: Boolean = false,
    val pageMutes: Boolean = false,
    val route: AudioRoute? = null,
    val available: Set<AudioRoute> = emptySet(),
) {
    val speaker: Boolean get() = route == AudioRoute.Speaker

    /** The speaker can be switched: it is there, and so is somewhere else to go back to. */
    val speakerAvailable: Boolean
        get() = route != null && AudioRoute.Speaker in available && available.any { it != AudioRoute.Speaker }

    /** `call.audio` {speaker, speakerAvailable, route} for the page. */
    fun toPage(): Map<String, Any?> = mapOf("speaker" to speaker, "speakerAvailable" to speakerAvailable, "route" to route?.wire)
}

/**
 * Where "speaker off" goes: back to [previous] (the route before the speaker went on) when it is
 * still there, else a wired headset, the earpiece, Bluetooth, anything that is not the speaker.
 */
fun routeBack(previous: AudioRoute?, available: Set<AudioRoute>): AudioRoute? {
    if (previous != null && previous != AudioRoute.Speaker && previous in available) return previous
    return listOf(AudioRoute.Wired, AudioRoute.Earpiece, AudioRoute.Bluetooth, AudioRoute.Other).firstOrNull { it in available }
}
