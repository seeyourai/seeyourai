package com.seeyourai.app

import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.Spacer
import androidx.compose.foundation.layout.height
import androidx.compose.foundation.lazy.LazyColumn
import androidx.compose.foundation.lazy.items
import androidx.compose.material3.AlertDialog
import androidx.compose.material3.TextButton
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.safeDrawingPadding
import androidx.compose.foundation.text.KeyboardOptions
import androidx.compose.material3.Button
import androidx.compose.material3.OutlinedButton
import androidx.compose.material3.MaterialTheme
import androidx.compose.material3.OutlinedTextField
import androidx.compose.material3.Surface
import androidx.compose.material3.Text
import androidx.compose.runtime.Composable
import androidx.compose.runtime.getValue
import androidx.compose.runtime.key
import androidx.compose.runtime.mutableIntStateOf
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.setValue
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.text.input.ImeAction
import androidx.compose.ui.text.input.KeyboardType
import androidx.compose.ui.unit.dp

/**
 * [switcherSignal] opens the front-door switcher each time it changes (the launcher shortcut, from
 * MainActivity); the page's own way in is the bridge call `app.computers`.
 */
@Composable
fun App(store: ServerStore, switcherSignal: Int = 0, callLive: () -> Boolean = { false }, dark: Boolean = true) {
    SyaTheme(dark) {
        var doors by remember { mutableStateOf(store.load()) }
        var loadError by remember { mutableStateOf<String?>(null) }
        var attempt by remember { mutableIntStateOf(0) }
        var switcher by remember { mutableStateOf(false) }
        LaunchedEffect(switcherSignal) { if (switcherSignal > 0) switcher = true }
        var askSwitch by remember { mutableStateOf<FrontDoor?>(null) }
        val update = { new: FrontDoorList -> store.save(new); doors = new; loadError = null }
        var addFirst by remember { mutableStateOf(false) }
        // What the page's own Computers sheet asks for (Computers.kt); rename and remove wait for the person here, one at a time.
        val slot = remember { AskSlot() }
        val host = remember {
            object : ComputersHost {
                override fun doors() = doors
                override fun switchTo(id: String): Boolean {
                    val d = doors.doors.firstOrNull { it.id == id } ?: return false
                    if (id == doors.currentId) return true
                    if (callLive()) askSwitch = d else update(doors.switchTo(id))
                    return true
                }
                override fun move(id: String, by: Int): Boolean {
                    if (doors.doors.none { it.id == id }) return false
                    update(doors.move(id, by))
                    return true
                }
                override fun openAddScreen() { addFirst = true; switcher = true }
                override fun askRename(id: String, prefill: String, done: (Boolean) -> Unit) = slot.open(Ask.Rename(id, prefill, done))
                override fun askRemove(id: String, done: (Boolean) -> Unit) = slot.open(Ask.Remove(id, done))
            }
        }
        val current = doors.current
        when {
            current == null -> ConnectScreen(initial = "", onConnect = { url, name -> update(doors.add(name, url, makeCurrent = true)) })
            else -> Box(Modifier.fillMaxSize()) {
                // The page stays alive under the switcher (a call is not dropped by looking at the list).
                val error = loadError
                if (error != null) {
                    CantReachScreen(
                        url = current.url,
                        error = error,
                        onRetry = { loadError = null; attempt++ },
                        onChangeServer = { switcher = true },
                    )
                } else key(current.id, attempt) {
                    PlatformWebView(
                        url = current.url,
                        onChangeServer = { switcher = true },
                        onLoadError = { loadError = it },
                        modifier = Modifier.fillMaxSize().safeDrawingPadding(),
                        computers = host,
                    )
                }
                if (switcher) DoorsScreen(
                    doors = doors,
                    onSwitch = { id ->
                        if (callLive()) askSwitch = doors.doors.firstOrNull { it.id == id }
                        else { update(doors.switchTo(id)); switcher = false }
                    },
                    onChange = update,
                    onClose = { switcher = false; addFirst = false },
                    startAdding = addFirst,
                )
            }
        }
        when (val q = slot.current) {
            is Ask.Remove -> {
                val d = doors.doors.firstOrNull { it.id == q.id }
                if (d == null) { slot.close(); q.done(false) } else AlertDialog(
                    onDismissRequest = { slot.close(); q.done(false) },
                    title = { Text("Remove ${d.name} from this phone?") },
                    text = { Text("${nameFromUrl(d.url)}\n\nThe computer itself is not touched. You can add it again later.") },
                    confirmButton = { TextButton(onClick = { if (slot.canConfirm()) { slot.close(); update(doors.remove(q.id)); q.done(true) } }) { Text("Remove", color = MaterialTheme.colorScheme.error) } },
                    dismissButton = { TextButton(onClick = { slot.close(); q.done(false) }) { Text("Keep") } },
                )
            }
            is Ask.Rename -> {
                val d = doors.doors.firstOrNull { it.id == q.id }
                if (d == null) { slot.close(); q.done(false) } else {
                    var text by remember(q) { mutableStateOf(q.prefill) }
                    AlertDialog(
                        onDismissRequest = { slot.close(); q.done(false) },
                        title = { Text("Rename computer") },
                        text = {
                            Column(verticalArrangement = Arrangement.spacedBy(8.dp)) {
                                Text(nameFromUrl(d.url), style = MaterialTheme.typography.bodySmall, color = MaterialTheme.colorScheme.onSurfaceVariant)
                                OutlinedTextField(text, { text = it }, singleLine = true, label = { Text("Name") })
                            }
                        },
                        confirmButton = { TextButton(onClick = { if (slot.canConfirm()) { slot.close(); update(doors.edit(q.id, text, d.url, d.note)); q.done(true) } }) { Text("Save") } },
                        dismissButton = { TextButton(onClick = { slot.close(); q.done(false) }) { Text("Cancel") } },
                    )
                }
            }
            null -> {}
        }
        askSwitch?.let { d ->
            EndCallAndSwitchDialog(d.name, onConfirm = { askSwitch = null; update(doors.switchTo(d.id)); switcher = false }, onCancel = { askSwitch = null })
        }
    }
}

/** Switching front doors ends the call that is on: ask first. */
@Composable
fun EndCallAndSwitchDialog(name: String, onConfirm: () -> Unit, onCancel: () -> Unit, dark: Boolean = true) = SyaTheme(dark) {
    AlertDialog(
        onDismissRequest = onCancel,
        title = { Text("End the call and switch to $name?") },
        confirmButton = { TextButton(onClick = onConfirm) { Text("End call and switch") } },
        dismissButton = { TextButton(onClick = onCancel) { Text("Stay on this call") } },
    )
}

/** Accepts "host:4301" or a full URL; defaults to https. Returns null if unusable. */
fun normalizeUrl(input: String): String? = (checkDoorUrl(input) as? DoorUrl.Ok)?.url

@Composable
fun ConnectScreen(initial: String, onConnect: (url: String, name: String) -> Unit) {
    var text by remember { mutableStateOf(initial) }
    var error by remember { mutableStateOf<String?>(null) }
    val check = checkDoorUrl(text)
    val submit = {
        when (check) {
            is DoorUrl.Ok -> onConnect(check.url, "")
            is DoorUrl.Bad -> error = check.why
        }
    }
    Surface(Modifier.fillMaxSize()) {
        Column(
            Modifier.fillMaxSize().safeDrawingPadding().padding(24.dp),
            verticalArrangement = Arrangement.spacedBy(16.dp, Alignment.CenterVertically),
            horizontalAlignment = Alignment.CenterHorizontally,
        ) {
            Text("See Your AI", style = MaterialTheme.typography.headlineMedium)
            Text("Connect to your seeyourai dashboard", style = MaterialTheme.typography.bodyLarge)
            OutlinedTextField(
                value = text,
                onValueChange = { text = it; error = null },
                modifier = Modifier.fillMaxWidth(),
                singleLine = true,
                label = { Text("Dashboard URL") },
                placeholder = { Text("https://your-host:4301") },
                isError = error != null,
                supportingText = {
                    val warn = (check as? DoorUrl.Ok)?.takeIf { it.plainHttp }
                    when {
                        error != null -> Text(error!!)
                        warn != null -> Text(NOT_ENCRYPTED_WARNING, color = MaterialTheme.colorScheme.error)
                    }
                },
                keyboardOptions = KeyboardOptions(keyboardType = KeyboardType.Uri, imeAction = ImeAction.Go),
            )
            Button(onClick = submit, modifier = Modifier.fillMaxWidth()) { Text("Connect") }
        }
    }
}

/**
 * The saved front doors, over the page: tap one to switch to it, or edit, move, remove, add. Each
 * door keeps its own sign-in (cookies are per host). The address rules are [checkDoorUrl].
 */
@Composable
fun DoorsScreen(
    doors: FrontDoorList,
    onSwitch: (String) -> Unit,
    onChange: (FrontDoorList) -> Unit,
    onClose: () -> Unit,
    startAdding: Boolean = false,
) {
    // null = the list; a door = editing it; the empty-id door = adding one.
    var editing by remember { mutableStateOf<FrontDoor?>(if (startAdding) FrontDoor("", "", "", "") else null) }
    var confirmRemove by remember { mutableStateOf<String?>(null) }
    Surface(Modifier.fillMaxSize()) {
        val e = editing
        if (e != null) {
            DoorEditor(
                door = e,
                others = doors,
                onSave = { name, url, note ->
                    onChange(if (e.id.isEmpty()) doors.add(name, url, note) else doors.edit(e.id, name, url, note))
                    editing = null
                },
                onCancel = { editing = null },
            )
        } else Column(Modifier.fillMaxSize().safeDrawingPadding().padding(16.dp), verticalArrangement = Arrangement.spacedBy(8.dp)) {
            Row(Modifier.fillMaxWidth(), horizontalArrangement = Arrangement.SpaceBetween, verticalAlignment = Alignment.CenterVertically) {
                Text("Computers", style = MaterialTheme.typography.headlineSmall)
                TextButton(onClick = onClose) { Text("Close") }
            }
            LazyColumn(Modifier.weight(1f), verticalArrangement = Arrangement.spacedBy(8.dp)) {
                items(doors.doors, key = { it.id }) { d ->
                    val isCurrent = d.id == doors.currentId
                    val plain = (checkDoorUrl(d.url) as? DoorUrl.Ok)?.plainHttp == true
                    Surface(
                        tonalElevation = if (isCurrent) 4.dp else 1.dp,
                        shape = MaterialTheme.shapes.medium,
                        modifier = Modifier.fillMaxWidth(),
                    ) {
                        Column(Modifier.padding(12.dp)) {
                            Text(if (isCurrent) "${d.name}  (current)" else d.name, style = MaterialTheme.typography.titleMedium)
                            Text(d.url, style = MaterialTheme.typography.bodySmall, color = MaterialTheme.colorScheme.onSurfaceVariant)
                            if (d.note.isNotEmpty()) Text(d.note, style = MaterialTheme.typography.bodySmall)
                            if (plain) Text("Not encrypted", style = MaterialTheme.typography.labelSmall, color = MaterialTheme.colorScheme.error)
                            Row(horizontalArrangement = Arrangement.spacedBy(4.dp)) {
                                if (isCurrent) TextButton(onClick = onClose) { Text("Stay") }
                                else Button(onClick = { onSwitch(d.id) }) { Text("Switch") }
                                TextButton(onClick = { editing = d }) { Text("Edit") }
                                TextButton(onClick = { onChange(doors.move(d.id, -1)) }, enabled = doors.doors.first().id != d.id) { Text("Up") }
                                TextButton(onClick = { onChange(doors.move(d.id, 1)) }, enabled = doors.doors.last().id != d.id) { Text("Down") }
                            }
                            if (confirmRemove == d.id) Row(horizontalArrangement = Arrangement.spacedBy(4.dp), verticalAlignment = Alignment.CenterVertically) {
                                Text("Remove from this phone?", style = MaterialTheme.typography.bodySmall)
                                TextButton(onClick = { confirmRemove = null; onChange(doors.remove(d.id)) }) { Text("Remove") }
                                TextButton(onClick = { confirmRemove = null }) { Text("Keep") }
                            } else TextButton(onClick = { confirmRemove = d.id }) { Text("Remove") }
                        }
                    }
                }
            }
            Button(
                onClick = { editing = FrontDoor("", "", "", "") },
                enabled = doors.doors.size < MAX_DOORS,
                modifier = Modifier.fillMaxWidth(),
            ) { Text("Add a computer") }
        }
    }
}

@Composable
private fun DoorEditor(door: FrontDoor, others: FrontDoorList, onSave: (String, String, String) -> Unit, onCancel: () -> Unit) {
    var name by remember { mutableStateOf(door.name) }
    var url by remember { mutableStateOf(door.url) }
    var note by remember { mutableStateOf(door.note) }
    var shown by remember { mutableStateOf(false) }
    val check = checkDoorUrl(url)
    val duplicate = check is DoorUrl.Ok && others.doors.any { it.id != door.id && it.url.trimEnd('/').equals(check.url, ignoreCase = true) }
    Column(Modifier.fillMaxSize().safeDrawingPadding().padding(24.dp), verticalArrangement = Arrangement.spacedBy(12.dp)) {
        Text(if (door.id.isEmpty()) "Add a computer" else "Edit computer", style = MaterialTheme.typography.headlineSmall)
        OutlinedTextField(name, { name = it }, Modifier.fillMaxWidth(), singleLine = true, label = { Text("Name") }, placeholder = { Text("Home, Work box, Website") })
        OutlinedTextField(
            url, { url = it; shown = true }, Modifier.fillMaxWidth(), singleLine = true,
            label = { Text("Address") }, placeholder = { Text("https://demo-host:4301") },
            isError = shown && (check is DoorUrl.Bad || duplicate),
            supportingText = {
                when {
                    check is DoorUrl.Bad -> if (shown) Text(check.why)
                    duplicate -> Text("That computer is already in the list")
                    check is DoorUrl.Ok && check.plainHttp -> Text(NOT_ENCRYPTED_WARNING, color = MaterialTheme.colorScheme.error)
                }
            },
            keyboardOptions = KeyboardOptions(keyboardType = KeyboardType.Uri),
        )
        OutlinedTextField(note, { note = it }, Modifier.fillMaxWidth(), label = { Text("Note (optional)") }, maxLines = 3)
        Spacer(Modifier.height(4.dp))
        Row(horizontalArrangement = Arrangement.spacedBy(8.dp)) {
            Button(
                onClick = { if (check is DoorUrl.Ok && !duplicate) onSave(name, check.url, note) else shown = true },
                enabled = check is DoorUrl.Ok && !duplicate,
            ) { Text("Save") }
            OutlinedButton(onClick = onCancel) { Text("Cancel") }
        }
    }
}

/** The dashboard did not load: say so plainly, instead of the web view's own error page. */
@Composable
fun CantReachScreen(url: String, error: String, onRetry: () -> Unit, onChangeServer: () -> Unit) {
    Surface(Modifier.fillMaxSize()) {
        Column(
            Modifier.fillMaxSize().safeDrawingPadding().padding(24.dp),
            verticalArrangement = Arrangement.spacedBy(16.dp, Alignment.CenterVertically),
            horizontalAlignment = Alignment.CenterHorizontally,
        ) {
            Text("Can't reach $url", style = MaterialTheme.typography.headlineSmall)
            Text(
                "Is the computer on, and is this phone on the same network (or tailnet)?",
                style = MaterialTheme.typography.bodyLarge,
            )
            Text(error, style = MaterialTheme.typography.bodySmall, color = MaterialTheme.colorScheme.onSurfaceVariant)
            Button(onClick = onRetry, modifier = Modifier.fillMaxWidth()) { Text("Retry") }
            OutlinedButton(onClick = onChangeServer, modifier = Modifier.fillMaxWidth()) { Text("Switch computer") }
        }
    }
}
