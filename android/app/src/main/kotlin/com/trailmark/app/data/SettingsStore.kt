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
import java.io.IOException

private val Context.trailmarkDataStore: DataStore<Preferences> by preferencesDataStore(
    name = "trailmark_settings",
)

interface SettingsRepository {
    val current: StateFlow<ServerConfig>
    val configFlow: Flow<ServerConfig>
    suspend fun awaitLoaded(): ServerConfig
    suspend fun update(serverUrl: String, apiToken: String)
}

class SettingsStore(private val context: Context) : SettingsRepository {
    private val serverUrlKey = stringPreferencesKey("server_url")
    private val apiTokenKey = stringPreferencesKey("api_token")

    private val _current = MutableStateFlow(ServerConfig())
    override val current: StateFlow<ServerConfig> = _current.asStateFlow()

    private val loaded = CompletableDeferred<ServerConfig>()

    override val configFlow: Flow<ServerConfig> = context.trailmarkDataStore.data
        .catch { err ->
            if (err is IOException) emit(emptyPreferences()) else throw err
        }
        .map { prefs ->
            val config = ServerConfig(
                serverUrl = prefs[serverUrlKey] ?: ServerConfig.DEFAULT_SERVER_URL,
                apiToken = prefs[apiTokenKey] ?: "",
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

    override suspend fun update(serverUrl: String, apiToken: String) {
        val cleanedUrl = serverUrl.trim().trimEnd('/').ifEmpty { ServerConfig.DEFAULT_SERVER_URL }
        val cleanedToken = apiToken.trim()
        context.trailmarkDataStore.edit { prefs ->
            prefs[serverUrlKey] = cleanedUrl
            prefs[apiTokenKey] = cleanedToken
        }
        val config = ServerConfig(serverUrl = cleanedUrl, apiToken = cleanedToken)
        _current.value = config
        loaded.complete(config)
    }
}
