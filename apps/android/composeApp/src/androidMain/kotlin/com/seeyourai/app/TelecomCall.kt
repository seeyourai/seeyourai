package com.seeyourai.app

import android.annotation.SuppressLint
import android.content.ComponentName
import android.content.Context
import android.content.Intent
import android.content.pm.PackageManager
import android.graphics.drawable.Icon
import android.net.Uri
import android.os.Build
import android.os.Bundle
import android.os.Handler
import android.os.Looper
import android.telecom.Connection
import android.telecom.ConnectionRequest
import android.telecom.ConnectionService
import android.telecom.DisconnectCause
import android.telecom.PhoneAccount
import android.telecom.PhoneAccountHandle
import android.telecom.TelecomManager
import android.util.Log

// A REAL CALL: a self-managed Telecom call (PhoneAccount.CAPABILITY_SELF_MANAGED, permission
// MANAGE_OWN_CALLS). Android then knows a call is on: other audio steps aside, the audio goes
// where calls go (earpiece by default, a Bluetooth headset, the car), the headset's or car's
// hang-up button ends it, the notification is a call-style one on the lock screen, a phone call
// coming in can end it, and it lands in the call log (EXTRA_LOG_SELF_MANAGED_CALLS, Android 11+).
// Android never draws its own in-call screen for a self-managed call: the Talk page is it.
//
//   page call.start -> TelecomCallPlatform.start -> TelecomManager.placeCall
//     -> CallConnectionService.onCreateOutgoingConnection -> BotConnection (DIALING)
//     -> CallService in the foreground (phoneCall + microphone) -> CallHub.started(null)
//     -> ACTIVE at once, or after call.answered when the page asked to ring.
//
// The audio itself is still the web view's (getUserMedia; answers in an <audio> element).

private const val TAG = "seeyourai"

/** Telecom's word for how a call ended (the call log shows it). */
internal fun disconnectCause(reason: String?): DisconnectCause = DisconnectCause(
    when (endCauseFor(reason)) {
        EndCause.Local -> DisconnectCause.LOCAL
        EndCause.Remote -> DisconnectCause.REMOTE
        EndCause.Busy -> DisconnectCause.BUSY
        EndCause.Error -> DisconnectCause.ERROR
    },
)

/** The one phone account the app calls bots from. */
internal fun phoneAccountHandle(context: Context): PhoneAccountHandle =
    PhoneAccountHandle(ComponentName(context, CallConnectionService::class.java), "seeyourai")

/** One call with a bot, as Telecom sees it. */
class BotConnection(val bot: String) : Connection() {
    private var ended = false

    init {
        setConnectionProperties(PROPERTY_SELF_MANAGED)
        setAudioModeIsVoip(true)
        // No CAPABILITY_HOLD: a phone call that is answered ends this one (onDisconnect).
    }

    /** Over, filed as [reason]. Idempotent. */
    fun end(reason: String?) {
        if (ended) return
        ended = true
        setDisconnected(disconnectCause(reason))
        destroy()
        if (CallHub.connection === this) CallHub.connection = null
    }

    /** Hung up outside the page: a headset or car button, a watch, Android itself. */
    override fun onDisconnect() {
        end(EndReason.HANGUP)
        CallHub.hangUp(EndReason.HANGUP)
    }

    override fun onAbort() {
        end(EndReason.ABORTED)
        CallHub.hangUp(EndReason.ABORTED)
    }

    /** Not offered (no CAPABILITY_HOLD); if Android asks anyway, another call wants the line. */
    override fun onHold() {
        end(EndReason.OTHER_CALL)
        CallHub.hangUp(EndReason.OTHER_CALL)
    }
}

/** Telecom binds this to create the call [TelecomCallPlatform.start] asked for. */
class CallConnectionService : ConnectionService() {
    override fun onCreateOutgoingConnection(account: PhoneAccountHandle?, request: ConnectionRequest?): Connection {
        val extras = request?.extras
        val bot = extras?.getString(CallService.EXTRA_BOT) ?: request?.address?.schemeSpecificPart ?: "your bot"
        val ring = extras?.getBoolean(CallService.EXTRA_DIALING, false) ?: false
        if (!CallService.launch(this, bot, telecom = true, dialing = ring)) {
            return Connection.createFailedConnection(disconnectCause(EndReason.FAILED))
        }
        val c = BotConnection(bot)
        request?.address?.let { c.setAddress(it, TelecomManager.PRESENTATION_ALLOWED) }
        c.setCallerDisplayName(bot, TelecomManager.PRESENTATION_ALLOWED)
        c.setDialing()
        CallHub.connection?.end(EndReason.OTHER_CALL)
        CallHub.connection = c
        return c
    }

    override fun onCreateOutgoingConnectionFailed(account: PhoneAccountHandle?, request: ConnectionRequest?) {
        CallHub.started("Android would not start the call. Is another call on?")
    }
}

/**
 * [CallPlatform] over Telecom. available() is false on a device without Telecom, and turns
 * false for good once Telecom refuses the app's account; FallbackCallPlatform then uses the
 * plain service.
 */
class TelecomCallPlatform(
    context: Context,
    /** Ask for POST_NOTIFICATIONS if it is needed and missing; then run the callback (granted or not). */
    private val askNotifications: (then: () -> Unit) -> Unit,
) : CallPlatform {
    private val context = context.applicationContext
    private val telecom: TelecomManager? = this.context.getSystemService(TelecomManager::class.java)
    private val handle = phoneAccountHandle(this.context)
    private val main = Handler(Looper.getMainLooper())
    private var registered = false
    private var broken = false
    private var currentBot: String? = null
    private var timeout: Runnable? = null

    override fun available(): Boolean {
        if (broken) return false
        val pm = context.packageManager
        val feature = if (Build.VERSION.SDK_INT >= 33) PackageManager.FEATURE_TELECOM
        else @Suppress("DEPRECATION") PackageManager.FEATURE_CONNECTION_SERVICE
        if (telecom == null || !pm.hasSystemFeature(feature)) return give("this device has no Telecom")
        if (!registered) {
            try {
                telecom.registerPhoneAccount(account())
                registered = true
            } catch (e: Exception) {
                return give("could not register the phone account: ${e.message}")
            }
        }
        return true
    }

    private fun give(why: String): Boolean {
        Log.w(TAG, "calls without Telecom: $why")
        broken = true
        return false
    }

    private fun account(): PhoneAccount = PhoneAccount.builder(handle, "See Your AI")
        .setCapabilities(PhoneAccount.CAPABILITY_SELF_MANAGED)
        .setSupportedUriSchemes(listOf(PhoneAccount.SCHEME_SIP))
        .setShortDescription("Calls to your bots")
        .setIcon(Icon.createWithResource(context, context.applicationInfo.icon))
        .setExtras(Bundle().apply { putBoolean(PhoneAccount.EXTRA_LOG_SELF_MANAGED_CALLS, true) })
        .build()

    @SuppressLint("MissingPermission") // a self-managed account places calls with MANAGE_OWN_CALLS, not CALL_PHONE
    override fun start(bot: String, ring: Boolean, done: (String?) -> Unit) {
        if (!micHeld(context)) { done("the app may not use the microphone"); return }
        val tm = telecom ?: run { give("no TelecomManager"); done("this phone cannot make calls from apps"); return }
        askNotifications {
            val permitted = try {
                tm.isOutgoingCallPermitted(handle)
            } catch (e: SecurityException) {
                give("account refused: ${e.message}")
                done("this phone will not let the app make calls"); return@askNotifications
            }
            if (!permitted) { done("Android won't start a call now. Is another call on?"); return@askNotifications }
            CallHub.pendingStart?.invoke("replaced by a newer call")
            currentBot = bot
            // Telecom never came back: treat it as unusable, so the next try (FallbackCallPlatform) goes without it.
            val giveUp = Runnable { give("Telecom never created the call"); CallHub.started("Android did not start the call") }
            timeout = giveUp
            CallHub.pendingStart = { err ->
                main.removeCallbacks(giveUp)
                // On at once, unless the page waits for the bot to pick up (answered()).
                if (err == null && !ring) CallHub.connection?.setActive()
                done(err)
            }
            main.postDelayed(giveUp, START_TIMEOUT_MS)
            val extras = Bundle().apply {
                putParcelable(TelecomManager.EXTRA_PHONE_ACCOUNT_HANDLE, handle)
                putBundle(
                    TelecomManager.EXTRA_OUTGOING_CALL_EXTRAS,
                    Bundle().apply {
                        putString(CallService.EXTRA_BOT, bot)
                        putBoolean(CallService.EXTRA_DIALING, ring)
                    },
                )
            }
            try {
                tm.placeCall(Uri.fromParts(PhoneAccount.SCHEME_SIP, bot, null), extras)
            } catch (e: SecurityException) {
                main.removeCallbacks(giveUp)
                CallHub.pendingStart = null
                give("placeCall refused: ${e.message}")
                done("this phone will not let the app make calls")
            }
        }
    }

    override fun answered() {
        CallHub.connection?.setActive()
        currentBot?.let { CallService.showAnswered(context, it) }
    }

    override fun stop(reason: String?) {
        timeout?.let { main.removeCallbacks(it) }
        timeout = null
        currentBot = null
        CallHub.connection?.end(reason)
        context.stopService(Intent(context, CallService::class.java))
    }

    private companion object {
        /** Telecom answers placeCall in well under a second; past this, say so instead of waiting. */
        const val START_TIMEOUT_MS = 10_000L
    }
}
