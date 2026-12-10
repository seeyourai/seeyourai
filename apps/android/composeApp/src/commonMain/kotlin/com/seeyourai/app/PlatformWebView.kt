package com.seeyourai.app

import androidx.compose.runtime.Composable
import androidx.compose.ui.Modifier

/**
 * Full-screen web view of the dashboard, with the `window.seeyourai` bridge (Bridge.kt)
 * offered to [url]'s origin only.
 * Android actual: android.webkit.WebView inside AndroidView.
 * TODO(iOS): actual backed by WKWebView via UIKitView (bridge: WKUserScript + message handler).
 *
 * [onLoadError]: the dashboard itself (the main frame) could not be loaded; the words say why.
 */
@Composable
expect fun PlatformWebView(
    url: String,
    onChangeServer: () -> Unit,
    onLoadError: (String) -> Unit,
    modifier: Modifier = Modifier,
    computers: ComputersHost? = null,
)
