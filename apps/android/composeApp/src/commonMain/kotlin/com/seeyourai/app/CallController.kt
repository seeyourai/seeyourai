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
}

/**
 * The call's state machine, shared by every platform. Everything runs on the main thread.
 * The page starts and ends a call over the bridge; the OS can end one too (Hang up in the
 * notification, a headset button, another call, the service killed), and then
 * [onEndedNatively] tells the page.
 */
class CallController(private val platform: CallPlatform) {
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

    /** Bumped by every start and every end: a late answer from an older start is ignored. */
    private var gen = 0
    private var startDone: ((String?) -> Unit)? = null

    fun start(bot: String, ring: Boolean = false, done: (error: String?) -> Unit) {
        when (state) {
            CallState.Active -> { done(if (bot == this.bot) null else "a call with ${this.bot} is on"); return }
            CallState.Starting -> { done("a call is already starting"); return }
            CallState.Ending -> { done("a call is ending"); return }
            CallState.Idle -> Unit
        }
        this.bot = bot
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
            } else {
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

    private fun finish(reason: String?, tellPage: Boolean) {
        gen++
        val pending = startDone
        startDone = null
        ringing = false
        set(CallState.Ending)
        platform.stop(reason)
        bot = null
        set(CallState.Idle)
        pending?.invoke("the call was ended")
        if (tellPage && reason != null) onEndedNatively?.invoke(reason)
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

    override fun stop(reason: String?) {
        gen++
        val c = current
        current = null
        c?.stop(reason)
    }
}
