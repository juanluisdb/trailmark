package com.trailmark.app.data

import kotlinx.coroutines.test.runTest
import kotlinx.serialization.json.Json
import java.util.UUID
import okhttp3.OkHttpClient
import okhttp3.mockwebserver.MockResponse
import okhttp3.mockwebserver.MockWebServer
import org.junit.Assert.assertEquals
import org.junit.Assert.assertNull
import org.junit.Assert.assertTrue
import org.junit.Test

class TrailmarkApiTest {

    @Test
    fun authStatus_distinguishesOpenAuthenticatedAndRejected() = runTest {
        val server = MockWebServer()
        server.start()
        try {
            val baseUrl = server.url("/").toString().trimEnd('/')
            val savedConfig = ServerConfig(baseUrl, "stale-saved-token")
            val client = OkHttpClient.Builder()
                .addInterceptor(ScopedAuthInterceptor { savedConfig })
                .build()
            val api = TrailmarkApi(client, configProvider = { savedConfig })

            server.enqueue(
                MockResponse()
                    .setResponseCode(200)
                    .setBody("""{"auth_required":false,"authenticated":true}"""),
            )
            assertEquals(ConnectionCheckResult.ConnectedOpen, api.testConnection(baseUrl, ""))
            val openReq = server.takeRequest()
            assertNull(openReq.getHeader("Authorization"))

            server.enqueue(
                MockResponse()
                    .setResponseCode(200)
                    .setBody("""{"auth_required":true,"authenticated":true}"""),
            )
            assertEquals(
                ConnectionCheckResult.ConnectedAuthenticated,
                api.testConnection(baseUrl, "new-candidate-token"),
            )
            val candidateReq = server.takeRequest()
            assertEquals("Bearer new-candidate-token", candidateReq.getHeader("Authorization"))

            server.enqueue(
                MockResponse()
                    .setResponseCode(200)
                    .setBody("""{"auth_required":true,"authenticated":false}"""),
            )
            assertEquals(
                ConnectionCheckResult.Unauthorized,
                api.testConnection(baseUrl, "wrong-token"),
            )
        } finally {
            server.shutdown()
        }
    }

    @Test
    fun patchRequests_serializeExplicitNullsAndOmitMissingFields() = runTest {
        val server = MockWebServer()
        server.start()
        try {
            val baseUrl = server.url("/").toString().trimEnd('/')
            val api = TrailmarkApi(OkHttpClient(), configProvider = { ServerConfig(baseUrl) })

            server.enqueue(
                MockResponse()
                    .setResponseCode(200)
                    .setBody(
                        """{"id":"v1","spot_id":"s1","visited_on":"2026-12-20","rating":null,"notes":"ok","created_at":"2026-12-20T00:00:00Z","updated_at":"2026-12-20T00:00:00Z"}""",
                    ),
            )
            val visitRes = api.updateVisit(
                "v1",
                UpdateVisitRequest(visitedOn = "2026-12-20", rating = PatchField.Null, notes = "ok"),
            )
            assertTrue(visitRes is ApiResult.Success)
            assertEquals(
                Json.parseToJsonElement("""{"visited_on":"2026-12-20","rating":null,"notes":"ok"}"""),
                Json.parseToJsonElement(server.takeRequest().body.readUtf8()),
            )

            server.enqueue(
                MockResponse()
                    .setResponseCode(200)
                    .setBody(
                        """{"id":"l1","spot_id":"s1","url":"https://wikiloc.com/a","kind":"wikiloc","title":null,"labels":["route"],"created_at":"2026-12-20T00:00:00Z","updated_at":"2026-12-20T00:00:00Z"}""",
                    ),
            )
            val linkRes = api.updateLink(
                "l1",
                UpdateLinkRequest(url = "https://wikiloc.com/a", title = PatchField.Null, labels = listOf("route")),
            )
            assertTrue(linkRes is ApiResult.Success)
            assertEquals(
                Json.parseToJsonElement("""{"url":"https://wikiloc.com/a","title":null,"labels":["route"]}"""),
                Json.parseToJsonElement(server.takeRequest().body.readUtf8()),
            )

            server.enqueue(
                MockResponse()
                    .setResponseCode(200)
                    .setBody(
                        """{"id":"s1","title":"Banyoles","location_label":"Girona","lat":42.1,"lng":2.7,"status":"done","summary":"keep","created_at":"2026-12-20T00:00:00Z","updated_at":"2026-12-20T00:00:00Z"}""",
                    ),
            )
            val spotRes = api.updateSpot("s1", UpdateSpotRequest(status = SpotStatus.DONE))
            assertTrue(spotRes is ApiResult.Success)
            assertEquals(
                Json.parseToJsonElement("""{"status":"done"}"""),
                Json.parseToJsonElement(server.takeRequest().body.readUtf8()),
            )
        } finally {
            server.shutdown()
        }
    }

    @Test
    fun keyedCreation_putsTheSamePayloadForCreatedReplayAndConflict() = runTest {
        MockWebServer().use { server ->
            val config = ServerConfig(server.url("/").toString(), "configured-token")
            val client = OkHttpClient.Builder()
                .addInterceptor(ScopedAuthInterceptor { config.copy(apiToken = "other-token") })
                .build()
            val api = TrailmarkApi(client) { config }
            val key = UUID.fromString("6f932cec-31ea-4dc9-b558-f550b9a404a7")
            val payload = CreateSpotRequest("Ridgeline", "Saldes", 42.24, 1.7, SpotStatus.DONE, "North approach")
            val detail = """{"id":"spot_42","title":"Ridgeline","lat":42.24,"lng":1.7,"status":"done","created_at":"2026-12-20T00:00:00Z","updated_at":"2026-12-20T00:00:00Z","list_ids":["walks"],"links":[],"visits":[]}"""
            server.enqueue(MockResponse().setResponseCode(201).setBody(detail))
            server.enqueue(MockResponse().setResponseCode(200).setBody(detail))
            server.enqueue(MockResponse().setResponseCode(409).setBody("""{"message":"Spot has been deleted"}"""))

            val created = api.createSpot(key, payload, config.parsedBaseUrl!!) as ApiResult.Success
            val replay = api.createSpot(key, payload, config.parsedBaseUrl!!)
            val conflict = api.createSpot(key, payload, config.parsedBaseUrl!!) as ApiResult.Failure
            assertEquals("spot_42", created.data.id)
            assertEquals(listOf("walks"), created.data.listIds)
            assertEquals(created, replay)
            assertEquals(409, conflict.statusCode)
            assertEquals("Spot has been deleted", conflict.message)
            assertEquals(3, server.requestCount)
            repeat(3) {
                val request = server.takeRequest()
                assertEquals("PUT", request.method)
                assertEquals("Bearer configured-token", request.getHeader("Authorization"))
                assertEquals("/api/v1/spot-creations/6f932cec-31ea-4dc9-b558-f550b9a404a7", request.path)
                assertEquals(
                    Json.parseToJsonElement("""{"title":"Ridgeline","location_label":"Saldes","lat":42.24,"lng":1.7,"status":"done","summary":"North approach"}"""),
                    Json.parseToJsonElement(request.body.readUtf8()),
                )
            }
        }
    }

    @Test
    fun keyedCreation_doesNotFollowRedirectsOrFallBackToPost() = runTest {
        MockWebServer().use { configured ->
            MockWebServer().use { redirectTarget ->
                val config = ServerConfig(configured.url("/").toString())
                val api = TrailmarkApi(OkHttpClient()) { config }
                val key = UUID.fromString("6f932cec-31ea-4dc9-b558-f550b9a404a7")
                redirectTarget.enqueue(MockResponse().setResponseCode(418))
                configured.enqueue(
                    MockResponse().setResponseCode(307).addHeader("Location", redirectTarget.url("/spot")),
                )
                val payload = CreateSpotRequest(title = "Ridge", lat = 42.24, lng = 1.7)
                val result = api.createSpot(key, payload, config.parsedBaseUrl!!) as ApiResult.Failure

                assertEquals(307, result.statusCode)
                assertEquals(1, configured.requestCount)
                assertEquals("PUT", configured.takeRequest().method)
                assertEquals(0, redirectTarget.requestCount)
            }
        }
    }

    @Test
    fun listSpots_followsNextCursorAcrossMultiplePages() = runTest {
        val server = MockWebServer()
        server.start()
        try {
            val baseUrl = server.url("/").toString().trimEnd('/')
            val api = TrailmarkApi(OkHttpClient(), configProvider = { ServerConfig(baseUrl) })

            server.enqueue(
                MockResponse()
                    .setResponseCode(200)
                    .setBody(
                        """{"items":[{"id":"s1","title":"One","lat":42.1,"lng":2.1,"status":"want_to_go","list_ids":[],"visit_count":0,"created_at":"2026-12-20T00:00:00Z","updated_at":"2026-12-20T00:00:00Z"}],"next_cursor":"cur_2"}""",
                    ),
            )
            server.enqueue(
                MockResponse()
                    .setResponseCode(200)
                    .setBody(
                        """{"items":[{"id":"s2","title":"Two","lat":42.2,"lng":2.2,"status":"done","list_ids":[],"visit_count":1,"created_at":"2026-12-21T00:00:00Z","updated_at":"2026-12-21T00:00:00Z"}],"next_cursor":null}""",
                    ),
            )

            val res = api.listSpots()
            assertTrue(res is ApiResult.Success)
            assertEquals(listOf("s1", "s2"), (res as ApiResult.Success).data.map { it.id })

            val req1 = server.takeRequest()
            val req2 = server.takeRequest()
            assertNull(req1.requestUrl?.queryParameter("cursor"))
            assertEquals("cur_2", req2.requestUrl?.queryParameter("cursor"))
        } finally {
            server.shutdown()
        }
    }

    @Test
    fun spotRoundTrip_deserializesLocationLabelLinkTitleAndVisits() = runTest {
        val server = MockWebServer()
        server.start()
        try {
            val baseUrl = server.url("/").toString().trimEnd('/')
            val config = ServerConfig(baseUrl, "tok-42")
            val client = OkHttpClient.Builder()
                .addInterceptor(ScopedAuthInterceptor { config })
                .build()
            val api = TrailmarkApi(client, configProvider = { config })

            server.enqueue(
                MockResponse()
                    .setResponseCode(200)
                    .setBody(
                        """
                        {
                          "id": "spot_01",
                          "title": "Estany de Banyoles",
                          "location_label": "Banyoles, Catalonia, Spain",
                          "lat": 42.126,
                          "lng": 2.755,
                          "status": "done",
                          "summary": "Great morning loop",
                          "created_at": "2026-12-20T10:00:00Z",
                          "updated_at": "2026-12-21T10:00:00Z",
                          "list_ids": ["list_favs"],
                          "links": [
                            {
                              "id": "link_01",
                              "spot_id": "spot_01",
                              "url": "https://www.wikiloc.com/hiking-trails/banyoles-loop-1234",
                              "kind": "wikiloc",
                              "title": "Banyoles perimeter loop",
                              "labels": ["route", "parking"],
                              "created_at": "2026-12-20T10:01:00Z",
                              "updated_at": "2026-12-20T10:01:00Z"
                            }
                          ],
                          "visits": [
                            {
                              "id": "visit_01",
                              "spot_id": "spot_01",
                              "visited_on": "2026-12-21",
                              "rating": 5,
                              "notes": "Calm water at sunrise",
                              "created_at": "2026-12-21T10:00:00Z",
                              "updated_at": "2026-12-21T10:00:00Z"
                            }
                          ]
                        }
                        """.trimIndent(),
                    ),
            )

            val result = api.getSpot("spot_01")
            assertTrue(result is ApiResult.Success)
            val detail = (result as ApiResult.Success).data
            assertEquals("Estany de Banyoles", detail.title)
            assertEquals("Banyoles, Catalonia, Spain", detail.locationLabel)
            assertEquals(SpotStatus.DONE, detail.status)
            assertEquals(listOf("list_favs"), detail.listIds)
            assertEquals(1, detail.links.size)
            assertEquals(LinkKind.WIKILOC, detail.links[0].kind)
            assertEquals("Banyoles perimeter loop", detail.links[0].title)
            assertEquals(listOf("route", "parking"), detail.links[0].labels)
            assertEquals(1, detail.visits.size)
            assertEquals(5, detail.visits[0].rating)
            assertEquals("Calm water at sunrise", detail.visits[0].notes)
        } finally {
            server.shutdown()
        }
    }

    @Test
    fun apiError_parsesErrorBodyAndFlagsUnauthorized() = runTest {
        val server = MockWebServer()
        server.start()
        try {
            val baseUrl = server.url("/").toString().trimEnd('/')
            val api = TrailmarkApi(OkHttpClient(), configProvider = { ServerConfig(baseUrl) })

            server.enqueue(
                MockResponse()
                    .setResponseCode(401)
                    .setBody("""{"code":"unauthorized","message":"Missing or invalid API token"}"""),
            )

            val result = api.listSpots()
            assertTrue(result is ApiResult.Failure)
            val failure = result as ApiResult.Failure
            assertTrue(failure.isUnauthorized)
            assertEquals("Missing or invalid API token", failure.message)
        } finally {
            server.shutdown()
        }
    }
}
