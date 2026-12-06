package com.seeyourai.app

import android.app.PendingIntent
import android.content.BroadcastReceiver
import android.content.Context
import android.content.Intent
import android.content.pm.PackageInstaller
import android.os.Build
import android.util.Log
import java.io.File
import java.net.HttpURLConnection
import java.net.URL

/**
 * SPIKE: download an APK and install it over ourselves through a PackageInstaller session,
 * asking Android not to require a tap (USER_ACTION_NOT_REQUIRED). Everything is logged under
 * tag "SyaUpdate". If Android still wants a tap (STATUS_PENDING_USER_ACTION) the confirmation
 * intent is launched. No version/sha checks yet: this proves the mechanism only.
 */
object Updater {
    const val TAG = "SyaUpdate"
    const val ACTION_RESULT = "com.seeyourai.app.UPDATE_RESULT"

    /** Blocking: call off the main thread. */
    fun downloadAndInstall(c: Context, url: String) {
        val file = File(File(c.cacheDir, "update").apply { mkdirs() }, "update.apk")
        try {
            val h = URL(url).openConnection() as HttpURLConnection
            h.connectTimeout = 10_000
            h.readTimeout = 60_000
            if (h.responseCode != 200) { Log.w(TAG, "download HTTP ${h.responseCode}"); return }
            h.inputStream.use { i -> file.outputStream().use { o -> i.copyTo(o) } }
            Log.i(TAG, "downloaded ${file.length()} bytes; canRequestPackageInstalls=" +
                c.packageManager.canRequestPackageInstalls() + " sdk=" + Build.VERSION.SDK_INT)
            install(c, file)
        } catch (e: Exception) {
            Log.w(TAG, "update failed: $e")
        }
    }

    private fun install(c: Context, apk: File) {
        val pi = c.packageManager.packageInstaller
        val params = PackageInstaller.SessionParams(PackageInstaller.SessionParams.MODE_FULL_INSTALL)
        params.setAppPackageName(c.packageName)
        params.setSize(apk.length())
        if (Build.VERSION.SDK_INT >= 31) {
            params.setRequireUserAction(PackageInstaller.SessionParams.USER_ACTION_NOT_REQUIRED)
        }
        val id = pi.createSession(params)
        pi.openSession(id).use { s ->
            apk.inputStream().use { i -> s.openWrite("update.apk", 0, apk.length()).use { o -> i.copyTo(o); s.fsync(o) } }
            val intent = Intent(c, Result::class.java).setAction(ACTION_RESULT).setPackage(c.packageName)
            val flags = PendingIntent.FLAG_UPDATE_CURRENT or PendingIntent.FLAG_MUTABLE
            Log.i(TAG, "committing session $id")
            s.commit(PendingIntent.getBroadcast(c, id, intent, flags).intentSender)
        }
        apk.delete()
    }

    /** Not exported: the system reports the session result here. */
    class Result : BroadcastReceiver() {
        override fun onReceive(c: Context, i: Intent) {
            val status = i.getIntExtra(PackageInstaller.EXTRA_STATUS, PackageInstaller.STATUS_FAILURE)
            Log.i(TAG, "result status=$status ${i.getStringExtra(PackageInstaller.EXTRA_STATUS_MESSAGE)}")
            if (status == PackageInstaller.STATUS_PENDING_USER_ACTION) {
                @Suppress("DEPRECATION")
                val ask = i.getParcelableExtra<Intent>(Intent.EXTRA_INTENT)
                Log.i(TAG, "system wants a tap: launching the confirmation")
                ask?.addFlags(Intent.FLAG_ACTIVITY_NEW_TASK)
                try { c.startActivity(ask) } catch (e: Exception) { Log.w(TAG, "could not launch confirmation: $e") }
            }
        }
    }

    /** MY_PACKAGE_REPLACED: logged so the test can see whether the system tells a fresh process. */
    class Replaced : BroadcastReceiver() {
        override fun onReceive(c: Context, i: Intent) {
            Log.i(TAG, "MY_PACKAGE_REPLACED: now running ${c.packageManager.getPackageInfo(c.packageName, 0).versionName} pid=${android.os.Process.myPid()}")
        }
    }
}
