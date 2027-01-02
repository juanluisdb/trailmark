package com.trailmark.app.data

import kotlinx.coroutines.CancellationException
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.suspendCancellableCoroutine
import kotlinx.coroutines.withContext
import kotlinx.serialization.encodeToString
import kotlinx.serialization.json.Json
import kotlinx.serialization.json.JsonNull
import kotlinx.serialization.json.JsonObjectBuilder
import kotlinx.serialization.json.JsonPrimitive
import kotlinx.serialization.json.buildJsonArray
import kotlinx.serialization.json.buildJsonObject
import kotlinx.serialization.json.put
import okhttp3.Call
import okhttp3.Callback
import okhttp3.HttpUrl
import okhttp3.HttpUrl.Companion.toHttpUrlOrNull
import okhttp3.MediaType.Companion.toMediaType
import okhttp3.OkHttpClient
import okhttp3.Request
import okhttp3.RequestBody.Companion.toRequestBody
import okhttp3.Response
import java.io.IOException
import java.util.UUID
import kotlin.coroutines.resume
import kotlin.coroutines.resumeWithException

sealed class ApiResult<out T> {
    data class Success<T>(val data: T, val statusCode: Int = 200) : ApiResult<T>()
    data class Failure(
        val message: String,
        val statusCode: Int? = null,
        val isUnauthorized: Boolean = false,
        val isNetworkError: Boolean = false,
    ) : ApiResult<Nothing>()
}

sealed class ConnectionCheckResult {
    data object ConnectedOpen : ConnectionCheckResult()
    data object ConnectedAuthenticated : ConnectionCheckResult()
    data object Unauthorized : ConnectionCheckResult()
    data class Unreachable(val reason: String) : ConnectionCheckResult()
}

class TrailmarkApi(
    private val httpClient: OkHttpClient,
    private val configProvider: suspend () -> ServerConfig,
) {
    private val pinnedClient = httpClient.newBuilder().followRedirects(false).build()

    private val json = Json {
        ignoreUnknownKeys = true
        explicitNulls = false
    }

    private val jsonMediaType = "application/json; charset=utf-8".toMediaType()
    private val gpxMediaType = "application/gpx+xml; charset=utf-8".toMediaType()

    suspend fun testConnection(
        serverUrl: String,
        apiToken: String,
        cfAccessClientId: String = "",
        cfAccessClientSecret: String = "",
    ): ConnectionCheckResult =
        withContext(Dispatchers.IO) {
            val base = serverUrl.trim().trimEnd('/').toHttpUrlOrNull()
                ?: return@withContext ConnectionCheckResult.Unreachable("Invalid server URL")
            val url = base.newBuilder()
                .addPathSegments("api/v1/auth/status")
                .build()
            val reqBuilder = Request.Builder()
                .url(url)
                .tag(SkipScopedAuth::class.java, SkipScopedAuth)
                .get()
            ServerConfig.buildAuthHeaders(apiToken, cfAccessClientId, cfAccessClientSecret)
                .forEach { (name, value) -> reqBuilder.header(name, value) }
            try {
                // Disable redirects so a Cloudflare Access 302 login bounce is detected cleanly.
                awaitResponse(reqBuilder.build(), pinnedClient).use { resp ->
                    if (resp.code in 300..399) {
                        val location = resp.header("Location").orEmpty()
                        val msg = if (location.contains("cloudflareaccess.com", ignoreCase = true)) {
                            "Blocked by Cloudflare Access — enter valid Client ID and Client Secret"
                        } else {
                            "Server redirected (HTTP ${resp.code}); check URL or Cloudflare Access settings"
                        }
                        return@withContext ConnectionCheckResult.Unreachable(msg)
                    }
                    if (resp.code == 403) {
                        return@withContext ConnectionCheckResult.Unreachable(
                            "Access denied (HTTP 403) — check Cloudflare Access credentials",
                        )
                    }
                    if (resp.code == 429) {
                        return@withContext ConnectionCheckResult.Unreachable(
                            "Too many failed attempts; wait a minute and retry",
                        )
                    }
                    if (!resp.isSuccessful) {
                        return@withContext ConnectionCheckResult.Unreachable(
                            "Server returned HTTP ${resp.code}",
                        )
                    }
                    val body = resp.body?.string().orEmpty()
                    val status = json.decodeFromString<AuthStatusResponse>(body)
                    when {
                        !status.authRequired -> ConnectionCheckResult.ConnectedOpen
                        status.authenticated -> ConnectionCheckResult.ConnectedAuthenticated
                        else -> ConnectionCheckResult.Unauthorized
                    }
                }
            } catch (e: CancellationException) {
                throw e
            } catch (e: IOException) {
                ConnectionCheckResult.Unreachable(e.message ?: "Could not reach server")
            } catch (e: Exception) {
                ConnectionCheckResult.Unreachable(e.message ?: "Unexpected server response")
            }
        }

    suspend fun listSpots(
        visited: Boolean? = null,
        listId: String? = null,
        query: String? = null,
        limit: Int = 500,
    ): ApiResult<List<SpotSummary>> {
        val all = mutableListOf<SpotSummary>()
        var cursor: String? = null
        var pages = 0
        while (pages < MAX_SPOT_PAGES) {
            pages++
            val currentCursor = cursor
            val pageRes = executeRequest(
                buildUrl = { base ->
                    base.newBuilder().addPathSegments("api/v1/spots").apply {
                        if (visited != null) addQueryParameter("visited", visited.toString())
                        if (!listId.isNullOrBlank()) addQueryParameter("list_id", listId)
                        if (!query.isNullOrBlank()) addQueryParameter("q", query.trim())
                        addQueryParameter("limit", limit.toString())
                        if (currentCursor != null) addQueryParameter("cursor", currentCursor)
                    }.build()
                },
                buildRequest = { it.get() },
                parse = { body -> json.decodeFromString<PaginatedSpotSummaries>(body) },
            )
            when (pageRes) {
                is ApiResult.Failure -> return pageRes
                is ApiResult.Success -> {
                    all += pageRes.data.items
                    val next = pageRes.data.nextCursor
                    if (next.isNullOrBlank() || next == currentCursor) {
                        break
                    }
                    cursor = next
                }
            }
        }
        return ApiResult.Success(all)
    }

    suspend fun getSpot(id: String, expectedBase: HttpUrl? = null): ApiResult<SpotDetail> = executeRequest(
        buildUrl = { it.newBuilder().addPathSegments("api/v1/spots").addPathSegment(id).build() },
        buildRequest = { it.get() },
        parse = { json.decodeFromString<SpotDetail>(it) },
        expectedBase = expectedBase,
    )

    suspend fun createSpot(req: CreateSpotRequest): ApiResult<Spot> = executeRequest(
        buildUrl = { it.newBuilder().addPathSegments("api/v1/spots").build() },
        buildRequest = { it.post(json.encodeToString(req).toRequestBody(jsonMediaType)) },
        parse = { json.decodeFromString<Spot>(it) },
    )

    suspend fun createSpot(
        requestId: UUID,
        req: CreateSpotRequest,
        expectedBase: HttpUrl,
    ): ApiResult<SpotDetail> = executeRequest(
        buildUrl = {
            it.newBuilder().addPathSegments("api/v1/spot-creations").addPathSegment(requestId.toString()).build()
        },
        buildRequest = { it.put(json.encodeToString(req).toRequestBody(jsonMediaType)) },
        parse = { json.decodeFromString<SpotDetail>(it) },
        expectedBase = expectedBase,
    )

    suspend fun updateSpot(id: String, req: UpdateSpotRequest): ApiResult<Spot> {
        val payload = buildJsonObject {
            req.title?.let { put("title", it) }
            putStringPatch("location_label", req.locationLabel)
            req.lat?.let { put("lat", it) }
            req.lng?.let { put("lng", it) }
            putStringPatch("summary", req.summary)
        }.toString()
        return executeRequest(
            buildUrl = { it.newBuilder().addPathSegments("api/v1/spots").addPathSegment(id).build() },
            buildRequest = { it.patch(payload.toRequestBody(jsonMediaType)) },
            parse = { json.decodeFromString<Spot>(it) },
        )
    }

    suspend fun deleteSpot(id: String): ApiResult<Unit> = executeEmptyRequest(
        buildUrl = { it.newBuilder().addPathSegments("api/v1/spots").addPathSegment(id).build() },
        buildRequest = { it.delete() },
    )

    suspend fun createLink(
        spotId: String,
        req: CreateLinkRequest,
        expectedBase: HttpUrl? = null,
    ): ApiResult<SpotLink> =
        executeRequest(
            buildUrl = {
                it.newBuilder()
                    .addPathSegments("api/v1/spots")
                    .addPathSegment(spotId)
                    .addPathSegment("links")
                    .build()
            },
            buildRequest = { it.post(json.encodeToString(req).toRequestBody(jsonMediaType)) },
            parse = { json.decodeFromString<SpotLink>(it) },
            expectedBase = expectedBase,
        )

    suspend fun updateLink(linkId: String, req: UpdateLinkRequest): ApiResult<SpotLink> {
        val payload = buildJsonObject {
            req.url?.let { put("url", it) }
            putStringPatch("title", req.title)
            req.labels?.let { labels ->
                put("labels", buildJsonArray { labels.forEach { add(JsonPrimitive(it)) } })
            }
        }.toString()
        return executeRequest(
            buildUrl = {
                it.newBuilder().addPathSegments("api/v1/links").addPathSegment(linkId).build()
            },
            buildRequest = { it.patch(payload.toRequestBody(jsonMediaType)) },
            parse = { json.decodeFromString<SpotLink>(it) },
        )
    }

    suspend fun deleteLink(linkId: String): ApiResult<Unit> = executeEmptyRequest(
        buildUrl = {
            it.newBuilder().addPathSegments("api/v1/links").addPathSegment(linkId).build()
        },
        buildRequest = { it.delete() },
    )

    suspend fun listLists(): ApiResult<List<TrailList>> = executeRequest(
        buildUrl = { it.newBuilder().addPathSegments("api/v1/lists").build() },
        buildRequest = { it.get() },
        parse = { json.decodeFromString<ListListsResponse>(it).items },
    )

    suspend fun createList(name: String): ApiResult<TrailList> = executeRequest(
        buildUrl = { it.newBuilder().addPathSegments("api/v1/lists").build() },
        buildRequest = {
            it.post(json.encodeToString(CreateListRequest(name)).toRequestBody(jsonMediaType))
        },
        parse = { json.decodeFromString<TrailList>(it) },
    )

    suspend fun updateList(id: String, name: String): ApiResult<TrailList> = executeRequest(
        buildUrl = { it.newBuilder().addPathSegments("api/v1/lists").addPathSegment(id).build() },
        buildRequest = {
            it.patch(json.encodeToString(UpdateListRequest(name)).toRequestBody(jsonMediaType))
        },
        parse = { json.decodeFromString<TrailList>(it) },
    )

    suspend fun deleteList(id: String): ApiResult<Unit> = executeEmptyRequest(
        buildUrl = { it.newBuilder().addPathSegments("api/v1/lists").addPathSegment(id).build() },
        buildRequest = { it.delete() },
    )

    suspend fun setListMembership(
        spotId: String,
        listId: String,
        included: Boolean,
        expectedBase: HttpUrl? = null,
    ): ApiResult<Unit> = executeEmptyRequest(
        buildUrl = {
            it.newBuilder()
                .addPathSegments("api/v1/lists")
                .addPathSegment(listId)
                .addPathSegment("spots")
                .addPathSegment(spotId)
                .build()
        },
        buildRequest = { if (included) it.put(ByteArray(0).toRequestBody()) else it.delete() },
        expectedBase = expectedBase,
    )

    suspend fun setSpotLists(
        spotId: String,
        listIds: List<String>,
    ): ApiResult<Unit> =
        executeEmptyRequest(
            buildUrl = {
                it.newBuilder()
                    .addPathSegments("api/v1/spots")
                    .addPathSegment(spotId)
                    .addPathSegment("lists")
                    .build()
            },
            buildRequest = {
                it.put(json.encodeToString(SetSpotListsPayload(listIds)).toRequestBody(jsonMediaType))
            },
        )

    suspend fun createVisit(spotId: String, req: CreateVisitRequest): ApiResult<Visit> =
        executeRequest(
            buildUrl = {
                it.newBuilder()
                    .addPathSegments("api/v1/spots")
                    .addPathSegment(spotId)
                    .addPathSegment("visits")
                    .build()
            },
            buildRequest = { it.post(json.encodeToString(req).toRequestBody(jsonMediaType)) },
            parse = { json.decodeFromString<Visit>(it) },
        )

    suspend fun updateVisit(visitId: String, req: UpdateVisitRequest): ApiResult<Visit> {
        val payload = buildJsonObject {
            putStringPatch("visited_on", req.visitedOn)
            putStringPatch("track_id", req.trackId)
            putIntPatch("rating", req.rating)
            req.notes?.let { put("notes", it) }
        }.toString()
        return executeRequest(
            buildUrl = {
                it.newBuilder().addPathSegments("api/v1/visits").addPathSegment(visitId).build()
            },
            buildRequest = { it.patch(payload.toRequestBody(jsonMediaType)) },
            parse = { json.decodeFromString<Visit>(it) },
        )
    }

    suspend fun deleteVisit(visitId: String): ApiResult<Unit> = executeEmptyRequest(
        buildUrl = {
            it.newBuilder().addPathSegments("api/v1/visits").addPathSegment(visitId).build()
        },
        buildRequest = { it.delete() },
    )

    suspend fun previewTrack(
        gpxBytes: ByteArray,
        name: String? = null,
        filename: String? = null,
        expectedBase: HttpUrl? = null,
    ): ApiResult<GpxPreview> = executeRequest(
        buildUrl = { base ->
            base.newBuilder()
                .addPathSegments("api/v1/gpx/preview")
                .apply {
                    if (!name.isNullOrBlank()) addQueryParameter("name", name.trim())
                    if (!filename.isNullOrBlank()) addQueryParameter("filename", filename.trim())
                }
                .build()
        },
        buildRequest = { it.post(gpxBytes.toRequestBody(gpxMediaType)) },
        parse = { json.decodeFromString<GpxPreview>(it) },
        expectedBase = expectedBase,
    )

    suspend fun uploadTrack(
        spotId: String,
        gpxBytes: ByteArray,
        name: String? = null,
        filename: String? = null,
        expectedBase: HttpUrl? = null,
    ): ApiResult<SpotTrack> = executeRequest(
        buildUrl = { base ->
            base.newBuilder()
                .addPathSegments("api/v1/spots")
                .addPathSegment(spotId)
                .addPathSegment("tracks")
                .apply {
                    if (!name.isNullOrBlank()) addQueryParameter("name", name.trim())
                    if (!filename.isNullOrBlank()) addQueryParameter("filename", filename.trim())
                }
                .build()
        },
        buildRequest = { it.post(gpxBytes.toRequestBody(gpxMediaType)) },
        parse = { json.decodeFromString<SpotTrack>(it) },
        expectedBase = expectedBase,
    )

    suspend fun renameTrack(trackId: String, name: String): ApiResult<SpotTrack> = executeRequest(
        buildUrl = {
            it.newBuilder().addPathSegments("api/v1/tracks").addPathSegment(trackId).build()
        },
        buildRequest = {
            it.patch(json.encodeToString(UpdateTrackRequest(name)).toRequestBody(jsonMediaType))
        },
        parse = { json.decodeFromString<SpotTrack>(it) },
    )

    suspend fun deleteTrack(trackId: String): ApiResult<Unit> = executeEmptyRequest(
        buildUrl = {
            it.newBuilder().addPathSegments("api/v1/tracks").addPathSegment(trackId).build()
        },
        buildRequest = { it.delete() },
    )

    suspend fun geocode(
        query: String,
        lat: Double? = null,
        lng: Double? = null,
    ): ApiResult<List<GeocodeResult>> = executeRequest(
        buildUrl = { base ->
            base.newBuilder().addPathSegments("api/v1/geocode").apply {
                addQueryParameter("q", query.trim())
                if (lat != null && lng != null) {
                    addQueryParameter("lat", lat.toString())
                    addQueryParameter("lng", lng.toString())
                }
            }.build()
        },
        buildRequest = { it.get() },
        parse = { json.decodeFromString<GeocodeResponse>(it).items },
    )

    suspend fun reverseGeocode(lat: Double, lng: Double): ApiResult<ReverseGeocodeResponse> =
        executeRequest(
            buildUrl = { base ->
                base.newBuilder()
                    .addPathSegments("api/v1/reverse-geocode")
                    .addQueryParameter("lat", lat.toString())
                    .addQueryParameter("lng", lng.toString())
                    .build()
            },
            buildRequest = { it.get() },
            parse = { json.decodeFromString<ReverseGeocodeResponse>(it) },
        )

    suspend fun resolveUrl(url: String): ApiResult<ResolveUrlResult> = executeRequest(
        buildUrl = { it.newBuilder().addPathSegments("api/v1/resolve-url").build() },
        buildRequest = {
            it.post(json.encodeToString(ResolveUrlRequest(url)).toRequestBody(jsonMediaType))
        },
        parse = { raw ->
            val dto = json.decodeFromString<ResolveUrlResponseDto>(raw)
            when (dto.status) {
                "resolved" -> {
                    val lat = dto.lat ?: error("resolved response missing lat")
                    val lng = dto.lng ?: error("resolved response missing lng")
                    ResolveUrlResult.Resolved(
                        lat = lat,
                        lng = lng,
                        resolvedUrl = dto.resolvedUrl,
                        suggestedTitle = dto.suggestedTitle,
                        locationLabel = dto.locationLabel,
                    )
                }
                "needs_location" -> ResolveUrlResult.NeedsLocation(
                    resolvedUrl = dto.resolvedUrl,
                    suggestedTitle = dto.suggestedTitle,
                    searchQuery = dto.searchQuery,
                )
                else -> error("unexpected resolve-url status: ${dto.status}")
            }
        },
    )

    private suspend fun <T> executeRequest(
        buildUrl: (HttpUrl) -> HttpUrl,
        buildRequest: (Request.Builder) -> Request.Builder,
        parse: (String) -> T,
        expectedBase: HttpUrl? = null,
    ): ApiResult<T> = withContext(Dispatchers.IO) {
        val config = configProvider()
        val base = config.parsedBaseUrl
            ?: return@withContext ApiResult.Failure("Server URL is not configured", isNetworkError = true)
        if (expectedBase != null && base != expectedBase) {
            return@withContext ApiResult.Failure("Switch back to the original server to finish saving this spot")
        }
        val url = buildUrl(base)
        val request = buildRequest(Request.Builder().url(url)).apply {
            if (expectedBase != null) {
                tag(SkipScopedAuth::class.java, SkipScopedAuth)
                config.authHeadersForUrl(url).forEach { (name, value) -> header(name, value) }
            }
        }.build()
        try {
            // Always disable redirects so custom CF-Access-Client-* headers never leak cross-origin
            // and Cloudflare Access 302 login bounces surface as actionable auth errors.
            awaitResponse(request, pinnedClient).use { resp ->
                if (resp.code in 300..399) {
                    val location = resp.header("Location").orEmpty()
                    val isCfAccess = location.contains("cloudflareaccess.com", ignoreCase = true)
                    return@withContext ApiResult.Failure(
                        message = if (isCfAccess) {
                            "Blocked by Cloudflare Access — check Client ID and Client Secret"
                        } else {
                            "Unexpected server redirect (HTTP ${resp.code})"
                        },
                        statusCode = resp.code,
                        isUnauthorized = isCfAccess,
                    )
                }
                val body = resp.body?.string().orEmpty()
                if (!resp.isSuccessful) {
                    return@withContext parseFailure(resp.code, body)
                }
                ApiResult.Success(parse(body), resp.code)
            }
        } catch (e: CancellationException) {
            throw e
        } catch (e: IOException) {
            ApiResult.Failure(
                message = e.message ?: "Network error",
                isNetworkError = true,
            )
        } catch (e: Exception) {
            ApiResult.Failure(message = e.message ?: "Unexpected response")
        }
    }

    private suspend fun executeEmptyRequest(
        buildUrl: (HttpUrl) -> HttpUrl,
        buildRequest: (Request.Builder) -> Request.Builder,
        expectedBase: HttpUrl? = null,
    ): ApiResult<Unit> = executeRequest(
        buildUrl = buildUrl,
        buildRequest = buildRequest,
        parse = {},
        expectedBase = expectedBase,
    )

    private suspend fun awaitResponse(request: Request, client: OkHttpClient = httpClient): Response =
        suspendCancellableCoroutine { cont ->
            val call = client.newCall(request)
            cont.invokeOnCancellation { call.cancel() }
            call.enqueue(
                object : Callback {
                    override fun onFailure(call: Call, e: IOException) {
                        if (cont.isActive) cont.resumeWithException(e)
                    }

                    override fun onResponse(call: Call, response: Response) {
                        if (cont.isActive) {
                            cont.resume(response)
                        } else {
                            response.close()
                        }
                    }
                },
            )
        }

    private fun parseFailure(statusCode: Int, body: String): ApiResult.Failure {
        val message = runCatching { json.decodeFromString<ApiErrorBody>(body).message }
            .getOrNull()
            ?.takeIf { it.isNotBlank() }
            ?: "Request failed (HTTP $statusCode)"
        return ApiResult.Failure(
            message = message,
            statusCode = statusCode,
            isUnauthorized = statusCode == 401,
        )
    }

    private fun JsonObjectBuilder.putStringPatch(key: String, field: PatchField<String>) {
        when (field) {
            PatchField.Missing -> Unit
            PatchField.Null -> put(key, JsonNull)
            is PatchField.Value -> put(key, field.value)
        }
    }

    private fun JsonObjectBuilder.putIntPatch(key: String, field: PatchField<Int>) {
        when (field) {
            PatchField.Missing -> Unit
            PatchField.Null -> put(key, JsonNull)
            is PatchField.Value -> put(key, field.value)
        }
    }

    companion object {
        private const val MAX_SPOT_PAGES = 20
    }
}
