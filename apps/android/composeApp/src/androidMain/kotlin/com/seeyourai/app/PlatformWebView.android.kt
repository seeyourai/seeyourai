package com.seeyourai.app

import android.Manifest
import android.annotation.SuppressLint
import android.content.ActivityNotFoundException
import android.content.Intent
import android.content.pm.ApplicationInfo
import android.content.pm.PackageManager
import android.net.Uri
import android.net.http.SslError
import android.os.Build
import android.os.Handler
import android.os.Looper
import android.os.Message
import android.os.SystemClock
import android.util.Log
import android.view.View
import android.view.ViewGroup
import android.webkit.CookieManager
import android.webkit.PermissionRequest
import android.webkit.SslErrorHandler
import android.webkit.ValueCallback
import android.webkit.WebChromeClient
import android.webkit.WebResourceError
import android.webkit.WebResourceRequest
import android.webkit.WebView
import android.widget.Toast
import android.webkit.WebViewClient
import androidx.webkit.JavaScriptReplyProxy
import androidx.webkit.WebViewCompat
import androidx.webkit.WebViewFeature
import org.json.JSONArray
import org.json.JSONObject
import androidx.activity.compose.BackHandler
import androidx.activity.compose.rememberLauncherForActivityResult
import androidx.activity.result.PickVisualMediaRequest
import androidx.activity.result.contract.ActivityResultContracts
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.material3.AlertDialog
import androidx.compose.material3.Text
import androidx.compose.material3.TextButton
import androidx.compose.runtime.Composable
import androidx.compose.runtime.DisposableEffect
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.rememberUpdatedState
import androidx.compose.runtime.setValue
import androidx.compose.ui.Modifier
import androidx.compose.ui.platform.LocalContext
import androidx.compose.ui.viewinterop.AndroidView
import androidx.core.content.ContextCompat
import androidx.lifecycle.Lifecycle
import androidx.lifecycle.LifecycleEventObserver
import androidx.lifecycle.LifecycleOwner

@SuppressLint("SetJavaScriptEnabled")
@Composable
actual fun PlatformWebView(url: String, onChangeServer: () -> Unit, onLoadError: (String) -> Unit, modifier: Modifier, computers: ComputersHost?) {
    val context = LocalContext.current
    var canGoBack by remember { mutableStateOf(false) }
    val currentOnLoadError by rememberUpdatedState(onLoadError)
    val currentOnSwitcher by rememberUpdatedState(onChangeServer)

    // Mic: ONE question for everyone who needs RECORD_AUDIO (PermissionGate). On a fresh install the
    // page's getUserMedia and its call.start both need it within milliseconds; both wait for the
    // person's answer, so a grant starts the call with no second tap.
    val micGate = remember { PermissionGate(held = { micHeld(context) }) }
    val micLauncher = rememberLauncherForActivityResult(ActivityResultContracts.RequestPermission()) { granted ->
        micGate.answered(granted)
    }
    micGate.ask = { micLauncher.launch(Manifest.permission.RECORD_AUDIO) }

    // Notifications (Android 13+): asked for when a call starts; the call starts either way.
    var afterNotifications by remember { mutableStateOf<(() -> Unit)?>(null) }
    val notifyLauncher = rememberLauncherForActivityResult(ActivityResultContracts.RequestPermission()) {
        afterNotifications?.invoke()
        afterNotifications = null
    }
    val call = remember {
        val askNotifications: (() -> Unit) -> Unit = { then ->
            val needs = Build.VERSION.SDK_INT >= 33 &&
                ContextCompat.checkSelfPermission(context, Manifest.permission.POST_NOTIFICATIONS) != PackageManager.PERMISSION_GRANTED
            if (!needs) then() else {
                afterNotifications = then
                try { notifyLauncher.launch(Manifest.permission.POST_NOTIFICATIONS) } catch (e: Exception) { afterNotifications = null; then() }
            }
        }
        // A real Telecom call where the phone has Telecom; else 0.2.0's foreground-service call.
        CallController(
            FallbackCallPlatform(
                TelecomCallPlatform(context.applicationContext, micGate::request, askNotifications),
                AndroidCallPlatform(context.applicationContext, micGate::request, askNotifications),
            ),
            after = { ms, run -> Handler(Looper.getMainLooper()).postDelayed(run, ms) },
        )
    }
    // Updates from this dashboard (AppUpdater): asked once the first page has loaded (its session
    // cookie is then there), and whenever the page asks (app.checkUpdate).
    val updater = remember { AppUpdater(context.applicationContext, url) }
    var offer by remember { mutableStateOf<LatestBuild?>(null) }
    var updateStep by remember { mutableStateOf<AppUpdater.Step?>(null) }
    // Message notifications (capability notify, NotifyHub): asked for when the person turns them on.
    var afterNotifyPermission by remember { mutableStateOf<((Boolean) -> Unit)?>(null) }
    val notifyPermissionLauncher = rememberLauncherForActivityResult(ActivityResultContracts.RequestPermission()) { granted ->
        afterNotifyPermission?.invoke(granted)
        afterNotifyPermission = null
    }
    val notifications = remember {
        val app = context.applicationContext
        object : AppNotifications {
            override fun status() = NotifyHub.status(app)
            override fun enable(reply: (BridgeReply) -> Unit) {
                val start = {
                    if (NotifyHub.permissionHeld(app)) { NotifyHub.enable(app, url); reply(BridgeReply.Ok(NotifyHub.status(app))) }
                    else reply(BridgeReply.Err("denied", "notifications are off for this app in Android's settings"))
                }
                val ask = Build.VERSION.SDK_INT >= 33 &&
                    ContextCompat.checkSelfPermission(app, Manifest.permission.POST_NOTIFICATIONS) != PackageManager.PERMISSION_GRANTED
                if (!ask) { start(); return }
                afterNotifyPermission = { start() }
                try { notifyPermissionLauncher.launch(Manifest.permission.POST_NOTIFICATIONS) } catch (e: Exception) { afterNotifyPermission = null; start() }
            }
            override fun disable(): Map<String, Any?> { NotifyHub.disable(app); return NotifyHub.status(app) + mapOf("enabled" to false, "state" to "off") }
            override fun viewing(bot: String?, thread: String) {
                val resumed = (context as? LifecycleOwner)?.lifecycle?.currentState?.isAtLeast(Lifecycle.State.RESUMED) ?: true
                NotifyHub.viewing(app, bot?.let { chatKey(it, thread) }, resumed)
            }
            override fun battery() = NotifyHub.openBatterySettings(context)
        }
    }
    // The fingerprint for "Confirm it's you" (capability `auth`): a Keystore key for this computer's origin, signed with BiometricPrompt.
    val deviceKey = remember(url) {
        originOf(url)?.let { origin ->
            DeviceKey(
                activity = { context.findFragmentActivity() },
                origin = origin,
                computerName = { computers?.doors()?.current?.name ?: Uri.parse(origin).host ?: origin },
            )
        }
    }
    val dispatcher = remember(deviceKey) { BridgeDispatcher(call, updater, notifications, openSwitcher = { Handler(Looper.getMainLooper()).post { currentOnSwitcher() } }, computers = computers, auth = deviceKey) }
    /** The way back to the page's current document (from its hello). */
    var pageProxy by remember { mutableStateOf<JavaScriptReplyProxy?>(null) }

    // A page getUserMedia() request the web view withdrew (the page went away) while it waited.
    val withdrawn = remember { mutableSetOf<PermissionRequest>() }

    // File chooser for <input type=file> (camera, photo picker, or document picker).
    var fileCallback by remember { mutableStateOf<ValueCallback<Array<Uri>>?>(null) }
    /** Where the camera is saving the picture just asked for (a file in the cache, shared by FileProvider). */
    var cameraUri by remember { mutableStateOf<Uri?>(null) }
    fun finishFileChooser(uris: Array<Uri>?) {
        fileCallback?.onReceiveValue(uris)
        fileCallback = null
        cameraUri = null
    }
    val pickMediaLauncher = rememberLauncherForActivityResult(ActivityResultContracts.PickVisualMedia()) { uri ->
        finishFileChooser(uri?.let { arrayOf(it) })
    }
    val pickMultipleMediaLauncher = rememberLauncherForActivityResult(ActivityResultContracts.PickMultipleVisualMedia()) { uris ->
        finishFileChooser(if (uris.isEmpty()) null else uris.toTypedArray())
    }
    val fileLauncher = rememberLauncherForActivityResult(ActivityResultContracts.StartActivityForResult()) { result ->
        val camera = cameraUri
        val picked = if (result.resultCode == android.app.Activity.RESULT_OK) intentPickedUris(result.data) else null
        val out: Array<Uri>? = when {
            result.resultCode != android.app.Activity.RESULT_OK -> null // cancelled
            !picked.isNullOrEmpty() -> picked
            camera != null && cameraPictureTaken(context, camera) -> arrayOf(camera) // the camera answers with no data
            else -> null
        }
        finishFileChooser(out)
    }

    // A page video taken full screen (onShowCustomView below); back leaves it before it goes back a page.
    val fullscreen = remember { FullscreenVideo(context) }
    var inFullscreen by remember { mutableStateOf(false) }

    val webView = remember {
        // Debug builds: let chrome://inspect attach (adb), to look at the page.
        if (context.applicationInfo.flags and ApplicationInfo.FLAG_DEBUGGABLE != 0) {
            WebView.setWebContentsDebuggingEnabled(true)
        }
        CallAwareWebView(context).apply webView@{
            // MATCH_PARENT, not AndroidView's default WRAP_CONTENT: a WebView whose
            // height is wrap_content lays the page out at height 0 (it expects to
            // grow to fit), so every vh/dvh unit is 0 and the Talk orb vanished.
            layoutParams = ViewGroup.LayoutParams(ViewGroup.LayoutParams.MATCH_PARENT, ViewGroup.LayoutParams.MATCH_PARENT)
            settings.javaScriptEnabled = true
            settings.domStorageEnabled = true
            settings.mediaPlaybackRequiresUserGesture = false
            settings.allowFileAccess = false
            settings.allowContentAccess = true
            // target="_blank" and window.open: onCreateWindow below sends the URL through linkTarget.
            settings.setSupportMultipleWindows(true)
            settings.javaScriptCanOpenWindowsAutomatically = true
            CookieManager.getInstance().apply {
                setAcceptCookie(true)
                setAcceptThirdPartyCookies(this@webView, false)
            }
            installAttachmentDownloads(this, url) { openOutside(context, it) }
            installBridge(this, url, dispatcher, onHello = { proxy ->
                // A new document while a call is on: the page that owned the call is gone.
                if (call.state != CallState.Idle) call.endedNatively(EndReason.PAGE_RELOADED)
                pageProxy = proxy
            }, onBars = { argb ->
                // The page's edge colour: behind the system bars, and while the page paints.
                SystemBars.apply(context, argb)
                setBackgroundColor(argb)
            })
            // The first load's deadline: a dashboard that takes the connection and never answers raises no
            // error, so after FIRST_PAGE_DEADLINE_MS with nothing shown the "can't reach" screen (Retry) is shown.
            var firstShown = false
            var firstFailed = false
            var firstStartedAt = 0L
            webViewClient = object : WebViewClient() {
                override fun onPageCommitVisible(view: WebView, url: String?) { firstShown = true }
                override fun onPageFinished(view: WebView, url: String?) {
                    if (url != null && url != "about:blank") firstShown = true
                    canGoBack = view.canGoBack()
                    CookieManager.getInstance().flush()
                    updater.pageLoaded() // until the dashboard answers once (not a sign-in page's 403)
                    NotifyHub.pageLoaded(context.applicationContext, url ?: return) // the session, for the message service
                }
                override fun onReceivedError(view: WebView, request: WebResourceRequest, error: WebResourceError) {
                    if (request.isForMainFrame) firstFailed = true
                    if (request.isForMainFrame) currentOnLoadError(error.description?.toString() ?: "error ${error.errorCode}")
                }
                override fun onReceivedSslError(view: WebView, handler: SslErrorHandler, error: SslError) {
                    handler.cancel() // never proceed past a bad certificate
                    if (originOf(error.url ?: "") == originOf(url)) currentOnLoadError("its certificate is not trusted")
                }
                // A person's tap on a link: the dashboard stays here, any other site opens in the
                // system's browser (mail, phone and map links in their apps), and nothing else is
                // handed on. Redirects (sign-in bounces) and taps in sub-frames are left alone, and
                // so is an external address reached by a script with no tap behind it.
                override fun shouldOverrideUrlLoading(view: WebView, request: WebResourceRequest): Boolean {
                    if (!request.isForMainFrame || request.isRedirect) return false
                    val target = linkTarget(request.url.toString(), listOf(url))
                    return when {
                        target == LinkTarget.InApp -> false
                        target == LinkTarget.Block -> true
                        !request.hasGesture() -> false
                        else -> { openOutside(context, request.url.toString()); true }
                    }
                }
                override fun doUpdateVisitedHistory(view: WebView, url: String?, isReload: Boolean) {
                    canGoBack = view.canGoBack()
                }
            }
            webChromeClient = object : WebChromeClient() {
                // The video's full-screen button (and requestFullscreen): without these two the web
                // view hides the button, so a clip could only be watched inside its message.
                override fun onShowCustomView(view: View, callback: CustomViewCallback) {
                    fullscreen.show(view, callback)
                    inFullscreen = fullscreen.isShowing
                }
                override fun onHideCustomView() {
                    fullscreen.exit()
                    inFullscreen = false
                }
                // A new-window link (target="_blank", window.open): the same decision as a plain tap.
                // The web view hands over a blank window that then reports its first address; the
                // dashboard's own pages load here in the app, others go to the browser.
                override fun onCreateWindow(view: WebView, isDialog: Boolean, isUserGesture: Boolean, resultMsg: Message): Boolean {
                    val transport = resultMsg.obj as? WebView.WebViewTransport ?: return false
                    val main = view
                    val temp = WebView(view.context)
                    var handled = false
                    fun route(link: String?) {
                        if (handled || link.isNullOrBlank() || link == "about:blank") return
                        handled = true
                        when (linkTarget(link, listOf(url))) {
                            LinkTarget.InApp -> main.post { main.loadUrl(link) }
                            LinkTarget.External -> if (isUserGesture) openOutside(view.context, link)
                            LinkTarget.Block -> Unit
                        }
                        temp.post { temp.destroy() }
                    }
                    temp.webViewClient = object : WebViewClient() {
                        override fun shouldOverrideUrlLoading(v: WebView, r: WebResourceRequest): Boolean { route(r.url.toString()); return true }
                        override fun onPageStarted(v: WebView, u: String?, favicon: android.graphics.Bitmap?) { v.stopLoading(); route(u) }
                    }
                    transport.webView = temp
                    resultMsg.sendToTarget()
                    return true
                }
                override fun onPermissionRequest(request: PermissionRequest) {
                    if (!request.resources.contains(PermissionRequest.RESOURCE_AUDIO_CAPTURE)) {
                        request.deny(); return
                    }
                    // Held: granted at once. Not yet: the request waits for the person's answer
                    // (never denied while the question is up), together with a call.start that
                    // needs it too.
                    micGate.request { granted ->
                        if (withdrawn.remove(request)) return@request
                        if (granted) request.grant(arrayOf(PermissionRequest.RESOURCE_AUDIO_CAPTURE)) else request.deny()
                    }
                }
                override fun onPermissionRequestCanceled(request: PermissionRequest) {
                    if (micGate.asking) withdrawn += request
                }
                override fun onShowFileChooser(
                    view: WebView,
                    callback: ValueCallback<Array<Uri>>,
                    params: FileChooserParams,
                ): Boolean {
                    fileCallback?.onReceiveValue(null)
                    fileCallback = callback
                    cameraUri = null
                    val multiple = params.mode == FileChooserParams.MODE_OPEN_MULTIPLE
                    return try {
                        when (val route = fileChooserRoute(params.acceptTypes.toList(), params.isCaptureEnabled, multiple)) {
                            FileChooserRoute.Camera -> {
                                val camera = cameraIntent(view.context) ?: run {
                                    fileCallback = null
                                    return false
                                }
                                cameraUri = camera.second
                                fileLauncher.launch(camera.first)
                            }
                            is FileChooserRoute.PhotoPicker -> {
                                val mediaType = when (route.kind) {
                                    VisualMediaKind.ImageOnly -> ActivityResultContracts.PickVisualMedia.ImageOnly
                                    VisualMediaKind.VideoOnly -> ActivityResultContracts.PickVisualMedia.VideoOnly
                                    VisualMediaKind.ImageAndVideo -> ActivityResultContracts.PickVisualMedia.ImageAndVideo
                                }
                                val request = PickVisualMediaRequest(mediaType)
                                if (route.multiple) pickMultipleMediaLauncher.launch(request)
                                else pickMediaLauncher.launch(request)
                            }
                            is FileChooserRoute.Document -> {
                                fileLauncher.launch(documentPickerIntent(route))
                            }
                        }
                        true
                    } catch (e: Exception) {
                        Log.w(TAG, "could not open the file chooser: ${e.message}")
                        cameraUri = null
                        fileCallback = null
                        false
                    }
                }
            }
            // Load only once the view has a real size. Loaded while still 0x0
            // (created in remember, before layout), the page's viewport height
            // stays 0 and anything sized in vh/dvh (the Talk orb) collapses.
            var loaded = false
            addOnLayoutChangeListener { v, l, t, r, b, _, _, _, _ ->
                if (!loaded && r - l > 0 && b - t > 0) {
                    loaded = true
                    // Started by a message notification's tap: that chat.
                    val chat = NotifyHub.takePendingChat()?.let { page -> originOf(url)?.let { it + page } }
                    // Started by a seeyourai://open link: that page (OpenLinkHub already checked it).
                    v.post {
                        firstStartedAt = SystemClock.elapsedRealtime()
                        loadUrl(chat ?: OpenLinkHub.takePending() ?: url)
                        v.postDelayed({
                            if (firstPageTimedOut(firstStartedAt, SystemClock.elapsedRealtime(), firstShown, firstFailed)) {
                                firstFailed = true
                                currentOnLoadError(FIRST_PAGE_TIMEOUT_MESSAGE)
                            }
                        }, FIRST_PAGE_DEADLINE_MS)
                    }
                }
            }
        }
    }

    /**
     * An event to the page's current document: the one place the app speaks first. Main thread
     * only (CallHub moves Telecom's reports there). A failure is logged, never swallowed.
     */
    fun toPage(event: String, data: Map<String, Any?>) {
        val p = pageProxy ?: run { Log.w(TAG, "no page to tell $event"); return }
        try { p.postMessage(eventJson(event, data)) } catch (e: Exception) { Log.w(TAG, "could not tell the page $event: ${e.message}") }
    }

    fun handleUpdateStep(step: AppUpdater.Step) {
        updateStep = step
        when (step) {
            AppUpdater.Step.Downloading -> toPage("app.install", installEventToPage("downloading"))
            AppUpdater.Step.NeedsPermission -> Unit // Settings is opening; ON_RESUME resolves it
            AppUpdater.Step.Installing -> toPage("app.install", installEventToPage("installing"))
            is AppUpdater.Step.Failed -> toPage("app.install", installEventToPage("failed", step.why))
        }
    }

    DisposableEffect(webView) {
        // Ended by the OS (Hang up in the notification, the service gone): tell the page.
        call.onEndedNatively = { reason -> toPage("call.ended", mapOf("reason" to reason)) }
        // While a call is on, the page runs as if on screen (see CallAwareWebView).
        call.onStateChange = { s -> webView.keepVisible = s != CallState.Idle }
        CallHub.onNativeEnd = { reason -> call.endedNatively(reason) }
        // call.audio (where the sound is) and call.mute (the notification's Mute) to the page.
        call.onPageEvent = { event, data -> toPage(event, data) }
        CallHub.controller = call
        // A message notification tapped while the app is open: its chat (not in the middle of a call,
        // which a new page would end; the notification is cleared either way).
        NotifyHub.openInView = { page ->
            val origin = originOf(url)
            if (origin != null && call.state == CallState.Idle) webView.loadUrl(origin + page)
        }
        // A seeyourai://open link while the app is open: that page, likewise not in the middle of a call.
        OpenLinkHub.openInView = { page -> if (call.state == CallState.Idle) webView.loadUrl(page) }
        NotifyHub.onChange = { toPage("notify.status", NotifyHub.status(context.applicationContext)) }
        // A newer build: the app's own prompt (unless Later was said within a day), and the page
        // hears it either way (app.update).
        updater.onOffer = { build ->
            if (build != null && build != offer) updateStep = null
            offer = updater.question.afterCheck(offer, build)
            toPage("app.update", updateToPage(build, updater.installedVersion()))
        }
        AppUpdater.onFailure = { why -> handleUpdateStep(AppUpdater.Step.Failed(why)) }
        // The page's Update (app.install): the same prompt and flow as its Update button, shown
        // again if Later had closed it.
        updater.onInstall = { build ->
            offer = build
            updateStep = null
            updater.install(build, ::handleUpdateStep)
        }
        // Foreground and background: a confirmation Android could not show while away, and the
        // 6-hourly re-check.
        val lifecycle = (context as? LifecycleOwner)?.lifecycle
        val watch = LifecycleEventObserver { _, e ->
            when (e) {
                // Off screen: pause the page (unless a call is on), so nothing but the message service's one
                // connection runs in the background (Background.kt).
                Lifecycle.Event.ON_START -> webView.onScreen = true
                Lifecycle.Event.ON_STOP -> webView.onScreen = false
                Lifecycle.Event.ON_RESUME -> {
                    webView.onScreen = true
                    AppUpdater.resumed(context); updater.resumeInstall(); updater.foreground(); NotifyHub.foreground(context.applicationContext, true)
                    // A Compose-hosted WebView is never told the app is back: wake it, then tell the page
                    // (on every resume; it is cheap) so it re-reads and renews its socket without a reload.
                    webView.onResume()
                    webView.resumeTimers()
                    resumeScriptFor(url, webView.url)?.let { webView.evaluateJavascript(it, null) }
                }
                Lifecycle.Event.ON_PAUSE -> { AppUpdater.foreground = false; NotifyHub.foreground(context.applicationContext, false) }
                else -> Unit
            }
        }
        lifecycle?.addObserver(watch)
        onDispose {
            lifecycle?.removeObserver(watch)
            updater.onOffer = null
            NotifyHub.openInView = null
            OpenLinkHub.openInView = null
            NotifyHub.onChange = null
            updater.onInstall = null
            AppUpdater.onFailure = null
            if (CallHub.onNativeEnd != null) CallHub.onNativeEnd = null
            if (CallHub.controller === call) CallHub.controller = null
            call.end()
            CookieManager.getInstance().flush()
            webView.destroy()
        }
    }

    BackHandler(enabled = inFullscreen) { fullscreen.exit(); inFullscreen = false }
    DisposableEffect(fullscreen) { onDispose { fullscreen.exit() } }
    BackHandler(enabled = canGoBack && !inFullscreen) { webView.goBack() }

    // No overlay of our own: it covered the page's buttons. Reload and Change
    // server are launcher shortcuts (long-press the app icon); see MainActivity.
    Box(modifier) {
        AndroidView(factory = { webView }, modifier = Modifier.fillMaxSize())
    }

    offer?.let { build ->
        UpdatePrompt(
            build,
            updateStep,
            onUpdate = { updater.install(build, ::handleUpdateStep) },
            onLater = {
                // Close on "Installing…" is not a Later: that install may still be half done.
                if (updateStep != AppUpdater.Step.Installing) updater.question.later()
                updater.cancelPendingPermission()
                offer = null
                updateStep = null
                toPage("app.install", installEventToPage("idle"))
            },
        )
    }
}

/** "Update available: <version>", with Update and Later; then what the update is doing. */
@Composable
private fun UpdatePrompt(build: LatestBuild, step: AppUpdater.Step?, onUpdate: () -> Unit, onLater: () -> Unit) {
    // Only the download holds the dialog: once handed to Android, no answer may ever come (its
    // confirmation left with Home), so Close is always there.
    val working = step == AppUpdater.Step.Downloading
    AlertDialog(
        onDismissRequest = { if (!working) onLater() },
        title = { Text("Update available: ${build.versionName}") },
        text = {
            Text(
                when (step) {
                    null -> "Your dashboard has a newer version of this app. Updating closes the app; open it again afterwards."
                    AppUpdater.Step.Downloading -> "Downloading…"
                    AppUpdater.Step.NeedsPermission -> "Android needs your permission for this app to install updates. Turn on \"Allow from this source\", come back, and tap Update again."
                    AppUpdater.Step.Installing -> "Installing… Android may ask you to confirm. The app closes when it is done. If nothing happens, close this; the app offers the update again later."
                    is AppUpdater.Step.Failed -> "The update did not install: ${step.why}"
                },
            )
        },
        confirmButton = {
            if (step == AppUpdater.Step.Installing) TextButton(onClick = onLater) { Text("Close") }
            else if (!working) TextButton(onClick = onUpdate) { Text(if (step is AppUpdater.Step.Failed) "Try again" else "Update") }
        },
        dismissButton = { if (!working && step != AppUpdater.Step.Installing) TextButton(onClick = onLater) { Text("Later") } },
    )
}

/**
 * `window.seeyourai` for [url]'s origin only (plan §3.5): a document-start script and a web
 * message listener, both limited to that origin, so no other page loaded in the view (a link
 * followed elsewhere) sees the bridge. Without the androidx.webkit features there is no
 * bridge, and the page treats the app as a plain browser.
 */
private fun installBridge(
    webView: WebView,
    url: String,
    dispatcher: BridgeDispatcher,
    onHello: (JavaScriptReplyProxy) -> Unit,
    onBars: (Int) -> Unit,
) {
    val origin = originOf(url) ?: return
    if (!WebViewFeature.isFeatureSupported(WebViewFeature.WEB_MESSAGE_LISTENER) ||
        !WebViewFeature.isFeatureSupported(WebViewFeature.DOCUMENT_START_SCRIPT)
    ) {
        Log.w(TAG, "no bridge: this WebView lacks document-start scripts or message listeners")
        return
    }
    val rules = setOf(origin)
    try {
        WebViewCompat.addWebMessageListener(webView, BRIDGE_NATIVE_NAME, rules) { _, message, sourceOrigin, isMainFrame, proxy ->
            if (!isMainFrame) return@addWebMessageListener
            val m = runCatching { JSONObject(message.data ?: "") }.getOrNull() ?: return@addWebMessageListener
            if (m.has("hello")) { onHello(proxy); return@addWebMessageListener }
            if (m.has("bars")) { parseBarColor(m.optString("bars"))?.let(onBars); return@addWebMessageListener }
            val id = m.opt("id") as? Number ?: return@addWebMessageListener
            val name = m.optString("name", "")
            val args = (m.opt("args") as? JSONObject)?.let(::toMap) ?: emptyMap()
            // The fingerprint is for the saved computer's own page only: the listener's rules say so, and it is checked again here.
            if (name.startsWith("auth.") && !authSourceAllowed(sourceOrigin.toString(), origin)) {
                runCatching { proxy.postMessage(replyJson(id, BridgeReply.Err("unsupported", "the fingerprint is only for this computer's own page"))) }
                return@addWebMessageListener
            }
            dispatcher.handle(name, args) { reply -> runCatching { proxy.postMessage(replyJson(id, reply)) } }
        }
        val shellVersion = runCatching {
            webView.context.packageManager.getPackageInfo(webView.context.packageName, 0).versionName
        }.getOrNull() ?: SHELL_VERSION
        WebViewCompat.addDocumentStartJavaScript(webView, bridgeScript(shellVersion = shellVersion), rules)
    } catch (e: Exception) {
        Log.w(TAG, "no bridge: ${e.message}")
    }
}

/** The activity behind a (possibly wrapped) context, when it can show the fingerprint prompt. */
private fun android.content.Context.findFragmentActivity(): androidx.fragment.app.FragmentActivity? {
    var c: android.content.Context? = this
    while (c is android.content.ContextWrapper) {
        if (c is androidx.fragment.app.FragmentActivity) return c
        c = c.baseContext
    }
    return null
}

private fun toMap(o: JSONObject): Map<String, Any?> =
    o.keys().asSequence().associateWith { k -> plain(o.opt(k)) }

private fun plain(v: Any?): Any? = when (v) {
    null, JSONObject.NULL -> null
    is JSONObject -> toMap(v)
    is JSONArray -> (0 until v.length()).map { plain(v.opt(it)) }
    else -> v
}

/** Opens [link] in whatever app the system picks (the browser for a web address); a short note if none can. */
private fun openOutside(context: android.content.Context, link: String) {
    val intent = Intent(Intent.ACTION_VIEW, Uri.parse(link))
        .addCategory(Intent.CATEGORY_BROWSABLE)
        .addFlags(Intent.FLAG_ACTIVITY_NEW_TASK)
    try {
        context.startActivity(intent)
    } catch (e: ActivityNotFoundException) {
        Toast.makeText(context, "No app can open this link", Toast.LENGTH_SHORT).show()
    }
}

private const val TAG = "seeyourai"

/** The camera's intent, and the cache file (shared through FileProvider) it will save the picture to; null if there is no file to give it. */
private fun cameraIntent(context: android.content.Context): Pair<Intent, Uri>? = try {
    val dir = java.io.File(context.cacheDir, "camera").apply { mkdirs() }
    val file = java.io.File.createTempFile("photo_", ".jpg", dir)
    val uri = androidx.core.content.FileProvider.getUriForFile(context, "${context.packageName}.files", file)
    val intent = Intent(android.provider.MediaStore.ACTION_IMAGE_CAPTURE)
        .putExtra(android.provider.MediaStore.EXTRA_OUTPUT, uri)
        .addFlags(Intent.FLAG_GRANT_WRITE_URI_PERMISSION or Intent.FLAG_GRANT_READ_URI_PERMISSION)
    intent to uri
} catch (e: Exception) {
    Log.w(TAG, "no camera file: ${e.message}")
    null
}

/** True if the camera wrote something to [uri] (an empty file means it was not used). */
private fun cameraPictureTaken(context: android.content.Context, uri: Uri): Boolean =
    try { context.contentResolver.openAssetFileDescriptor(uri, "r")?.use { it.length > 0 } ?: false } catch (e: Exception) { false }

private fun documentPickerIntent(route: FileChooserRoute.Document): Intent =
    Intent(Intent.ACTION_OPEN_DOCUMENT).apply {
        addCategory(Intent.CATEGORY_OPENABLE)
        when (route.mimeTypes.size) {
            0 -> type = "*/*"
            1 -> type = route.mimeTypes[0]
            else -> {
                type = "*/*"
                putExtra(Intent.EXTRA_MIME_TYPES, route.mimeTypes.toTypedArray())
            }
        }
        if (route.multiple) putExtra(Intent.EXTRA_ALLOW_MULTIPLE, true)
    }

private fun intentPickedUris(intent: Intent?): Array<Uri>? {
    if (intent == null) return null
    val clip = intent.clipData?.let { cd ->
        (0 until cd.itemCount).mapNotNull { cd.getItemAt(it)?.uri }
    }.orEmpty()
    val uris = collectPickedItems(intent.data, clip)
    return if (uris.isEmpty()) null else uris.toTypedArray()
}
