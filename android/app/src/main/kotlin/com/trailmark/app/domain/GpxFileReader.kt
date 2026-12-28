package com.trailmark.app.domain

import android.content.ContentResolver
import android.net.Uri
import android.provider.OpenableColumns
import java.io.ByteArrayOutputStream
import java.io.InputStream

const val MAX_GPX_UPLOAD_BYTES = 10 * 1024 * 1024

sealed interface GpxReadResult {
    data class Ok(val displayName: String, val bytes: ByteArray) : GpxReadResult
    data object TooLarge : GpxReadResult
    data object Failed : GpxReadResult
}

internal fun readBoundedStream(
    stream: InputStream,
    displayName: String,
    maxBytes: Int = MAX_GPX_UPLOAD_BYTES,
): GpxReadResult {
    val out = ByteArrayOutputStream()
    val buf = ByteArray(16 * 1024)
    var total = 0
    while (true) {
        val n = stream.read(buf)
        if (n <= 0) break
        total += n
        if (total > maxBytes) return GpxReadResult.TooLarge
        out.write(buf, 0, n)
    }
    val bytes = out.toByteArray()
    return if (bytes.isEmpty()) GpxReadResult.Failed else GpxReadResult.Ok(displayName, bytes)
}

fun readBoundedGpx(
    resolver: ContentResolver,
    uri: Uri,
    maxBytes: Int = MAX_GPX_UPLOAD_BYTES,
): GpxReadResult {
    var displayName = "track.gpx"
    var reportedSize: Long? = null
    runCatching {
        resolver.query(
            uri,
            arrayOf(OpenableColumns.DISPLAY_NAME, OpenableColumns.SIZE),
            null,
            null,
            null,
        )?.use { cursor ->
            if (cursor.moveToFirst()) {
                val nameIdx = cursor.getColumnIndex(OpenableColumns.DISPLAY_NAME)
                if (nameIdx >= 0 && !cursor.isNull(nameIdx)) {
                    cursor.getString(nameIdx)?.takeIf { it.isNotBlank() }?.let { displayName = it }
                }
                val sizeIdx = cursor.getColumnIndex(OpenableColumns.SIZE)
                if (sizeIdx >= 0 && !cursor.isNull(sizeIdx)) {
                    reportedSize = cursor.getLong(sizeIdx)
                }
            }
        }
    }
    if (reportedSize != null && reportedSize > maxBytes.toLong()) {
        return GpxReadResult.TooLarge
    }
    return runCatching {
        resolver.openInputStream(uri)?.use { stream ->
            readBoundedStream(stream, displayName, maxBytes)
        } ?: GpxReadResult.Failed
    }.getOrElse { GpxReadResult.Failed }
}
