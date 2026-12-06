package com.seeyourai.app

import android.content.Context
import android.view.View
import android.webkit.WebView

/**
 * A WebView that can be told to keep running as if on screen. During a call the activity
 * stops when the screen goes off; a plain WebView then marks the page hidden, Chromium
 * throttles its timers to about once a second, and the page's own rule ends live talk.
 * While [keepVisible] is on, the window's visibility changes are reported as VISIBLE.
 */
class CallAwareWebView(context: Context) : WebView(context) {
    private var realWindowVisibility = View.VISIBLE

    var keepVisible: Boolean = false
        set(on) {
            if (field == on) return
            field = on
            // (The renderer's priority needs nothing: the default, IMPORTANT and not waived when
            // not visible, already holds while the app is a foreground service.)
            // Back to the truth: a call that ends with the screen off leaves a hidden page.
            if (!on && realWindowVisibility != View.VISIBLE) super.onWindowVisibilityChanged(realWindowVisibility)
        }

    override fun onWindowVisibilityChanged(visibility: Int) {
        realWindowVisibility = visibility
        super.onWindowVisibilityChanged(if (keepVisible) View.VISIBLE else visibility)
    }
}
