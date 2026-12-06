package com.seeyourai.app

import androidx.compose.foundation.layout.Arrangement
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

@Composable
fun App(store: ServerStore) {
    MaterialTheme {
        var url by remember { mutableStateOf(store.load()) }
        var loadError by remember { mutableStateOf<String?>(null) }
        var attempt by remember { mutableIntStateOf(0) }
        val current = url
        val error = loadError
        val changeServer = { store.clear(); loadError = null; url = null }
        when {
            current == null -> ConnectScreen(initial = "", onConnect = { store.save(it); url = it })
            error != null -> CantReachScreen(
                url = current,
                error = error,
                onRetry = { loadError = null; attempt++ },
                onChangeServer = changeServer,
            )
            else -> key(attempt) {
                PlatformWebView(
                    url = current,
                    onChangeServer = changeServer,
                    onLoadError = { loadError = it },
                    modifier = Modifier.fillMaxSize().safeDrawingPadding(),
                )
            }
        }
    }
}

/** Accepts "host:4301" or a full URL; defaults to https. Returns null if unusable. */
fun normalizeUrl(input: String): String? {
    val t = input.trim()
    if (t.isEmpty() || t.contains(' ')) return null
    val withScheme = if (t.startsWith("http://") || t.startsWith("https://")) t else "https://$t"
    val host = withScheme.substringAfter("://").substringBefore('/').substringBefore(':')
    return if (host.isEmpty()) null else withScheme
}

@Composable
fun ConnectScreen(initial: String, onConnect: (String) -> Unit) {
    var text by remember { mutableStateOf(initial) }
    var error by remember { mutableStateOf(false) }
    val submit = {
        val n = normalizeUrl(text)
        if (n == null) error = true else onConnect(n)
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
                onValueChange = { text = it; error = false },
                modifier = Modifier.fillMaxWidth(),
                singleLine = true,
                label = { Text("Dashboard URL") },
                placeholder = { Text("https://your-host:4301") },
                isError = error,
                supportingText = if (error) {
                    { Text("Enter a URL like https://your-host:4301") }
                } else null,
                keyboardOptions = KeyboardOptions(keyboardType = KeyboardType.Uri, imeAction = ImeAction.Go),
            )
            Button(onClick = submit, modifier = Modifier.fillMaxWidth()) { Text("Connect") }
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
            OutlinedButton(onClick = onChangeServer, modifier = Modifier.fillMaxWidth()) { Text("Change server") }
        }
    }
}
