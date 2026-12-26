package com.trailmark.app.ui

import com.trailmark.app.data.ScopedAuthInterceptor
import com.trailmark.app.data.ServerConfig
import com.trailmark.app.data.SettingsRepository
import com.trailmark.app.data.SpotStatus
import com.trailmark.app.data.TrailmarkApi
import com.trailmark.app.domain.SharedLinkPayload
import com.trailmark.app.map.LatLng
import com.trailmark.app.map.LocationProvider
import com.trailmark.app.map.MapPickEvent
import kotlinx.coroutines.CompletableDeferred
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.ExperimentalCoroutinesApi
import kotlinx.coroutines.flow.Flow
import kotlinx.coroutines.flow.MutableStateFlow
import kotlinx.coroutines.flow.StateFlow
import kotlinx.coroutines.flow.asStateFlow
import kotlinx.coroutines.flow.flow
import kotlinx.coroutines.test.StandardTestDispatcher
import kotlinx.coroutines.test.advanceUntilIdle
import kotlinx.coroutines.test.resetMain
import kotlinx.coroutines.test.runTest
import kotlinx.coroutines.test.setMain
import okhttp3.OkHttpClient
import okhttp3.mockwebserver.Dispatcher
import okhttp3.mockwebserver.MockResponse
import okhttp3.mockwebserver.MockWebServer
import okhttp3.mockwebserver.RecordedRequest
import org.junit.After
import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertTrue
import org.junit.Before
import org.junit.Test

@OptIn(ExperimentalCoroutinesApi::class)
class TrailmarkViewModelTest {

    private val testDispatcher = StandardTestDispatcher()

    @Before
    fun setup() {
        Dispatchers.setMain(testDispatcher)
    }

    @After
    fun tearDown() {
        Dispatchers.resetMain()
    }

    private class FakeSettingsRepo(
        private val gate: CompletableDeferred<ServerConfig>,
    ) : SettingsRepository {
        private val _current = MutableStateFlow(ServerConfig())
        override val current: StateFlow<ServerConfig> = _current.asStateFlow()

        override val configFlow: Flow<ServerConfig> = flow {
            val loaded = gate.await()
            _current.value = loaded
            emit(loaded)
        }

        override suspend fun awaitLoaded(): ServerConfig {
            val loaded = gate.await()
            _current.value = loaded
            return loaded
        }

        override suspend fun update(serverUrl: String, apiToken: String) {
            val cfg = ServerConfig(serverUrl, apiToken)
            _current.value = cfg
            gate.complete(cfg)
        }
    }

    private class FakeLocationProvider : LocationProvider {
        override suspend fun fetchCurrentLocation(): LatLng? = LatLng(42.1, 2.7)
    }

    @Test
    fun coldStartShare_waitsForSettingsBeforeCallingServer() = runTest(testDispatcher) {
        val server = MockWebServer()
        val seenTokens = mutableListOf<String?>()
        server.dispatcher = object : Dispatcher() {
            override fun dispatch(request: RecordedRequest): MockResponse {
                seenTokens += request.getHeader("Authorization")
                return when {
                    request.path?.startsWith("/api/v1/spots") == true ->
                        MockResponse().setResponseCode(200).setBody(
                            """{"items":[{"id":"s1","title":"Banyoles","lat":42.1,"lng":2.7,"status":"done","list_ids":[],"visit_count":0,"created_at":"2026-12-20T00:00:00Z","updated_at":"2026-12-20T00:00:00Z"},{"id":"s2","title":"Pedraforca","lat":42.2,"lng":1.7,"status":"want_to_go","list_ids":[],"visit_count":0,"created_at":"2026-12-20T00:00:00Z","updated_at":"2026-12-20T00:00:00Z"}],"next_cursor":null}""",
                        )
                    request.path?.startsWith("/api/v1/lists") == true ->
                        MockResponse().setResponseCode(200).setBody("""{"items":[]}""")
                    request.path == "/api/v1/resolve-url" ->
                        MockResponse().setResponseCode(200).setBody(
                            """{"lat":42.24,"lng":1.70,"resolved_url":"https://maps.app.goo.gl/abc","suggested_title":"Pedraforca","location_label":"Saldes"}""",
                        )
                    else -> MockResponse().setResponseCode(404)
                }
            }
        }
        server.start()
        try {
            val gate = CompletableDeferred<ServerConfig>()
            val settings = FakeSettingsRepo(gate)
            val client = OkHttpClient.Builder()
                .addInterceptor(ScopedAuthInterceptor { settings.current.value })
                .build()
            val api = TrailmarkApi(client, configProvider = { settings.awaitLoaded() })
            val vm = TrailmarkViewModel(api, settings, FakeLocationProvider())

            // Trigger cold-start Google Maps share BEFORE settings finish loading
            vm.handleSharedLink(
                SharedLinkPayload(
                    url = "http://maps.app.goo.gl/abc",
                    suggestedTitle = "Pedraforca",
                    isGoogleMaps = true,
                ),
            )

            // Release persisted config
            val baseUrl = server.url("/").toString().trimEnd('/')
            gate.complete(ServerConfig(baseUrl, "persisted-token"))
            advanceUntilIdle()

            // Allow OkHttp async callbacks to settle
            val deadline = System.currentTimeMillis() + 3000
            while (vm.state.value.sheetState !is SheetState.Draft && System.currentTimeMillis() < deadline) {
                Thread.sleep(20)
                advanceUntilIdle()
            }

            val sheet = vm.state.value.sheetState
            assertTrue("Expected Draft sheet after resolve, got $sheet", sheet is SheetState.Draft)
            assertEquals("Pedraforca", (sheet as SheetState.Draft).draft.title)
            assertTrue(seenTokens.isNotEmpty())
            assertTrue(seenTokens.all { it == "Bearer persisted-token" })
        } finally {
            server.shutdown()
        }
    }

    @Test
    fun selectSpot_clearsPreviousSpotAndSurfacesErrorStateOnFailure() = runTest(testDispatcher) {
        val server = MockWebServer()
        server.dispatcher = object : Dispatcher() {
            override fun dispatch(request: RecordedRequest): MockResponse {
                return when {
                    request.path == "/api/v1/spots/s1" ->
                        MockResponse().setResponseCode(200).setBody(
                            """{"id":"s1","title":"Banyoles","lat":42.1,"lng":2.7,"status":"done","created_at":"2026-12-20T00:00:00Z","updated_at":"2026-12-20T00:00:00Z","list_ids":[],"links":[],"visits":[]}""",
                        )
                    request.path == "/api/v1/spots/s2" ->
                        MockResponse().setResponseCode(500).setBody("""{"code":"internal","message":"db unavailable"}""")
                    request.path?.startsWith("/api/v1/spots") == true ->
                        MockResponse().setResponseCode(200).setBody(
                            """{"items":[{"id":"s1","title":"Banyoles","lat":42.1,"lng":2.7,"status":"done","list_ids":[],"visit_count":0,"created_at":"2026-12-20T00:00:00Z","updated_at":"2026-12-20T00:00:00Z"},{"id":"s2","title":"Pedraforca","lat":42.2,"lng":1.7,"status":"want_to_go","list_ids":[],"visit_count":0,"created_at":"2026-12-20T00:00:00Z","updated_at":"2026-12-20T00:00:00Z"}],"next_cursor":null}""",
                        )
                    request.path?.startsWith("/api/v1/lists") == true ->
                        MockResponse().setResponseCode(200).setBody("""{"items":[]}""")
                    else -> MockResponse().setResponseCode(404)
                }
            }
        }
        server.start()
        try {
            val baseUrl = server.url("/").toString().trimEnd('/')
            val gate = CompletableDeferred(ServerConfig(baseUrl))
            val settings = FakeSettingsRepo(gate)
            val api = TrailmarkApi(OkHttpClient(), configProvider = { settings.awaitLoaded() })
            val vm = TrailmarkViewModel(api, settings, FakeLocationProvider())
            advanceUntilIdle()

            vm.selectSpot("s1", flyToSpot = false)
            val deadline1 = System.currentTimeMillis() + 3000
            while ((vm.state.value.sheetState as? SheetState.Detail)?.loadState !is DetailLoadState.Loaded &&
                System.currentTimeMillis() < deadline1
            ) {
                Thread.sleep(20)
                advanceUntilIdle()
            }
            val loaded = (vm.state.value.sheetState as SheetState.Detail).loadState as DetailLoadState.Loaded
            assertEquals("s1", loaded.detail.id)

            // Switching to failing spot s2 must NOT keep s1 loaded and must transition to Error
            vm.selectSpot("s2", flyToSpot = false)
            assertEquals(DetailLoadState.Loading, (vm.state.value.sheetState as SheetState.Detail).loadState)

            val deadline2 = System.currentTimeMillis() + 3000
            while ((vm.state.value.sheetState as? SheetState.Detail)?.loadState !is DetailLoadState.Error &&
                System.currentTimeMillis() < deadline2
            ) {
                Thread.sleep(20)
                advanceUntilIdle()
            }
            val detailState = vm.state.value.sheetState as SheetState.Detail
            assertEquals("s2", detailState.spotId)
            assertTrue(detailState.loadState is DetailLoadState.Error)
            assertEquals("db unavailable", (detailState.loadState as DetailLoadState.Error).message)
        } finally {
            server.shutdown()
        }
    }

    @Test
    fun createSpotFromDraft_returnsFalseAndKeepsDraftOpenOnFailure() = runTest(testDispatcher) {
        val server = MockWebServer()
        server.dispatcher = object : Dispatcher() {
            override fun dispatch(request: RecordedRequest): MockResponse {
                return when {
                    request.method == "POST" && request.path == "/api/v1/spots" ->
                        MockResponse().setResponseCode(400).setBody("""{"code":"invalid","message":"title too long"}""")
                    request.path?.startsWith("/api/v1/reverse-geocode") == true ->
                        MockResponse().setResponseCode(200).setBody("""{"title":"Spot","location_label":"Girona"}""")
                    request.path?.startsWith("/api/v1/spots") == true ->
                        MockResponse().setResponseCode(200).setBody(
                            """{"items":[{"id":"s1","title":"Banyoles","lat":42.1,"lng":2.7,"status":"done","list_ids":[],"visit_count":0,"created_at":"2026-12-20T00:00:00Z","updated_at":"2026-12-20T00:00:00Z"},{"id":"s2","title":"Pedraforca","lat":42.2,"lng":1.7,"status":"want_to_go","list_ids":[],"visit_count":0,"created_at":"2026-12-20T00:00:00Z","updated_at":"2026-12-20T00:00:00Z"}],"next_cursor":null}""",
                        )
                    request.path?.startsWith("/api/v1/lists") == true ->
                        MockResponse().setResponseCode(200).setBody("""{"items":[]}""")
                    else -> MockResponse().setResponseCode(404)
                }
            }
        }
        server.start()
        try {
            val baseUrl = server.url("/").toString().trimEnd('/')
            val gate = CompletableDeferred(ServerConfig(baseUrl))
            val settings = FakeSettingsRepo(gate)
            val api = TrailmarkApi(OkHttpClient(), configProvider = { settings.awaitLoaded() })
            val vm = TrailmarkViewModel(api, settings, FakeLocationProvider())
            advanceUntilIdle()

            vm.onMapPick(MapPickEvent(rawCoords = LatLng(42.1, 2.7), snappedPlace = null))
            val ok = vm.createSpotFromDraft(
                title = "Too long",
                locationLabel = null,
                status = SpotStatus.WANT_TO_GO,
                summary = "My notes",
                listIds = emptySet(),
                initialLink = null,
            )
            assertFalse(ok)
            assertTrue(vm.state.value.sheetState is SheetState.Draft)
        } finally {
            server.shutdown()
        }
    }
}
