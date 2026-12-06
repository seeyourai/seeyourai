package com.seeyourai.app

import android.content.BroadcastReceiver
import android.content.Context
import android.content.Intent

/** DEBUG ONLY, exported: `adb shell am broadcast -n com.seeyourai.app/.DebugUpdateReceiver --es url http://localhost:8765/B.apk` */
class DebugUpdateReceiver : BroadcastReceiver() {
    override fun onReceive(c: Context, i: Intent) {
        val url = i.getStringExtra("url") ?: return
        val pending = goAsync()
        Thread { try { Updater.downloadAndInstall(c.applicationContext, url) } finally { pending.finish() } }.start()
    }
}
