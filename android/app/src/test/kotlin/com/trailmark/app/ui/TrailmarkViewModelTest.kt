package com.trailmark.app.ui

import androidx.lifecycle.viewModelScope
import com.trailmark.app.data.PersistedDraftSave
import com.trailmark.app.data.ScopedAuthInterceptor
import com.trailmark.app.data.ServerConfig
import com.trailmark.app.data.SettingsRepository
import com.trailmark.app.data.TrailmarkApi
import com.trailmark.app.domain.SharedLinkPayload
import com.trailmark.app.map.LatLng
import com.trailmark.app.map.LocationProvider
import com.trailmark.app.map.MapPickEvent
import kotlinx.coroutines.CompletableDeferred
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.ExperimentalCoroutinesApi
import kotlinx.coroutines.job
import kotlinx.coroutines.joinAll
import kotlinx.coroutines.flow.Flow
import kotlinx.coroutines.flow.MutableStateFlow
import kotlinx.coroutines.flow.StateFlow
import kotlinx.coroutines.flow.asStateFlow
import kotlinx.coroutines.flow.emitAll
import kotlinx.coroutines.flow.first
import kotlinx.coroutines.flow.flow
import kotlinx.coroutines.test.StandardTestDispatcher
import kotlinx.coroutines.test.runCurrent
import kotlinx.coroutines.test.resetMain
import kotlinx.coroutines.test.runTest
import kotlinx.coroutines.test.setMain
import okhttp3.Call
import okhttp3.EventListener
import okhttp3.OkHttpClient
import okhttp3.mockwebserver.Dispatcher
import okhttp3.mockwebserver.MockResponse
import okhttp3.mockwebserver.MockWebServer
import okhttp3.mockwebserver.RecordedRequest
import okhttp3.mockwebserver.SocketPolicy
import kotlinx.serialization.json.Json
import java.util.UUID
import java.util.concurrent.CountDownLatch
import java.util.concurrent.TimeUnit
import java.util.concurrent.atomic.AtomicInteger
import org.junit.After
import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertTrue
import org.junit.Before
import org.junit.Test

@OptIn(ExperimentalCoroutinesApi::class)
class TrailmarkViewModelTest {

    private val testDispatcher = StandardTestDispatcher()
    private val viewModels = mutableListOf<TrailmarkViewModel>()

    @Before
    fun setup() {
        Dispatchers.setMain(testDispatcher)
    }

    @After
    fun tearDown() {
        try {
            runTest(testDispatcher) {
                val scopes = viewModels.map { it.viewModelScope.coroutineContext.job }
                scopes.forEach { it.cancel() }
                scopes.joinAll()
            }
        } finally {
            Dispatchers.resetMain()
        }
    }

    private class FakeSettingsRepo(
        private val gate: CompletableDeferred<ServerConfig>,
        initialPendingDraft: PersistedDraftSave? = null,
    ) : SettingsRepository {
        private val _current = MutableStateFlow(ServerConfig())
        override val current: StateFlow<ServerConfig> = _current.asStateFlow()
        private var persistedDraft: PersistedDraftSave? = initialPendingDraft

        override val configFlow: Flow<ServerConfig> = flow {
            awaitLoaded()
            emitAll(current)
        }

        override suspend fun awaitLoaded(): ServerConfig {
            val loaded = gate.await()
            if (_current.value == ServerConfig()) _current.value = loaded
            return _current.value
        }

        override suspend fun update(
            serverUrl: String,
            apiToken: String,
            cfAccessClientId: String,
            cfAccessClientSecret: String,
        ) {
            _current.value = ServerConfig(serverUrl, apiToken, cfAccessClientId, cfAccessClientSecret)
        }

        override suspend fun loadPendingDraftSave(): PersistedDraftSave? = persistedDraft

        override suspend fun savePendingDraftSave(pending: PersistedDraftSave) {
            persistedDraft = pending
        }

        override suspend fun clearPendingDraftSave(requestId: String?) {
            if (requestId == null || persistedDraft?.requestId == requestId) {
                persistedDraft = null
            }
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
                return when {
                    request.path?.startsWith("/api/v1/spots") == true ->
                        MockResponse().setResponseCode(200).setBody(
                            """{"items":[{"id":"s1","title":"Banyoles","lat":42.1,"lng":2.7,"list_ids":[],"visit_count":1,"created_at":"2026-12-20T00:00:00Z","updated_at":"2026-12-20T00:00:00Z"},{"id":"s2","title":"Pedraforca","lat":42.2,"lng":1.7,"list_ids":[],"visit_count":0,"created_at":"2026-12-20T00:00:00Z","updated_at":"2026-12-20T00:00:00Z"}],"next_cursor":null}""",
                        )
                    request.path?.startsWith("/api/v1/lists") == true ->
                        MockResponse().setResponseCode(200).setBody("""{"items":[]}""")
                    request.path == "/api/v1/resolve-url" ->
                        MockResponse().setResponseCode(200).setBody(
                            """{"status":"resolved","lat":42.24,"lng":1.70,"resolved_url":"https://maps.app.goo.gl/abc","suggested_title":"Pedraforca","location_label":"Saldes"}""",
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
            val vm = model(api, settings)

            // Trigger cold-start Google Maps share BEFORE settings finish loading
            vm.handleSharedLink(
                SharedLinkPayload(
                    url = "http://maps.app.goo.gl/abc",
                    suggestedTitle = "Pedraforca",
                    isGoogleMaps = true,
                ),
            )

            runCurrent()
            assertEquals(0, server.requestCount)
            val baseUrl = server.url("/").toString().trimEnd('/')
            gate.complete(ServerConfig(baseUrl, "persisted-token"))

            val sheet = vm.state.first { it.sheetState is SheetState.Draft && !it.isLoading }.sheetState
            var request = server.takeRequest(0, TimeUnit.SECONDS)
            while (request != null) {
                seenTokens += request.getHeader("Authorization")
                request = server.takeRequest(0, TimeUnit.SECONDS)
            }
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
                            """{"id":"s1","title":"Banyoles","lat":42.1,"lng":2.7,"created_at":"2026-12-20T00:00:00Z","updated_at":"2026-12-20T00:00:00Z","list_ids":[],"links":[],"visits":[],"tracks":[]}""",
                        )
                    request.path == "/api/v1/spots/s2" ->
                        MockResponse().setResponseCode(500).setBody("""{"code":"internal","message":"db unavailable"}""")
                    request.path?.startsWith("/api/v1/spots") == true ->
                        MockResponse().setResponseCode(200).setBody(
                            """{"items":[{"id":"s1","title":"Banyoles","lat":42.1,"lng":2.7,"list_ids":[],"visit_count":1,"created_at":"2026-12-20T00:00:00Z","updated_at":"2026-12-20T00:00:00Z"},{"id":"s2","title":"Pedraforca","lat":42.2,"lng":1.7,"list_ids":[],"visit_count":0,"created_at":"2026-12-20T00:00:00Z","updated_at":"2026-12-20T00:00:00Z"}],"next_cursor":null}""",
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
            val vm = model(api, settings)
            vm.state.first { !it.isLoading }

            vm.selectSpot("s1", flyToSpot = false)
            val first = vm.state.first {
                (it.sheetState as? SheetState.Detail)?.loadState is DetailLoadState.Loaded
            }.sheetState as SheetState.Detail
            val loaded = first.loadState as DetailLoadState.Loaded
            assertEquals("s1", loaded.detail.id)

            // Switching to failing spot s2 must NOT keep s1 loaded and must transition to Error
            vm.selectSpot("s2", flyToSpot = false)
            assertEquals(DetailLoadState.Loading, (vm.state.value.sheetState as SheetState.Detail).loadState)

            val detailState = vm.state.first {
                (it.sheetState as? SheetState.Detail)?.loadState is DetailLoadState.Error
            }.sheetState as SheetState.Detail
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
                    request.method == "PUT" && request.path?.startsWith("/api/v1/spot-creations/") == true ->
                        MockResponse().setResponseCode(400).setBody("""{"code":"invalid","message":"title too long"}""")
                    request.path?.startsWith("/api/v1/reverse-geocode") == true ->
                        MockResponse().setResponseCode(200).setBody("""{"title":"Spot","location_label":"Girona"}""")
                    request.path?.startsWith("/api/v1/spots") == true ->
                        MockResponse().setResponseCode(200).setBody(
                            """{"items":[{"id":"s1","title":"Banyoles","lat":42.1,"lng":2.7,"list_ids":[],"visit_count":1,"created_at":"2026-12-20T00:00:00Z","updated_at":"2026-12-20T00:00:00Z"},{"id":"s2","title":"Pedraforca","lat":42.2,"lng":1.7,"list_ids":[],"visit_count":0,"created_at":"2026-12-20T00:00:00Z","updated_at":"2026-12-20T00:00:00Z"}],"next_cursor":null}""",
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
            val vm = model(api, settings)
            vm.state.first { !it.isLoading }

            vm.onMapPick(MapPickEvent(rawCoords = LatLng(42.1, 2.7), snappedPlace = null))
            val ok = vm.createSpotFromDraft(
                title = "Too long",
                locationLabel = null,
                summary = "My notes",
                listIds = emptySet(),
                initialLink = null,
            )
            assertFalse(ok)
            assertEquals("title too long", vm.state.value.snackbar?.message)
            assertTrue(vm.state.value.sheetState is SheetState.Draft)
        } finally {
            server.shutdown()
        }
    }
    @Test
    fun retryDraft_afterLostResponseReusesCompositePutWithListsAndLinks() = runTest(testDispatcher) {
        MockWebServer().use { server ->
            val creations = mutableListOf<RecordedRequest>()
            val extraAttachmentCalls = mutableListOf<RecordedRequest>()
            server.dispatcher = object : Dispatcher() {
                override fun dispatch(request: RecordedRequest): MockResponse = when {
                    request.path == "/api/v1/spots/saved/links" ||
                        request.path == "/api/v1/lists/weekends/spots/saved" -> synchronized(extraAttachmentCalls) {
                        extraAttachmentCalls += request
                        failure(500, "unexpected extra attachment call")
                    }
                    request.path == "/api/v1/spots/saved" -> json(savedSpot)
                    request.path?.startsWith("/api/v1/spot-creations/") == true -> synchronized(creations) {
                        creations += request
                        when (creations.size) {
                            1 -> MockResponse().setSocketPolicy(SocketPolicy.DISCONNECT_AFTER_REQUEST)
                            2 -> failure(413, "Request body too large")
                            3 -> json(savedSpot)
                            else -> json(savedSpot).setResponseCode(201)
                        }
                    }
                    else -> incidentalResponse(request)
                }
            }

            val vm = model(server)
            vm.state.first { !it.isLoading }
            vm.onMapPick(MapPickEvent(rawCoords = LatLng(42.4, 2.8), snappedPlace = null))
            val seed = DraftLinkSeed("https://example.com/route")
            assertFalse(vm.createSpotFromDraft("Original", "Pyrenees", "First note", setOf("weekends"), seed))
            assertTrue(vm.state.value.sheetState is SheetState.Draft)
            val pending = (vm.state.value.sheetState as SheetState.Draft).pendingSave
            assertFalse(vm.createSpotFromDraft("Changed", null, "Replacement", emptySet(), null))
            assertEquals(pending, (vm.state.value.sheetState as SheetState.Draft).pendingSave)
            assertEquals("Request body too large", vm.state.value.snackbar?.message)
            assertTrue(vm.createSpotFromDraft("Changed", null, "Replacement", emptySet(), null))
            val completed = vm.state.first { it.snackbar?.message == "Saved \"Original\"" }
            val detail = completed.sheetState as SheetState.Detail
            assertEquals("saved", (detail.loadState as DetailLoadState.Loaded).detail.id)
            assertFalse(vm.createSpotFromDraft("Original", null, "", emptySet(), null))

            vm.onMapPick(MapPickEvent(rawCoords = LatLng(42.4, 2.8), snappedPlace = null))
            assertTrue(vm.createSpotFromDraft("Original", null, "", emptySet(), null))
            val (first, oversizedRetry, replay, nextDraft) = synchronized(creations) {
                assertEquals(4, creations.size)
                creations.toList()
            }
            assertEquals("PUT", first.method)
            assertEquals("PUT", replay.method)
            val firstKey = UUID.fromString(first.path!!.substringAfterLast('/'))
            val secondKey = UUID.fromString(nextDraft.path!!.substringAfterLast('/'))
            assertTrue(firstKey != secondKey)
            assertEquals(first.path, oversizedRetry.path)
            assertEquals(first.path, replay.path)
            val body = Json.parseToJsonElement(first.body.readUtf8())
            assertEquals(
                Json.parseToJsonElement(
                    """{"title":"Original","location_label":"Pyrenees","lat":42.4,"lng":2.8,"summary":"First note","list_ids":["weekends"],"links":[{"url":"https://example.com/route"}]}""",
                ),
                body,
            )
            assertEquals(body, Json.parseToJsonElement(oversizedRetry.body.readUtf8()))
            assertEquals(body, Json.parseToJsonElement(replay.body.readUtf8()))
            assertEquals(0, synchronized(extraAttachmentCalls) { extraAttachmentCalls.size })
        }
    }

    @Test
    fun firstDraftSave_rejectedForSizeAllowsCorrection() = runTest(testDispatcher) {
        MockWebServer().use { server ->
            val creations = mutableListOf<RecordedRequest>()
            server.dispatcher = responding { request ->
                if (request.path?.startsWith("/api/v1/spot-creations/") == true) {
                    synchronized(creations) {
                        creations += request
                        if (creations.size == 1) failure(413, "Request body too large") else json(savedSpot)
                    }
                } else {
                    incidentalResponse(request)
                }
            }

            val vm = model(server)
            vm.state.first { !it.isLoading }
            vm.onMapPick(MapPickEvent(rawCoords = LatLng(42.4, 2.8), snappedPlace = null))
            assertFalse(vm.createSpotFromDraft("Original", null, "x".repeat(1024), emptySet(), null))
            val draft = vm.state.value.sheetState as SheetState.Draft
            assertFalse(draft.isSaving)
            assertEquals(null, draft.pendingSave)
            assertEquals("Request body too large", vm.state.value.snackbar?.message)

            assertTrue(vm.createSpotFromDraft("Original", null, "Shortened", emptySet(), null))
            synchronized(creations) {
                val (first, corrected) = creations
                assertTrue(first.path != corrected.path)
                assertTrue(corrected.body.readUtf8().contains("Shortened"))
            }
        }
    }

    @Test
    fun firstDraftSave_rejectedForMissingListOrConflictAllowsCorrection() = runTest(testDispatcher) {
        MockWebServer().use { server ->
            val creations = mutableListOf<RecordedRequest>()
            server.dispatcher = responding { request ->
                if (request.path?.startsWith("/api/v1/spot-creations/") == true) {
                    synchronized(creations) {
                        creations += request
                        when (creations.size) {
                            1 -> failure(404, "list not found")
                            2 -> failure(409, "duplicate link")
                            else -> json(savedSpot, 201)
                        }
                    }
                } else {
                    incidentalResponse(request)
                }
            }

            val vm = model(server)
            vm.state.first { !it.isLoading }
            vm.onMapPick(MapPickEvent(rawCoords = LatLng(42.4, 2.8), snappedPlace = null))
            assertFalse(vm.createSpotFromDraft("Original", null, "", setOf("missing"), null))
            assertEquals(null, (vm.state.value.sheetState as SheetState.Draft).pendingSave)
            assertEquals("list not found", vm.state.value.snackbar?.message)

            assertFalse(vm.createSpotFromDraft("Original", null, "", emptySet(), DraftLinkSeed("https://example.com/a")))
            assertEquals(null, (vm.state.value.sheetState as SheetState.Draft).pendingSave)
            assertEquals("duplicate link", vm.state.value.snackbar?.message)

            assertTrue(vm.createSpotFromDraft("Corrected", null, "", emptySet(), null))
            synchronized(creations) {
                assertEquals(3, creations.size)
                assertEquals(3, creations.map { it.path }.toSet().size)
            }
        }
    }

    @Test
    fun compositeCreate_warnsWhenOlderServerDropsListsOrLinksOn201ButNotOn200Replay() = runTest(testDispatcher) {
        MockWebServer().use { server ->
            val creations = AtomicInteger()
            server.dispatcher = responding { request ->
                if (request.path?.startsWith("/api/v1/spot-creations/") == true) {
                    if (creations.incrementAndGet() == 1) {
                        json(savedSpot, 201)
                    } else {
                        json(savedSpot, 200)
                    }
                } else {
                    incidentalResponse(request)
                }
            }

            val vm = model(server)
            vm.state.first { !it.isLoading }

            vm.onMapPick(MapPickEvent(rawCoords = LatLng(42.4, 2.8), snappedPlace = null))
            assertTrue(vm.createSpotFromDraft("Original", null, "", setOf("weekends"), null))
            assertEquals(
                "Saved spot, but this server version ignored initial lists or links",
                vm.state.value.snackbar?.message,
            )

            vm.onMapPick(MapPickEvent(rawCoords = LatLng(42.4, 2.8), snappedPlace = null))
            assertTrue(vm.createSpotFromDraft("Original", null, "", setOf("weekends"), null))
            assertEquals("Saved \"Original\"", vm.state.value.snackbar?.message)
        }
    }

    @Test
    fun coldRestart_afterLostSaveResponseRestoresDraftAndReplaysSameRequestId() = runTest(testDispatcher) {
        MockWebServer().use { server ->
            val creations = mutableListOf<RecordedRequest>()
            server.dispatcher = responding { request ->
                when {
                    request.path?.startsWith("/api/v1/spot-creations/") == true -> synchronized(creations) {
                        creations += request
                        if (creations.size == 1) {
                            MockResponse().setSocketPolicy(SocketPolicy.DISCONNECT_AFTER_REQUEST)
                        } else {
                            json(
                                """{"id":"saved","title":"Mist Ridge","location_label":"Pyrenees","lat":42.4,"lng":2.8,"summary":"Foggy ridge","created_at":"2026-12-20T00:00:00Z","updated_at":"2026-12-20T00:00:00Z","list_ids":["weekends"],"links":[{"id":"l1","spot_id":"saved","url":"https://example.com/mist","kind":"web","title":null,"labels":["route"],"created_at":"2026-12-20T00:00:00Z","updated_at":"2026-12-20T00:00:00Z"}],"visits":[],"tracks":[]}""",
                                200,
                            )
                        }
                    }
                    else -> incidentalResponse(request)
                }
            }

            val settings = FakeSettingsRepo(
                CompletableDeferred(ServerConfig(server.url("/").toString().trimEnd('/'))),
            )
            val client = OkHttpClient.Builder().retryOnConnectionFailure(false).build()
            val api = TrailmarkApi(client) { settings.awaitLoaded() }

            val vm1 = model(api, settings)
            vm1.state.first { !it.isLoading }
            vm1.onMapPick(MapPickEvent(rawCoords = LatLng(42.4, 2.8), snappedPlace = null))
            assertFalse(
                vm1.createSpotFromDraft(
                    title = "Mist Ridge",
                    locationLabel = "Pyrenees",
                    summary = "Foggy ridge",
                    listIds = setOf("weekends"),
                    initialLink = DraftLinkSeed("https://example.com/mist", labels = listOf("route")),
                ),
            )
            val persisted = settings.loadPendingDraftSave()
            assertTrue(persisted != null)

            // Simulate full process death and cold restart with a brand-new ViewModel reading the same store.
            val vm2 = model(api, settings)
            val restored = vm2.state.first { it.sheetState is SheetState.Draft }
            val restoredSheet = restored.sheetState as SheetState.Draft
            assertEquals(persisted!!.requestId, restoredSheet.pendingSave?.requestId?.toString())
            assertEquals("Mist Ridge", restoredSheet.draft.title)
            assertEquals(setOf("weekends"), restoredSheet.draft.listIds)
            assertEquals("https://example.com/mist", restoredSheet.draft.initialLink?.url)

            assertTrue(vm2.createSpotFromDraft("Ignored", null, "", emptySet(), null))
            val detail = vm2.state.value.sheetState as SheetState.Detail
            assertEquals("saved", (detail.loadState as DetailLoadState.Loaded).detail.id)
            assertEquals(null, settings.loadPendingDraftSave())

            val (first, replay) = synchronized(creations) {
                assertEquals(2, creations.size)
                creations[0] to creations[1]
            }
            assertEquals(first.path, replay.path)
            assertEquals(
                Json.parseToJsonElement(first.body.readUtf8()),
                Json.parseToJsonElement(replay.body.readUtf8()),
            )
        }
    }

    @Test
    fun coldRestart_dismissingRestoredDraftClearsPersistenceAndRefusesDifferentServer() = runTest(testDispatcher) {
        MockWebServer().use { original ->
            MockWebServer().use { replacement ->
                original.dispatcher = responding { request ->
                    if (request.path?.startsWith("/api/v1/spot-creations/") == true) {
                        MockResponse().setSocketPolicy(SocketPolicy.DISCONNECT_AFTER_REQUEST)
                    } else {
                        incidentalResponse(request)
                    }
                }
                val replacementHits = AtomicInteger()
                replacement.dispatcher = responding { request ->
                    if (request.path?.startsWith("/api/v1/spot-creations/") == true) {
                        replacementHits.incrementAndGet()
                    }
                    incidentalResponse(request)
                }

                val settings = FakeSettingsRepo(
                    CompletableDeferred(ServerConfig(original.url("/").toString().trimEnd('/'))),
                )
                val client = OkHttpClient.Builder().retryOnConnectionFailure(false).build()
                val api = TrailmarkApi(client) { settings.awaitLoaded() }

                val vm1 = model(api, settings)
                vm1.state.first { !it.isLoading }
                vm1.onMapPick(MapPickEvent(rawCoords = LatLng(42.4, 2.8), snappedPlace = null))
                assertFalse(vm1.createSpotFromDraft("Original", null, "", emptySet(), null))
                assertTrue(settings.loadPendingDraftSave() != null)

                settings.update(replacement.url("/").toString().trimEnd('/'), "")
                val vm2 = model(api, settings)
                vm2.state.first { it.sheetState is SheetState.Draft }
                assertFalse(vm2.createSpotFromDraft("Original", null, "", emptySet(), null))
                assertEquals(0, replacementHits.get())
                assertEquals(
                    "Switch back to the original server to finish saving this spot",
                    vm2.state.value.snackbar?.message,
                )

                vm2.dismissDraft()
                runCurrent()
                assertEquals(null, settings.loadPendingDraftSave())

                val vm3 = model(api, settings)
                vm3.state.first { !it.isLoading }
                assertEquals(SheetState.SpotList, vm3.state.value.sheetState)
            }
        }
    }

    @Test
    fun firstDraftSave_terminalRejectionClearsPersistedDraft() = runTest(testDispatcher) {
        MockWebServer().use { server ->
            server.dispatcher = responding { request ->
                if (request.path?.startsWith("/api/v1/spot-creations/") == true) {
                    failure(404, "list not found")
                } else {
                    incidentalResponse(request)
                }
            }
            val settings = FakeSettingsRepo(
                CompletableDeferred(ServerConfig(server.url("/").toString().trimEnd('/'))),
            )
            val api = TrailmarkApi(OkHttpClient.Builder().retryOnConnectionFailure(false).build()) {
                settings.awaitLoaded()
            }
            val vm = model(api, settings)
            vm.state.first { !it.isLoading }
            vm.onMapPick(MapPickEvent(rawCoords = LatLng(42.4, 2.8), snappedPlace = null))
            assertFalse(vm.createSpotFromDraft("Original", null, "", setOf("missing"), null))
            assertEquals(null, settings.loadPendingDraftSave())
        }
    }

    @Test
    fun activePendingDraft_blocksNavigationAndShareOverwritesUntilDismissed() = runTest(testDispatcher) {
        MockWebServer().use { server ->
            server.dispatcher = responding { request ->
                if (request.path?.startsWith("/api/v1/spot-creations/") == true) {
                    MockResponse().setSocketPolicy(SocketPolicy.DISCONNECT_AFTER_REQUEST)
                } else {
                    incidentalResponse(request)
                }
            }
            val settings = FakeSettingsRepo(
                CompletableDeferred(ServerConfig(server.url("/").toString().trimEnd('/'))),
            )
            val api = TrailmarkApi(OkHttpClient.Builder().retryOnConnectionFailure(false).build()) {
                settings.awaitLoaded()
            }
            val vm = model(api, settings)
            vm.state.first { !it.isLoading }
            vm.onMapPick(MapPickEvent(rawCoords = LatLng(42.4, 2.8), snappedPlace = null))
            assertFalse(vm.createSpotFromDraft("Protected Spot", null, "", emptySet(), null))
            val pending = (vm.state.value.sheetState as SheetState.Draft).pendingSave!!

            vm.selectSpot("other-spot")
            vm.pickGeocodeResult(
                com.trailmark.app.data.GeocodeResult(title = "Other", lat = 41.0, lng = 2.0),
            )
            vm.handleSharedGeo(
                com.trailmark.app.domain.SharedGeoPayload(LatLng(41.5, 2.5), "Shared Geo"),
            )
            vm.handleSharedLink(
                SharedLinkPayload(
                    url = "https://loc.wiki/t/999",
                    suggestedTitle = null,
                    isGoogleMaps = false,
                ),
            )
            vm.startNewSpotForPendingShare(title = "New Share", labels = listOf("route"))

            val stillDraft = vm.state.value.sheetState as SheetState.Draft
            assertEquals(pending.requestId, stillDraft.pendingSave?.requestId)
            assertEquals(pending.requestId.toString(), settings.loadPendingDraftSave()?.requestId)
        }
    }

    @Test
    fun retryDraft_refusesToSendAnUnconfirmedSaveToADifferentServer() = runTest(testDispatcher) {
        MockWebServer().use { original ->
            MockWebServer().use { replacement ->
                original.dispatcher = responding { request ->
                    if (request.path?.startsWith("/api/v1/spot-creations/") == true) {
                        MockResponse().setSocketPolicy(SocketPolicy.DISCONNECT_AFTER_REQUEST)
                    } else {
                        incidentalResponse(request)
                    }
                }
                replacement.dispatcher = responding { request -> incidentalResponse(request) }
                val vm = model(original)
                vm.state.first { !it.isLoading }
                vm.onMapPick(MapPickEvent(rawCoords = LatLng(42.4, 2.8), snappedPlace = null))
                vm.state.first { (it.sheetState as? SheetState.Draft)?.draft?.isResolvingPlace == false }
                assertFalse(vm.createSpotFromDraft("Original", null, "", emptySet(), null))

                val newBase = replacement.url("/").toString().trimEnd('/')
                vm.saveServerSettings(newBase, "")
                vm.state.first { it.serverConfig.serverUrl == newBase && !it.isLoading }
                val requestCount = replacement.requestCount
                assertFalse(vm.createSpotFromDraft("Original", null, "", emptySet(), null))
                assertEquals(requestCount, replacement.requestCount)
                assertTrue(vm.state.value.sheetState is SheetState.Draft)
            }
        }
    }

    @Test
    fun blankRefresh_doesNotEraseNewerNoteOnlyMatches() = runTest(testDispatcher) {
        MockWebServer().use { server ->
            val refreshStarted = CompletableDeferred<Unit>()
            val releaseRefresh = CountDownLatch(1)
            server.dispatcher = responding { request ->
                if (request.requestUrl?.encodedPath == "/api/v1/spots" &&
                    request.requestUrl?.queryParameter("q") == null
                ) {
                    refreshStarted.complete(Unit)
                    check(releaseRefresh.await(10, TimeUnit.SECONDS))
                    json("""{"items":[]}""")
                } else {
                    incidentalResponse(request, searchId = "note-match")
                }
            }
            try {
                val vm = model(server)
                refreshStarted.await()
                vm.setSpotFilterQuery("hidden note")
                vm.state.first { it.serverFilteredSpots?.singleOrNull()?.id == "note-match" }
                releaseRefresh.countDown()
                val finished = vm.state.first { !it.isLoading }
                assertEquals(listOf("note-match"), finished.visibleSpots.map { it.id })

                vm.setSpotFilterQuery("")
                assertEquals(null, vm.state.value.serverFilteredSpots)
            } finally {
                releaseRefresh.countDown()
            }
        }
    }

    @Test
    fun refreshForSameQuery_cannotReplaceNewerSearchAfterClearingAndRetyping() = runTest(testDispatcher) {
        MockWebServer().use { server ->
            val staleSearchStarted = CompletableDeferred<Unit>()
            val releaseStaleSearch = CountDownLatch(1)
            val searches = AtomicInteger()
            server.dispatcher = responding { request ->
                if (request.requestUrl?.queryParameter("q") == "hidden note") {
                    when (searches.incrementAndGet()) {
                        1 -> spotPage("initial-match")
                        2 -> {
                            staleSearchStarted.complete(Unit)
                            check(releaseStaleSearch.await(10, TimeUnit.SECONDS))
                            spotPage("stale-match")
                        }
                        else -> spotPage("newer-match")
                    }
                } else {
                    incidentalResponse(request)
                }
            }
            try {
                val vm = model(server)
                vm.state.first { !it.isLoading }
                vm.setSpotFilterQuery("hidden note")
                vm.state.first { it.serverFilteredSpots?.singleOrNull()?.id == "initial-match" }
                vm.refreshAll()
                staleSearchStarted.await()
                vm.setSpotFilterQuery("")
                assertEquals(null, vm.state.value.serverFilteredSpots)
                vm.setSpotFilterQuery("hidden note")
                vm.state.first { it.serverFilteredSpots?.singleOrNull()?.id == "newer-match" }
                releaseStaleSearch.countDown()
                assertEquals(listOf("newer-match"), vm.state.first { !it.isLoading }.visibleSpots.map { it.id })
            } finally {
                releaseStaleSearch.countDown()
            }
        }
    }

    @Test
    fun switchingServers_dropsThePreviousNoteSearchForTheSameQuery() = runTest(testDispatcher) {
        MockWebServer().use { original ->
            MockWebServer().use { replacement ->
                val oldSearchStarted = CompletableDeferred<Unit>()
                val releaseOldSearch = CountDownLatch(1)
                val oldSearchCanceled = CompletableDeferred<Unit>()
                original.dispatcher = responding { request ->
                    if (request.requestUrl?.queryParameter("q") == "hidden note") {
                        oldSearchStarted.complete(Unit)
                        check(releaseOldSearch.await(10, TimeUnit.SECONDS))
                    }
                    incidentalResponse(request, searchId = "old-server")
                }
                replacement.dispatcher = responding { request ->
                    incidentalResponse(request, searchId = "new-server")
                }
                try {
                    val vm = model(original, object : EventListener() {
                        override fun canceled(call: Call) {
                            if (call.request().url.queryParameter("q") == "hidden note") {
                                oldSearchCanceled.complete(Unit)
                            }
                        }
                    })
                    vm.state.first { !it.isLoading }
                    vm.setSpotFilterQuery("hidden note")
                    oldSearchStarted.await()
                    val newBase = replacement.url("/").toString().trimEnd('/')
                    vm.saveServerSettings(newBase, "")
                    val loaded = vm.state.first { it.serverConfig.serverUrl == newBase && !it.isLoading }
                    assertEquals(listOf("new-server"), loaded.visibleSpots.map { it.id })
                    releaseOldSearch.countDown()
                    assertTrue(oldSearchCanceled.isCompleted)
                    vm.setSpotFilterQuery("")
                    assertEquals(null, vm.state.value.serverFilteredSpots)
                } finally {
                    releaseOldSearch.countDown()
                }
            }
        }
    }

    @Test
    fun markBeenHere_logsDatelessVisitAndRefreshesDetail() = runTest(testDispatcher) {
        MockWebServer().use { server ->
            val visitBodies = mutableListOf<String>()
            var visited = false
            server.dispatcher = responding { request ->
                when {
                    request.path == "/api/v1/spots/s1/visits" && request.method == "POST" -> {
                        visitBodies += request.body.readUtf8()
                        visited = true
                        MockResponse().setResponseCode(201).setBody(
                            """{"id":"v1","spot_id":"s1","track_id":null,"visited_on":null,"rating":null,"notes":"","created_at":"2026-12-20T00:00:00Z","updated_at":"2026-12-20T00:00:00Z"}""",
                        )
                    }
                    request.path == "/api/v1/spots/s1" -> {
                        val visitsJson = if (visited) {
                            """[{"id":"v1","spot_id":"s1","track_id":null,"visited_on":null,"rating":null,"notes":"","created_at":"2026-12-20T00:00:00Z","updated_at":"2026-12-20T00:00:00Z"}]"""
                        } else {
                            "[]"
                        }
                        json(
                            """{"id":"s1","title":"Pedraforca","lat":42.24,"lng":1.7,"created_at":"2026-12-20T00:00:00Z","updated_at":"2026-12-20T00:00:00Z","list_ids":[],"links":[],"visits":$visitsJson,"tracks":[]}""",
                        )
                    }
                    request.path == "/api/v1/spots" -> json(
                        """{"items":[{"id":"s1","title":"Pedraforca","lat":42.24,"lng":1.7,"list_ids":[],"visit_count":${if (visited) 1 else 0},"track_count":0,"created_at":"2026-12-20T00:00:00Z","updated_at":"2026-12-20T00:00:00Z"}],"next_cursor":null}""",
                    )
                    else -> incidentalResponse(request)
                }
            }

            val vm = model(server)
            vm.state.first { !it.isLoading }
            vm.selectSpot("s1", flyToSpot = false)
            vm.state.first { (it.sheetState as? SheetState.Detail)?.loadState is DetailLoadState.Loaded }

            assertTrue(vm.markBeenHere("s1", "Pedraforca"))
            val updated = vm.state.first { state ->
                val loaded = (state.sheetState as? SheetState.Detail)?.loadState as? DetailLoadState.Loaded
                loaded?.detail?.visits?.size == 1
            }
            assertEquals("Marked \"Pedraforca\" visited", updated.snackbar?.message)
            assertEquals("Undo", updated.snackbar?.actionLabel)
            assertEquals(1, visitBodies.size)
            assertEquals(Json.parseToJsonElement("""{"notes":""}"""), Json.parseToJsonElement(visitBodies.single()))
        }
    }

    @Test
    fun trackManagement_uploadsSelectsRenamesDeletesAndTogglesAllTracks() = runTest(testDispatcher) {
        MockWebServer().use { server ->
            val track1 = """{"id":"t1","spot_id":"s1","name":"Enforcadura Loop","filename":"loop.gpx","distance_m":9400.0,"elevation_gain_m":910.0,"elevation_loss_m":910.0,"min_ele_m":1550.0,"max_ele_m":2460.0,"start_lat":42.23,"start_lng":1.70,"end_lat":42.23,"end_lng":1.70,"bbox":{"min_lat":42.22,"max_lat":42.25,"min_lng":1.69,"max_lng":1.72},"is_loop":true,"point_count":2,"preview_coords":[[1.70,42.23],[1.71,42.24]],"detail_points":[{"lat":42.23,"lng":1.70,"ele_m":1550.0,"dist_m":0.0},{"lat":42.24,"lng":1.71,"ele_m":2460.0,"dist_m":9400.0}],"waypoints":[],"created_at":"2026-12-20T00:00:00Z","updated_at":"2026-12-20T00:00:00Z"}"""
            var tracksState = mutableListOf<String>()

            server.dispatcher = responding { request ->
                when {
                    request.path?.startsWith("/api/v1/spots/s1/tracks") == true && request.method == "POST" -> {
                        tracksState = mutableListOf(track1)
                        MockResponse().setResponseCode(201).setBody(track1)
                    }
                    request.path == "/api/v1/tracks/t1" && request.method == "PATCH" -> {
                        val renamed = track1.replace("Enforcadura Loop", "Classic Loop")
                        tracksState = mutableListOf(renamed)
                        json(renamed)
                    }
                    request.path == "/api/v1/tracks/t1" && request.method == "DELETE" -> {
                        tracksState = mutableListOf()
                        MockResponse().setResponseCode(204)
                    }
                    request.path == "/api/v1/spots/s1" -> json(
                        """{"id":"s1","title":"Pedraforca","lat":42.24,"lng":1.7,"created_at":"2026-12-20T00:00:00Z","updated_at":"2026-12-20T00:00:00Z","list_ids":[],"links":[],"visits":[],"tracks":[${tracksState.joinToString(",")}]}""",
                    )
                    request.path == "/api/v1/spots" -> json(
                        """{"items":[{"id":"s1","title":"Pedraforca","lat":42.24,"lng":1.7,"list_ids":[],"visit_count":0,"track_count":${tracksState.size},"created_at":"2026-12-20T00:00:00Z","updated_at":"2026-12-20T00:00:00Z"}],"next_cursor":null}""",
                    )
                    else -> incidentalResponse(request)
                }
            }

            val vm = model(server)
            vm.state.first { !it.isLoading }
            assertFalse(vm.state.value.showAllTracks)
            vm.toggleShowAllTracks()
            assertTrue(vm.state.value.showAllTracks)

            vm.selectSpot("s1", flyToSpot = false)
            vm.state.first { (it.sheetState as? SheetState.Detail)?.loadState is DetailLoadState.Loaded }

            vm.uploadTrack("s1", "<gpx/>".toByteArray(), "loop.gpx")
            val afterUpload = vm.state.first { state ->
                val loaded = (state.sheetState as? SheetState.Detail)?.loadState as? DetailLoadState.Loaded
                state.activeTrackId == "t1" && loaded?.detail?.tracks?.size == 1
            }
            val loadedAfterUpload = (afterUpload.sheetState as SheetState.Detail).loadState as DetailLoadState.Loaded
            assertEquals("Enforcadura Loop", loadedAfterUpload.detail.tracks.single().name)
            assertTrue(afterUpload.flyTo != null)

            assertTrue(vm.renameTrack("s1", "t1", "Classic Loop"))
            val afterRename = vm.state.first { state ->
                val loaded = (state.sheetState as? SheetState.Detail)?.loadState as? DetailLoadState.Loaded
                loaded?.detail?.tracks?.singleOrNull()?.name == "Classic Loop"
            }
            assertEquals("t1", afterRename.activeTrackId)
            val renamedTrack = ((afterRename.sheetState as SheetState.Detail).loadState as DetailLoadState.Loaded)
                .detail.tracks.single()

            vm.deleteTrack("s1", renamedTrack)
            val afterDelete = vm.state.first { state ->
                val loaded = (state.sheetState as? SheetState.Detail)?.loadState as? DetailLoadState.Loaded
                loaded?.detail?.tracks?.isEmpty() == true
            }
            assertEquals(null, afterDelete.activeTrackId)
        }
    }

    @Test
    fun uploadTrack_completingAfterSpotSwitchDoesNotCancelOrHijackSelectedSpot() = runTest(testDispatcher) {
        MockWebServer().use { server ->
            val uploadStarted = CompletableDeferred<Unit>()
            val releaseUpload = CountDownLatch(1)
            val detailBStarted = CompletableDeferred<Unit>()
            val releaseDetailB = CountDownLatch(1)
            val track1 = """{"id":"t1","spot_id":"s1","name":"Loop","filename":"loop.gpx","distance_m":9400.0,"elevation_gain_m":910.0,"elevation_loss_m":910.0,"min_ele_m":1550.0,"max_ele_m":2460.0,"start_lat":42.23,"start_lng":1.70,"end_lat":42.23,"end_lng":1.70,"bbox":{"min_lat":42.22,"max_lat":42.25,"min_lng":1.69,"max_lng":1.72},"is_loop":true,"point_count":2,"preview_coords":[[1.70,42.23],[1.71,42.24]],"detail_points":[{"lat":42.23,"lng":1.70,"ele_m":1550.0,"dist_m":0.0},{"lat":42.24,"lng":1.71,"ele_m":2460.0,"dist_m":9400.0}],"waypoints":[],"created_at":"2026-12-20T00:00:00Z","updated_at":"2026-12-20T00:00:00Z"}"""

            server.dispatcher = responding { request ->
                when {
                    request.path?.startsWith("/api/v1/spots/s1/tracks") == true && request.method == "POST" -> {
                        uploadStarted.complete(Unit)
                        check(releaseUpload.await(10, TimeUnit.SECONDS))
                        MockResponse().setResponseCode(201).setBody(track1)
                    }
                    request.path == "/api/v1/spots/s1" -> json(
                        """{"id":"s1","title":"Spot A","lat":42.24,"lng":1.7,"created_at":"2026-12-20T00:00:00Z","updated_at":"2026-12-20T00:00:00Z","list_ids":[],"links":[],"visits":[],"tracks":[]}""",
                    )
                    request.path == "/api/v1/spots/s2" -> {
                        detailBStarted.complete(Unit)
                        check(releaseDetailB.await(10, TimeUnit.SECONDS))
                        json(
                            """{"id":"s2","title":"Spot B","lat":42.10,"lng":2.7,"created_at":"2026-12-20T00:00:00Z","updated_at":"2026-12-20T00:00:00Z","list_ids":[],"links":[],"visits":[],"tracks":[]}""",
                        )
                    }
                    request.path == "/api/v1/spots" -> json(
                        """{"items":[{"id":"s1","title":"Spot A","lat":42.24,"lng":1.7,"list_ids":[],"visit_count":0,"track_count":0,"created_at":"2026-12-20T00:00:00Z","updated_at":"2026-12-20T00:00:00Z"},{"id":"s2","title":"Spot B","lat":42.10,"lng":2.7,"list_ids":[],"visit_count":0,"track_count":0,"created_at":"2026-12-20T00:00:00Z","updated_at":"2026-12-20T00:00:00Z"}],"next_cursor":null}""",
                    )
                    else -> incidentalResponse(request)
                }
            }

            try {
                val vm = model(server)
                vm.state.first { !it.isLoading }
                vm.selectSpot("s1", flyToSpot = false)
                vm.state.first { (it.sheetState as? SheetState.Detail)?.loadState is DetailLoadState.Loaded }

                vm.uploadTrack("s1", "<gpx/>".toByteArray(), "loop.gpx")
                uploadStarted.await()

                // Switch to s2 while s1's upload is still in flight
                vm.selectSpot("s2", flyToSpot = false)
                detailBStarted.await()
                val flyBeforeUploadFinish = vm.state.value.flyTo

                // Release s1's upload before s2's detail finishes
                releaseUpload.countDown()
                vm.state.first { !it.isUploadingTrack }

                // s1's upload must NOT hijack activeTrackId, flyTo, or cancel s2's fetch
                assertEquals(null, vm.state.value.activeTrackId)
                assertEquals(flyBeforeUploadFinish, vm.state.value.flyTo)

                releaseDetailB.countDown()
                val loadedB = vm.state.first { state ->
                    val detail = state.sheetState as? SheetState.Detail
                    detail?.spotId == "s2" && detail.loadState is DetailLoadState.Loaded
                }
                assertEquals("Spot B", ((loadedB.sheetState as SheetState.Detail).loadState as DetailLoadState.Loaded).detail.title)
            } finally {
                releaseUpload.countDown()
                releaseDetailB.countDown()
            }
        }
    }

    @Test
    fun sharedGpx_previewsOpensDraftAndAttachesOrCreatesSpot() = runTest(testDispatcher) {
        MockWebServer().use { server ->
            val uploadedTo = mutableListOf<String>()
            val previewJson = """{"name":"Puig Ou","filename":"Puig_Ou.gpx","distance_m":6200.0,"elevation_gain_m":410.0,"elevation_loss_m":410.0,"min_ele_m":800.0,"max_ele_m":1210.0,"start_lat":42.24,"start_lng":1.70,"end_lat":42.24,"end_lng":1.70,"bbox":{"min_lat":42.23,"max_lat":42.25,"min_lng":1.69,"max_lng":1.71},"is_loop":true,"point_count":2,"preview_coords":[[1.70,42.24],[1.71,42.25]],"waypoints":[]}"""
            val trackJson = """{"id":"t_puig","spot_id":"s1","name":"Puig Ou","filename":"Puig_Ou.gpx","distance_m":6200.0,"elevation_gain_m":410.0,"elevation_loss_m":410.0,"min_ele_m":800.0,"max_ele_m":1210.0,"start_lat":42.24,"start_lng":1.70,"end_lat":42.24,"end_lng":1.70,"bbox":{"min_lat":42.23,"max_lat":42.25,"min_lng":1.69,"max_lng":1.71},"is_loop":true,"point_count":2,"preview_coords":[[1.70,42.24],[1.71,42.25]],"detail_points":[{"lat":42.24,"lng":1.70,"ele_m":800.0,"dist_m":0.0},{"lat":42.25,"lng":1.71,"ele_m":1210.0,"dist_m":6200.0}],"waypoints":[],"created_at":"2026-12-20T00:00:00Z","updated_at":"2026-12-20T00:00:00Z"}"""
            server.dispatcher = responding { request ->
                when {
                    request.path?.startsWith("/api/v1/gpx/preview") == true && request.method == "POST" ->
                        json(previewJson)
                    request.path?.startsWith("/api/v1/spots/s1/tracks") == true && request.method == "POST" -> {
                        uploadedTo += "s1"
                        MockResponse().setResponseCode(201).setBody(trackJson)
                    }
                    request.path == "/api/v1/spots/s1" -> json(
                        """{"id":"s1","title":"Puig Ou","lat":42.24,"lng":1.70,"created_at":"2026-12-20T00:00:00Z","updated_at":"2026-12-20T00:00:00Z","list_ids":[],"links":[],"visits":[],"tracks":[$trackJson]}""",
                    )
                    request.path == "/api/v1/spots" -> json(
                        """{"items":[{"id":"s1","title":"Puig Ou","lat":42.24,"lng":1.70,"list_ids":[],"visit_count":0,"track_count":0,"created_at":"2026-12-20T00:00:00Z","updated_at":"2026-12-20T00:00:00Z"}],"next_cursor":null}""",
                    )
                    else -> incidentalResponse(request)
                }
            }

            val vm = model(server)
            vm.state.first { !it.isLoading }
            vm.handleSharedGpx("Puig_Ou.gpx", "<gpx/>".toByteArray())

            val draftState = vm.state.first { (it.sheetState as? SheetState.Draft)?.draft?.initialGpx != null }
            val draft = (draftState.sheetState as SheetState.Draft).draft
            assertEquals("Puig Ou", draft.title)
            assertEquals(2, draftState.draftTrackCoords?.size)

            assertTrue(vm.attachDraftToExistingSpot("s1", trackNameOverride = "Puig Ou Sunset"))
            val attached = vm.state.first { it.activeTrackId == "t_puig" }
            assertEquals("s1", attached.selectedSpotId)
            assertEquals(listOf("s1"), uploadedTo)
        }
    }

    @Test
    fun createSpotFromSharedGpx_keepsConfirmedSpotWhenTrackUploadFails() = runTest(testDispatcher) {
        MockWebServer().use { server ->
            val previewJson = """{"name":"Puig Ou","filename":"Puig_Ou.gpx","distance_m":6200.0,"elevation_gain_m":410.0,"elevation_loss_m":410.0,"min_ele_m":800.0,"max_ele_m":1210.0,"start_lat":42.24,"start_lng":1.70,"end_lat":42.24,"end_lng":1.70,"bbox":{"min_lat":42.23,"max_lat":42.25,"min_lng":1.69,"max_lng":1.71},"is_loop":true,"point_count":2,"preview_coords":[[1.70,42.24],[1.71,42.25]],"waypoints":[]}"""
            val uploadedNames = mutableListOf<String?>()
            server.dispatcher = responding { request ->
                when {
                    request.path?.startsWith("/api/v1/gpx/preview") == true && request.method == "POST" ->
                        json(previewJson)
                    request.path?.startsWith("/api/v1/spot-creations/") == true && request.method == "PUT" ->
                        MockResponse().setResponseCode(201).setBody(savedSpot)
                    request.path?.startsWith("/api/v1/spots/saved/tracks") == true && request.method == "POST" -> {
                        uploadedNames += request.requestUrl?.queryParameter("name")
                        failure(503, "storage full")
                    }
                    request.path == "/api/v1/spots/saved" -> json(savedSpot)
                    else -> incidentalResponse(request)
                }
            }

            val vm = model(server)
            vm.state.first { !it.isLoading }
            vm.handleSharedGpx("Puig_Ou.gpx", "<gpx/>".toByteArray())
            vm.state.first { (it.sheetState as? SheetState.Draft)?.draft?.initialGpx != null }

            assertTrue(
                vm.createSpotFromDraft(
                    title = "Puig Ou Custom",
                    locationLabel = "Ripollès",
                    summary = "",
                    listIds = emptySet(),
                    initialLink = null,
                ),
            )
            val finished = vm.state.first { it.snackbar?.message?.startsWith("Saved spot, but failed to attach GPX") == true }
            val detail = finished.sheetState as SheetState.Detail
            assertEquals("saved", (detail.loadState as DetailLoadState.Loaded).detail.id)
            assertEquals(listOf("Puig Ou Custom"), uploadedNames)
        }
    }

    @Test
    fun tappingExistingPinWhilePlacingGenericShare_attachesLinkToSpot() = runTest(testDispatcher) {
        MockWebServer().use { server ->
            val createdLinks = mutableListOf<String>()
            server.dispatcher = responding { request ->
                when {
                    request.path == "/api/v1/spots/s1/links" && request.method == "POST" -> {
                        createdLinks += request.body.readUtf8()
                        MockResponse().setResponseCode(201).setBody(
                            """{"id":"l1","spot_id":"s1","url":"https://loc.wiki/t/300183030","kind":"wikiloc","title":null,"labels":["route"],"created_at":"2026-12-20T00:00:00Z","updated_at":"2026-12-20T00:00:00Z"}""",
                        )
                    }
                    request.path == "/api/v1/spots/s1" -> json(
                        """{"id":"s1","title":"Puig Ou","lat":42.24,"lng":1.70,"created_at":"2026-12-20T00:00:00Z","updated_at":"2026-12-20T00:00:00Z","list_ids":[],"links":[],"visits":[],"tracks":[]}""",
                    )
                    request.path == "/api/v1/spots" -> json(
                        """{"items":[{"id":"s1","title":"Puig Ou","lat":42.24,"lng":1.70,"list_ids":[],"visit_count":0,"track_count":0,"created_at":"2026-12-20T00:00:00Z","updated_at":"2026-12-20T00:00:00Z"}],"next_cursor":null}""",
                    )
                    else -> incidentalResponse(request)
                }
            }

            val vm = model(server)
            vm.state.first { !it.isLoading }
            vm.handleSharedLink(
                SharedLinkPayload(
                    url = "https://loc.wiki/t/300183030",
                    suggestedTitle = null,
                    sharedSnippet = "¡Mira esta ruta de @Wikiloc! (Puig Ou)",
                    isGoogleMaps = false,
                ),
            )
            assertEquals("¡Mira esta ruta de @Wikiloc! (Puig Ou)", vm.state.value.pendingShareLink?.sharedSnippet)

            val focusBefore = vm.state.value.focusSearchSeq
            vm.startNewSpotForPendingShare(title = null, labels = listOf("route"))
            assertEquals(focusBefore + 1, vm.state.value.focusSearchSeq)
            assertTrue(vm.state.value.awaitingMapPickForShare != null)

            // Tapping an existing pin attaches the link directly to that spot
            vm.selectSpot("s1", flyToSpot = false)
            val afterAttach = vm.state.first { it.selectedSpotId == "s1" && it.awaitingMapPickForShare == null }
            assertEquals("Link attached", afterAttach.snackbar?.message)
            assertEquals(1, createdLinks.size)
            assertEquals(
                Json.parseToJsonElement("""{"url":"https://loc.wiki/t/300183030","labels":["route"]}"""),
                Json.parseToJsonElement(createdLinks.single()),
            )
        }
    }

    @Test
    fun scrubPointAndRefitActiveRoute_emitBoundsTargetAndClearOnTrackSwitch() = runTest(testDispatcher) {
        MockWebServer().use { server ->
            val track1 = """{"id":"t1","spot_id":"s1","name":"Loop","filename":"loop.gpx","distance_m":9400.0,"elevation_gain_m":910.0,"elevation_loss_m":910.0,"min_ele_m":1550.0,"max_ele_m":2460.0,"start_lat":42.23,"start_lng":1.70,"end_lat":42.23,"end_lng":1.70,"bbox":{"min_lat":42.22,"max_lat":42.25,"min_lng":1.69,"max_lng":1.72},"is_loop":true,"point_count":2,"preview_coords":[[1.70,42.23],[1.71,42.24]],"detail_points":[{"lat":42.23,"lng":1.70,"ele_m":1550.0,"dist_m":0.0},{"lat":42.24,"lng":1.71,"ele_m":2460.0,"dist_m":9400.0}],"waypoints":[],"created_at":"2026-12-20T00:00:00Z","updated_at":"2026-12-20T00:00:00Z"}"""
            val track2 = """{"id":"t2","spot_id":"s1","name":"Ridge","filename":"ridge.gpx","distance_m":5200.0,"elevation_gain_m":500.0,"elevation_loss_m":500.0,"min_ele_m":1600.0,"max_ele_m":2100.0,"start_lat":42.23,"start_lng":1.70,"end_lat":42.24,"end_lng":1.72,"bbox":{"min_lat":42.23,"max_lat":42.24,"min_lng":1.70,"max_lng":1.72},"is_loop":false,"point_count":2,"preview_coords":[[1.70,42.23],[1.72,42.24]],"detail_points":[{"lat":42.23,"lng":1.70,"ele_m":1600.0,"dist_m":0.0},{"lat":42.24,"lng":1.72,"ele_m":2100.0,"dist_m":5200.0}],"waypoints":[],"created_at":"2026-12-20T00:00:00Z","updated_at":"2026-12-20T00:00:00Z"}"""
            server.dispatcher = responding { request ->
                when (request.path) {
                    "/api/v1/spots/s1" -> json(
                        """{"id":"s1","title":"Pedraforca","lat":42.24,"lng":1.70,"created_at":"2026-12-20T00:00:00Z","updated_at":"2026-12-20T00:00:00Z","list_ids":[],"links":[],"visits":[],"tracks":[$track1,$track2]}""",
                    )
                    "/api/v1/spots" -> json(
                        """{"items":[{"id":"s1","title":"Pedraforca","lat":42.24,"lng":1.70,"list_ids":[],"visit_count":0,"track_count":2,"created_at":"2026-12-20T00:00:00Z","updated_at":"2026-12-20T00:00:00Z"}],"next_cursor":null}""",
                    )
                    else -> incidentalResponse(request)
                }
            }

            val vm = model(server)
            vm.state.first { !it.isLoading }
            vm.selectSpot("s1", flyToSpot = true)
            val loaded = vm.state.first {
                (it.sheetState as? SheetState.Detail)?.loadState is DetailLoadState.Loaded
            }
            val initialFly = loaded.flyTo!!
            assertTrue(initialFly.target is com.trailmark.app.map.CameraTarget.Bounds)

            val pt = com.trailmark.app.data.TrackPoint(lat = 42.24, lng = 1.71, eleM = 2460.0, distM = 9400.0)
            vm.setScrubPoint(pt)
            assertEquals(pt, vm.state.value.scrubPoint)

            vm.selectTrack("t2")
            assertEquals(null, vm.state.value.scrubPoint)
            assertEquals("t2", vm.state.value.activeTrackId)

            vm.setScrubPoint(pt)
            vm.refitActiveRoute()
            val refitted = vm.state.value.flyTo!!
            assertTrue(refitted.seq > initialFly.seq)
            assertTrue(refitted.target is com.trailmark.app.map.CameraTarget.Bounds)

            vm.clearSelection()
            assertEquals(null, vm.state.value.scrubPoint)
        }
    }

    @Test
    fun googleMapsNeedsLocation_opensShareSheetWithoutErrorAndPrefillsSearch() = runTest(testDispatcher) {
        MockWebServer().use { server ->
            val geocodeQueries = mutableListOf<String?>()
            server.dispatcher = responding { request ->
                when {
                    request.path == "/api/v1/resolve-url" -> json(
                        """{"status":"needs_location","resolved_url":"https://www.google.com/maps/place/Pine+Refuge","suggested_title":"Pine Refuge","search_query":"Valley Road, 12, 17000 Alpine Village, Ridge"}""",
                    )
                    request.requestUrl?.encodedPath == "/api/v1/geocode" -> {
                        geocodeQueries += request.requestUrl?.queryParameter("q")
                        json(
                            """{"items":[{"title":"Valley Road","subtitle":"Alpine Village, Ridge","lat":42.123,"lng":2.567}]}""",
                        )
                    }
                    else -> incidentalResponse(request)
                }
            }

            val vm = model(server)
            vm.state.first { !it.isLoading }

            vm.handleSharedLink(
                SharedLinkPayload(
                    url = "https://maps.app.goo.gl/SyntheticPin123",
                    suggestedTitle = "Pine Refuge",
                    isGoogleMaps = true,
                ),
            )
            val pendingState = vm.state.first { it.pendingShareLink != null }
            assertEquals(null, pendingState.snackbar)
            assertEquals("Pine Refuge", pendingState.pendingShareLink?.suggestedTitle)
            assertEquals(
                "Valley Road, 12, 17000 Alpine Village, Ridge",
                pendingState.pendingShareLink?.searchQuery,
            )

            vm.startNewSpotForPendingShare(title = "Pine Refuge", labels = emptyList())
            val searchState = vm.state.first { it.mapSearchResults.isNotEmpty() }
            assertEquals("Valley Road, 12, 17000 Alpine Village, Ridge", searchState.mapSearchQuery)
            assertEquals(listOf("Valley Road, 12, 17000 Alpine Village, Ridge"), geocodeQueries)
            assertEquals("Valley Road", searchState.mapSearchResults.single().title)
        }
    }

    @Test
    fun shareIntakeSheet_usesEditedTitleForSearchWhenServerProvidedNoSearchQuery() = runTest(testDispatcher) {
        MockWebServer().use { server ->
            val geocodeQueries = mutableListOf<String?>()
            server.dispatcher = responding { request ->
                when {
                    request.path == "/api/v1/resolve-url" -> json(
                        """{"code":"unprocessable","message":"Google Maps short link did not redirect"}""",
                        code = 422,
                    )
                    request.requestUrl?.encodedPath == "/api/v1/geocode" -> {
                        geocodeQueries += request.requestUrl?.queryParameter("q")
                        json(
                            """{"items":[{"title":"Cedar Pass","subtitle":"North Ridge","lat":42.20,"lng":2.40}]}""",
                        )
                    }
                    else -> incidentalResponse(request)
                }
            }

            val vm = model(server)
            vm.state.first { !it.isLoading }

            vm.handleSharedLink(
                SharedLinkPayload(
                    url = "https://maps.app.goo.gl/SyntheticDeadPin",
                    suggestedTitle = "Noisy Cedar Pass 2026",
                    isGoogleMaps = true,
                ),
            )
            val pendingState = vm.state.first { it.pendingShareLink != null }
            assertEquals(null, pendingState.pendingShareLink?.searchQuery)

            vm.startNewSpotForPendingShare(title = "Cedar Pass", labels = emptyList())
            val searchState = vm.state.first { it.mapSearchResults.isNotEmpty() }
            assertEquals("Cedar Pass", searchState.mapSearchQuery)
            assertEquals(listOf("Cedar Pass"), geocodeQueries)
        }
    }

    @Test
    fun saveServerSettings_updatesTileCacheKeyWhenCloudflareAccessChanges() = runTest(testDispatcher) {
        MockWebServer().use { server ->
            server.dispatcher = responding { request -> incidentalResponse(request) }
            val vm = model(server)
            vm.state.first { !it.isLoading }

            val baseUrl = server.url("/").toString().trimEnd('/')
            val beforeKey = vm.state.value.tileReloadKey
            vm.saveServerSettings(
                serverUrl = baseUrl,
                apiToken = "",
                cfAccessClientId = "cf-id-1.access",
                cfAccessClientSecret = "cf-secret-1",
            )
            val afterFirst = vm.state.first { it.serverConfig.cfAccessClientId == "cf-id-1.access" }
            assertTrue(afterFirst.tileReloadKey != beforeKey)

            vm.saveServerSettings(
                serverUrl = baseUrl,
                apiToken = "",
                cfAccessClientId = "cf-id-1.access",
                cfAccessClientSecret = "cf-secret-2",
            )
            val afterRotated = vm.state.first { it.serverConfig.cfAccessClientSecret == "cf-secret-2" }
            assertTrue(afterRotated.tileReloadKey != afterFirst.tileReloadKey)
        }
    }

    private fun model(server: MockWebServer, listener: EventListener = EventListener.NONE): TrailmarkViewModel {
        val settings = FakeSettingsRepo(CompletableDeferred(ServerConfig(server.url("/").toString().trimEnd('/'))))
        val client = OkHttpClient.Builder()
            .retryOnConnectionFailure(false)
            .eventListener(listener)
            .build()
        return model(TrailmarkApi(client) { settings.awaitLoaded() }, settings)
    }

    private fun model(api: TrailmarkApi, settings: SettingsRepository): TrailmarkViewModel =
        TrailmarkViewModel(api, settings, FakeLocationProvider()).also { viewModels += it }

    private fun responding(response: (RecordedRequest) -> MockResponse): Dispatcher = object : Dispatcher() {
        override fun dispatch(request: RecordedRequest): MockResponse = response(request)
    }

    private fun incidentalResponse(request: RecordedRequest, searchId: String? = null): MockResponse =
        when (request.requestUrl?.encodedPath) {
            "/api/v1/spots" -> when {
                request.method != "GET" -> failure(405, "unexpected unkeyed creation")
                request.requestUrl?.queryParameter("q") != null && searchId != null -> spotPage(searchId)
                else -> json("""{"items":[]}""")
            }
            "/api/v1/lists" -> json("""{"items":[]}""")
            "/api/v1/reverse-geocode" -> json("""{"title":"Ridge","location_label":"Girona"}""")
            else -> failure(404, "unexpected request")
        }

    private fun spotPage(id: String) = json(
        """{"items":[{"id":"$id","title":"Ridgeline","lat":42.4,"lng":2.8,"list_ids":[],"visit_count":0,"created_at":"2026-12-20T00:00:00Z","updated_at":"2026-12-20T00:00:00Z"}]}""",
    )

    private fun json(body: String, code: Int = 200) = MockResponse().setResponseCode(code).setBody(body)

    private fun failure(status: Int, message: String) =
        MockResponse().setResponseCode(status).setBody("""{"message":"$message"}""")

    private val savedSpot =
        """{"id":"saved","title":"Original","lat":42.4,"lng":2.8,"created_at":"2026-12-20T00:00:00Z","updated_at":"2026-12-20T00:00:00Z","list_ids":[],"links":[],"visits":[],"tracks":[]}"""

}
