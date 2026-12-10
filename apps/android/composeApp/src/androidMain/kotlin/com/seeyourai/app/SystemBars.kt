package com.seeyourai.app

import android.app.Activity
import android.content.Context
import android.content.ContextWrapper
import android.graphics.Color
import android.graphics.drawable.ColorDrawable
import android.os.Build
import androidx.core.view.WindowCompat

/**
 * Makes the status and navigation bars part of the page: the window behind them is the page's own
 * edge colour (its `theme-color`, Bridge.kt) and their icons are dark on a light page, light on a dark
 * one. The app draws edge to edge, so the bars are transparent and the window shows through; the
 * padding that keeps content clear of them is `safeDrawingPadding` (App.kt). The last colour is kept,
 * so the next start paints the right one before the page has loaded.
 */
object SystemBars {
    private const val PREFS = "system-bars"
    private const val KEY = "argb"

    /** Paint [argb] (opaque) behind the bars of the activity [context] belongs to. Main thread. */
    fun apply(context: Context, argb: Int) {
        val activity = activityOf(context) ?: return
        val window = activity.window
        window.setBackgroundDrawable(ColorDrawable(argb))
        val light = barIsLight(argb)
        WindowCompat.getInsetsController(window, window.decorView).apply {
            isAppearanceLightStatusBars = light
            isAppearanceLightNavigationBars = light
        }
        if (Build.VERSION.SDK_INT >= 29) {
            // The grey scrim Android adds behind a 3-button navigation bar.
            window.isNavigationBarContrastEnforced = false
            window.isStatusBarContrastEnforced = false
        }
        window.statusBarColor = Color.TRANSPARENT
        window.navigationBarColor = Color.TRANSPARENT
        activity.getSharedPreferences(PREFS, Context.MODE_PRIVATE).edit().putInt(KEY, argb).apply()
    }

    /** True when the page's last edge colour was a dark one (the dashboard's default): the app's own screens follow it. */
    fun lastIsDark(context: Context): Boolean =
        !barIsLight(context.getSharedPreferences(PREFS, Context.MODE_PRIVATE).getInt(KEY, Color.BLACK))

    /** Before the page is up: the colour of last time, else white (the connect screens are light). */
    fun restore(activity: Activity) {
        val argb = activity.getSharedPreferences(PREFS, Context.MODE_PRIVATE).getInt(KEY, Color.WHITE)
        apply(activity, argb)
    }

    internal fun activityOf(context: Context): Activity? {
        var c: Context? = context
        while (c is ContextWrapper) {
            if (c is Activity) return c
            c = c.baseContext
        }
        return null
    }
}
