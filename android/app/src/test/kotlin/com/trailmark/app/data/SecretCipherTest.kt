package com.trailmark.app.data

import androidx.datastore.preferences.core.PreferenceDataStoreFactory
import androidx.datastore.preferences.core.edit
import androidx.datastore.preferences.core.stringPreferencesKey
import kotlinx.coroutines.flow.first
import kotlinx.coroutines.test.runTest
import org.junit.Assert.assertEquals
import org.junit.Assert.assertNotEquals
import org.junit.Assert.assertTrue
import org.junit.Rule
import org.junit.Test
import org.junit.rules.TemporaryFolder
import java.io.File
import javax.crypto.KeyGenerator

class SecretCipherTest {

    @get:Rule
    val tempFolder = TemporaryFolder()

    private fun ephemeralAesKey() = KeyGenerator.getInstance("AES").apply { init(256) }.generateKey()

    @Test
    fun aesGcmCipher_roundTripsWithRandomIvAndRejectsTampering() {
        val key = ephemeralAesKey()
        var errorCount = 0
        val cipher = AesGcmSecretCipher(keyProvider = { key }, onDecryptError = { errorCount++ })

        val first = cipher.encrypt("synthetic-secret-token")
        val second = cipher.encrypt("synthetic-secret-token")
        assertTrue(first.startsWith(AesGcmSecretCipher.PREFIX))
        assertNotEquals(first, second)
        assertEquals("synthetic-secret-token", cipher.decrypt(first))
        assertEquals("synthetic-secret-token", cipher.decrypt(second))

        // Corrupted ciphertext fails closed to empty string and reports error callback
        val tampered = first.dropLast(4) + "AAAA"
        assertEquals("", cipher.decrypt(tampered))
        assertEquals(1, errorCount)

        // Legacy plaintext stored before encryption upgrade reads cleanly
        assertEquals("legacy-plain-token", cipher.decrypt("legacy-plain-token"))
        assertEquals("", cipher.encrypt(""))
        assertEquals("", cipher.decrypt(""))
    }

    @Test
    fun settingsStore_encryptsSecretsAndMigratesLegacyPlaintextOnRead() = runTest {
        val key = ephemeralAesKey()
        val cipher = AesGcmSecretCipher(keyProvider = { key })
        val prefsFile = File(tempFolder.root, "settings.preferences_pb")
        val dataStore = PreferenceDataStoreFactory.create(scope = backgroundScope) { prefsFile }

        // Seed legacy plaintext token directly in DataStore
        val apiTokenKey = stringPreferencesKey("api_token")
        val cfSecretKey = stringPreferencesKey("cf_access_client_secret")
        dataStore.edit { prefs ->
            prefs[apiTokenKey] = "legacy-plaintext-token"
        }

        val store = SettingsStore(dataStore, cipher)
        val loaded = store.configFlow.first()
        assertEquals("legacy-plaintext-token", loaded.apiToken)
        // Verify legacy plaintext was automatically encrypted on disk
        val migratedRaw = dataStore.data.first()[apiTokenKey].orEmpty()
        assertTrue(migratedRaw.startsWith(AesGcmSecretCipher.PREFIX))
        assertNotEquals("legacy-plaintext-token", migratedRaw)

        // Updating persists encrypted ciphertext for both api_token and cf_access_client_secret
        store.update(
            serverUrl = "https://trailmark.example.test",
            apiToken = "new-api-token",
            cfAccessClientId = "cf-id.access",
            cfAccessClientSecret = "new-cf-secret",
        )
        val persistedPrefs = dataStore.data.first()
        assertTrue(persistedPrefs[apiTokenKey].orEmpty().startsWith(AesGcmSecretCipher.PREFIX))
        assertTrue(persistedPrefs[cfSecretKey].orEmpty().startsWith(AesGcmSecretCipher.PREFIX))

        val reloaded = store.configFlow.first()
        assertEquals("new-api-token", reloaded.apiToken)
        assertEquals("cf-id.access", reloaded.cfAccessClientId)
        assertEquals("new-cf-secret", reloaded.cfAccessClientSecret)
    }
}
