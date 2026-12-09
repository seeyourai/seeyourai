package com.seeyourai.app

import android.content.Context

/**
 * A `seeyourai://open?url=...` link handed to the app (MainActivity): the decision is
 * [openLinkTarget] alone, against the dashboard this app is connected to. A page it accepts is
 * loaded by the web view on screen, or, if the app is just starting, when the web view first loads.
 * Anything else changes nothing: the app opens on its usual page. Main thread only.
 */
object OpenLinkHub {
    /** Loads a page in the web view on screen; null while there is none. */
    internal var openInView: ((String) -> Unit)? = null
    private var pending: String? = null

    /** From MainActivity, a cold start or a new intent: the page to show, if the link is acceptable. */
    fun handle(context: Context, uri: String?, doors: FrontDoorList, switchTo: (FrontDoor, () -> Unit) -> Unit) {
        if (uri == null) return
        // Any saved front door will do: the link opens on the door its page belongs to.
        val page = openLinkTarget(uri, doors.doors.map { it.url }) ?: return
        val door = doors.doorFor(page) ?: return
        // The page is kept only once the switch goes ahead (the person may be asked first, mid-call).
        if (door.id != doors.currentId) { switchTo(door) { pending = page }; return }
        val view = openInView
        if (view != null) view(page) else pending = page
    }

    /** The page to load when the web view first loads (the link started the app). */
    internal fun takePending(): String? = pending.also { pending = null }
}
