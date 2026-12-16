package com.seeyourai.app

/**
 * The fingerprint for "Confirm it's you" (bridge capability `auth`, version 2).
 *
 * A signing key lives in the phone's secure hardware, one per computer (its origin), and can be used only after a strong
 * biometric. The computer keeps the key's public half against the owner's session; a signature over a one-time challenge
 * is a fresh proof there, for the same five minutes a PIN gives (daemon: commands/device-key-routes.ts).
 *
 * The page passes only the challenge. THE APP builds the signed message itself, from the origin it was set up for, so a page
 * cannot get a signature for another address or purpose:
 *
 *   seeyourai-device-key-v1|<enroll|proof>|<origin>|<challenge>      (UTF-8)
 *
 * Calls (the page's `window.seeyourai.call`; rejects an Error with `.code`):
 *   auth.status {keyId?}      Resolves {available, hasKey}: available = a strong biometric (fingerprint or face) is set up and the
 *                             prompt can show; hasKey = this phone holds the key for this computer. keyId (the daemon's id for
 *                             the key) is only checked for shape: the phone keeps one key per computer.
 *   auth.enroll {challenge}   Makes a NEW key beside any earlier one for this computer (which stays live), asks for the fingerprint once to sign
 *                             the challenge. Resolves {publicKey, signature, keyId, attestation}: publicKey is base64 SPKI of the
 *                             P-256 key, signature base64 ECDSA (DER), keyId the app's own short id for the key, attestation
 *                             Android's key attestation chain (base64 DER certificates, leaf first; the computer stores it and
 *                             does not check it yet). The challenge is also the key's attestation challenge.
 *   auth.commit {}            (version 2) Makes the new key the live one and deletes the old, once the computer accepted it. Resolves {committed}.
 *   auth.discard {}           (version 2) Deletes a new key that was not accepted; the live key stays. Resolves {discarded}.
 *   auth.sign {challenge}     Asks for the fingerprint and resolves {signature} over the proof message. Rejects "invalidated" and
 *                             forgets the key when the phone's fingerprints changed since it was made (Android turns the key off then).
 *   auth.forget {}            Deletes this computer's key. Resolves {forgotten}.
 * Errors: unsupported | no-biometric | locked (too many fingerprint tries) | cancelled | invalidated | busy | bad-args.
 * Only the main frame of the saved computer's own origin may call these (the listener checks the source origin).
 * The prompt is titled "Confirm it's you" (adding a key: "Add fingerprint key"), says the computer's saved name, and its negative button is "Use PIN" (adding: "Cancel").
 */
const val DEVICE_KEY_PREFIX = "seeyourai-device-key-v1"

enum class DeviceKeyPurpose(val wire: String) { Enroll("enroll"), Proof("proof") }

/** The bytes the key signs, as text (UTF-8 on the wire). Must match deviceKeyMessage in the daemon. */
fun deviceKeyMessage(purpose: DeviceKeyPurpose, origin: String, challenge: String): String =
    "$DEVICE_KEY_PREFIX|${purpose.wire}|$origin|$challenge"

/** The Android Keystore alias for a computer's key: "sya-dk-" and the SHA-256 of its origin in hex. [sha256Hex] is the platform's. */
fun deviceKeyAlias(origin: String, sha256Hex: (String) -> String): String = "sya-dk-" + sha256Hex(origin)

/** A challenge from the daemon: base64url text (32 random bytes are 43 characters). Anything else is not signed. */
fun validChallenge(c: Any?): Boolean =
    c is String && c.length in 16..128 && c.all { it in 'A'..'Z' || it in 'a'..'z' || it in '0'..'9' || it == '-' || it == '_' }

/** The daemon's id for a key, as the page may pass it to auth.status: short, no control characters. */
fun validKeyId(k: Any?): Boolean = k is String && k.length in 1..64 && k.none { it.isISOControl() }

/** May this message source use auth.*: the page's own origin, exactly the one the app was set up for (the main frame is checked by the listener). */
fun authSourceAllowed(sourceOrigin: String?, configuredOrigin: String): Boolean =
    sourceOrigin != null && originOf(sourceOrigin) == originOf(configuredOrigin) && originOf(configuredOrigin) != null

/** What the page may ask of the fingerprint; the platform answers (Android: Keystore and BiometricPrompt, DeviceKey.kt). */
interface AppAuth {
    fun status(reply: (BridgeReply) -> Unit)
    fun enroll(challenge: String, reply: (BridgeReply) -> Unit)
    fun sign(challenge: String, reply: (BridgeReply) -> Unit)
    fun forget(reply: (BridgeReply) -> Unit)
    fun commit(reply: (BridgeReply) -> Unit)
    fun discard(reply: (BridgeReply) -> Unit)
}

/** `auth.*` calls. A shell with no fingerprint ([a] null) says "unsupported". */
fun handleAuth(a: AppAuth?, name: String, args: Map<String, Any?>, reply: (BridgeReply) -> Unit) {
    if (a == null) { reply(BridgeReply.Err("unsupported", "this app cannot use a fingerprint here")); return }
    when (name) {
        "auth.status" -> {
            if (args["keyId"] != null && !validKeyId(args["keyId"])) { reply(BridgeReply.Err("bad-args", "auth.status takes {keyId?: string}")); return }
            a.status(reply)
        }
        "auth.enroll" -> {
            val c = args["challenge"]
            if (!validChallenge(c)) { reply(BridgeReply.Err("bad-args", "auth.enroll needs {challenge: <base64url text>}")); return }
            a.enroll(c as String, reply)
        }
        "auth.sign" -> {
            val c = args["challenge"]
            if (!validChallenge(c)) { reply(BridgeReply.Err("bad-args", "auth.sign needs {challenge: <base64url text>}")); return }
            a.sign(c as String, reply)
        }
        "auth.forget" -> a.forget(reply)
        "auth.commit" -> a.commit(reply)
        "auth.discard" -> a.discard(reply)
        else -> reply(BridgeReply.Err("unsupported", "the app does not know $name"))
    }
}
