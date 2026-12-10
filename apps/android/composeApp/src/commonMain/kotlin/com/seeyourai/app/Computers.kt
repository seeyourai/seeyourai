package com.seeyourai.app

import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.setValue
import kotlin.time.TimeSource

/**
 * The saved computers, for the dashboard's own Computers sheet (capability `computers` 2, Bridge.kt).
 * The page only draws; every change is made here. The calls that change what the app holds or trusts
 * are asked of the PERSON on a native dialog the page cannot tap: removing a computer, and renaming one
 * (the person types or confirms the name there). The page can never add one: `computers.add` only opens the
 * app's own add screen, where the person types the address. Switching to a saved computer and reordering touch
 * nothing that is not already saved. One question at a time: a second while one is open is refused ("busy"), and
 * a tap in the first [CONFIRM_DELAY_MS] after a question appears does nothing, so a page cannot swap one in under a tap.
 */
interface ComputersHost {
    fun doors(): FrontDoorList
    /** Switch to a saved computer (the app asks first when a call is on). False when there is no such computer. */
    fun switchTo(id: String): Boolean
    fun move(id: String, by: Int): Boolean
    /** Open the app's own add screen (the person types or scans the address there). */
    fun openAddScreen()
    /** Ask the person for a new name for door [id], the text box starting at [prefill]; [done] hears true when it was renamed. False: busy. */
    fun askRename(id: String, prefill: String, done: (Boolean) -> Unit): Boolean
    /** Ask the person whether to remove door [id]; [done] hears the answer. False: busy (another question is open). */
    fun askRemove(id: String, done: (Boolean) -> Unit): Boolean
}

/** A tap on a question's buttons counts only this long after it appeared. */
const val CONFIRM_DELAY_MS = 500L

/** A question the app asks the person, for the page's request. */
sealed interface Ask {
    val id: String
    class Remove(override val id: String, val done: (Boolean) -> Unit) : Ask
    class Rename(override val id: String, val prefill: String, val done: (Boolean) -> Unit) : Ask
}

/** The one question that may be open: a second is refused, and its buttons wait [CONFIRM_DELAY_MS]. */
class AskSlot(private val now: () -> Long = monotonicMillis()) {
    var current: Ask? by mutableStateOf(null)
        private set
    private var shownAt = 0L

    /** Open [ask]; false (and nothing changes) when one is open already. */
    fun open(ask: Ask): Boolean {
        if (current != null) return false
        current = ask
        shownAt = now()
        return true
    }

    /** Whether a tap on the open question's confirm button counts yet. */
    fun canConfirm(): Boolean = current != null && now() - shownAt >= CONFIRM_DELAY_MS

    fun close(): Ask? = current.also { current = null }
}

private fun monotonicMillis(): () -> Long {
    val start = TimeSource.Monotonic.markNow()
    return { start.elapsedNow().inWholeMilliseconds }
}

/** What the page is told about the list: names first, address, whether it is the current one. */
fun computersJson(list: FrontDoorList): Map<String, Any?> = mapOf(
    "current" to list.currentId,
    "max" to MAX_DOORS,
    "computers" to list.doors.map {
        mapOf(
            "id" to it.id, "name" to it.name, "url" to it.url, "current" to (it.id == list.currentId),
            "encrypted" to ((checkDoorUrl(it.url) as? DoorUrl.Ok)?.plainHttp != true),
        )
    },
)

private fun idArg(args: Map<String, Any?>): String? = (args["id"] as? String)?.takeIf { it.isNotEmpty() && it.length <= 64 }

/** The `computers.*` calls. Bad arguments are `bad-args`; a refusal by the person is `declined`. */
fun handleComputers(host: ComputersHost?, name: String, args: Map<String, Any?>, reply: (BridgeReply) -> Unit) {
    if (host == null) { reply(BridgeReply.Err("unsupported", "this app has no computer list for pages")); return }
    val now = { BridgeReply.Ok(computersJson(host.doors())) }
    when (name) {
        "computers.list" -> reply(now())
        "computers.switch" -> {
            val id = idArg(args) ?: return reply(BridgeReply.Err("bad-args", "computers.switch needs {id}"))
            if (host.doors().doors.none { it.id == id }) return reply(BridgeReply.Err("failed", "no such computer"))
            host.switchTo(id)
            reply(now())
        }
        "computers.rename" -> {
            val id = idArg(args) ?: return reply(BridgeReply.Err("bad-args", "computers.rename needs {id}"))
            val d = host.doors().doors.firstOrNull { it.id == id } ?: return reply(BridgeReply.Err("failed", "no such computer"))
            // The page may offer a name to start from; the person types or confirms it on the app's own dialog.
            val prefill = (args["name"] as? String)?.let { cleanLabel(it) }?.ifEmpty { null } ?: d.name
            val asked = host.askRename(id, prefill) { yes ->
                reply(if (yes) BridgeReply.Ok(computersJson(host.doors())) else BridgeReply.Err("declined", "the person said no"))
            }
            if (!asked) reply(BridgeReply.Err("busy", "another question is open"))
        }
        "computers.move" -> {
            val id = idArg(args) ?: return reply(BridgeReply.Err("bad-args", "computers.move needs {id, by}"))
            val by = (args["by"] as? Number)?.toInt()?.takeIf { it == -1 || it == 1 }
                ?: return reply(BridgeReply.Err("bad-args", "computers.move by is -1 or 1"))
            if (!host.move(id, by)) return reply(BridgeReply.Err("failed", "no such computer"))
            reply(now())
        }
        "computers.add" -> {
            // Never with an address from the page: it only opens the app's own add screen. Any args are ignored.
            if (host.doors().doors.size >= MAX_DOORS) return reply(BridgeReply.Err("failed", "the list is full"))
            host.openAddScreen()
            reply(BridgeReply.Ok(mapOf("opened" to true)))
        }
        "computers.remove" -> {
            val id = idArg(args) ?: return reply(BridgeReply.Err("bad-args", "computers.remove needs {id}"))
            if (host.doors().doors.none { it.id == id }) return reply(BridgeReply.Err("failed", "no such computer"))
            val asked = host.askRemove(id) { yes ->
                reply(if (yes) BridgeReply.Ok(computersJson(host.doors())) else BridgeReply.Err("declined", "the person said no"))
            }
            if (!asked) reply(BridgeReply.Err("busy", "another question is open"))
        }
        else -> reply(BridgeReply.Err("unsupported", "the app does not know $name"))
    }
}
