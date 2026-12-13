package com.seeyourai.app

import kotlin.test.Test
import kotlin.test.assertEquals
import kotlin.test.assertFalse
import kotlin.test.assertNull
import kotlin.test.assertTrue

class AttachmentDownloadsTest {
    @Test fun onlyDashboardOriginCanDownload() {
        val dashboard = attachmentUrl("https://demo-host.example/chat")
        val same = attachmentUrl("https://DEMO-HOST.example:443/files/report.pdf")!!
        assertTrue(sameAttachmentOrigin(dashboard, same))
        assertFalse(sameAttachmentOrigin(null, same))
        for (url in listOf(
            "http://demo-host.example/files/report.pdf",
            "https://demo-host.example:8443/files/report.pdf",
            "https://demo-host.example.other.example/files/report.pdf",
            "https://demo-host.example./files/report.pdf",
        )) {
            assertFalse(sameAttachmentOrigin(dashboard, attachmentUrl(url)!!), url)
        }
        assertNull(attachmentUrl("https://demo-host.example@other.example/report.pdf"))
        assertNull(attachmentUrl("file:///report.pdf"))
    }

    @Test fun filenameUsesThePlatformGuessAndSanitizesIt() {
        val url = attachmentUrl("https://demo-host.example/files/123")!!
        val disposition = "attachment; filename=demo-notes.txt"
        val mimeHints = mutableListOf<String?>()
        val file = attachmentFile(url, disposition, "text/plain; charset=UTF-8") { address, header, mime ->
            assertEquals(url.toString(), address)
            assertEquals(disposition, header)
            mimeHints += mime
            "demo-notes.txt"
        }
        assertEquals(listOf(null, "text/plain"), mimeHints)
        assertEquals(AttachmentFile("demo-notes.txt", "text/plain"), file)
        assertEquals(".._demo-notes.txt", attachmentFile(url, null, null) { _, _, _ -> "../demo-notes.txt" }.name)
        assertEquals("download", attachmentFile(url, null, null) { _, _, _ -> ".." }.name)
    }

    @Test fun pdfCanBeRecognizedByMimeTypeOrExtension() {
        val url = attachmentUrl("https://demo-host.example/files/123")!!
        assertEquals(
            AttachmentFile("demo.pdf", "application/pdf"),
            attachmentFile(url, null, "APPLICATION/PDF") { _, _, _ -> "demo" },
        )
        val namedPdf = attachmentFile(url, "attachment; filename=demo.PDF", "application/octet-stream") { _, _, mime ->
            if (mime == "application/octet-stream") "demo.bin" else "demo.PDF"
        }
        assertEquals(AttachmentFile("demo.PDF", "application/pdf"), namedPdf)
        val pdfUrl = attachmentUrl("https://demo-host.example/files/demo.pdf?download=1")!!
        assertTrue(attachmentFile(pdfUrl, null, null) { _, _, _ -> "download" }.isPdf)
    }
}
