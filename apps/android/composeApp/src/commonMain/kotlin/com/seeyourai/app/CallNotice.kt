package com.seeyourai.app

/**
 * The words of the call notification. Its buttons sit three to a row (Hang up and two more), a
 * third of a narrow phone each, so a label longer than about seven letters is cut ("Speaker off"
 * showed as "Speake…", the same as "Speaker"). So the buttons keep short, fixed words and the state
 * goes in the line under the bot's name, where there is room: "On speaker", "Muted",
 * "On speaker · muted".
 */
data class CallNotice(
    /** The line under the bot's name. */
    val text: String,
    /** The Mute button: what a tap does. */
    val muteLabel: String,
    /** The Speaker button: always "Speaker"; [speakerOn] says whether it is on (its icon shows it). */
    val speakerLabel: String,
    val speakerOn: Boolean,
    val muted: Boolean,
)

/** The longest a button's word may be and still fit a third of a 412dp-wide notification. */
const val CALL_ACTION_MAX_CHARS = 7

fun callNotice(bot: String, dialing: Boolean, audio: CallAudio): CallNotice {
    val text = if (dialing) "Calling $bot…" else {
        val where = when (audio.route) {
            AudioRoute.Speaker -> "On speaker"
            AudioRoute.Bluetooth -> "On Bluetooth"
            AudioRoute.Wired -> "On headset"
            // The earpiece is the ordinary place for a call's sound: nothing to say.
            AudioRoute.Earpiece, AudioRoute.Other, null -> null
        }
        when {
            where != null && audio.muted -> "$where · muted"
            where != null -> where
            audio.muted -> "Muted"
            else -> "In call"
        }
    }
    return CallNotice(
        text = text,
        muteLabel = if (audio.muted) "Unmute" else "Mute",
        speakerLabel = "Speaker",
        speakerOn = audio.speaker,
        muted = audio.muted,
    )
}
