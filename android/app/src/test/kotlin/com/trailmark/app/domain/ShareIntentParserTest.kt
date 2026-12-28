package com.trailmark.app.domain

import com.trailmark.app.map.LatLng
import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertNull
import org.junit.Assert.assertTrue
import org.junit.Test

class ShareIntentParserTest {

    @Test
    fun shareIntentParser_wikilocShareLeavesTitleEmptyAndKeepsSnippet() {
        val parsed = ShareIntentParser.parseSharedText(
            rawText = "¡Mira esta ruta de @Wikiloc! https://loc.wiki/t/300183030?h=bpba2lnxrz&wa=sd&la=es (Puig Ou)",
            subject = null,
        )
        assertEquals("https://loc.wiki/t/300183030?h=bpba2lnxrz&wa=sd&la=es", parsed?.url)
        assertNull(parsed?.suggestedTitle)
        assertEquals("¡Mira esta ruta de @Wikiloc! (Puig Ou)", parsed?.sharedSnippet)
        assertFalse(parsed!!.isGoogleMaps)
    }

    @Test
    fun shareIntentParser_extractsWikilocUrlAndExplicitSubject() {
        val parsed = ShareIntentParser.parseSharedText(
            rawText = "Check out this hike on Wikiloc! https://www.wikiloc.com/hiking-trails/pedraforca-12345",
            subject = "Pedraforca Pollegó Superior",
        )
        assertEquals("https://www.wikiloc.com/hiking-trails/pedraforca-12345", parsed?.url)
        assertEquals("Pedraforca Pollegó Superior", parsed?.suggestedTitle)
        assertEquals("Check out this hike on Wikiloc!", parsed?.sharedSnippet)
        assertFalse(parsed!!.isGoogleMaps)
    }

    @Test
    fun shareIntentParser_detectsGoogleMapsMultilineShareBlob() {
        val parsed = ShareIntentParser.parseSharedText(
            rawText = "Refugi d'Estasen\nhttps://maps.app.goo.gl/XyZ123456",
        )
        assertEquals("https://maps.app.goo.gl/XyZ123456", parsed?.url)
        assertEquals("Refugi d'Estasen", parsed?.suggestedTitle)
        assertTrue(parsed!!.isGoogleMaps)
    }

    @Test
    fun nearbySpots_filtersAndSortsByHaversineDistance() {
        val spots = listOf(
            com.trailmark.app.data.SpotSummary("far", "Banyoles", null, 42.126, 2.755, null, emptyList(), 0, null, null, 0, null, null, null, null, "", ""),
            com.trailmark.app.data.SpotSummary("mid", "Mirador", null, 42.245, 1.708, null, emptyList(), 0, null, null, 0, null, null, null, null, "", ""),
            com.trailmark.app.data.SpotSummary("close", "Puig Ou", null, 42.2405, 1.7032, null, emptyList(), 0, null, null, 0, null, null, null, null, "", ""),
        )
        val matches = NearbySpots.find(LatLng(42.2400, 1.7030), spots)
        assertEquals(listOf("close", "mid"), matches.map { it.spot.id })
        assertTrue(matches[0].distanceMeters < 100.0)
    }

    @Test
    fun searchInput_detectsRegionalGoogleMapsUrlsAndRejectsSpoofedHosts() {
        assertTrue(ShareIntentParser.isGoogleMapsUrl("https://maps.app.goo.gl/abc"))
        assertTrue(ShareIntentParser.isGoogleMapsUrl("https://www.google.com/maps/place/Banyoles/@42.12,2.76,14z"))
        assertTrue(ShareIntentParser.isGoogleMapsUrl("https://maps.google.es/?q=42.6,0.1"))
        assertTrue(ShareIntentParser.isGoogleMapsUrl("https://google.fr/maps/place/Eus"))
        assertTrue(ShareIntentParser.isGoogleMapsUrl("https://www.google.co.uk/maps/place/Snowdon"))
        assertTrue(ShareIntentParser.isGoogleMapsUrl("https://goo.gl/maps/abc"))

        assertFalse(ShareIntentParser.isGoogleMapsUrl("Banyoles"))
        assertFalse(ShareIntentParser.isGoogleMapsUrl("https://www.wikiloc.com/hiking-trails/foo"))
        assertFalse(ShareIntentParser.isGoogleMapsUrl("https://www.google.evil.com/maps/place/x"))
        assertEquals(
            "https://maps.app.goo.gl/abc",
            ShareIntentParser.normalizeGoogleMapsUrl("http://maps.app.goo.gl/abc"),
        )
    }

    @Test
    fun parseGeoUri_extractsCoordsLabelAndRfc5870Params() {
        val geo = ShareIntentParser.parseGeoUri("geo:0,0?q=42.240100,1.703200(Pedraforca)")
        assertEquals(LatLng(42.2401, 1.7032), geo?.coords)
        assertEquals("Pedraforca", geo?.suggestedTitle)

        val rfc = ShareIntentParser.parseGeoUri("geo:42.2401,1.7032;crs=wgs84;u=35")
        assertEquals(LatLng(42.2401, 1.7032), rfc?.coords)
        assertNull(rfc?.suggestedTitle)

        assertNull(ShareIntentParser.parseGeoUri("geo:0,0?q=just+text"))
    }
}
