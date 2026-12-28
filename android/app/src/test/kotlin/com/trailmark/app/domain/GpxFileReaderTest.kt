package com.trailmark.app.domain

import org.junit.Assert.assertArrayEquals
import org.junit.Assert.assertEquals
import org.junit.Assert.assertTrue
import org.junit.Test
import java.io.ByteArrayInputStream

class GpxFileReaderTest {

    @Test
    fun readBoundedStream_acceptsValidPayloadUpToLimit() {
        val payload = "<gpx version=\"1.1\"/>".toByteArray()
        val result = readBoundedStream(ByteArrayInputStream(payload), "puig.gpx", maxBytes = payload.size)
        assertTrue(result is GpxReadResult.Ok)
        val ok = result as GpxReadResult.Ok
        assertEquals("puig.gpx", ok.displayName)
        assertArrayEquals(payload, ok.bytes)
    }

    @Test
    fun readBoundedStream_rejectsEmptyAndOversizedStreams() {
        assertEquals(
            GpxReadResult.Failed,
            readBoundedStream(ByteArrayInputStream(ByteArray(0)), "empty.gpx", maxBytes = 64),
        )
        assertEquals(
            GpxReadResult.TooLarge,
            readBoundedStream(ByteArrayInputStream(ByteArray(65)), "big.gpx", maxBytes = 64),
        )
    }
}
