package com.seeyourai.app

/**
 * Whether the web view (the dashboard page) may keep running: only while the app is on screen, or
 * while a call is on (the call's page must keep the microphone and its answers going with the
 * screen off).
 *
 * Off screen the page is paused (WebView.onPause + pauseTimers): its timers, polls and redraws
 * stop. Without this, a page kept alive by the message service's foreground service went on
 * polling the dashboard every few seconds for hours in the background, on mobile data, while the
 * one connection that notifications need is the message service's own (MessageService.kt).
 * Coming back resumes it, and the app tells the page to read again (resume.ts).
 */
fun webViewRuns(onScreen: Boolean, inCall: Boolean): Boolean = onScreen || inCall
