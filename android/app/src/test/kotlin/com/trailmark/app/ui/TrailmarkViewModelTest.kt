package com.trailmark.app.ui

import androidx.lifecycle.viewModelScope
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
    ) : SettingsRepository {
        private val _current = MutableStateFlow(ServerConfig())
        override val current: StateFlow<ServerConfig> = _current.asStateFlow()

        override val configFlow: Flow<ServerConfig> = flow {
            awaitLoaded()
            emitAll(current)
        }

        override suspend fun awaitLoaded(): ServerConfig {
            val loaded = gate.await()
            if (_current.value == ServerConfig()) _current.value = loaded
            return _current.value
        }

        override suspend fun update(serverUrl: String, apiToken: String) {
            _current.value = ServerConfig(serverUrl, apiToken)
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
            val vm = model(api, settings)
            vm.state.first { !it.isLoading }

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
            assertEquals("title too long", vm.state.value.snackbar?.message)
            assertTrue(vm.state.value.sheetState is SheetState.Draft)
        } finally {
            server.shutdown()
        }
    }
    @Test
    fun retryDraft_afterLostResponseReusesPutAndClosesEvenWhenLinkFails() = runTest(testDispatcher) {
        MockWebServer().use { server ->
            val creations = mutableListOf<RecordedRequest>()
            val attachments = mutableListOf<RecordedRequest>()
            server.dispatcher = object : Dispatcher() {
                override fun dispatch(request: RecordedRequest): MockResponse = when {
                    request.path == "/api/v1/spots/saved/links" -> synchronized(attachments) {
                        attachments += request
                        failure(503, "link unavailable")
                    }
                    request.path == "/api/v1/lists/weekends/spots/saved" -> synchronized(attachments) {
                        attachments += request
                        MockResponse().setResponseCode(204)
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
            assertFalse(vm.createSpotFromDraft("Original", "Pyrenees", SpotStatus.DONE, "First note", setOf("weekends"), seed))
            assertTrue(vm.state.value.sheetState is SheetState.Draft)
            val pending = (vm.state.value.sheetState as SheetState.Draft).pendingSave
            assertFalse(vm.createSpotFromDraft("Changed", null, SpotStatus.WANT_TO_GO, "Replacement", emptySet(), null))
            assertEquals(pending, (vm.state.value.sheetState as SheetState.Draft).pendingSave)
            assertEquals("Request body too large", vm.state.value.snackbar?.message)
            assertTrue(vm.createSpotFromDraft("Changed", null, SpotStatus.WANT_TO_GO, "Replacement", emptySet(), null))
            val completed = vm.state.first { it.snackbar?.message?.startsWith("Saved spot") == true }
            val detail = completed.sheetState as SheetState.Detail
            assertEquals("saved", (detail.loadState as DetailLoadState.Loaded).detail.id)
            assertEquals("Saved spot, but failed to attach link (link unavailable)", completed.snackbar?.message)
            assertFalse(vm.createSpotFromDraft("Original", null, SpotStatus.DONE, "", emptySet(), null))

            vm.onMapPick(MapPickEvent(rawCoords = LatLng(42.4, 2.8), snappedPlace = null))
            assertTrue(vm.createSpotFromDraft("Original", null, SpotStatus.DONE, "", emptySet(), null))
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
                Json.parseToJsonElement("""{"title":"Original","location_label":"Pyrenees","lat":42.4,"lng":2.8,"status":"done","summary":"First note"}"""),
                body,
            )
            assertEquals(body, Json.parseToJsonElement(oversizedRetry.body.readUtf8()))
            assertEquals(body, Json.parseToJsonElement(replay.body.readUtf8()))
            val (lists, link) = synchronized(attachments) {
                assertEquals(2, attachments.size)
                attachments.toList()
            }
            assertEquals("PUT", lists.method)
            assertEquals("/api/v1/lists/weekends/spots/saved", lists.path)
            assertEquals(0L, lists.bodySize)
            assertEquals("POST", link.method)
            assertEquals(
                Json.parseToJsonElement("""{"url":"https://example.com/route"}"""),
                Json.parseToJsonElement(link.body.readUtf8()),
            )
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
            assertFalse(vm.createSpotFromDraft("Original", null, SpotStatus.DONE, "x".repeat(1024), emptySet(), null))
            val draft = vm.state.value.sheetState as SheetState.Draft
            assertFalse(draft.isSaving)
            assertEquals(null, draft.pendingSave)
            assertEquals("Request body too large", vm.state.value.snackbar?.message)

            assertTrue(vm.createSpotFromDraft("Original", null, SpotStatus.DONE, "Shortened", emptySet(), null))
            synchronized(creations) {
                val (first, corrected) = creations
                assertTrue(first.path != corrected.path)
                assertTrue(corrected.body.readUtf8().contains("Shortened"))
            }
        }
    }

    @Test
    fun replayedDraft_waitsForAdditiveAttachmentBeforePublishingDetail() = runTest(testDispatcher) {
        MockWebServer().use { server ->
            val membershipStarted = CompletableDeferred<Unit>()
            val releaseMembership = CountDownLatch(1)
            val linkStarted = CompletableDeferred<Unit>()
            val releaseLink = CountDownLatch(1)
            val memberships = mutableSetOf("remote")
            val creations = AtomicInteger()
            server.dispatcher = responding { request ->
                when {
                    request.path == "/api/v1/lists/weekends/spots/saved" && request.method == "PUT" -> {
                        membershipStarted.complete(Unit)
                        check(releaseMembership.await(10, TimeUnit.SECONDS))
                        synchronized(memberships) { memberships += "weekends" }
                        MockResponse().setResponseCode(204)
                    }
                    request.path == "/api/v1/lists/weekends/spots/saved" && request.method == "DELETE" -> {
                        synchronized(memberships) { memberships -= "weekends" }
                        MockResponse().setResponseCode(204)
                    }
                    request.path == "/api/v1/spots/saved/links" -> {
                        linkStarted.complete(Unit)
                        check(releaseLink.await(10, TimeUnit.SECONDS))
                        failure(503, "link unavailable")
                    }
                    request.path == "/api/v1/spots/saved" -> synchronized(memberships) {
                        val ids = memberships.joinToString(",") { "\"$it\"" }
                        json(savedSpot.replace("\"list_ids\":[]", "\"list_ids\":[$ids]"))
                    }
                    request.path?.startsWith("/api/v1/spot-creations/") == true ->
                        if (creations.incrementAndGet() == 1) {
                            MockResponse().setSocketPolicy(SocketPolicy.DISCONNECT_AFTER_REQUEST)
                        } else {
                            json(savedSpot)
                        }
                    else -> incidentalResponse(request)
                }
            }

            try {
                val vm = model(server)
                vm.state.first { !it.isLoading }
                vm.onMapPick(MapPickEvent(rawCoords = LatLng(42.4, 2.8), snappedPlace = null))
                val link = DraftLinkSeed("https://example.com/route")
                assertFalse(vm.createSpotFromDraft("Original", null, SpotStatus.DONE, "", setOf("weekends"), link))
                assertTrue(vm.createSpotFromDraft("Original", null, SpotStatus.DONE, "", setOf("weekends"), null))
                membershipStarted.await()
                assertEquals(DetailLoadState.Loading, (vm.state.value.sheetState as SheetState.Detail).loadState)

                vm.clearSelection()
                assertEquals(SheetState.SpotList, vm.state.value.sheetState)
                vm.selectSpot("saved")
                runCurrent()
                assertEquals(DetailLoadState.Loading, (vm.state.value.sheetState as SheetState.Detail).loadState)

                releaseMembership.countDown()
                val completed = vm.state.first {
                    (it.sheetState as? SheetState.Detail)?.loadState is DetailLoadState.Loaded
                }
                val detail = (completed.sheetState as SheetState.Detail).loadState as DetailLoadState.Loaded
                assertEquals(setOf("remote", "weekends"), detail.detail.listIds.toSet())

                linkStarted.await()
                synchronized(memberships) { memberships += "new-remote" }
                vm.setListMembership("saved", "weekends", included = false)
                val updated = vm.state.first {
                    val loaded = (it.sheetState as? SheetState.Detail)?.loadState as? DetailLoadState.Loaded
                    loaded?.detail?.listIds?.toSet() == setOf("remote", "new-remote")
                }
                assertEquals("saved", updated.selectedSpotId)
                vm.clearSelection()
                releaseLink.countDown()
                val finished = vm.state.first { it.snackbar?.message?.startsWith("Saved spot") == true }
                assertEquals(SheetState.SpotList, finished.sheetState)
            } finally {
                releaseMembership.countDown()
                releaseLink.countDown()
            }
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
                assertFalse(vm.createSpotFromDraft("Original", null, SpotStatus.DONE, "", emptySet(), null))

                val newBase = replacement.url("/").toString().trimEnd('/')
                vm.saveServerSettings(newBase, "")
                vm.state.first { it.serverConfig.serverUrl == newBase && !it.isLoading }
                val requestCount = replacement.requestCount
                assertFalse(vm.createSpotFromDraft("Original", null, SpotStatus.DONE, "", emptySet(), null))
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
        """{"items":[{"id":"$id","title":"Ridgeline","lat":42.4,"lng":2.8,"status":"done","list_ids":[],"visit_count":0,"created_at":"2026-12-20T00:00:00Z","updated_at":"2026-12-20T00:00:00Z"}]}""",
    )

    private fun json(body: String) = MockResponse().setResponseCode(200).setBody(body)

    private fun failure(status: Int, message: String) =
        MockResponse().setResponseCode(status).setBody("""{"message":"$message"}""")

    private val savedSpot =
        """{"id":"saved","title":"Original","lat":42.4,"lng":2.8,"status":"done","created_at":"2026-12-20T00:00:00Z","updated_at":"2026-12-20T00:00:00Z","list_ids":[],"links":[],"visits":[]}"""

}
