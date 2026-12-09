package com.seeyourai.app

import kotlin.test.Test
import kotlin.test.assertEquals

class FileChooserTest {
    @Test fun captureAlwaysRoutesToCamera() {
        assertEquals(
            FileChooserRoute.Camera,
            fileChooserRoute(listOf("image/*"), isCaptureEnabled = true, multiple = false),
        )
        assertEquals(
            FileChooserRoute.Camera,
            fileChooserRoute(emptyList(), isCaptureEnabled = true, multiple = false),
        )
    }

    @Test fun imageAndVideoRoutesToPhotoPicker() {
        assertEquals(
            FileChooserRoute.PhotoPicker(VisualMediaKind.ImageAndVideo, multiple = true),
            fileChooserRoute(listOf("image/*,video/*"), isCaptureEnabled = false, multiple = true),
        )
        assertEquals(
            FileChooserRoute.PhotoPicker(VisualMediaKind.ImageAndVideo, multiple = true),
            fileChooserRoute(listOf("image/*", "video/*"), isCaptureEnabled = false, multiple = true),
        )
        assertEquals(
            FileChooserRoute.PhotoPicker(VisualMediaKind.ImageOnly, multiple = false),
            fileChooserRoute(listOf("image/*"), isCaptureEnabled = false, multiple = false),
        )
        assertEquals(
            FileChooserRoute.PhotoPicker(VisualMediaKind.ImageOnly, multiple = true),
            fileChooserRoute(listOf("image/png", " image/jpeg "), isCaptureEnabled = false, multiple = true),
        )
        assertEquals(
            FileChooserRoute.PhotoPicker(VisualMediaKind.VideoOnly, multiple = false),
            fileChooserRoute(listOf("video/mp4"), isCaptureEnabled = false, multiple = false),
        )
    }

    @Test fun blankAcceptOrWildcardOrMixedTypesRouteToDocument() {
        assertEquals(
            FileChooserRoute.Document(emptyList(), multiple = true),
            fileChooserRoute(listOf(""), isCaptureEnabled = false, multiple = true),
        )
        assertEquals(
            FileChooserRoute.Document(emptyList(), multiple = false),
            fileChooserRoute(emptyList(), isCaptureEnabled = false, multiple = false),
        )
        assertEquals(
            FileChooserRoute.Document(listOf("*/*"), multiple = true),
            fileChooserRoute(listOf("*/*"), isCaptureEnabled = false, multiple = true),
        )
        assertEquals(
            FileChooserRoute.Document(listOf("image/*", "application/pdf"), multiple = true),
            fileChooserRoute(listOf("image/*", "application/pdf"), isCaptureEnabled = false, multiple = true),
        )
        assertEquals(
            FileChooserRoute.Document(listOf("application/pdf"), multiple = false),
            fileChooserRoute(listOf("application/pdf", ".pdf"), isCaptureEnabled = false, multiple = false),
        )
    }

    @Test fun collectPickedItemsReadsDataAndClipDataWithoutDuplicates() {
        assertEquals(emptyList<String>(), collectPickedItems<String>(null, emptyList()))
        assertEquals(listOf("a"), collectPickedItems("a", emptyList()))
        assertEquals(listOf("a", "b"), collectPickedItems(null, listOf("a", "b")))
        assertEquals(listOf("a", "b", "c"), collectPickedItems("a", listOf("a", "b", "c")))
        assertEquals(listOf("a", "b", "c"), collectPickedItems("a", listOf("b", "c")))
    }
}
