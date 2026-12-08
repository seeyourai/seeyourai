package com.seeyourai.app

import android.app.Activity
import android.content.Context
import android.graphics.Color
import android.view.View
import android.view.ViewGroup
import android.webkit.WebChromeClient
import android.widget.FrameLayout
import androidx.core.view.WindowCompat
import androidx.core.view.WindowInsetsCompat
import androidx.core.view.WindowInsetsControllerCompat

/**
 * Full screen for a page's video. A web view shows the player's full-screen button, and lets the
 * page's requestFullscreen() through, only when its WebChromeClient answers onShowCustomView: the
 * view it hands over is the video, and it is ours to put on screen. It goes over the whole window
 * (a black container on the decor view), the system bars are hidden (a swipe from the edge brings them
 * back for a moment) and come back on exit. [WebChromeClient.onHideCustomView] is the web view asking
 * to leave; [exit] is us leaving (the back button, the page going away).
 */
class FullscreenVideo(private val context: Context) {
    private var container: FrameLayout? = null
    private var callback: WebChromeClient.CustomViewCallback? = null

    val isShowing: Boolean get() = container != null

    /** Main thread. A second request while one is up replaces it. */
    fun show(view: View, done: WebChromeClient.CustomViewCallback) {
        val activity = SystemBars.activityOf(context)
        if (activity == null) { done.onCustomViewHidden(); return }
        exit()
        val box = FrameLayout(activity).apply {
            setBackgroundColor(Color.BLACK)
            addView(view, FrameLayout.LayoutParams(ViewGroup.LayoutParams.MATCH_PARENT, ViewGroup.LayoutParams.MATCH_PARENT))
        }
        (activity.window.decorView as ViewGroup).addView(
            box, FrameLayout.LayoutParams(ViewGroup.LayoutParams.MATCH_PARENT, ViewGroup.LayoutParams.MATCH_PARENT),
        )
        container = box
        callback = done
        bars(activity)?.apply {
            systemBarsBehavior = WindowInsetsControllerCompat.BEHAVIOR_SHOW_TRANSIENT_BARS_BY_SWIPE
            hide(WindowInsetsCompat.Type.systemBars())
        }
    }

    /** Leave full screen: the video goes back to the page, the bars come back. Safe when nothing is showing. */
    fun exit() {
        val box = container ?: return
        val done = callback
        container = null
        callback = null
        (box.parent as? ViewGroup)?.removeView(box)
        box.removeAllViews()
        SystemBars.activityOf(context)?.let { bars(it)?.show(WindowInsetsCompat.Type.systemBars()) }
        done?.onCustomViewHidden()
    }

    private fun bars(activity: Activity): WindowInsetsControllerCompat? =
        WindowCompat.getInsetsController(activity.window, activity.window.decorView)
}
