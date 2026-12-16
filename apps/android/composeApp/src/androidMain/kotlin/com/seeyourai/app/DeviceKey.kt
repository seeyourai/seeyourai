package com.seeyourai.app

import android.os.Build
import android.os.Handler
import android.os.Looper
import android.security.keystore.KeyGenParameterSpec
import android.security.keystore.KeyPermanentlyInvalidatedException
import android.security.keystore.KeyProperties
import android.util.Base64
import androidx.biometric.BiometricManager
import androidx.biometric.BiometricManager.Authenticators.BIOMETRIC_STRONG
import androidx.biometric.BiometricPrompt
import androidx.core.content.ContextCompat
import androidx.fragment.app.FragmentActivity
import java.security.KeyPairGenerator
import java.security.KeyStore
import java.security.MessageDigest
import java.security.PrivateKey
import java.security.Signature
import java.security.spec.ECGenParameterSpec

/**
 * The fingerprint key (DeviceKeyAuth.kt has the contract). An EC P-256 key in the Android Keystore, one per computer origin,
 * that cannot be exported and signs only after a strong biometric (BiometricPrompt with a CryptoObject, a fingerprint per use,
 * no device-PIN fallback). Adding or removing a fingerprint on the phone invalidates it: auth.sign then says "invalidated"
 * and the key is deleted, so the page falls back to the PIN and the person adds the key again.
 *
 * A key is kept in one of two slots ("<alias>-1", "<alias>-2"); a preference says which is the live one. Adding a key makes
 * it in the OTHER slot, and only auth.commit (the page, once the computer has accepted it) makes it the live one and deletes
 * the old: so backing out of the prompt, or the computer saying no, leaves the old key alone (auth.discard drops the new).
 *
 * [activity] is read when a prompt opens (the activity may have been recreated); [origin] is the computer's origin this
 * view was set up for; [computerName] is its saved name, shown under the prompt's title.
 */
class DeviceKey(
    private val activity: () -> FragmentActivity?,
    private val origin: String,
    private val computerName: () -> String,
) : AppAuth {
    private val main = Handler(Looper.getMainLooper())
    /** One prompt at a time: a second call while one is open is refused. */
    private var busy = false

    private val alias: String get() = deviceKeyAlias(origin) { sha256Hex(it) }

    private fun store(): KeyStore = KeyStore.getInstance(ANDROID_KEYSTORE).apply { load(null) }
    private fun prefs() = activity()?.getSharedPreferences("seeyourai-device-key", android.content.Context.MODE_PRIVATE)
    private fun slotAlias(n: Int) = "$alias-$n"
    /** The live slot (1 or 2), or 0 when there is no key. */
    private fun liveSlot(): Int = prefs()?.getInt(alias, 0) ?: 0
    private fun liveAlias(): String? = liveSlot().takeIf { it != 0 }?.let(::slotAlias)
    private fun pendingSlot(): Int = if (liveSlot() == 1) 2 else 1
    private fun hasKey(): Boolean = runCatching { liveAlias()?.let { store().containsAlias(it) } == true }.getOrDefault(false)

    /** Can a strong biometric be asked for now: null = yes, else the error code to give the page. */
    private fun biometricProblem(a: FragmentActivity?): String? {
        if (a == null) return "unsupported"
        return when (BiometricManager.from(a).canAuthenticate(BIOMETRIC_STRONG)) {
            BiometricManager.BIOMETRIC_SUCCESS -> null
            BiometricManager.BIOMETRIC_ERROR_NONE_ENROLLED, BiometricManager.BIOMETRIC_ERROR_HW_UNAVAILABLE,
            BiometricManager.BIOMETRIC_ERROR_SECURITY_UPDATE_REQUIRED -> "no-biometric"
            else -> "unsupported"
        }
    }

    override fun status(reply: (BridgeReply) -> Unit) {
        val a = activity()
        reply(BridgeReply.Ok(mapOf("available" to (biometricProblem(a) == null), "hasKey" to hasKey())))
    }

    override fun forget(reply: (BridgeReply) -> Unit) {
        reply(BridgeReply.Ok(mapOf("forgotten" to deleteKey())))
    }

    private fun deleteAlias(a: String): Boolean = runCatching { val s = store(); val had = s.containsAlias(a); if (had) s.deleteEntry(a); had }.getOrDefault(false)

    /** Deletes this computer's key (both slots). True when there was one. */
    private fun deleteKey(): Boolean {
        val had = hasKey()
        deleteAlias(slotAlias(1)); deleteAlias(slotAlias(2))
        prefs()?.edit()?.remove(alias)?.apply()
        return had
    }

    /** The new key becomes the live one and the old is deleted, once the computer has accepted it. */
    override fun commit(reply: (BridgeReply) -> Unit) {
        val p = prefs()
        val next = pendingSlot()
        if (p == null || !runCatching { store().containsAlias(slotAlias(next)) }.getOrDefault(false)) { reply(BridgeReply.Err("unsupported", "there is no new key to keep")); return }
        val old = liveSlot()
        // commit() (not apply()): the live slot is on disk before the old key goes. If it could not be written, the old key stays
        // live, the new one goes, and the page is told, so it can remove the computer's copy too.
        if (!p.edit().putInt(alias, next).commit()) {
            deleteAlias(slotAlias(next))
            reply(BridgeReply.Err("unsupported", "the new key could not be saved on this phone"))
            return
        }
        if (old != 0) deleteAlias(slotAlias(old))
        reply(BridgeReply.Ok(mapOf("committed" to true)))
    }

    /** Drops a new key that was not accepted; the live key stays. */
    override fun discard(reply: (BridgeReply) -> Unit) {
        reply(BridgeReply.Ok(mapOf("discarded" to deleteAlias(slotAlias(pendingSlot())))))
    }

    override fun enroll(challenge: String, reply: (BridgeReply) -> Unit) {
        val a = activity()
        biometricProblem(a)?.let { reply(BridgeReply.Err(it, errorText(it))); return }
        if (busy) { reply(BridgeReply.Err("busy", errorText("busy"))); return }
        busy = true
        // The new key is made beside the old one (the other slot), which stays until auth.commit. Making it (StrongBox, attestation)
        // takes a while, so not on the UI thread; the prompt is shown on it.
        val slot = pendingSlot()
        val pending = slotAlias(slot)
        val failed = { r: BridgeReply -> deleteAlias(pending); main.post { busy = false; reply(r) } }
        Thread {
            val chain: List<ByteArray>
            val spki: ByteArray
            val priv: PrivateKey
            try {
                deleteAlias(pending)
                generate(pending, challenge.toByteArray(Charsets.UTF_8))
                val s = store()
                val cert = s.getCertificate(pending) ?: throw IllegalStateException("no certificate")
                spki = cert.publicKey.encoded
                chain = (s.getCertificateChain(pending) ?: arrayOf(cert)).map { it.encoded }
                priv = s.getKey(pending, null) as PrivateKey
            } catch (e: Exception) {
                failed(BridgeReply.Err("unsupported", "this phone could not make the key: ${e.javaClass.simpleName}"))
                return@Thread
            }
            main.post {
                // A key the computer never heard of is of no use: when the fingerprint is not given, only the new key goes again.
                val answer = { r: BridgeReply -> if (r is BridgeReply.Err) deleteAlias(pending); busy = false; reply(r) }
                prompt(a!!, priv, deviceKeyMessage(DeviceKeyPurpose.Enroll, origin, challenge), answer, "Add fingerprint key", "Cancel") { sig ->
                    BridgeReply.Ok(mapOf(
                        "publicKey" to b64(spki),
                        "signature" to b64(sig),
                        "keyId" to "ak_" + sha256Hex(b64(spki)).take(16),
                        "attestation" to chain.map(::b64),
                    ))
                }
            }
        }.start()
    }

    override fun sign(challenge: String, reply: (BridgeReply) -> Unit) {
        val a = activity()
        biometricProblem(a)?.let { reply(BridgeReply.Err(it, errorText(it))); return }
        if (busy) { reply(BridgeReply.Err("busy", errorText("busy"))); return }
        val priv = try {
            liveAlias()?.let { store().getKey(it, null) as? PrivateKey }
        } catch (e: Exception) { null }
        if (priv == null) { reply(BridgeReply.Err("invalidated", errorText("invalidated"))); return }
        prompt(a!!, priv, deviceKeyMessage(DeviceKeyPurpose.Proof, origin, challenge), reply) { sig ->
            BridgeReply.Ok(mapOf("signature" to b64(sig)))
        }
    }

    /** Shows the fingerprint prompt over a signature by [key] and, once it passes, signs [message] and answers with [ok]. */
    private fun prompt(a: FragmentActivity, key: PrivateKey, message: String, reply: (BridgeReply) -> Unit, title: String = "Confirm it's you", negative: String = "Use PIN", ok: (ByteArray) -> BridgeReply) {
        val sig = try {
            Signature.getInstance("SHA256withECDSA").apply { initSign(key) }
        } catch (e: KeyPermanentlyInvalidatedException) {
            deleteKey()
            reply(BridgeReply.Err("invalidated", errorText("invalidated"))); return
        } catch (e: Exception) {
            reply(BridgeReply.Err("unsupported", errorText("unsupported"))); return
        }
        busy = true
        val finish = { r: BridgeReply -> busy = false; reply(r) }
        main.post {
            try {
                val callback = object : BiometricPrompt.AuthenticationCallback() {
                    override fun onAuthenticationSucceeded(result: BiometricPrompt.AuthenticationResult) {
                        val s = result.cryptoObject?.signature
                        if (s == null) { finish(BridgeReply.Err("unsupported", errorText("unsupported"))); return }
                        try {
                            s.update(message.toByteArray(Charsets.UTF_8))
                            finish(ok(s.sign()))
                        } catch (e: Exception) {
                            finish(BridgeReply.Err("unsupported", errorText("unsupported")))
                        }
                    }
                    override fun onAuthenticationError(errorCode: Int, errString: CharSequence) {
                        finish(BridgeReply.Err(promptErrorCode(errorCode), errorText(promptErrorCode(errorCode))))
                    }
                    // A finger that did not match: the prompt stays up and asks again, nothing to tell the page.
                    override fun onAuthenticationFailed() {}
                }
                val info = BiometricPrompt.PromptInfo.Builder()
                    .setTitle(title)
                    .setSubtitle(computerName())
                    .setNegativeButtonText(negative)
                    .setAllowedAuthenticators(BIOMETRIC_STRONG)
                    .setConfirmationRequired(false)
                    .build()
                // androidx.biometric drops a prompt with no callback once the activity has saved its state (the app left
                // meanwhile): answer now, or `busy` would never clear.
                if (a.isFinishing || a.isDestroyed || a.supportFragmentManager.isStateSaved) {
                    finish(BridgeReply.Err("cancelled", errorText("cancelled"))); return@post
                }
                BiometricPrompt(a, ContextCompat.getMainExecutor(a), callback).authenticate(info, BiometricPrompt.CryptoObject(sig))
            } catch (e: Exception) {
                finish(BridgeReply.Err("unsupported", errorText("unsupported")))
            }
        }
    }

    /**
     * Makes the key; StrongBox where the phone has it, else the normal secure hardware. Some phones throw other errors
     * than StrongBoxUnavailableException from StrongBox or from attestation, so each step falls back on any error; the
     * last try has no attestation (it is kept, not yet checked).
     */
    private fun generate(keyAlias: String, attestationChallenge: ByteArray) {
        try { generate(keyAlias, attestationChallenge, strongBox = true); return } catch (e: Exception) { runCatching { store().deleteEntry(keyAlias) } }
        try { generate(keyAlias, attestationChallenge, strongBox = false); return } catch (e: Exception) { runCatching { store().deleteEntry(keyAlias) } }
        generate(keyAlias, null, strongBox = false)
    }

    private fun generate(keyAlias: String, attestationChallenge: ByteArray?, strongBox: Boolean) {
        val b = KeyGenParameterSpec.Builder(keyAlias, KeyProperties.PURPOSE_SIGN)
            .setAlgorithmParameterSpec(ECGenParameterSpec("secp256r1"))
            .setDigests(KeyProperties.DIGEST_SHA256)
            .setUserAuthenticationRequired(true)
            .setInvalidatedByBiometricEnrollment(true)
            .setUnlockedDeviceRequired(true)
            .apply { if (attestationChallenge != null) setAttestationChallenge(attestationChallenge) }
        // A fingerprint for every signature, nothing else: not the screen lock. (API 30 has the setting; 29 has the 'every use' value of the old one.)
        if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.R) {
            b.setUserAuthenticationParameters(0, KeyProperties.AUTH_BIOMETRIC_STRONG)
        } else {
            @Suppress("DEPRECATION")
            b.setUserAuthenticationValidityDurationSeconds(-1)
        }
        if (strongBox) b.setIsStrongBoxBacked(true)
        KeyPairGenerator.getInstance(KeyProperties.KEY_ALGORITHM_EC, ANDROID_KEYSTORE).apply { initialize(b.build()) }.generateKeyPair()
    }

    companion object {
        const val ANDROID_KEYSTORE = "AndroidKeyStore"

        fun b64(b: ByteArray): String = Base64.encodeToString(b, Base64.NO_WRAP)

        fun sha256Hex(s: String): String = MessageDigest.getInstance("SHA-256").digest(s.toByteArray(Charsets.UTF_8)).joinToString("") { "%02x".format(it) }

        /** BiometricPrompt's error numbers as the page's error codes: the person backing out is "cancelled"; too many wrong tries (lockout) is "locked"; a missing sensor is "no-biometric". */
        fun promptErrorCode(error: Int): String = when (error) {
            BiometricPrompt.ERROR_NEGATIVE_BUTTON, BiometricPrompt.ERROR_USER_CANCELED, BiometricPrompt.ERROR_CANCELED, BiometricPrompt.ERROR_TIMEOUT -> "cancelled"
            BiometricPrompt.ERROR_LOCKOUT, BiometricPrompt.ERROR_LOCKOUT_PERMANENT -> "locked"
            BiometricPrompt.ERROR_NO_BIOMETRICS,
            BiometricPrompt.ERROR_HW_UNAVAILABLE, BiometricPrompt.ERROR_HW_NOT_PRESENT -> "no-biometric"
            else -> "unsupported"
        }

        fun errorText(code: String): String = when (code) {
            "no-biometric" -> "no fingerprint is set up on this phone, or it cannot be used now"
            "cancelled" -> "the fingerprint was not given"
            "invalidated" -> "the key stopped working because the phone's fingerprints changed"
            "locked" -> "too many fingerprint tries: wait, then try again"
            "busy" -> "a fingerprint question is already open"
            else -> "this phone cannot use a fingerprint key for this app"
        }
    }
}
