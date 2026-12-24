package com.seeyourai.app

/**
 * Notifications when a bot writes (capability `notify`): the parts with no Android in them, so the
 * host tests cover them. The service that holds the connection and the notifications themselves
 * are androidMain (MessageService.kt, MessageNotifier.kt).
 *
 * The app keeps one quiet connection to the dashboard it is connected to: a long poll of
 * GET /api/notify/feed (the server: src/commands/chat-feed.ts) with the web view's session cookie.
 * Nothing goes through anyone else's push service. [FeedPage] is what one answer says; [Inbox] is
 * what the notifications show; [Backoff] is how long to wait after a failure.
 */

/** One bot→human message, as the feed gives it. */
data class FeedItem(
    val seq: Long,
    val bot: String,
    val botLabel: String,
    val thread: String,
    val id: String,
    val ts: String,
    val text: String,
    /** "image", "file", "audio", "video", or null. */
    val attachment: String?,
    /** What the bot marked it: "low", "urgent" or null (normal; an older dashboard says nothing). */
    val priority: String? = null,
    /**
     * Not a message: "permission" (an agent asks to use a tool), "terminal" (it waits on a question in its terminal),
     * or either with "-closed" (the prompt ended: its notification goes). Null for a message. Only a dashboard that
     * was asked for them (`kinds=permission`) says it.
     */
    val kind: String? = null,
    /** Which prompt: the id its notification is replaced or removed by. */
    val pid: String? = null,
    /** The tool asked for ("permission"). */
    val tool: String? = null,
    /** Where tapping it goes, a page of this dashboard; null: where [chatPath] says. */
    val href: String? = null,
    /** The clone's title, when the message is from one of the bot's clones. */
    val threadLabel: String? = null,
)

const val KIND_PERMISSION = "permission"
const val KIND_TERMINAL = "terminal"
const val KIND_CLOSED_SUFFIX = "-closed"

/** Is this item an agent asking for something (or no longer), rather than a message? */
fun FeedItem.isNotice(): Boolean = (kind == KIND_PERMISSION || kind == KIND_TERMINAL || kind == KIND_PERMISSION + KIND_CLOSED_SUFFIX || kind == KIND_TERMINAL + KIND_CLOSED_SUFFIX) && !pid.isNullOrBlank()

/** The prompt ended, so its notification goes. */
fun FeedItem.isNoticeClosed(): Boolean = isNotice() && kind!!.endsWith(KIND_CLOSED_SUFFIX)

/** "<agent> wants to use <tool>", or "<agent> needs input in the terminal". */
fun noticeTitle(item: FeedItem): String = when (item.kind) {
    KIND_TERMINAL -> "${item.botLabel} needs input in the terminal"
    else -> "${item.botLabel} wants to use ${item.tool?.takeIf { it.isNotBlank() } ?: "a tool"}"
}

/** The short line under the title (the server cut it and took secrets out); a fixed line when there is none. */
fun noticeText(item: FeedItem): String = item.text.trim().ifEmpty { "Open its chat to see what it asks." }

/** What a notice's notification is posted and removed by: one per prompt. */
fun noticeTag(pid: String): String = "perm-$pid"

/** Where tapping a notice goes: the agent's chat (where its card is). A terminal question is answered in the terminal, which the chat links to. */
fun noticeBot(item: FeedItem): String = item.bot

/** How far the person has read one thread, on any of their devices: up to the message [id], written at [ts] (the dashboard's time, never this phone's). */
data class ReadMark(val bot: String, val thread: String, val id: String, val ts: String)

/**
 * Does [m] say that a message was read? The message itself, or one of the same thread written before it. Both times are the
 * dashboard's and are compared as text, so only when both have its one form; anything else is not known to be read, and stays.
 */
fun markCovers(m: ReadMark, thread: String, id: String, ts: String): Boolean =
    m.thread == thread && (m.id == id || (isFeedTime(m.ts) && isFeedTime(ts) && ts < m.ts))

/** "2026-01-01T12:00:00.000Z", the one form whose text sorts as its time. */
private fun isFeedTime(s: String): Boolean =
    s.length == 24 && s[10] == 'T' && s[23] == 'Z' && s.withIndex().all { (i, c) ->
        when (i) { 4, 7 -> c == '-'; 10 -> c == 'T'; 13, 16 -> c == ':'; 19 -> c == '.'; 23 -> c == 'Z'; else -> c in '0'..'9' }
    }

/** One answer of the feed. [reads]: what the person read since the last one, on any device (an older dashboard says nothing). */
data class FeedPage(val cursor: String, val items: List<FeedItem>, val reset: Boolean, val gap: Boolean, val reads: List<ReadMark> = emptyList())

/** Longest the app asks the dashboard to hold a read (the dashboard allows 240 s). */
const val FEED_WAIT_MS = 210_000L

/**
 * The app's own timeout for a held read: the hold and a wide margin. A busy dashboard can take 30 s
 * or more to start answering; with only 30 s spare every held read then timed out, was counted as an
 * error and asked again within seconds, so a slow dashboard cost the phone more than a fast one.
 */
const val FEED_READ_TIMEOUT_MS = (FEED_WAIT_MS + 120_000L).toInt()

/**
 * The shortest time from one ask to the next when an answer brings nothing. A dashboard holds an
 * empty read for [FEED_WAIT_MS], so this only matters when something answers early with nothing
 * (an older dashboard woken by a muted agent's line, a proxy that cuts long requests): without it
 * the phone would ask again at once, and on mobile data every ask wakes the radio for seconds.
 * Nothing is lost by waiting: the next ask starts from the cursor, so a message written meanwhile
 * comes with it.
 */
const val FEED_MIN_CYCLE_MS = 30_000L

/**
 * How long to wait before the next ask, after an answer that took [elapsedMs]. An empty answer, and
 * one that brought messages, both wait out [FEED_MIN_CYCLE_MS] from the start of the ask: an agent
 * that writes a line every few seconds would otherwise wake the phone (and its radio) once a line.
 * The first message after a quiet spell still comes at once (the held read was open for it); the
 * ones behind it come together, at most [FEED_MIN_CYCLE_MS] later. Only a fresh cursor asks at once.
 */
fun nextAskDelayMs(elapsedMs: Long, gotItems: Boolean, reset: Boolean): Long =
    if (reset) 0L else (FEED_MIN_CYCLE_MS - elapsedMs).coerceIn(0L, FEED_MIN_CYCLE_MS)

/**
 * With no usable network (none at all, or Android blocks this app's in Doze or battery saver),
 * there is no point trying: wait for the network to come back (Android says so, and that wakes the
 * wait at once), with this as a long safety net in case it never says.
 */
const val FEED_OFFLINE_WAIT_MS = 15L * 60_000

/** How long to wait after a failure: the [Backoff]'s turn, or, with no usable network, until it is back. */
fun retryDelayMs(backoffMs: Long, networkUsable: Boolean): Long =
    if (networkUsable) backoffMs else maxOf(backoffMs, FEED_OFFLINE_WAIT_MS)

/** The feed's address for a read after [cursor] (null: the first read) and [since] (the newest message notified). */
fun feedUrl(origin: String, cursor: String?, since: String?, waitMs: Long = FEED_WAIT_MS, notices: Boolean = false, reads: Boolean = false): String {
    val q = buildList {
        // Also the notices that an agent asks to use a tool (the dashboard sends them only to the owner's signed-in session).
        if (notices) add("kinds=permission")
        // Also what the person reads on their other devices: those notifications go. An older dashboard ignores it.
        if (reads) add("reads=1")
        if (cursor != null) add("cursor=${urlEncode(cursor)}")
        if (since != null) add("since=${urlEncode(since)}")
        if (cursor != null) add("waitMs=$waitMs") // the first read is answered at once anyway
    }
    return "$origin/api/notify/feed" + if (q.isEmpty()) "" else "?" + q.joinToString("&")
}

/** A feed answer, or null when it is not one (the app then waits and asks again). */
fun parseFeedPage(text: String): FeedPage? {
    val o = runCatching { parseJson(text) }.getOrNull() as? Map<*, *> ?: return null
    val cursor = o["cursor"] as? String ?: return null
    val items = (o["items"] as? List<*> ?: return null).mapNotNull { raw ->
        val i = raw as? Map<*, *> ?: return@mapNotNull null
        val bot = i["bot"] as? String ?: return@mapNotNull null
        val id = i["id"] as? String ?: return@mapNotNull null
        if (!BridgeDispatcher.validBot(bot) || id.isBlank()) return@mapNotNull null
        FeedItem(
            seq = (i["seq"] as? Number)?.toLong() ?: 0L,
            bot = bot,
            botLabel = (i["botLabel"] as? String)?.takeIf { it.isNotBlank() } ?: bot,
            thread = (i["thread"] as? String)?.takeIf { it.isNotBlank() } ?: "voice",
            id = id,
            ts = i["ts"] as? String ?: "",
            text = i["text"] as? String ?: "",
            attachment = i["attachment"] as? String,
            priority = (i["priority"] as? String)?.takeIf { it == PRIORITY_LOW || it == PRIORITY_URGENT },
            kind = (i["kind"] as? String)?.takeIf { it.length <= 32 },
            pid = (i["pid"] as? String)?.takeIf { it.length <= 200 },
            tool = (i["tool"] as? String)?.take(120),
            href = (i["href"] as? String)?.takeIf(::isPagePath),
            threadLabel = (i["threadLabel"] as? String)?.trim()?.take(120)?.takeIf { it.isNotEmpty() },
        )
    }
    val reads = (o["reads"] as? List<*>).orEmpty().mapNotNull { raw ->
        val r = raw as? Map<*, *> ?: return@mapNotNull null
        val bot = r["bot"] as? String ?: return@mapNotNull null
        val thread = r["thread"] as? String ?: return@mapNotNull null
        val id = r["id"] as? String ?: return@mapNotNull null
        if (!BridgeDispatcher.validBot(bot) || thread.isBlank() || id.isBlank()) return@mapNotNull null
        ReadMark(bot, thread, id, r["ts"] as? String ?: "")
    }
    return FeedPage(cursor, items, o["reset"] == true, o["gap"] == true, reads)
}

/** The body of POST /api/notify/read: the person has read each thread up to that message (the dashboard knows its time). */
fun readBody(marks: List<ReadMark>): String =
    jsonOf(mapOf("marks" to marks.map { mapOf("bot" to it.bot, "thread" to it.thread, "id" to it.id) }))

const val PRIORITY_LOW = "low"
const val PRIORITY_URGENT = "urgent"

/** How loud a notification channel is: the platform maps these to its own importance levels. */
enum class ChannelLevel { Quiet, Loud }

/** Where a notification of a bot's goes. [group] is Android's channel group ("Agents"). */
data class ChannelSpec(val id: String, val name: String, val description: String, val level: ChannelLevel, val group: String)

/** The one channel group the bots' channels live in; its name is what Android's settings show. */
const val CHANNEL_GROUP = "bots"
const val CHANNEL_GROUP_NAME = "Agents"

/** The shared channel for what can wait, and for the group's summary: no sound, no heads-up, nothing for the watch to vibrate about. */
val QUIET_CHANNEL = ChannelSpec("quiet", "Quiet messages", "Messages an agent marked as able to wait. No sound.", ChannelLevel.Quiet, CHANNEL_GROUP)

/**
 * The channel for a message. One channel per bot (named after it) so the person can tune each bot in
 * Android's own settings: sound, Do Not Disturb, whether the watch shows it. A second per bot for
 * what the bot marked urgent, which the person can let through Do Not Disturb on its own. A message
 * marked low goes to the shared quiet channel.
 */
fun channelFor(bot: String, label: String, priority: String?): ChannelSpec = when (priority) {
    PRIORITY_LOW -> QUIET_CHANNEL
    PRIORITY_URGENT -> ChannelSpec("urgent-$bot", "$label (urgent)", "Only what $label marks urgent. Allow this one through Do Not Disturb if you want it to.", ChannelLevel.Loud, CHANNEL_GROUP)
    else -> ChannelSpec("bot-$bot", label, "When $label writes to you.", ChannelLevel.Loud, CHANNEL_GROUP)
}

/** What a notification is made with (the platform side applies it): kept pure so the host tests can check it. */
data class NotifyPlan(
    val channel: ChannelSpec,
    /** Alert (sound, heads-up) rather than update silently. */
    val alert: Boolean,
    /** Kept off a paired watch. */
    val localOnly: Boolean,
)

/** A bot's message: bridged to a paired watch (never local-only); low priority is silent. */
fun planFor(bot: String, label: String, priority: String?): NotifyPlan =
    NotifyPlan(channelFor(bot, label, priority), alert = priority != PRIORITY_LOW, localOnly = false)

/** The app's "listening" line and "sign in again" line: about this phone only, never for a watch. */
val CONNECTION_PLAN = NotifyPlan(ChannelSpec("connection", "Connection", "The quiet line that shows the app is listening for messages.", ChannelLevel.Quiet, ""), alert = false, localOnly = true)

/** What a watch face can read: one line of at most [max] characters, cut at a word. */
fun watchText(text: String, max: Int = 90): String {
    val one = text.replace(Regex("\\s+"), " ").trim()
    if (one.length <= max) return one
    val cut = one.take(max - 1)
    val at = cut.lastIndexOf(' ')
    return (if (at > max / 2) cut.take(at) else cut).trimEnd(',', '.', ';', ':', ' ') + "…"
}

/** What a message says in its notification: its words, and what it carries ("Sent a picture"). */
fun messageText(item: FeedItem): String {
    val sent = when (item.attachment) {
        "image" -> "Sent a picture"
        "video" -> "Sent a video"
        "audio" -> "Sent a voice message"
        "file" -> "Sent a file"
        else -> null
    }
    val words = item.text.trim()
    return when {
        sent == null -> words.ifEmpty { "New message" }
        words.isEmpty() -> sent
        else -> "$sent: $words"
    }
}

/** The thread of a bot's own chat. */
const val MAIN_THREAD = "voice"

private val CLONE_THREAD = Regex("i-[a-f0-9]{8}")

/** Is this the thread of one of a bot's clones? Those have a page and a notification of their own; every other thread is the bot's. */
fun isCloneThread(thread: String): Boolean = CLONE_THREAD.matches(thread)

/** The page that shows a chat: the bot's (/talk?bot=<name>), or its clone's (/bot/<name>/clone/<id>). */
fun chatPath(bot: String, thread: String = MAIN_THREAD): String =
    if (isCloneThread(thread)) "/bot/${urlEncode(bot)}/clone/$thread" else "/talk?bot=${urlEncode(bot)}"

/** A path this app may open on its own dashboard: a page, never the API, another host or anything odd. */
fun isPagePath(path: String): Boolean =
    path.startsWith("/") && !path.startsWith("//") && !path.startsWith("/api/") && path.length <= 500 &&
        path.all { it in '!'..'~' && it != '\\' }

/** One chat: the bot's own (its name), or a clone's. What a notification is posted, replaced and removed by. */
fun chatKey(bot: String, thread: String): String = if (isCloneThread(thread)) "$bot/$thread" else bot

/** A bot's initials for its picture in a notification, when it has none: "helperbot" -> "H", "notes-bot" -> "NB". */
fun initials(name: String): String {
    val parts = name.split('-', '_', ' ', '.').filter { it.isNotBlank() }
    val letters = parts.take(2).mapNotNull { p -> p.firstOrNull { it.isLetterOrDigit() } }
    return letters.joinToString("").uppercase().ifEmpty { "?" }
}

/** A bot's colour, the same hue rule as the dashboard's (bot-identity.ts, FNV-1a of the name), as 0xAARRGGBB. */
fun botColor(name: String): Int {
    var h = 2166136261u
    for (c in name) {
        h = h xor c.code.toUInt()
        h *= 16777619u
    }
    return hslToArgb((h % 360u).toInt(), 0.62, 0.48)
}

/** HSL to 0xAARRGGBB (opaque). */
fun hslToArgb(hue: Int, s: Double, l: Double): Int {
    val c = (1 - kotlin.math.abs(2 * l - 1)) * s
    val hp = (((hue % 360) + 360) % 360) / 60.0
    val x = c * (1 - kotlin.math.abs(hp % 2 - 1))
    val (r1, g1, b1) = when {
        hp < 1 -> Triple(c, x, 0.0)
        hp < 2 -> Triple(x, c, 0.0)
        hp < 3 -> Triple(0.0, c, x)
        hp < 4 -> Triple(0.0, x, c)
        hp < 5 -> Triple(x, 0.0, c)
        else -> Triple(c, 0.0, x)
    }
    val m = l - c / 2
    fun ch(v: Double) = ((v + m) * 255).toInt().coerceIn(0, 255)
    return (0xFF shl 24) or (ch(r1) shl 16) or (ch(g1) shl 8) or ch(b1)
}

/**
 * What the message notifications show: one conversation per chat (a bot's, and each of its clones'), its last few messages, and the
 * rules for when nothing is shown. Main thread only (the service, the reply action and the screen
 * all use the one in NotifyHub).
 *
 *  - A chat that is open and on screen gets no notification: the page shows the message.
 *  - Opening a chat clears its notification ([viewing]); so do Mark as read and swiping it away.
 *  - What was read on another device goes ([read]); what came after it, and other chats, stay.
 *  - A message already shown (the same id, as after a reconnect) is not shown again.
 */
class Inbox(private val keepPerChat: Int = 6, private val rememberIds: Int = 300) {
    data class Message(val id: String, val text: String, val ts: String, val fromMe: Boolean, val priority: String? = null, val thread: String = MAIN_THREAD)

    data class Conversation(
        val bot: String, val label: String, val thread: String, val messages: List<Message>,
        /** The clone's title, when it is a clone's chat and the dashboard says it. */
        val threadLabel: String? = null,
        /** The page a tap opens. */
        val path: String = chatPath(bot, thread),
    ) {
        val key: String get() = chatKey(bot, thread)

        /** What the notification is titled: the agent, and which clone. */
        val title: String get() = if (threadLabel == null) label else "$label: $threadLabel"

        /** The bot's messages since the person last wrote here. */
        val unread: Int get() = messages.takeLastWhile { !it.fromMe }.size

        /** Up to where the person has read when they say they read what this shows: the newest message of each thread in it. */
        val shown: List<ReadMark>
            get() = messages.filter { !it.fromMe }.groupBy { it.thread }.map { (t, l) -> ReadMark(bot, t, l.last().id, l.last().ts) }

        /** The newest message's priority: what the notification is posted as. */
        val priority: String? get() = messages.lastOrNull()?.takeIf { !it.fromMe }?.priority
    }

    private val conversations = LinkedHashMap<String, Conversation>()
    private val seenIds = ArrayDeque<String>()
    private val seenSet = HashSet<String>()

    /** The chat that is open in the app (its [chatKey]; null: none), and whether the app is on screen. */
    var viewingChat: String? = null
        private set
    var foreground: Boolean = false
        private set

    private fun onScreen(key: String) = foreground && viewingChat == key

    /** New messages: the chats whose notification to post again (in the order they last wrote). */
    fun add(items: List<FeedItem>): List<Conversation> {
        val changed = LinkedHashSet<String>()
        for (item in items) {
            if (!remember(item.id)) continue
            val key = chatKey(item.bot, item.thread)
            if (onScreen(key)) continue
            val prev = conversations.remove(key)
            val msg = Message(item.id, messageText(item), item.ts, fromMe = false, priority = item.priority, thread = item.thread)
            conversations[key] = Conversation(item.bot, item.botLabel, item.thread, ((prev?.messages ?: emptyList()) + msg).takeLast(keepPerChat), item.threadLabel, item.href ?: chatPath(item.bot, item.thread))
            changed.remove(key)
            changed += key
        }
        return changed.mapNotNull { conversations[it] }
    }

    /** What a chat's notification does after [read]: post it again with what is left, or go. */
    data class Settled(val key: String, val left: Conversation?)

    /**
     * The person read these on another device: each message a mark covers goes, and the person's own lines before it. A chat
     * with nothing unread left goes whole. Only the chats that changed are returned.
     */
    fun read(marks: List<ReadMark>): List<Settled> {
        val out = LinkedHashMap<String, Settled>()
        for (m in marks) {
            val key = chatKey(m.bot, m.thread)
            val c = conversations[key] ?: continue
            // In the order they came: all of the thread up to the message named, or, when it is not here, those written before it.
            val at = c.messages.indexOfLast { !it.fromMe && it.thread == m.thread && it.id == m.id }
            val covered = c.messages.withIndex().filter { (i, x) -> !x.fromMe && x.thread == m.thread && (if (at >= 0) i <= at else markCovers(m, x.thread, x.id, x.ts)) }
            if (covered.isEmpty()) continue
            val gone = covered.map { it.index }.toSet()
            val last = gone.max()
            val left = c.messages.filterIndexed { i, x -> i !in gone && !(x.fromMe && i < last) }
            if (left.none { !it.fromMe }) {
                conversations.remove(key)
                out[key] = Settled(key, null)
            } else {
                val next = c.copy(messages = left)
                conversations[key] = next
                out[key] = Settled(key, next)
            }
        }
        return out.values.toList()
    }

    /** The person replied from the notification: their line joins the conversation. [from]: what its notification says of the chat, for when the app was closed since. */
    fun replied(from: Conversation, text: String, ts: String): Conversation {
        val prev = conversations.remove(from.key) ?: from
        val c = prev.copy(messages = (prev.messages + Message("me-$ts", text, ts, fromMe = true)).takeLast(keepPerChat))
        conversations[c.key] = c
        return c
    }

    /** Forget a chat's conversation (read, opened, or swiped away), by its [chatKey]. True if there was one to clear. */
    fun clear(key: String): Boolean = conversations.remove(key) != null

    fun clearAll() { conversations.clear() }

    fun conversation(key: String): Conversation? = conversations[key]

    /** Every conversation with a notification up, the most recent last. */
    fun active(): List<Conversation> = conversations.values.toList()

    /**
     * The page says which chat is open (its [chatKey], or null), and the activity whether it is on screen.
     * Returns the chat whose notification must go now (it just came on screen), if any.
     */
    fun viewing(key: String?, foreground: Boolean): String? {
        viewingChat = key
        this.foreground = foreground
        return if (key != null && foreground && clear(key)) key else null
    }

    private fun remember(id: String): Boolean {
        if (!seenSet.add(id)) return false
        seenIds.addLast(id)
        while (seenIds.size > rememberIds) seenSet.remove(seenIds.removeFirst())
        return true
    }
}

/**
 * How long to wait before asking again after a failure: 2 s, doubling, at most 5 minutes, each
 * spread by up to a fifth either way so that phones do not all come back at once. A success
 * starts it over.
 */
class Backoff(
    private val firstMs: Long = 2_000,
    private val maxMs: Long = 300_000,
    private val random: () -> Double = { kotlin.random.Random.nextDouble() },
) {
    private var failures = 0

    fun next(): Long {
        val base = (firstMs shl failures.coerceAtMost(20)).coerceAtMost(maxMs)
        if (base < maxMs) failures++
        val spread = (base * 0.2 * (random() * 2 - 1)).toLong()
        return (base + spread).coerceIn(firstMs / 2, maxMs)
    }

    fun reset() { failures = 0 }
}

/** What the connection is doing, for the ongoing notification and `notify.status`. */
enum class FeedState(val wire: String) {
    Off("off"), Connecting("connecting"), Connected("connected"), Retrying("retrying"),
    /** The dashboard refused the session: sign in again in the app (it starts again by itself then). */
    SignedOut("signed-out"),
    /** The dashboard has no feed (an older seeyourai). */
    Unsupported("unsupported");

    companion object { fun of(wire: String?): FeedState = entries.firstOrNull { it.wire == wire } ?: Off }
}

/** The line in the quiet "connected" notification. */
fun connectionText(state: FeedState, computer: String, retryInMs: Long? = null): String = when (state) {
    FeedState.Connected -> "Connected to $computer"
    FeedState.Retrying -> {
        val s = ((retryInMs ?: 0L) + 999) / 1000
        if (s >= 60) "Can't reach $computer. Trying again in ${(s + 59) / 60} min" else "Can't reach $computer. Trying again in ${s}s"
    }
    else -> "Connecting to $computer…"
}

/** "https://demo-host:4301/x" -> "demo-host": what the notifications call the computer. */
fun computerName(server: String): String =
    server.substringAfter("://").substringBefore('/').substringBefore('?').substringBefore(':').substringBefore('.').ifEmpty { "your computer" }

/** The page's side of notifications (capability `notify`), answered by the platform. Main thread. */
interface AppNotifications {
    /** {enabled, permission: "granted"|"off", state, computer, batteryLimited}. */
    fun status(): Map<String, Any?>
    /** Ask for the permission (Android 13+) if needed, then start. Replies with the status, or "denied". */
    fun enable(reply: (BridgeReply) -> Unit)
    fun disable(): Map<String, Any?>
    /** The chat open on the page (null: none). */
    /** The chat open on the page: a bot's ([thread] = [MAIN_THREAD]) or a clone's; null: none. */
    fun viewing(bot: String?, thread: String)
    /** Open Android's battery settings for the app; false when it could not. */
    fun battery(): Boolean
}

/** The `notify.*` messages (BridgeDispatcher sends them here). */
fun handleNotify(n: AppNotifications?, name: String, args: Map<String, Any?>, reply: (BridgeReply) -> Unit) {
    if (n == null) { reply(BridgeReply.Err("unsupported", "this app cannot notify")); return }
    when (name) {
        "notify.status" -> reply(BridgeReply.Ok(n.status()))
        "notify.enable" -> n.enable(reply)
        "notify.disable" -> reply(BridgeReply.Ok(n.disable()))
        "notify.viewing" -> {
            val bot = args["bot"]
            if (bot != null && (bot !is String || !BridgeDispatcher.validBot(bot))) {
                reply(BridgeReply.Err("bad-args", "notify.viewing needs {bot: <name> | null}")); return
            }
            n.viewing(bot as String?, (args["thread"] as? String)?.takeIf { it.isNotBlank() && it.length <= 100 } ?: MAIN_THREAD)
            reply(BridgeReply.Ok(emptyMap()))
        }
        "notify.battery" -> reply(BridgeReply.Ok(mapOf("opened" to n.battery())))
        else -> reply(BridgeReply.Err("unsupported", "the app does not know $name"))
    }
}

/** Percent-encoding for a query value or path piece: everything but A-Z a-z 0-9 - . _ ~ (UTF-8). */
fun urlEncode(s: String): String {
    val out = StringBuilder()
    for (b in s.encodeToByteArray()) {
        val c = b.toInt() and 0xFF
        val ch = c.toChar()
        if (ch in 'A'..'Z' || ch in 'a'..'z' || ch in '0'..'9' || ch == '-' || ch == '.' || ch == '_' || ch == '~') out.append(ch)
        else out.append('%').append("0123456789ABCDEF"[c shr 4]).append("0123456789ABCDEF"[c and 15])
    }
    return out.toString()
}

/**
 * A small JSON reader for the feed's answers (the app has no JSON library in shared code):
 * objects -> Map, arrays -> List, numbers -> Long or Double, strings, booleans, null.
 * Throws IllegalArgumentException on anything that is not JSON.
 */
fun parseJson(text: String): Any? {
    val p = JsonReader(text)
    val v = p.value()
    p.ws()
    require(p.i == text.length) { "trailing characters at ${p.i}" }
    return v
}

private class JsonReader(val s: String) {
    var i = 0
    fun ws() { while (i < s.length && s[i].isWhitespace()) i++ }
    fun value(): Any? {
        ws()
        require(i < s.length) { "unexpected end" }
        return when (val c = s[i]) {
            '{' -> obj()
            '[' -> arr()
            '"' -> str()
            't' -> word("true", true)
            'f' -> word("false", false)
            'n' -> word("null", null)
            else -> if (c == '-' || c.isDigit()) num() else throw IllegalArgumentException("unexpected '$c' at $i")
        }
    }
    private fun word(w: String, v: Any?): Any? {
        require(s.startsWith(w, i)) { "bad literal at $i" }
        i += w.length
        return v
    }
    private fun obj(): Map<String, Any?> {
        i++
        val m = LinkedHashMap<String, Any?>()
        ws()
        if (i < s.length && s[i] == '}') { i++; return m }
        while (true) {
            ws()
            require(i < s.length && s[i] == '"') { "expected a key at $i" }
            val k = str()
            ws()
            require(i < s.length && s[i] == ':') { "expected : at $i" }
            i++
            m[k] = value()
            ws()
            require(i < s.length) { "unexpected end" }
            when (s[i++]) {
                ',' -> continue
                '}' -> return m
                else -> throw IllegalArgumentException("expected , or } at ${i - 1}")
            }
        }
    }
    private fun arr(): List<Any?> {
        i++
        val l = ArrayList<Any?>()
        ws()
        if (i < s.length && s[i] == ']') { i++; return l }
        while (true) {
            l += value()
            ws()
            require(i < s.length) { "unexpected end" }
            when (s[i++]) {
                ',' -> continue
                ']' -> return l
                else -> throw IllegalArgumentException("expected , or ] at ${i - 1}")
            }
        }
    }
    private fun str(): String {
        i++
        val b = StringBuilder()
        while (true) {
            require(i < s.length) { "unterminated string" }
            val c = s[i++]
            when {
                c == '"' -> return b.toString()
                c == '\\' -> {
                    require(i < s.length) { "unterminated escape" }
                    when (val e = s[i++]) {
                        '"', '\\', '/' -> b.append(e)
                        'b' -> b.append('\b')
                        'f' -> b.append('\u000C')
                        'n' -> b.append('\n')
                        'r' -> b.append('\r')
                        't' -> b.append('\t')
                        'u' -> {
                            require(i + 4 <= s.length) { "short \\u escape" }
                            b.append(s.substring(i, i + 4).toInt(16).toChar())
                            i += 4
                        }
                        else -> throw IllegalArgumentException("bad escape \\$e")
                    }
                }
                else -> b.append(c)
            }
        }
    }
    private fun num(): Any {
        val start = i
        if (s[i] == '-') i++
        while (i < s.length && (s[i].isDigit() || s[i] in ".eE+-")) i++
        val t = s.substring(start, i)
        return t.toLongOrNull() ?: t.toDoubleOrNull() ?: throw IllegalArgumentException("bad number $t")
    }
}
