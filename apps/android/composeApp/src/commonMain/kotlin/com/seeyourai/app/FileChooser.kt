package com.seeyourai.app

/** Media filter for Android's system Photo Picker. */
enum class VisualMediaKind {
    ImageOnly,
    VideoOnly,
    ImageAndVideo,
}

/** Where `<input type=file>` from the web view should be routed. */
sealed interface FileChooserRoute {
    /** `capture` is set: open the camera directly. */
    data object Camera : FileChooserRoute

    /** `accept` is images and/or videos only: open the system Photo Picker without a camera chooser. */
    data class PhotoPicker(val kind: VisualMediaKind, val multiple: Boolean) : FileChooserRoute

    /** Any other `accept` (including empty or wildcard): open the document picker. */
    data class Document(val mimeTypes: List<String>, val multiple: Boolean) : FileChooserRoute
}

/**
 * Chooses how to handle `<input type=file>` given its `accept` tokens, `capture` flag, and
 * `multiple` mode.
 */
fun fileChooserRoute(
    acceptTypes: List<String>,
    isCaptureEnabled: Boolean,
    multiple: Boolean,
): FileChooserRoute {
    if (isCaptureEnabled) return FileChooserRoute.Camera

    val tokens = acceptTypes
        .flatMap { it.split(',') }
        .map { it.trim().lowercase() }
        .filter { it.isNotEmpty() }

    if (tokens.isNotEmpty() && tokens.all { it.startsWith("image/") || it.startsWith("video/") }) {
        val hasImage = tokens.any { it.startsWith("image/") }
        val hasVideo = tokens.any { it.startsWith("video/") }
        val kind = when {
            hasImage && hasVideo -> VisualMediaKind.ImageAndVideo
            hasVideo -> VisualMediaKind.VideoOnly
            else -> VisualMediaKind.ImageOnly
        }
        return FileChooserRoute.PhotoPicker(kind = kind, multiple = multiple)
    }

    val mimeTypes = tokens.filter { '/' in it }.distinct()
    return FileChooserRoute.Document(mimeTypes = mimeTypes, multiple = multiple)
}

/**
 * Combines a single result URI (`Intent.data`) and multi-item result URIs (`Intent.clipData`)
 * without duplicates, preserving order. Some Android pickers populate `clipData` only, `data`
 * only, or both.
 */
fun <T> collectPickedItems(single: T?, clip: List<T>): List<T> {
    if (single == null && clip.isEmpty()) return emptyList()
    val out = LinkedHashSet<T>(clip.size + 1)
    if (single != null) out.add(single)
    out.addAll(clip)
    return out.toList()
}
