package com.seeyourai.app

/**
 * One runtime permission (Android: RECORD_AUDIO) that more than one part of the app may need at
 * the same moment, asked for ONCE, with everyone who needs it waiting for the person's answer.
 *
 * On a fresh install a call needs the microphone twice over: the page's getUserMedia (the web
 * view's permission request) and the call itself (`call.start`, whose foreground service Android
 * refuses without it). Both arrive within milliseconds while the system dialog is up. Each used
 * to look at the permission on its own: the call saw "not granted", failed at once, and the page
 * stopped Live, so the grant that followed went to nobody and the person had to tap Call again.
 * Here they both wait, and both get the answer.
 *
 * Main thread only. [held] says whether the permission is granted now; [ask] shows the system's
 * question (its answer comes back as [answered]). No [ask], or one that throws, is a "no".
 */
class PermissionGate(private val held: () -> Boolean) {
    /** Shows the system's question. Set by the screen that can (it owns the launcher). */
    var ask: (() -> Unit)? = null

    private var waiting = mutableListOf<(granted: Boolean) -> Unit>()

    /** The question is on screen (asked, not answered yet). */
    var asking: Boolean = false
        private set

    /** [then] with true once the permission is granted, false once refused. At once when it is held already. */
    fun request(then: (granted: Boolean) -> Unit) {
        if (held()) { then(true); return }
        waiting += then
        if (asking) return // the question is already up: wait for its answer with the others
        asking = true
        val a = ask
        val shown = a != null && runCatching { a() }.isSuccess
        if (!shown) answered(false)
    }

    /** The person's answer. Everyone waiting hears it (granted counts if it is held now, whatever the dialog said). */
    fun answered(granted: Boolean) {
        asking = false
        val now = waiting
        waiting = mutableListOf()
        val ok = granted || held()
        for (w in now) w(ok)
    }
}

/**
 * What a call needs before it is placed: the microphone (required: no call without it), then
 * notifications (asked, but the call starts either way). A start that was cancelled while a
 * question was on screen does nothing when the answer comes, so a call ended (or replaced)
 * meanwhile is never placed behind the person's back.
 */
class CallPreflight(
    private val mic: (then: (granted: Boolean) -> Unit) -> Unit,
    private val notifications: (then: () -> Unit) -> Unit,
) {
    private var gen = 0

    /** [go] once the microphone is granted (and notifications decided); [denied] if it is refused. */
    fun run(denied: () -> Unit, go: () -> Unit) {
        val my = ++gen
        mic { granted ->
            if (my != gen) return@mic
            if (!granted) { denied(); return@mic }
            notifications { if (my == gen) go() }
        }
    }

    /** Whatever start is waiting on a question is dropped. */
    fun cancel() { gen++ }
}

/** Shown when the microphone is refused, for a call. */
const val MIC_REFUSED = "the app may not use the microphone"
