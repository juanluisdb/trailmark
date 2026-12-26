package com.trailmark.app

import android.app.Application
import com.trailmark.app.data.ScopedAuthInterceptor
import com.trailmark.app.data.SettingsStore
import com.trailmark.app.data.TrailmarkApi
import kotlinx.coroutines.CoroutineScope
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.SupervisorJob
import kotlinx.coroutines.flow.first
import kotlinx.coroutines.launch
import okhttp3.OkHttpClient
import org.maplibre.compose.map.MapRuntime
import org.maplibre.compose.map.createMapRuntime
import org.maplibre.compose.resource.MapRequestInterceptor
import org.maplibre.compose.resource.MapResourceRequest
import java.util.concurrent.TimeUnit

class TrailmarkApp : Application() {
    val appScope = CoroutineScope(SupervisorJob() + Dispatchers.IO)

    lateinit var settingsStore: SettingsStore
        private set

    lateinit var httpClient: OkHttpClient
        private set

    lateinit var api: TrailmarkApi
        private set

    lateinit var mapRuntime: MapRuntime
        private set

    override fun onCreate() {
        super.onCreate()
        settingsStore = SettingsStore(this)
        httpClient = OkHttpClient.Builder()
            .addInterceptor(ScopedAuthInterceptor { settingsStore.current.value })
            .connectTimeout(10, TimeUnit.SECONDS)
            .readTimeout(15, TimeUnit.SECONDS)
            .build()
        api = TrailmarkApi(httpClient) { settingsStore.awaitLoaded() }

        mapRuntime = createMapRuntime {
            requestInterceptor = object : MapRequestInterceptor {
                override fun headers(request: MapResourceRequest): Map<String, String> {
                    val header = settingsStore.current.value.authHeaderForUrl(request.url)
                    return if (header != null) mapOf("Authorization" to header) else emptyMap()
                }
            }
        }

        appScope.launch {
            settingsStore.configFlow.first()
        }
    }
}
