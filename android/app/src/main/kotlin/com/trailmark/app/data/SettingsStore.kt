package com.trailmark.app.data

import android.content.Context
import androidx.datastore.core.DataStore
import androidx.datastore.preferences.core.Preferences
import androidx.datastore.preferences.core.edit
import androidx.datastore.preferences.core.emptyPreferences
import androidx.datastore.preferences.core.stringPreferencesKey
import androidx.datastore.preferences.preferencesDataStore
import kotlinx.coroutines.CompletableDeferred
import kotlinx.coroutines.flow.Flow
import kotlinx.coroutines.flow.MutableStateFlow
import kotlinx.coroutines.flow.StateFlow
import kotlinx.coroutines.flow.asStateFlow
import kotlinx.coroutines.flow.catch
import kotlinx.coroutines.flow.first
import kotlinx.coroutines.flow.map
import kotlinx.serialization.encodeToString
import kotlinx.serialization.json.Json
import okhttp3.HttpUrl.Companion.toHttpUrlOrNull
import java.io.IOException
import java.util.UUID

private val Context.trailmarkDataStore: DataStore<Preferences> by preferencesDataStore(
    name = "trailmark_settings",
)

interface SettingsRepository {
    val current: StateFlow<ServerConfig>
    val configFlow: Flow<ServerConfig>
    suspend fun awaitLoaded(): ServerConfig
    suspend fun update(
        serverUrl: String,
        apiToken: String,
        cfAccessClientId: String = "",
        cfAccessClientSecret: String = "",
    )
    suspend fun loadPendingDraftSave(): PersistedDraftSave?
    suspend fun savePendingDraftSave(pending: PersistedDraftSave)
    suspend fun clearPendingDraftSave(requestId: String? = null)
}

private val pendingDraftJson = Json { ignoreUnknownKeys = true }

internal fun encodePersistedDraftSave(pending: PersistedDraftSave): String =
    pendingDraftJson.encodeToString(pending)

internal fun decodePersistedDraftSave(raw: String): PersistedDraftSave? {
    val parsed = runCatching { pendingDraftJson.decodeFromString<PersistedDraftSave>(raw) }.getOrNull()
        ?: return null
    val valid = runCatching { UUID.fromString(parsed.requestId) }.isSuccess &&
        parsed.serverUrl.toHttpUrlOrNull() != null &&
        parsed.payload.title.isNotBlank() &&
        parsed.payload.lat.isFinite() &&
        parsed.payload.lng.isFinite()
    return if (valid) parsed else null
}

class SettingsStore internal constructor(
    private val dataStore: DataStore<Preferences>,
    private val cipher: SecretCipher = AndroidKeystoreSecretCipher.create(),
) : SettingsRepository {
    constructor(context: Context) : this(context.trailmarkDataStore)

    private val serverUrlKey = stringPreferencesKey("server_url")
    private val apiTokenKey = stringPreferencesKey("api_token")
    private val cfAccessClientIdKey = stringPreferencesKey("cf_access_client_id")
    private val cfAccessClientSecretKey = stringPreferencesKey("cf_access_client_secret")
    private val pendingDraftSaveKey = stringPreferencesKey("pending_draft_save")

    private val _current = MutableStateFlow(ServerConfig())
    override val current: StateFlow<ServerConfig> = _current.asStateFlow()

    private val loaded = CompletableDeferred<ServerConfig>()

    override val configFlow: Flow<ServerConfig> = dataStore.data
        .catch { err ->
            if (err is IOException) emit(emptyPreferences()) else throw err
        }
        .map { prefs ->
            val rawApiToken = prefs[apiTokenKey].orEmpty()
            val rawCfSecret = prefs[cfAccessClientSecretKey].orEmpty()
            val needsTokenMigration = rawApiToken.isNotEmpty() && !AesGcmSecretCipher.isEncrypted(rawApiToken)
            val needsCfSecretMigration = rawCfSecret.isNotEmpty() && !AesGcmSecretCipher.isEncrypted(rawCfSecret)
            if (needsTokenMigration || needsCfSecretMigration) {
                dataStore.edit { mutable ->
                    if (needsTokenMigration && mutable[apiTokenKey] == rawApiToken) {
                        mutable[apiTokenKey] = cipher.encrypt(rawApiToken)
                    }
                    if (needsCfSecretMigration && mutable[cfAccessClientSecretKey] == rawCfSecret) {
                        mutable[cfAccessClientSecretKey] = cipher.encrypt(rawCfSecret)
                    }
                }
            }
            val config = ServerConfig(
                serverUrl = prefs[serverUrlKey] ?: ServerConfig.DEFAULT_SERVER_URL,
                apiToken = cipher.decrypt(rawApiToken),
                cfAccessClientId = prefs[cfAccessClientIdKey].orEmpty(),
                cfAccessClientSecret = cipher.decrypt(rawCfSecret),
            )
            _current.value = config
            loaded.complete(config)
            config
        }

    override suspend fun awaitLoaded(): ServerConfig {
        if (loaded.isCompleted) return _current.value
        val config = configFlow.first()
        loaded.complete(config)
        return _current.value
    }

    override suspend fun update(
        serverUrl: String,
        apiToken: String,
        cfAccessClientId: String,
        cfAccessClientSecret: String,
    ) {
        val cleanedUrl = serverUrl.trim().trimEnd('/').ifEmpty { ServerConfig.DEFAULT_SERVER_URL }
        val cleanedToken = apiToken.trim()
        val cleanedClientId = cfAccessClientId.trim()
        val cleanedClientSecret = cfAccessClientSecret.trim()
        dataStore.edit { prefs ->
            prefs[serverUrlKey] = cleanedUrl
            prefs[apiTokenKey] = cipher.encrypt(cleanedToken)
            prefs[cfAccessClientIdKey] = cleanedClientId
            prefs[cfAccessClientSecretKey] = cipher.encrypt(cleanedClientSecret)
        }
        val config = ServerConfig(
            serverUrl = cleanedUrl,
            apiToken = cleanedToken,
            cfAccessClientId = cleanedClientId,
            cfAccessClientSecret = cleanedClientSecret,
        )
        _current.value = config
        loaded.complete(config)
    }

    override suspend fun loadPendingDraftSave(): PersistedDraftSave? {
        val raw = dataStore.data
            .catch { err ->
                if (err is IOException) emit(emptyPreferences()) else throw err
            }
            .first()[pendingDraftSaveKey]
            ?: return null
        val parsed = decodePersistedDraftSave(raw)
        if (parsed == null) {
            dataStore.edit { prefs ->
                if (prefs[pendingDraftSaveKey] == raw) {
                    prefs.remove(pendingDraftSaveKey)
                }
            }
            return null
        }
        return parsed
    }

    override suspend fun savePendingDraftSave(pending: PersistedDraftSave) {
        val encoded = encodePersistedDraftSave(pending)
        dataStore.edit { prefs ->
            prefs[pendingDraftSaveKey] = encoded
        }
    }

    override suspend fun clearPendingDraftSave(requestId: String?) {
        dataStore.edit { prefs ->
            if (requestId == null) {
                prefs.remove(pendingDraftSaveKey)
                return@edit
            }
            val raw = prefs[pendingDraftSaveKey] ?: return@edit
            val storedId = decodePersistedDraftSave(raw)?.requestId
            if (storedId == null || storedId == requestId) {
                prefs.remove(pendingDraftSaveKey)
            }
        }
    }
}
