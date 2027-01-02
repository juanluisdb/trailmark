package com.trailmark.app.data

import okhttp3.OkHttpClient
import okhttp3.Request
import okhttp3.mockwebserver.MockResponse
import okhttp3.mockwebserver.MockWebServer
import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertNull
import org.junit.Assert.assertTrue
import org.junit.Test

class ScopedAuthInterceptorTest {

    @Test
    fun scopedAuth_attachesBearerOnlyForConfiguredOrigin() {
        val trailmarkServer = MockWebServer()
        val thirdPartyServer = MockWebServer()
        trailmarkServer.start()
        thirdPartyServer.start()
        try {
            trailmarkServer.enqueue(MockResponse().setResponseCode(200).setBody("ok"))
            thirdPartyServer.enqueue(MockResponse().setResponseCode(200).setBody("ok"))

            val config = ServerConfig(
                serverUrl = trailmarkServer.url("/").toString().trimEnd('/'),
                apiToken = "trail-secret-99",
            )
            val client = OkHttpClient.Builder()
                .addInterceptor(ScopedAuthInterceptor { config })
                .build()

            client.newCall(
                Request.Builder()
                    .url(trailmarkServer.url("/api/v1/tiles/topo/12/2060/1520"))
                    .build(),
            ).execute().close()

            client.newCall(
                Request.Builder()
                    .url(thirdPartyServer.url("/styles/liberty"))
                    .build(),
            ).execute().close()

            val tileReq = trailmarkServer.takeRequest()
            val thirdPartyReq = thirdPartyServer.takeRequest()
            assertEquals("Bearer trail-secret-99", tileReq.getHeader("Authorization"))
            assertNull(thirdPartyReq.getHeader("Authorization"))
        } finally {
            trailmarkServer.shutdown()
            thirdPartyServer.shutdown()
        }
    }

    @Test
    fun scopedAuth_rejectsHostPrefixSpoofAndDifferentPort() {
        val config = ServerConfig(
            serverUrl = "http://192.168.1.10:8080",
            apiToken = "secret-xyz",
        )
        assertEquals(
            "Bearer secret-xyz",
            config.authHeadersForUrl("http://192.168.1.10:8080/api/v1/tiles/topo/10/510/380")["Authorization"],
        )
        assertTrue(config.authHeadersForUrl("http://192.168.1.10.evil.com:8080/api/v1/tiles/topo/10/510/380").isEmpty())
        assertTrue(config.authHeadersForUrl("http://192.168.1.10:9090/api/v1/tiles/topo/10/510/380").isEmpty())
        assertTrue(config.authHeadersForUrl("https://192.168.1.10:8080/api/v1/tiles/topo/10/510/380").isEmpty())
    }

    @Test
    fun serverUrlWarning_flagsCleartextPublicHostOnly() {
        assertFalse(ServerConfig.isCleartextPublicHost("http://127.0.0.1:8080"))
        assertFalse(ServerConfig.isCleartextPublicHost("http://localhost:8080"))
        assertFalse(ServerConfig.isCleartextPublicHost("http://192.168.1.25:8080"))
        assertFalse(ServerConfig.isCleartextPublicHost("http://10.0.0.5:8080"))
        assertFalse(ServerConfig.isCleartextPublicHost("http://100.80.12.4:8080"))
        assertFalse(ServerConfig.isCleartextPublicHost("http://macbook.tail1234.ts.net:8080"))
        assertFalse(ServerConfig.isCleartextPublicHost("https://trailmark.example.com"))

        assertTrue(ServerConfig.isCleartextPublicHost("http://trailmark.example.com"))
        assertTrue(ServerConfig.isCleartextPublicHost("http://203.0.113.5:8080"))
    }

    @Test
    fun scopedAuth_attachesCloudflareAccessHeadersOnlyForConfiguredOrigin() {
        val trailmarkServer = MockWebServer()
        val thirdPartyServer = MockWebServer()
        trailmarkServer.start()
        thirdPartyServer.start()
        try {
            trailmarkServer.enqueue(MockResponse().setResponseCode(200).setBody("ok"))
            thirdPartyServer.enqueue(MockResponse().setResponseCode(200).setBody("ok"))

            val config = ServerConfig(
                serverUrl = trailmarkServer.url("/").toString().trimEnd('/'),
                apiToken = "",
                cfAccessClientId = "cf-id-synthetic.access",
                cfAccessClientSecret = "cf-secret-synthetic",
            )
            val client = OkHttpClient.Builder()
                .addInterceptor(ScopedAuthInterceptor { config })
                .build()

            client.newCall(
                Request.Builder()
                    .url(trailmarkServer.url("/api/v1/spots"))
                    .build(),
            ).execute().close()

            client.newCall(
                Request.Builder()
                    .url(thirdPartyServer.url("/tiles/1/2/3"))
                    .build(),
            ).execute().close()

            val authedReq = trailmarkServer.takeRequest()
            val thirdPartyReq = thirdPartyServer.takeRequest()
            assertNull(authedReq.getHeader("Authorization"))
            assertEquals("cf-id-synthetic.access", authedReq.getHeader(ServerConfig.CF_ACCESS_CLIENT_ID_HEADER))
            assertEquals("cf-secret-synthetic", authedReq.getHeader(ServerConfig.CF_ACCESS_CLIENT_SECRET_HEADER))
            assertNull(thirdPartyReq.getHeader(ServerConfig.CF_ACCESS_CLIENT_ID_HEADER))
            assertNull(thirdPartyReq.getHeader(ServerConfig.CF_ACCESS_CLIENT_SECRET_HEADER))
        } finally {
            trailmarkServer.shutdown()
            thirdPartyServer.shutdown()
        }
    }
}
