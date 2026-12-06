package com.seeyourai.app

import android.content.Intent
import android.os.Bundle
import androidx.activity.ComponentActivity
import androidx.activity.compose.setContent
import androidx.activity.enableEdgeToEdge
import androidx.compose.runtime.key
import androidx.compose.runtime.mutableIntStateOf

class MainActivity : ComponentActivity() {
    /** Bumped to rebuild the app (and its WebView) from scratch. */
    private val generation = mutableIntStateOf(0)
    private lateinit var store: AndroidServerStore

    override fun onCreate(savedInstanceState: Bundle?) {
        enableEdgeToEdge()
        super.onCreate(savedInstanceState)
        store = AndroidServerStore(this)
        if (savedInstanceState == null) handle(intent)
        setContent { key(generation.intValue) { App(store) } }
    }

    override fun onNewIntent(intent: Intent) {
        super.onNewIntent(intent)
        setIntent(intent)
        handle(intent)
    }

    /** Launcher shortcuts (res/xml/shortcuts.xml): long-press the app icon. */
    private fun handle(intent: Intent?) {
        when (intent?.action) {
            ACTION_CHANGE_SERVER -> { store.clear(); generation.intValue++ }
            ACTION_RELOAD -> generation.intValue++
            // A message notification's tap: that bot's chat.
            ACTION_OPEN_CHAT -> intent.getStringExtra("bot")?.let { NotifyHub.openChat(this, it) }
            // A seeyourai://open?url=... link from another app: only this dashboard's own pages (OpenLinkHub).
            Intent.ACTION_VIEW -> OpenLinkHub.handle(this, intent.dataString)
        }
    }

    companion object {
        const val ACTION_CHANGE_SERVER = "com.seeyourai.app.CHANGE_SERVER"
        const val ACTION_RELOAD = "com.seeyourai.app.RELOAD"
        const val ACTION_OPEN_CHAT = "com.seeyourai.app.OPEN_CHAT"
    }
}
