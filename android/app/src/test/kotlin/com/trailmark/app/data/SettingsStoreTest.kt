package com.trailmark.app.data

import org.junit.Assert.assertEquals
import org.junit.Assert.assertNull
import org.junit.Test

class SettingsStoreTest {

    @Test
    fun persistedDraftSave_roundTripsValidPayload() {
        val original = PersistedDraftSave(
            requestId = "6f932cec-31ea-4dc9-b558-f550b9a404a7",
            serverUrl = "http://192.168.1.10:3000/",
            payload = CreateSpotRequest(
                title = "Mist Ridge",
                locationLabel = "Pyrenees",
                lat = 42.4,
                lng = 2.8,
                summary = "Foggy ridge",
                listIds = listOf("weekends"),
                links = listOf(CreateLinkRequest("https://example.com/mist", "Mist", listOf("route"))),
            ),
            hadGpx = true,
        )

        val decoded = decodePersistedDraftSave(encodePersistedDraftSave(original))
        assertEquals(original, decoded)
    }

    @Test
    fun persistedDraftSave_rejectsCorruptOrInvalidPayloads() {
        assertNull(decodePersistedDraftSave("{not-json"))
        assertNull(
            decodePersistedDraftSave(
                """{"request_id":"not-a-uuid","server_url":"http://192.168.1.10:3000/","payload":{"title":"X","lat":42.0,"lng":2.0}}""",
            ),
        )
        assertNull(
            decodePersistedDraftSave(
                """{"request_id":"6f932cec-31ea-4dc9-b558-f550b9a404a7","server_url":"not-a-url","payload":{"title":"X","lat":42.0,"lng":2.0}}""",
            ),
        )
        assertNull(
            decodePersistedDraftSave(
                """{"request_id":"6f932cec-31ea-4dc9-b558-f550b9a404a7","server_url":"http://192.168.1.10:3000/","payload":{"title":"  ","lat":42.0,"lng":2.0}}""",
            ),
        )
    }
}
