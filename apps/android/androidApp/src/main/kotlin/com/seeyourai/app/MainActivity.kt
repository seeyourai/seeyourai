package com.seeyourai.app

import android.content.Intent
import android.os.Bundle
import androidx.activity.compose.setContent
import android.graphics.Color
import androidx.activity.SystemBarStyle
import androidx.activity.enableEdgeToEdge
import androidx.compose.runtime.key
import androidx.compose.runtime.mutableIntStateOf
import androidx.compose.runtime.mutableStateOf
import androidx.fragment.app.FragmentActivity

// A FragmentActivity: the fingerprint prompt (androidx.biometric) shows through one.
class MainActivity : FragmentActivity() {
    /** Bumped to rebuild the app (and its WebView) from scratch. */
    private val generation = mutableIntStateOf(0)
    /** Bumped to open the front-door switcher over the page (the launcher shortcut). */
    private val switcher = mutableIntStateOf(0)
    /** A notification tap or link that would switch front doors while a call is on: waits for the person's answer. */
    private val askSwitch = mutableStateOf<Pair<String, () -> Unit>?>(null)
    private lateinit var store: AndroidServerStore

    override fun onCreate(savedInstanceState: Bundle?) {
        // Transparent bars either way (no grey scrim); SystemBars sets the icons from the page's colour.
        enableEdgeToEdge(
            statusBarStyle = SystemBarStyle.light(Color.TRANSPARENT, Color.TRANSPARENT),
            navigationBarStyle = SystemBarStyle.light(Color.TRANSPARENT, Color.TRANSPARENT),
        )
        super.onCreate(savedInstanceState)
        SystemBars.restore(this)
        store = AndroidServerStore(this)
        if (savedInstanceState == null) handle(intent)
        setContent {
            key(generation.intValue) { App(store, switcher.intValue, ::callIsLive, dark = SystemBars.lastIsDark(this@MainActivity)) }
            askSwitch.value?.let { (name, go) ->
                EndCallAndSwitchDialog(name, onConfirm = { askSwitch.value = null; go() }, onCancel = { askSwitch.value = null }, dark = SystemBars.lastIsDark(this@MainActivity))
            }
        }
    }

    override fun onNewIntent(intent: Intent) {
        super.onNewIntent(intent)
        setIntent(intent)
        handle(intent)
    }

    /** Launcher shortcuts (res/xml/shortcuts.xml): long-press the app icon. */
    private fun handle(intent: Intent?) {
        when (intent?.action) {
            ACTION_CHANGE_SERVER -> switcher.intValue++
            ACTION_RELOAD -> generation.intValue++
            // A message notification's tap: the chat it is from, on the front door the message came from.
            ACTION_OPEN_CHAT -> intent.getStringExtra("bot")?.let { bot ->
                val thread = intent.getStringExtra("thread")
                val path = intent.getStringExtra("path")
                val doors = store.load()
                val door = intent.getStringExtra("server")?.let(doors::doorFor)
                if (door != null && door.id != doors.currentId) {
                    switchDoor(door) {
                        store.save(doors.switchTo(door.id))
                        NotifyHub.openChat(this, bot, thread, path, afterSwitch = true)
                        generation.intValue++
                    }
                } else NotifyHub.openChat(this, bot, thread, path)
            }
            // A seeyourai://open?url=... link from another app: only a saved front door's own pages (OpenLinkHub).
            Intent.ACTION_VIEW -> {
                val doors = store.load()
                OpenLinkHub.handle(this, intent.dataString, doors) { door, keepPage ->
                    switchDoor(door) {
                        keepPage()
                        store.save(doors.switchTo(door.id))
                        generation.intValue++
                    }
                }
            }
        }
    }

    /** Switches front doors now, or asks first when a call is on (the switch ends it). */
    private fun switchDoor(door: FrontDoor, go: () -> Unit) {
        if (callIsLive()) askSwitch.value = door.name to go else go()
    }

    companion object {
        const val ACTION_CHANGE_SERVER = "com.seeyourai.app.CHANGE_SERVER"
        const val ACTION_RELOAD = "com.seeyourai.app.RELOAD"
        const val ACTION_OPEN_CHAT = "com.seeyourai.app.OPEN_CHAT"
    }
}
