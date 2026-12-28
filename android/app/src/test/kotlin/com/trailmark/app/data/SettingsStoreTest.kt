package com.trailmark.app.data

import androidx.datastore.preferences.core.PreferenceDataStoreFactory
import androidx.datastore.preferences.core.edit
import androidx.datastore.preferences.core.stringPreferencesKey
import kotlinx.coroutines.CoroutineScope
import kotlinx.coroutines.SupervisorJob
import kotlinx.coroutines.cancel
import kotlinx.coroutines.test.runTest
import org.junit.Assert.assertEquals
import org.junit.Assert.assertNull
import org.junit.Rule
import org.junit.Test
import org.junit.rules.TemporaryFolder

class SettingsStoreTest {

    @get:Rule
    val tempFolder = TemporaryFolder()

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

    @Test
    fun dataStore_persistsConditionallyClearsAndCleansCorruptEntries() = runTest {
        val storeScope = CoroutineScope(SupervisorJob())
        val file = tempFolder.newFile("test_settings.preferences_pb")
        val dataStore = PreferenceDataStoreFactory.create(scope = storeScope) { file }
        try {
            val store = SettingsStore(dataStore)
            val saved = PersistedDraftSave(
                requestId = "6f932cec-31ea-4dc9-b558-f550b9a404a7",
                serverUrl = "http://192.168.1.10:3000/",
                payload = CreateSpotRequest(title = "Mist Ridge", lat = 42.4, lng = 2.8),
                hadGpx = true,
            )

            store.savePendingDraftSave(saved)
            assertEquals(saved, store.loadPendingDraftSave())

            // Conditional clear with a non-matching requestId must not remove a newer save.
            store.clearPendingDraftSave("00000000-0000-4000-8000-000000000000")
            assertEquals(saved, store.loadPendingDraftSave())

            store.clearPendingDraftSave(saved.requestId)
            assertNull(store.loadPendingDraftSave())

            // Corrupt entries are cleared cleanly on load.
            val key = stringPreferencesKey("pending_draft_save")
            dataStore.edit { it[key] = "{corrupt" }
            assertNull(store.loadPendingDraftSave())
            assertNull(store.loadPendingDraftSave())
        } finally {
            storeScope.cancel()
        }
    }
}
