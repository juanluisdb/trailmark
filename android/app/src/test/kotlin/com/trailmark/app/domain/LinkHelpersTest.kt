package com.trailmark.app.domain

import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertTrue
import org.junit.Test

class LinkHelpersTest {

    @Test
    fun linkInference_mapsKnownHostsAndDefaultsUnknownToEmpty() {
        assertEquals(
            listOf("route"),
            LinkHelpers.defaultLabelsForUrl("https://www.wikiloc.com/hiking-trails/pedraforca-99812"),
        )
        assertEquals(
            listOf("route"),
            LinkHelpers.defaultLabelsForUrl("https://loc.wiki/t/123456"),
        )
        assertEquals(
            listOf("video"),
            LinkHelpers.defaultLabelsForUrl("https://www.tiktok.com/@hiker/video/740000123"),
        )
        assertEquals(
            listOf("video"),
            LinkHelpers.defaultLabelsForUrl("https://www.instagram.com/reel/ABC123/"),
        )
        assertEquals(
            emptyList<String>(),
            LinkHelpers.defaultLabelsForUrl("https://maps.app.goo.gl/abc123"),
        )
    }

    @Test
    fun linkDisplay_survivesLiteralPercentAndFormatsSlug() {
        val percent = LinkHelpers.formatDisplay("https://example.com/trails/100%-pure-ridge")
        assertEquals("100% pure ridge", percent.primary)
        assertEquals("example.com", percent.host)

        val explicit = LinkHelpers.formatDisplay(
            "https://www.wikiloc.com/hiking-trails/circular-123456",
            title = "Circular via north ridge",
        )
        assertEquals("Circular via north ridge", explicit.primary)
        assertEquals("wikiloc.com", explicit.host)
    }

    @Test
    fun buildGeoIntentUri_encodesSpacesAsPercent20() {
        val uri = LinkHelpers.buildGeoIntentUri(42.126, 2.755, "Estany de Banyoles")
        assertTrue(uri.startsWith("geo:42.126000,2.755000?q=42.126000,2.755000("))
        assertTrue(uri.contains("Estany%20de%20Banyoles"))
        assertFalse(uri.contains("+"))
    }
}
