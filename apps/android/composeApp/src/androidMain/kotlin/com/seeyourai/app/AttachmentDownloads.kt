package com.seeyourai.app

import android.content.ActivityNotFoundException
import android.content.ContentValues
import android.content.Context
import android.content.Intent
import android.os.Environment
import android.os.Handler
import android.os.Looper
import android.provider.MediaStore
import android.webkit.CookieManager
import android.webkit.URLUtil
import android.webkit.WebView
import android.widget.Toast
import androidx.core.content.FileProvider
import java.io.File
import java.io.IOException
import java.io.InputStream
import java.net.HttpURLConnection
import java.net.URI

private const val PDF_MIME = "application/pdf"
private const val BINARY_MIME = "application/octet-stream"
private val redirectStatuses = setOf(301, 302, 303, 307, 308)
private val unsafeFilenameCharacters = Regex("""[/\\\p{Cntrl}]""")

internal fun attachmentUrl(value: String): URI? {
    val uri = runCatching { URI(value) }.getOrNull() ?: return null
    return uri.takeIf {
        (it.scheme.equals("https", true) || it.scheme.equals("http", true)) &&
            it.host != null && it.rawUserInfo == null && it.port in -1..65535
    }
}

internal fun sameAttachmentOrigin(dashboard: URI?, target: URI): Boolean {
    fun port(uri: URI) = if (uri.port != -1) uri.port else if (uri.scheme.equals("https", true)) 443 else 80
    return dashboard != null && dashboard.scheme.equals(target.scheme, true) &&
        dashboard.host.equals(target.host, true) && port(dashboard) == port(target)
}

internal data class AttachmentFile(val name: String, val mime: String) {
    val isPdf get() = mime == PDF_MIME
}

internal fun attachmentFile(
    url: URI,
    disposition: String?,
    mimeType: String?,
    guessName: (String, String?, String?) -> String = URLUtil::guessFileName,
): AttachmentFile {
    val mime = mimeType?.substringBefore(';')?.trim()?.lowercase()?.takeIf { it.isNotEmpty() }
    val address = url.toString()
    // Older Android versions can replace the filename extension when the MIME type disagrees.
    val isPdf = mime == PDF_MIME || url.path.endsWith(".pdf", true) ||
        (disposition != null && guessName(address, disposition, null).endsWith(".pdf", true))
    val effectiveMime = if (isPdf) PDF_MIME else mime
    val guessed = guessName(address, disposition, effectiveMime)
    val name = guessed.replace(unsafeFilenameCharacters, "_").trim().takeUnless {
        it.isEmpty() || it == "." || it == ".."
    } ?: "download"
    if (isPdf || name.endsWith(".pdf", true)) {
        return AttachmentFile(if (name.endsWith(".pdf", true)) name else "$name.pdf", PDF_MIME)
    }
    return AttachmentFile(name, mime ?: BINARY_MIME)
}

internal fun installAttachmentDownloads(webView: WebView, dashboardUrl: String, openInBrowser: (String) -> Unit) {
    val dashboard = attachmentUrl(dashboardUrl)
    val context = webView.context
    val main = Handler(Looper.getMainLooper())
    fun toast(message: String) = main.post { Toast.makeText(context, message, Toast.LENGTH_SHORT).show() }
    fun work(block: () -> Unit) {
        Thread {
            try {
                block()
            } catch (e: IOException) {
                toast("Could not download file")
            } catch (e: RuntimeException) {
                toast("Could not download file")
            }
        }.start()
    }
    fun showPdf(cached: File, file: AttachmentFile) {
        main.post {
            try {
                openPdf(context, cached, file.name)
            } catch (e: ActivityNotFoundException) {
                work {
                    try {
                        cached.inputStream().use { saveDownload(context, file, it) }
                        toast("Saved to Downloads")
                    } finally {
                        cached.delete()
                    }
                }
            } catch (e: RuntimeException) {
                cached.delete()
                toast("Could not open PDF")
            }
        }
    }

    webView.setDownloadListener { url, userAgent, disposition, mime, _ ->
        val target = attachmentUrl(url) ?: return@setDownloadListener
        if (!sameAttachmentOrigin(dashboard, target)) {
            openInBrowser(url)
            return@setDownloadListener
        }
        val agent = userAgent?.takeIf { it.isNotBlank() } ?: webView.settings.userAgentString
        work {
            fetchAttachment(dashboard, target, agent, { external -> main.post { openInBrowser(external) } }) { finalUrl, request ->
                val file = attachmentFile(
                    finalUrl,
                    request.getHeaderField("Content-Disposition") ?: disposition,
                    request.getHeaderField("Content-Type") ?: mime,
                )
                if (file.isPdf) {
                    showPdf(request.inputStream.use { cachePdf(context, it) }, file)
                } else {
                    request.inputStream.use { saveDownload(context, file, it) }
                    toast("Saved to Downloads")
                }
            }
        }
    }
}

private fun fetchAttachment(
    dashboard: URI?,
    target: URI,
    userAgent: String,
    onExternal: (String) -> Unit,
    onResponse: (URI, HttpURLConnection) -> Unit,
) {
    // DownloadManager reuses custom headers on redirects. Check each hop here before sending cookies.
    var next = target
    repeat(6) {
        if (!sameAttachmentOrigin(dashboard, next)) {
            onExternal(next.toString())
            return
        }
        val request = next.toURL().openConnection() as HttpURLConnection
        try {
            request.instanceFollowRedirects = false
            request.connectTimeout = 10_000
            request.readTimeout = 60_000
            request.setRequestProperty("User-Agent", userAgent)
            CookieManager.getInstance().getCookie(next.toString())?.let { request.setRequestProperty("Cookie", it) }
            when (val status = request.responseCode) {
                HttpURLConnection.HTTP_OK -> {
                    onResponse(next, request)
                    return
                }
                in redirectStatuses -> {
                    val location = request.getHeaderField("Location") ?: throw IOException("Missing redirect location")
                    next = attachmentUrl(next.resolve(location).toString()) ?: throw IOException("Invalid redirect")
                }
                else -> throw IOException("HTTP $status")
            }
        } finally {
            request.disconnect()
        }
    }
    throw IOException("Too many redirects")
}

private fun cachePdf(context: Context, input: InputStream): File {
    val dir = File(context.cacheDir, "attachment-pdfs").apply { mkdirs() }
    val file = File.createTempFile("attachment-", ".pdf", dir)
    try {
        file.outputStream().use { input.copyTo(it) }
        return file
    } catch (e: Exception) {
        file.delete()
        throw e
    }
}

private fun openPdf(context: Context, file: File, name: String) {
    val uri = FileProvider.getUriForFile(context, "${context.packageName}.files", file, name)
    context.startActivity(Intent(Intent.ACTION_VIEW).setDataAndType(uri, PDF_MIME)
        .addFlags(Intent.FLAG_GRANT_READ_URI_PERMISSION or Intent.FLAG_ACTIVITY_NEW_TASK))
}

private fun saveDownload(context: Context, file: AttachmentFile, input: InputStream) {
    val resolver = context.contentResolver
    val values = ContentValues().apply {
        put(MediaStore.Downloads.DISPLAY_NAME, file.name)
        put(MediaStore.Downloads.MIME_TYPE, file.mime)
        put(MediaStore.Downloads.RELATIVE_PATH, Environment.DIRECTORY_DOWNLOADS)
        put(MediaStore.Downloads.IS_PENDING, 1)
    }
    val downloads = MediaStore.Downloads.getContentUri(MediaStore.VOLUME_EXTERNAL_PRIMARY)
    val uri = resolver.insert(downloads, values) ?: throw IOException("Could not create download")
    try {
        val output = resolver.openOutputStream(uri) ?: throw IOException("Could not open download")
        output.use { input.copyTo(it) }
        values.clear()
        values.put(MediaStore.Downloads.IS_PENDING, 0)
        if (resolver.update(uri, values, null, null) != 1) throw IOException("Could not publish download")
    } catch (e: Exception) {
        resolver.delete(uri, null, null)
        throw e
    }
}
