package com.seeyourai.app

/** idle -> starting -> active -> ending -> idle. */
enum class CallState { Idle, Starting, Active, Ending }

/** Why a call ended, as the page hears it in `call.ended {reason}` and may say it in `call.end {reason}`. */
object EndReason {
    /** Hung up by the person: the page, the notification, a headset or car button, a watch. */
    const val HANGUP = "hangup"
    /** The bot hung up (the page saw `end_call` on its last line). */
    const val BOT = "bot"
    /** The bot did not pick up in time. */
    const val NO_ANSWER = "no-answer"
    /** Another call took over (a phone call came in and was answered). */
    const val OTHER_CALL = "another-call"
    /** Android gave up on the call before it was on. */
    const val ABORTED = "aborted"
    /** The call service went away. */
    const val STOPPED = "stopped"
    const val APP_CLOSED = "app-closed"
    const val PAGE_RELOADED = "page-reloaded"
    const val FAILED = "failed"
}

/** How the OS should file a call that ended for [reason] (Android: a DisconnectCause; the call log shows it). */
enum class EndCause { Local, Remote, Busy, Error }

fun endCauseFor(reason: String?): EndCause = when (reason) {
    null, EndReason.HANGUP, EndReason.APP_CLOSED, EndReason.PAGE_RELOADED, EndReason.STOPPED -> EndCause.Local
    EndReason.BOT, EndReason.OTHER_CALL -> EndCause.Remote
    EndReason.NO_ANSWER -> EndCause.Busy
    EndReason.FAILED, EndReason.ABORTED -> EndCause.Error
    else -> EndCause.Local
}

/**
 * The OS side of a call: what keeps talking going with the screen off.
 * Android: a self-managed Telecom call (TelecomCallPlatform), else a microphone foreground
 * service (AndroidCallPlatform). iOS (later): CallKit.
 */
interface CallPlatform {
    /** Can this platform make a call now? A platform may learn it cannot (and say false from then on). */
    fun available(): Boolean = true

    /**
     * Begin. Call [done] exactly once: null = it runs, else why not (shown to the person).
     * [ring]: the call shows as "Calling <bot>…" until [answered]; else it is on at once.
     */
    fun start(bot: String, ring: Boolean, done: (error: String?) -> Unit)

    /** The bot picked up (only after a start with ring). */
    fun answered() {}

    /** End, filed as [reason] (an [EndReason], or null = hung up here). Safe to call when nothing runs. */
    fun stop(reason: String?)

    /**
     * Move the call's sound to [route]. False = it cannot (no call, or this platform does not route
     * sound). The outcome, whatever it is, comes back as [CallController.routeChanged].
     */
    fun requestRoute(route: AudioRoute): Boolean = false

    /** The call's mute or route changed: show it (Android: the notification's buttons). */
    fun showAudio(audio: CallAudio) {}
}

/**
 * The call's state machine, shared by every platform. Everything runs on the main thread.
 * The page starts and ends a call over the bridge; the OS can end one too (Hang up in the
 * notification, a headset button, another call, the service killed), and then
 * [onEndedNatively] tells the page.
 */
class CallController(
    private val platform: CallPlatform,
    /** Run [run] once after [ms] (the main-thread clock; tests drive it by hand). Without one a reply waits for the route report only. */
    private val after: (ms: Long, run: () -> Unit) -> Unit = { _, _ -> },
) {
    var state: CallState = CallState.Idle
        private set
    var bot: String? = null
        private set

    /** Active, started with ring, and the bot has not picked up yet. */
    var ringing: Boolean = false
        private set

    /** The OS ended the call, not the page: the page should stop talking. */
    var onEndedNatively: ((reason: String) -> Unit)? = null

    /** Every state change (the web view keeps running with the screen off while not Idle). */
    var onStateChange: ((CallState) -> Unit)? = null

    /** An event for the page: `call.audio` (where the sound is) and `call.mute` (the notification's Mute). */
    var onPageEvent: ((event: String, data: Map<String, Any?>) -> Unit)? = null

    /** The call's mute and sound route; back to the default when no call is on. */
    var audio: CallAudio = CallAudio()
        private set

    /** The last route that was not the speaker: where "speaker off" goes back to. */
    private var beforeSpeaker: AudioRoute? = null

    /**
     * This call's first route report has been dealt with. The platform may open a call on the speaker
     * because the last call ended there; a call starts on the earpiece (or a headset), so that first
     * report is corrected once, not shown.
     */
    private var routeSettled = false

    /** Page asks for the speaker waiting for the platform's next route report ([speakerThen]). */
    private val routeWaiters = mutableListOf<Pair<Boolean, () -> Unit>>()

    /** Bumped by every start and every end: a late answer from an older start is ignored. */
    private var gen = 0
    private var startDone: ((String?) -> Unit)? = null

    /** [pageMutes]: the page answers `call.mute` (it said so in `call.start {controls: ["mute"]}`). */
    fun start(bot: String, ring: Boolean = false, pageMutes: Boolean = false, done: (error: String?) -> Unit) {
        when (state) {
            CallState.Active -> { done(if (bot == this.bot) null else "a call with ${this.bot} is on"); return }
            CallState.Starting -> { done("a call is already starting"); return }
            CallState.Ending -> { done("a call is ending"); return }
            CallState.Idle -> Unit
        }
        this.bot = bot
        audio = CallAudio(pageMutes = pageMutes)
        beforeSpeaker = null
        routeSettled = false
        val my = ++gen
        startDone = done
        set(CallState.Starting)
        platform.start(bot, ring) { err ->
            if (my != gen || state != CallState.Starting) return@start // ended meanwhile
            val d = startDone
            startDone = null
            if (err == null) {
                ringing = ring
                set(CallState.Active)
                // The notification gets its buttons, and the page hears where the sound is (if known yet).
                platform.showAudio(audio)
                if (audio.route != null) onPageEvent?.invoke(EVENT_AUDIO, audio.toPage())
            } else {
                audio = CallAudio()
                this.bot = null
                platform.stop(EndReason.FAILED)
                set(CallState.Idle)
            }
            d?.invoke(err)
        }
    }

    /** The bot picked up. False = there is no call. Saying it twice, or for a call that never rang, is fine. */
    fun answered(): Boolean {
        if (state != CallState.Active) return false
        if (ringing) {
            ringing = false
            platform.answered()
        }
        return true
    }

    /** The page hung up; [reason] is how to file it (null = the person hung up). False = there was no call. */
    fun end(reason: String? = null): Boolean {
        if (state == CallState.Idle || state == CallState.Ending) return false
        finish(reason, tellPage = false)
        return true
    }

    /** The OS hung up (notification, headset, another call, service gone, the page that owned the call went away). */
    fun endedNatively(reason: String) {
        if (state == CallState.Idle || state == CallState.Ending) return
        finish(reason, tellPage = true)
    }

    /**
     * The platform says where the sound is now (Telecom: at the start, and after every change, also
     * one made elsewhere: a headset plugged in, a car, the system's own switch). Kept while the call
     * is being placed and told once it is on.
     */
    fun routeChanged(info: RouteInfo) {
        if (state == CallState.Idle || state == CallState.Ending) return
        if (!routeSettled) {
            routeSettled = true
            // A call starts off the speaker: ask for the earpiece (or headset) and wait for that report.
            if (info.route == AudioRoute.Speaker) {
                val home = routeBack(null, info.available)
                if (home != null && platform.requestRoute(home)) {
                    update(audio.copy(available = info.available))
                    return
                }
            }
        }
        if (info.route != AudioRoute.Speaker) beforeSpeaker = info.route
        update(audio.copy(route = info.route, available = info.available))
        // Whoever waited for the sound to be where they asked is answered now; a report of the old
        // route (Android refused) leaves them to the timeout.
        val ready = routeWaiters.filter { it.first == audio.speaker }
        routeWaiters.removeAll(ready)
        ready.forEach { it.second() }
    }

    /** The page's microphone was muted or unmuted (`call.muted`). False = there is no call. */
    fun pageMuted(muted: Boolean): Boolean {
        if (state != CallState.Active) return false
        update(audio.copy(muted = muted))
        return true
    }

    /**
     * Mute in the notification: ask the page (it owns the microphone) for the opposite of what it
     * last said; its `call.muted` answer is what the notification then shows. False = no call, or a
     * page that does not answer `call.mute`.
     */
    fun muteTapped(): Boolean {
        if (state != CallState.Active || !audio.pageMutes) return false
        onPageEvent?.invoke(EVENT_MUTE, mapOf("muted" to !audio.muted))
        return true
    }

    /**
     * The speaker on or off: on goes to the speaker, off goes back to the route it came from (a
     * Bluetooth headset, say) if that is still there, else the earpiece or a wired headset. False =
     * nothing to switch or the platform refused; true = asked (already so counts), and the result
     * arrives as [routeChanged].
     */
    fun speaker(on: Boolean): Boolean {
        if (state != CallState.Active || !audio.speakerAvailable) return false
        if (on == audio.speaker) return true
        val target = if (on) AudioRoute.Speaker else routeBack(beforeSpeaker, audio.available) ?: return false
        return platform.requestRoute(target)
    }

    /**
     * [speaker], but [done] is told only once the platform has reported the route that followed (or
     * [timeoutMs] passed), so the page is answered with where the sound IS, not where it was.
     * [done] false = nothing to switch / refused / the call ended; true = read [audio] now. Once.
     */
    fun speakerThen(on: Boolean, timeoutMs: Long = ROUTE_WAIT_MS, done: (Boolean) -> Unit) {
        if (state != CallState.Active || !audio.speakerAvailable) { done(false); return }
        if (on == audio.speaker) { done(true); return }
        if (!speaker(on)) { done(false); return }
        var told = false
        val tell = { if (!told) { told = true; done(state == CallState.Active) } }
        routeWaiters += on to tell
        after(timeoutMs) { routeWaiters.removeAll { it.second === tell }; tell() }
    }

    /** Speaker in the notification. */
    fun speakerTapped(): Boolean = speaker(!audio.speaker)

    private fun update(next: CallAudio) {
        val before = audio
        if (next == before) return
        audio = next
        if (state != CallState.Active) return // (shown and told when it is on)
        platform.showAudio(next)
        if (next.toPage() != before.toPage() && next.route != null) onPageEvent?.invoke(EVENT_AUDIO, next.toPage())
    }

    private fun finish(reason: String?, tellPage: Boolean) {
        gen++
        val pending = startDone
        startDone = null
        ringing = false
        audio = CallAudio()
        beforeSpeaker = null
        val waiting = routeWaiters.toList()
        routeWaiters.clear()
        set(CallState.Ending)
        platform.stop(reason)
        bot = null
        set(CallState.Idle)
        waiting.forEach { it.second() }
        pending?.invoke("the call was ended")
        if (tellPage && reason != null) onEndedNatively?.invoke(reason)
    }

    companion object {
        /** How long call.speaker waits for Android to report the new route. */
        const val ROUTE_WAIT_MS = 1500L
        const val EVENT_AUDIO = "call.audio"
        const val EVENT_MUTE = "call.mute"
    }

    private fun set(s: CallState) {
        if (s == state) return
        state = s
        onStateChange?.invoke(s)
    }
}

/**
 * [primary] when it can (Android: a Telecom call), else [fallback] (a plain foreground
 * service). A primary that fails AND has learned it cannot make calls (it says
 * available() = false afterwards: no Telecom, an account it may not use) is retried as the
 * fallback; a primary that refused while still available (another call is on) is not:
 * that refusal is the answer.
 */
class FallbackCallPlatform(private val primary: CallPlatform, private val fallback: CallPlatform) : CallPlatform {
    private var current: CallPlatform? = null
    private var gen = 0

    override fun available(): Boolean = primary.available() || fallback.available()

    override fun start(bot: String, ring: Boolean, done: (error: String?) -> Unit) {
        val my = ++gen
        if (!primary.available()) {
            current = fallback
            fallback.start(bot, ring, done)
            return
        }
        current = primary
        primary.start(bot, ring) { err ->
            if (my != gen) return@start // stopped meanwhile
            if (err != null && !primary.available()) {
                primary.stop(EndReason.FAILED)
                current = fallback
                fallback.start(bot, ring, done)
            } else {
                done(err)
            }
        }
    }

    override fun answered() { current?.answered() }

    override fun requestRoute(route: AudioRoute): Boolean = current?.requestRoute(route) ?: false

    override fun showAudio(audio: CallAudio) { current?.showAudio(audio) }

    override fun stop(reason: String?) {
        gen++
        val c = current
        current = null
        c?.stop(reason)
    }
}
