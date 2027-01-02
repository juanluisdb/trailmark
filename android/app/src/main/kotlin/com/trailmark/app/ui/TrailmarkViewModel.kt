package com.trailmark.app.ui

import androidx.lifecycle.ViewModel
import androidx.lifecycle.ViewModelProvider
import androidx.lifecycle.viewModelScope
import com.trailmark.app.data.ApiResult
import com.trailmark.app.data.ConnectionCheckResult
import com.trailmark.app.data.CreateLinkRequest
import com.trailmark.app.data.CreateSpotRequest
import com.trailmark.app.data.CreateVisitRequest
import com.trailmark.app.data.GeocodeResult
import com.trailmark.app.data.GpxPreview
import com.trailmark.app.data.PatchField
import com.trailmark.app.data.PersistedDraftSave
import com.trailmark.app.data.ResolveUrlResult
import com.trailmark.app.data.ServerConfig
import com.trailmark.app.data.SettingsRepository
import com.trailmark.app.data.SpotDetail
import com.trailmark.app.data.SpotLink
import com.trailmark.app.data.SpotSummary
import com.trailmark.app.data.SpotTrack
import com.trailmark.app.data.TrackBBox
import com.trailmark.app.data.TrackPoint
import com.trailmark.app.data.TrailList
import com.trailmark.app.data.TrailmarkApi
import com.trailmark.app.data.UpdateLinkRequest
import com.trailmark.app.data.UpdateSpotRequest
import com.trailmark.app.data.UpdateVisitRequest
import com.trailmark.app.data.Visit
import com.trailmark.app.domain.LinkHelpers
import com.trailmark.app.domain.ShareIntentParser
import com.trailmark.app.domain.SharedGeoPayload
import com.trailmark.app.domain.SharedLinkPayload
import com.trailmark.app.map.CameraTarget
import com.trailmark.app.map.FlyToRequest
import com.trailmark.app.map.LatLng
import com.trailmark.app.map.LocationProvider
import com.trailmark.app.map.MapPickEvent
import com.trailmark.app.map.MapViewMode
import kotlinx.coroutines.Job
import kotlinx.coroutines.async
import kotlinx.coroutines.coroutineScope
import kotlinx.coroutines.delay
import kotlinx.coroutines.flow.MutableStateFlow
import kotlinx.coroutines.flow.StateFlow
import kotlinx.coroutines.flow.asStateFlow
import kotlinx.coroutines.flow.update
import kotlinx.coroutines.launch
import okhttp3.HttpUrl
import okhttp3.HttpUrl.Companion.toHttpUrlOrNull
import java.io.IOException
import java.util.UUID

enum class VisitFilter(val label: String) {
    ALL("All"),
    TO_EXPLORE("To explore"),
    VISITED("Visited"),
}

data class DraftLinkSeed(
    val url: String,
    val title: String? = null,
    val labels: List<String> = emptyList(),
)

data class DraftGpxSeed(
    val filename: String,
    val bytes: ByteArray,
    val preview: GpxPreview,
)

data class DraftSpot(
    val coords: LatLng,
    val title: String = "",
    val locationLabel: String? = null,
    val summary: String = "",
    val listIds: Set<String> = emptySet(),
    val initialLink: DraftLinkSeed? = null,
    val initialGpx: DraftGpxSeed? = null,
    val isResolvingPlace: Boolean = false,
    val id: UUID = UUID.randomUUID(),
)

data class DraftSave(
    val requestId: UUID,
    val server: HttpUrl,
    val payload: CreateSpotRequest,
    val gpx: DraftGpxSeed? = null,
    val hadGpxBeforeRestart: Boolean = false,
)

data class PendingShareLink(
    val url: String,
    val suggestedTitle: String?,
    val sharedSnippet: String? = null,
    val searchQuery: String? = null,
    val defaultLabels: List<String>,
)

data class SnackbarNotice(
    val id: Long,
    val message: String,
    val actionLabel: String? = null,
    val onAction: (() -> Unit)? = null,
)

sealed class ConnectionBanner {
    data object Hidden : ConnectionBanner()
    data object Unauthorized : ConnectionBanner()
    data class Offline(val message: String) : ConnectionBanner()
}

sealed class DetailLoadState {
    data object Loading : DetailLoadState()
    data class Loaded(val detail: SpotDetail) : DetailLoadState()
    data class Error(val message: String) : DetailLoadState()
}

sealed class SheetState {
    data object SpotList : SheetState()
    data class Detail(val spotId: String, val loadState: DetailLoadState) : SheetState()
    data class Draft(
        val draft: DraftSpot,
        val pendingSave: DraftSave? = null,
        val isSaving: Boolean = false,
    ) : SheetState()
    data class MovePin(val detail: SpotDetail, val coords: LatLng) : SheetState()
}

data class TrailmarkUiState(
    val serverConfig: ServerConfig = ServerConfig(),
    val mapView: MapViewMode = MapViewMode.MAP,
    val showAllTracks: Boolean = false,
    val spots: List<SpotSummary> = emptyList(),
    val serverFilteredSpots: List<SpotSummary>? = null,
    val lists: List<TrailList> = emptyList(),
    val isLoading: Boolean = true,
    val connectionBanner: ConnectionBanner = ConnectionBanner.Hidden,
    val visitFilter: VisitFilter = VisitFilter.ALL,
    val listFilterId: String? = null,
    val spotFilterQuery: String = "",
    val sheetState: SheetState = SheetState.SpotList,
    val activeTrackId: String? = null,
    val scrubPoint: TrackPoint? = null,
    val isUploadingTrack: Boolean = false,
    val pendingShareLink: PendingShareLink? = null,
    val awaitingMapPickForShare: PendingShareLink? = null,
    val focusSearchSeq: Int = 0,
    val userLocation: LatLng? = null,
    val flyTo: FlyToRequest? = null,
    val mapSearchQuery: String = "",
    val mapSearchResults: List<GeocodeResult> = emptyList(),
    val isMapSearching: Boolean = false,
    val showSettings: Boolean = false,
    val showListManager: Boolean = false,
    val snackbar: SnackbarNotice? = null,
) {
    val visibleSpots: List<SpotSummary>
        get() {
            val base = serverFilteredSpots ?: spots
            val localQuery = if (serverFilteredSpots != null) "" else spotFilterQuery
            return filterSpots(base, visitFilter, listFilterId, localQuery)
        }

    val selectedSpotId: String?
        get() = when (val s = sheetState) {
            is SheetState.Detail -> s.spotId
            is SheetState.MovePin -> s.detail.id
            else -> null
        }

    val selectedSpotTracks: List<SpotTrack>
        get() = when (val s = sheetState) {
            is SheetState.Detail -> (s.loadState as? DetailLoadState.Loaded)?.detail?.tracks.orEmpty()
            is SheetState.MovePin -> s.detail.tracks
            else -> emptyList()
        }

    val resolvedActiveTrackId: String?
        get() = selectedSpotTracks.firstOrNull { it.id == activeTrackId }?.id
            ?: selectedSpotTracks.firstOrNull()?.id

    val draftCoords: LatLng?
        get() = (sheetState as? SheetState.Draft)?.draft?.coords

    val draftTrackCoords: List<List<Double>>?
        get() = (sheetState as? SheetState.Draft)?.draft?.initialGpx?.preview?.previewCoords

    val activeTrackBBox: TrackBBox?
        get() = when (val s = sheetState) {
            is SheetState.Detail -> {
                val tracks = (s.loadState as? DetailLoadState.Loaded)?.detail?.tracks.orEmpty()
                (tracks.firstOrNull { it.id == activeTrackId } ?: tracks.firstOrNull())?.bbox
            }
            is SheetState.Draft -> s.draft.initialGpx?.preview?.bbox
            else -> null
        }

    val movingPinCoords: LatLng?
        get() = (sheetState as? SheetState.MovePin)?.coords

    val tileReloadKey: String
        get() = listOf(
            serverConfig.normalizedBaseUrl,
            serverConfig.apiToken.hashCode(),
            serverConfig.cfAccessClientId.hashCode(),
            serverConfig.cfAccessClientSecret.hashCode(),
        ).joinToString("|")
}

fun filterSpots(
    spots: List<SpotSummary>,
    visitFilter: VisitFilter,
    listFilterId: String?,
    query: String,
): List<SpotSummary> {
    val q = query.trim().lowercase()
    return spots.filter { spot ->
        when (visitFilter) {
            VisitFilter.ALL -> Unit
            VisitFilter.TO_EXPLORE -> if (spot.visitCount > 0) return@filter false
            VisitFilter.VISITED -> if (spot.visitCount == 0) return@filter false
        }
        if (listFilterId != null && listFilterId !in spot.listIds) return@filter false
        if (q.isNotEmpty()) {
            val hay = buildString {
                append(spot.title.lowercase())
                spot.locationLabel?.let { append(' ').append(it.lowercase()) }
                spot.summary?.let { append(' ').append(it.lowercase()) }
            }
            if (q !in hay) return@filter false
        }
        true
    }
}

class TrailmarkViewModel(
    private val api: TrailmarkApi,
    private val settingsStore: SettingsRepository,
    private val locationTracker: LocationProvider,
) : ViewModel() {
    private val _state = MutableStateFlow(TrailmarkUiState(serverConfig = settingsStore.current.value))
    val state: StateFlow<TrailmarkUiState> = _state.asStateFlow()

    private var flySeq = 0
    private var noticeSeq = 0L
    private var refreshJob: Job? = null
    private var geocodeJob: Job? = null
    private var detailJob: Job? = null
    private var sharedGpxJob: Job? = null
    private var attachShareJob: Job? = null
    private var resolveMapsJob: Job? = null
    private var noteSearchJob: Job? = null
    private var noteSearchRevision = 0L

    init {
        viewModelScope.launch {
            var restoredDraft = false
            settingsStore.configFlow.collect { config ->
                val changed = config != _state.value.serverConfig
                _state.update {
                    if (changed) {
                        it.copy(serverConfig = config, serverFilteredSpots = null, isLoading = true)
                    } else {
                        it.copy(serverConfig = config)
                    }
                }
                if (!restoredDraft) {
                    restoredDraft = true
                    restorePendingDraftSave()
                }
                if (changed || _state.value.isLoading) {
                    refreshAll()
                }
            }
        }
    }

    private suspend fun restorePendingDraftSave() {
        val persisted = try {
            settingsStore.loadPendingDraftSave()
        } catch (_: IOException) {
            return
        } ?: return
        val requestId = runCatching { UUID.fromString(persisted.requestId) }.getOrNull() ?: return
        val server = persisted.serverUrl.toHttpUrlOrNull() ?: return
        val payload = persisted.payload
        val recoveredSave = DraftSave(
            requestId = requestId,
            server = server,
            payload = payload,
            gpx = null,
            hadGpxBeforeRestart = persisted.hadGpx,
        )
        val recoveredDraft = DraftSpot(
            coords = LatLng(payload.lat, payload.lng),
            title = payload.title,
            locationLabel = payload.locationLabel,
            summary = payload.summary.orEmpty(),
            listIds = payload.listIds.toSet(),
            initialLink = payload.links.firstOrNull()?.let {
                DraftLinkSeed(url = it.url, title = it.title, labels = it.labels.orEmpty())
            },
        )
        _state.update { current ->
            if (current.sheetState !is SheetState.SpotList ||
                current.pendingShareLink != null ||
                current.awaitingMapPickForShare != null ||
                sharedGpxJob?.isActive == true ||
                resolveMapsJob?.isActive == true
            ) {
                current
            } else {
                current.copy(
                    sheetState = SheetState.Draft(
                        draft = recoveredDraft,
                        pendingSave = recoveredSave,
                    ),
                    flyTo = nextFlyTo(recoveredDraft.coords, zoom = 14.0),
                )
            }
        }
    }

    private fun hasProtectedDraftSave(): Boolean {
        val draft = _state.value.sheetState as? SheetState.Draft ?: return false
        return draft.isSaving || draft.pendingSave != null
    }

    fun refreshAll(reloadActiveDetail: Boolean = true) {
        refreshJob?.cancel()
        noteSearchJob?.cancel()
        val activeQuery = _state.value.spotFilterQuery.trim()
        val activeServer = _state.value.serverConfig
        val searchRevision = ++noteSearchRevision
        refreshJob = viewModelScope.launch {
            _state.update { it.copy(isLoading = true) }
            val (spotsRes, listsRes, filteredRes) = coroutineScope {
                val spotsDeferred = async { api.listSpots() }
                val listsDeferred = async { api.listLists() }
                val filteredDeferred = if (activeQuery.isNotEmpty()) {
                    async { api.listSpots(query = activeQuery) }
                } else {
                    null
                }
                Triple(
                    spotsDeferred.await(),
                    listsDeferred.await(),
                    filteredDeferred?.await(),
                )
            }
            if (isCurrentNoteSearch(searchRevision, activeServer)) {
                _state.update { it.copy(serverFilteredSpots = (filteredRes as? ApiResult.Success)?.data) }
            }
            when {
                spotsRes is ApiResult.Failure && spotsRes.isUnauthorized -> {
                    _state.update {
                        it.copy(
                            isLoading = false,
                            connectionBanner = ConnectionBanner.Unauthorized,
                        )
                    }
                }
                spotsRes is ApiResult.Failure -> {
                    _state.update {
                        it.copy(
                            isLoading = false,
                            connectionBanner = ConnectionBanner.Offline(spotsRes.message),
                        )
                    }
                }
                spotsRes is ApiResult.Success -> {
                    val lists = when (listsRes) {
                        is ApiResult.Success -> listsRes.data
                        is ApiResult.Failure -> {
                            showNotice("Could not load lists: ${listsRes.message}")
                            _state.value.lists
                        }
                    }
                    _state.update {
                        it.copy(
                            spots = spotsRes.data,
                            lists = lists,
                            isLoading = false,
                            connectionBanner = ConnectionBanner.Hidden,
                        )
                    }
                    if (reloadActiveDetail) {
                        val activeDetail = _state.value.sheetState as? SheetState.Detail
                        if (activeDetail != null) {
                            if (spotsRes.data.any { it.id == activeDetail.spotId }) {
                                loadSpotDetail(activeDetail.spotId)
                            } else {
                                clearSelection()
                            }
                        }
                    }
                }
            }
        }
    }

    fun setMapView(view: MapViewMode) {
        _state.update { it.copy(mapView = view) }
    }

    fun toggleShowAllTracks() {
        _state.update { it.copy(showAllTracks = !it.showAllTracks) }
    }

    fun setVisitFilter(filter: VisitFilter) {
        _state.update { it.copy(visitFilter = filter) }
    }

    fun selectTrack(trackId: String) {
        val chosen = _state.value.selectedSpotTracks.firstOrNull { it.id == trackId }
        _state.update {
            it.copy(
                activeTrackId = trackId,
                scrubPoint = null,
                flyTo = chosen?.let { t -> nextFitBounds(t.bbox) } ?: it.flyTo,
            )
        }
    }

    fun setScrubPoint(point: TrackPoint?) {
        _state.update { it.copy(scrubPoint = point) }
    }

    fun refitActiveRoute() {
        val current = _state.value
        val bbox = current.activeTrackBBox
        if (bbox != null) {
            _state.update { it.copy(flyTo = nextFitBounds(bbox)) }
            return
        }
        when (val sheet = current.sheetState) {
            is SheetState.Detail -> {
                val detail = (sheet.loadState as? DetailLoadState.Loaded)?.detail ?: return
                _state.update { it.copy(flyTo = nextFlyTo(LatLng(detail.lat, detail.lng), zoom = 14.0)) }
            }
            is SheetState.Draft -> {
                _state.update { it.copy(flyTo = nextFlyTo(sheet.draft.coords, zoom = 14.0)) }
            }
            else -> Unit
        }
    }

    fun setListFilter(listId: String?) {
        _state.update { it.copy(listFilterId = listId) }
    }

    fun setSpotFilterQuery(query: String) {
        val revision = ++noteSearchRevision
        val server = _state.value.serverConfig
        _state.update { it.copy(spotFilterQuery = query, serverFilteredSpots = null) }
        noteSearchJob?.cancel()
        val trimmed = query.trim()
        if (trimmed.isEmpty()) return
        noteSearchJob = viewModelScope.launch {
            delay(250)
            val result = api.listSpots(query = trimmed)
            if (isCurrentNoteSearch(revision, server)) {
                _state.update { it.copy(serverFilteredSpots = (result as? ApiResult.Success)?.data) }
            }
        }
    }

    private fun isCurrentNoteSearch(revision: Long, server: ServerConfig): Boolean =
        noteSearchRevision == revision &&
            _state.value.serverConfig == server &&
            settingsStore.current.value == server

    fun openSettings() = _state.update { it.copy(showSettings = true) }
    fun closeSettings() = _state.update { it.copy(showSettings = false) }
    fun openListManager() = _state.update { it.copy(showListManager = true) }
    fun closeListManager() = _state.update { it.copy(showListManager = false) }

    fun dismissSnackbar(noticeId: Long) {
        _state.update { current ->
            if (current.snackbar?.id == noticeId) current.copy(snackbar = null) else current
        }
    }

    fun notify(message: String) = showNotice(message)

    suspend fun testConnection(
        serverUrl: String,
        apiToken: String,
        cfAccessClientId: String = "",
        cfAccessClientSecret: String = "",
    ): ConnectionCheckResult =
        api.testConnection(serverUrl, apiToken, cfAccessClientId, cfAccessClientSecret)

    suspend fun saveServerSettings(
        serverUrl: String,
        apiToken: String,
        cfAccessClientId: String = "",
        cfAccessClientSecret: String = "",
    ) {
        val normalizedUrl = serverUrl.trim().trimEnd('/').ifEmpty { ServerConfig.DEFAULT_SERVER_URL }
        val normalizedToken = apiToken.trim()
        val normalizedCfId = cfAccessClientId.trim()
        val normalizedCfSecret = cfAccessClientSecret.trim()
        val next = ServerConfig(
            serverUrl = normalizedUrl,
            apiToken = normalizedToken,
            cfAccessClientId = normalizedCfId,
            cfAccessClientSecret = normalizedCfSecret,
        )
        val unchanged = _state.value.serverConfig == next
        settingsStore.update(normalizedUrl, normalizedToken, normalizedCfId, normalizedCfSecret)
        if (unchanged) {
            refreshAll()
        }
    }

    fun selectSpot(spotId: String, flyToSpot: Boolean = true) {
        if (hasProtectedDraftSave()) return
        val awaiting = _state.value.awaitingMapPickForShare
        if (awaiting != null) {
            attachAwaitingShareToSpot(spotId, awaiting)
            return
        }
        val summary = _state.value.spots.firstOrNull { it.id == spotId }
        val existingLoaded = (_state.value.sheetState as? SheetState.Detail)
            ?.takeIf { it.spotId == spotId }
            ?.loadState as? DetailLoadState.Loaded
        _state.update {
            it.copy(
                activeTrackId = null,
                scrubPoint = null,
                sheetState = SheetState.Detail(
                    spotId = spotId,
                    loadState = existingLoaded ?: DetailLoadState.Loading,
                ),
                flyTo = if (flyToSpot && summary != null && summary.trackCount == 0) {
                    nextFlyTo(LatLng(summary.lat, summary.lng), zoom = 14.0)
                } else {
                    it.flyTo
                },
            )
        }
        loadSpotDetail(spotId, fitTrack = flyToSpot || (summary?.trackCount ?: 0) > 0)
    }

    fun retryActiveDetail() {
        val detail = _state.value.sheetState as? SheetState.Detail ?: return
        _state.update {
            it.copy(sheetState = SheetState.Detail(detail.spotId, DetailLoadState.Loading))
        }
        loadSpotDetail(detail.spotId)
    }

    fun clearSelection() {
        detailJob?.cancel()
        _state.update { it.copy(sheetState = SheetState.SpotList, activeTrackId = null, scrubPoint = null) }
    }

    private fun loadSpotDetail(spotId: String, fitTrack: Boolean = false) {
        if (_state.value.selectedSpotId != spotId) return
        detailJob?.cancel()
        detailJob = viewModelScope.launch {
            when (val res = api.getSpot(spotId)) {
                is ApiResult.Success -> {
                    _state.update { current ->
                        val active = current.sheetState as? SheetState.Detail
                        if (active != null && active.spotId == spotId) {
                            val primaryTrack = res.data.tracks.firstOrNull()
                            current.copy(
                                sheetState = SheetState.Detail(
                                    spotId = spotId,
                                    loadState = DetailLoadState.Loaded(res.data),
                                ),
                                flyTo = if (fitTrack && primaryTrack != null) {
                                    nextFitBounds(primaryTrack.bbox)
                                } else {
                                    current.flyTo
                                },
                            )
                        } else {
                            current
                        }
                    }
                }
                is ApiResult.Failure -> {
                    _state.update { current ->
                        val active = current.sheetState as? SheetState.Detail
                        if (active != null && active.spotId == spotId) {
                            val nextLoad = if (active.loadState is DetailLoadState.Loaded) {
                                active.loadState
                            } else {
                                DetailLoadState.Error(res.message)
                            }
                            current.copy(sheetState = SheetState.Detail(spotId, nextLoad))
                        } else {
                            current
                        }
                    }
                    showNotice(res.message)
                }
            }
        }
    }

    fun onMapPick(event: MapPickEvent) {
        if (hasProtectedDraftSave()) return
        val shareSeed = _state.value.awaitingMapPickForShare
        val coords = event.snappedPlace?.coords ?: event.rawCoords
        val snappedTitle = event.snappedPlace?.title.orEmpty()
        val initialTitle = shareSeed?.suggestedTitle?.takeIf { it.isNotBlank() } ?: snappedTitle

        detailJob?.cancel()
        _state.update {
            it.copy(
                awaitingMapPickForShare = null,
                scrubPoint = null,
                sheetState = SheetState.Draft(
                    DraftSpot(
                        coords = coords,
                        title = initialTitle,
                        initialLink = shareSeed?.let { link ->
                            DraftLinkSeed(
                                url = link.url,
                                title = link.suggestedTitle,
                                labels = link.defaultLabels,
                            )
                        },
                        isResolvingPlace = true,
                    ),
                ),
            )
        }

        viewModelScope.launch {
            val rev = api.reverseGeocode(coords.lat, coords.lng)
            _state.update { current ->
                val sheet = current.sheetState as? SheetState.Draft ?: return@update current
                val draft = sheet.draft
                if (draft.coords != coords) return@update current
                val data = (rev as? ApiResult.Success)?.data
                current.copy(
                    sheetState = sheet.copy(
                        draft = draft.copy(
                            title = draft.title.ifBlank { data?.title.orEmpty() },
                            locationLabel = data?.locationLabel ?: draft.locationLabel,
                            isResolvingPlace = false,
                        ),
                    ),
                )
            }
        }
    }

    fun dismissDraft() {
        val pendingRequestId = (_state.value.sheetState as? SheetState.Draft)?.pendingSave?.requestId?.toString()
        _state.update { it.copy(sheetState = SheetState.SpotList, awaitingMapPickForShare = null) }
        if (pendingRequestId != null) {
            viewModelScope.launch {
                try {
                    settingsStore.clearPendingDraftSave(pendingRequestId)
                } catch (_: IOException) {
                }
            }
        }
    }

    suspend fun createSpotFromDraft(
        title: String,
        locationLabel: String?,
        summary: String,
        listIds: Set<String>,
        initialLink: DraftLinkSeed?,
    ): Boolean {
        val draftId = (_state.value.sheetState as? SheetState.Draft)?.draft?.id ?: return false
        val server = settingsStore.awaitLoaded().parsedBaseUrl
        if (server == null) {
            showNotice("Server URL is not configured")
            return false
        }

        val sheet = (_state.value.sheetState as? SheetState.Draft)
            ?.takeIf { it.draft.id == draftId && !it.isSaving } ?: return false
        val save = sheet.pendingSave ?: run {
            val cleanedTitle = title.trim()
            if (cleanedTitle.isEmpty()) return false
            DraftSave(
                requestId = UUID.randomUUID(),
                server = server,
                payload = CreateSpotRequest(
                    title = cleanedTitle,
                    locationLabel = locationLabel?.trim()?.takeIf { it.isNotEmpty() },
                    lat = sheet.draft.coords.lat,
                    lng = sheet.draft.coords.lng,
                    summary = summary.trim().takeIf { it.isNotEmpty() },
                    listIds = listIds.toList(),
                    links = listOfNotNull(
                        initialLink?.let {
                            CreateLinkRequest(
                                url = it.url,
                                title = it.title?.trim()?.takeIf { linkTitle -> linkTitle.isNotEmpty() },
                                labels = it.labels.toList().takeIf { labels -> labels.isNotEmpty() },
                            )
                        },
                    ),
                ),
                gpx = sheet.draft.initialGpx,
            )
        }
        _state.update { it.copy(sheetState = sheet.copy(pendingSave = save, isSaving = true)) }

        try {
            if (sheet.pendingSave == null) {
                try {
                    settingsStore.savePendingDraftSave(
                        PersistedDraftSave(
                            requestId = save.requestId.toString(),
                            serverUrl = save.server.toString(),
                            payload = save.payload,
                            hadGpx = save.gpx != null,
                        ),
                    )
                } catch (_: IOException) {
                    // Disk persistence is best-effort; in-memory recovery still works.
                }
            }
            return when (val created = api.createSpot(save.requestId, save.payload, save.server)) {
                is ApiResult.Failure -> {
                    if (activeDraftSave(save)) {
                        showNotice(created.message)
                        val rejected = when (created.statusCode) {
                            400, 404, 409, 413, 422 -> true
                            else -> false
                        }
                        if (sheet.pendingSave == null && rejected) {
                            try {
                                settingsStore.clearPendingDraftSave(save.requestId.toString())
                            } catch (_: IOException) {
                            }
                            _state.update { current ->
                                val active = current.sheetState as? SheetState.Draft ?: return@update current
                                if (active.pendingSave?.requestId != save.requestId) return@update current
                                current.copy(sheetState = active.copy(pendingSave = null))
                            }
                        }
                    }
                    false
                }
                is ApiResult.Success -> {
                    try {
                        settingsStore.clearPendingDraftSave(save.requestId.toString())
                    } catch (_: IOException) {
                    }
                    finishDraftSave(save, created.data, created = created.statusCode == 201)
                    true
                }
            }
        } finally {
            _state.update { current ->
                val active = current.sheetState as? SheetState.Draft
                if (active?.draft?.id == draftId && active.isSaving) {
                    current.copy(sheetState = active.copy(isSaving = false))
                } else {
                    current
                }
            }
        }
    }

    private fun activeDraftSave(save: DraftSave): Boolean =
        (_state.value.sheetState as? SheetState.Draft)?.pendingSave?.requestId == save.requestId

    private fun finishDraftSave(save: DraftSave, spot: SpotDetail, created: Boolean) {
        if (!activeDraftSave(save)) return
        if (settingsStore.current.value.parsedBaseUrl != save.server) {
            dismissDraft()
            showNotice("Saved \"${spot.title}\" on the original server")
            return
        }

        val droppedInitialFields = created && (
            !save.payload.listIds.all { it in spot.listIds } ||
                spot.links.size < save.payload.links.size
            )
        detailJob?.cancel()
        _state.update { it.copy(sheetState = SheetState.Detail(spot.id, DetailLoadState.Loaded(spot))) }
        refreshAll(reloadActiveDetail = false)
        val gpx = save.gpx
        if (gpx == null) {
            val message = when {
                droppedInitialFields && save.hadGpxBeforeRestart ->
                    "Saved spot, but this server version ignored initial lists or links. Re-attach your GPX file from spot details."
                droppedInitialFields ->
                    "Saved spot, but this server version ignored initial lists or links"
                save.hadGpxBeforeRestart ->
                    "Saved \"${spot.title}\". Re-attach your GPX file from spot details."
                else -> "Saved \"${spot.title}\""
            }
            showNotice(message)
            return
        }

        viewModelScope.launch {
            val trackName = save.payload.title.trim().ifEmpty { gpx.preview.name }
            when (
                val result = api.uploadTrack(
                    spotId = spot.id,
                    gpxBytes = gpx.bytes,
                    name = trackName,
                    filename = gpx.filename,
                    expectedBase = save.server,
                )
            ) {
                is ApiResult.Failure -> {
                    val detail = if (droppedInitialFields) {
                        "Saved spot, but server ignored initial lists/links and failed to attach GPX (${result.message})"
                    } else {
                        "Saved spot, but failed to attach GPX route (${result.message})"
                    }
                    showNotice(detail)
                }
                is ApiResult.Success -> {
                    if (settingsStore.current.value.parsedBaseUrl == save.server) {
                        _state.update { current ->
                            if (current.selectedSpotId == spot.id) {
                                current.copy(
                                    activeTrackId = result.data.id,
                                    scrubPoint = null,
                                    flyTo = nextFitBounds(result.data.bbox),
                                )
                            } else {
                                current
                            }
                        }
                        refreshAll(reloadActiveDetail = false)
                        loadSpotDetail(spot.id)
                    }
                    if (droppedInitialFields) {
                        showNotice("Saved spot, but this server version ignored initial lists or links")
                    } else {
                        showNotice("Saved \"${spot.title}\"")
                    }
                }
            }
        }
    }

    suspend fun attachDraftToExistingSpot(spotId: String, trackNameOverride: String? = null): Boolean {
        val draft = (_state.value.sheetState as? SheetState.Draft)?.draft ?: return false
        val server = settingsStore.awaitLoaded().parsedBaseUrl
        if (server == null) {
            showNotice("Server URL is not configured")
            return false
        }
        val draftId = draft.id
        draft.initialGpx?.let { gpx ->
            val resolvedName = trackNameOverride?.trim()?.takeIf { it.isNotEmpty() } ?: gpx.preview.name
            return when (
                val res = api.uploadTrack(
                    spotId = spotId,
                    gpxBytes = gpx.bytes,
                    name = resolvedName,
                    filename = gpx.filename,
                    expectedBase = server,
                )
            ) {
                is ApiResult.Failure -> {
                    showNotice(res.message)
                    false
                }
                is ApiResult.Success -> {
                    val stillSameServer = settingsStore.current.value.parsedBaseUrl == server
                    val stillSameDraft = (_state.value.sheetState as? SheetState.Draft)?.draft?.id == draftId
                    if (stillSameServer && stillSameDraft) {
                        _state.update {
                            it.copy(
                                sheetState = SheetState.Detail(spotId, DetailLoadState.Loading),
                                activeTrackId = res.data.id,
                                scrubPoint = null,
                                flyTo = nextFitBounds(res.data.bbox),
                            )
                        }
                        refreshAll(reloadActiveDetail = false)
                        loadSpotDetail(spotId)
                    } else if (stillSameServer) {
                        refreshAll(reloadActiveDetail = false)
                    }
                    showNotice("Attached \"${res.data.name}\"")
                    true
                }
            }
        }
        draft.initialLink?.let { link ->
            return when (
                val res = api.createLink(
                    spotId = spotId,
                    req = CreateLinkRequest(
                        url = link.url,
                        title = link.title?.trim()?.takeIf { it.isNotEmpty() },
                        labels = link.labels.takeIf { it.isNotEmpty() },
                    ),
                    expectedBase = server,
                )
            ) {
                is ApiResult.Failure -> {
                    showNotice(res.message)
                    false
                }
                is ApiResult.Success -> {
                    val stillSameServer = settingsStore.current.value.parsedBaseUrl == server
                    val stillSameDraft = (_state.value.sheetState as? SheetState.Draft)?.draft?.id == draftId
                    if (stillSameServer && stillSameDraft) {
                        _state.update { it.copy(sheetState = SheetState.Detail(spotId, DetailLoadState.Loading)) }
                        refreshAll(reloadActiveDetail = false)
                        loadSpotDetail(spotId, fitTrack = true)
                    } else if (stillSameServer) {
                        refreshAll(reloadActiveDetail = false)
                    }
                    showNotice("Link attached")
                    true
                }
            }
        }
        return false
    }

    suspend fun updateSpotMeta(
        spotId: String,
        title: String? = null,
        locationLabel: PatchField<String> = PatchField.Missing,
        summary: PatchField<String> = PatchField.Missing,
    ): Boolean {
        val res = api.updateSpot(
            spotId,
            UpdateSpotRequest(
                title = title,
                locationLabel = locationLabel,
                summary = summary,
            ),
        )
        return when (res) {
            is ApiResult.Failure -> {
                showNotice(res.message)
                false
            }
            is ApiResult.Success -> {
                refreshAll(reloadActiveDetail = false)
                loadSpotDetail(spotId)
                true
            }
        }
    }

    fun startMovePin(detail: SpotDetail) {
        _state.update {
            it.copy(
                scrubPoint = null,
                sheetState = SheetState.MovePin(detail = detail, coords = LatLng(detail.lat, detail.lng)),
            )
        }
    }

    fun onMovePinCoords(coords: LatLng) {
        _state.update { current ->
            val move = current.sheetState as? SheetState.MovePin ?: return@update current
            current.copy(sheetState = move.copy(coords = coords))
        }
    }

    fun cancelMovePin() {
        _state.update { current ->
            val move = current.sheetState as? SheetState.MovePin ?: return@update current
            current.copy(
                sheetState = SheetState.Detail(
                    spotId = move.detail.id,
                    loadState = DetailLoadState.Loaded(move.detail),
                ),
            )
        }
    }

    fun confirmMovePin() {
        val move = _state.value.sheetState as? SheetState.MovePin ?: return
        viewModelScope.launch {
            val revRes = api.reverseGeocode(move.coords.lat, move.coords.lng)
            val labelPatch = when (revRes) {
                is ApiResult.Success -> PatchField.ofNullable(
                    revRes.data.locationLabel?.trim()?.takeIf { it.isNotEmpty() },
                )
                is ApiResult.Failure -> PatchField.Missing
            }
            val res = api.updateSpot(
                move.detail.id,
                UpdateSpotRequest(
                    lat = move.coords.lat,
                    lng = move.coords.lng,
                    locationLabel = labelPatch,
                ),
            )
            when (res) {
                is ApiResult.Failure -> showNotice(res.message)
                is ApiResult.Success -> {
                    _state.update {
                        it.copy(
                            sheetState = SheetState.Detail(
                                spotId = move.detail.id,
                                loadState = DetailLoadState.Loading,
                            ),
                        )
                    }
                    refreshAll(reloadActiveDetail = false)
                    loadSpotDetail(move.detail.id)
                    showNotice("Pin moved")
                }
            }
        }
    }

    fun deleteSpot(detail: SpotDetail) {
        viewModelScope.launch {
            when (val res = api.deleteSpot(detail.id)) {
                is ApiResult.Failure -> showNotice(res.message)
                is ApiResult.Success -> {
                    clearSelection()
                    refreshAll(reloadActiveDetail = false)
                    showNotice("Deleted \"${detail.title}\"")
                }
            }
        }
    }

    fun setListMembership(spotId: String, listId: String, included: Boolean) {
        val selected = _state.value.sheetState as? SheetState.Detail
        if (selected?.spotId != spotId || selected.loadState !is DetailLoadState.Loaded) return
        viewModelScope.launch {
            when (val res = api.setListMembership(spotId, listId, included)) {
                is ApiResult.Failure -> showNotice(res.message)
                is ApiResult.Success -> {
                    refreshAll(reloadActiveDetail = false)
                    loadSpotDetail(spotId)
                }
            }
        }
    }

    suspend fun createList(name: String): Boolean {
        val trimmed = name.trim()
        if (trimmed.isEmpty()) return false
        return when (val res = api.createList(trimmed)) {
            is ApiResult.Failure -> {
                showNotice(res.message)
                false
            }
            is ApiResult.Success -> {
                refreshAll(reloadActiveDetail = false)
                true
            }
        }
    }

    suspend fun renameList(id: String, name: String): Boolean {
        val trimmed = name.trim()
        if (trimmed.isEmpty()) return false
        return when (val res = api.updateList(id, trimmed)) {
            is ApiResult.Failure -> {
                showNotice(res.message)
                false
            }
            is ApiResult.Success -> {
                refreshAll(reloadActiveDetail = false)
                true
            }
        }
    }

    fun deleteList(id: String) {
        viewModelScope.launch {
            when (val res = api.deleteList(id)) {
                is ApiResult.Failure -> showNotice(res.message)
                is ApiResult.Success -> {
                    if (_state.value.listFilterId == id) {
                        _state.update { it.copy(listFilterId = null) }
                    }
                    refreshAll(reloadActiveDetail = false)
                }
            }
        }
    }

    suspend fun addLink(spotId: String, url: String, title: String?, labels: List<String>): Boolean {
        val res = api.createLink(
            spotId,
            CreateLinkRequest(
                url = url.trim(),
                title = title?.trim()?.takeIf { it.isNotEmpty() },
                labels = labels.map { it.trim() }.filter { it.isNotEmpty() },
            ),
        )
        return when (res) {
            is ApiResult.Failure -> {
                showNotice(res.message)
                false
            }
            is ApiResult.Success -> {
                loadSpotDetail(spotId)
                true
            }
        }
    }

    suspend fun updateLink(
        spotId: String,
        linkId: String,
        url: String,
        title: String?,
        labels: List<String>,
    ): Boolean {
        val cleanedTitle = title?.trim()?.takeIf { it.isNotEmpty() }
        val res = api.updateLink(
            linkId,
            UpdateLinkRequest(
                url = url.trim(),
                title = PatchField.ofNullable(cleanedTitle),
                labels = labels.map { it.trim() }.filter { it.isNotEmpty() },
            ),
        )
        return when (res) {
            is ApiResult.Failure -> {
                showNotice(res.message)
                false
            }
            is ApiResult.Success -> {
                loadSpotDetail(spotId)
                true
            }
        }
    }

    fun deleteLinkWithUndo(spotId: String, link: SpotLink) {
        viewModelScope.launch {
            when (val res = api.deleteLink(link.id)) {
                is ApiResult.Failure -> showNotice(res.message)
                is ApiResult.Success -> {
                    loadSpotDetail(spotId)
                    showNotice("Link removed", actionLabel = "Undo") {
                        viewModelScope.launch {
                            addLink(spotId, link.url, link.title, link.labels)
                        }
                    }
                }
            }
        }
    }

    suspend fun markBeenHere(spotId: String, title: String): Boolean {
        val res = api.createVisit(
            spotId,
            CreateVisitRequest(visitedOn = null, trackId = null, rating = null, notes = ""),
        )
        return when (res) {
            is ApiResult.Failure -> {
                showNotice(res.message)
                false
            }
            is ApiResult.Success -> {
                val created = res.data
                refreshAll(reloadActiveDetail = false)
                loadSpotDetail(spotId)
                showNotice("Marked \"$title\" visited", actionLabel = "Undo") {
                    viewModelScope.launch {
                        when (val delRes = api.deleteVisit(created.id)) {
                            is ApiResult.Failure -> showNotice(delRes.message)
                            is ApiResult.Success -> {
                                refreshAll(reloadActiveDetail = false)
                                loadSpotDetail(spotId)
                            }
                        }
                    }
                }
                true
            }
        }
    }

    suspend fun addVisit(
        spotId: String,
        visitedOn: String?,
        trackId: String?,
        rating: Int?,
        notes: String,
    ): Boolean {
        val res = api.createVisit(
            spotId,
            CreateVisitRequest(
                visitedOn = visitedOn?.trim()?.takeIf { it.isNotEmpty() },
                trackId = trackId,
                rating = rating,
                notes = notes.trim(),
            ),
        )
        return when (res) {
            is ApiResult.Failure -> {
                showNotice(res.message)
                false
            }
            is ApiResult.Success -> {
                refreshAll(reloadActiveDetail = false)
                loadSpotDetail(spotId)
                true
            }
        }
    }

    suspend fun updateVisit(
        spotId: String,
        visitId: String,
        visitedOn: String?,
        trackId: String?,
        rating: Int?,
        notes: String,
    ): Boolean {
        val res = api.updateVisit(
            visitId,
            UpdateVisitRequest(
                visitedOn = PatchField.ofNullable(visitedOn?.trim()?.takeIf { it.isNotEmpty() }),
                trackId = PatchField.ofNullable(trackId),
                rating = PatchField.ofNullable(rating),
                notes = notes.trim(),
            ),
        )
        return when (res) {
            is ApiResult.Failure -> {
                showNotice(res.message)
                false
            }
            is ApiResult.Success -> {
                refreshAll(reloadActiveDetail = false)
                loadSpotDetail(spotId)
                true
            }
        }
    }

    fun deleteVisitWithUndo(spotId: String, visit: Visit) {
        viewModelScope.launch {
            when (val res = api.deleteVisit(visit.id)) {
                is ApiResult.Failure -> showNotice(res.message)
                is ApiResult.Success -> {
                    refreshAll(reloadActiveDetail = false)
                    loadSpotDetail(spotId)
                    showNotice("Visit removed", actionLabel = "Undo") {
                        viewModelScope.launch {
                            addVisit(spotId, visit.visitedOn, visit.trackId, visit.rating, visit.notes)
                        }
                    }
                }
            }
        }
    }

    fun uploadTrack(spotId: String, gpxBytes: ByteArray, filename: String?) {
        if (_state.value.isUploadingTrack) return
        viewModelScope.launch {
            _state.update { it.copy(isUploadingTrack = true) }
            try {
                when (val res = api.uploadTrack(spotId, gpxBytes, filename = filename)) {
                    is ApiResult.Failure -> showNotice(res.message)
                    is ApiResult.Success -> {
                        val track = res.data
                        _state.update { current ->
                            if (current.selectedSpotId == spotId) {
                                current.copy(
                                    activeTrackId = track.id,
                                    scrubPoint = null,
                                    flyTo = nextFitBounds(track.bbox),
                                )
                            } else {
                                current
                            }
                        }
                        refreshAll(reloadActiveDetail = false)
                        loadSpotDetail(spotId)
                        showNotice("Attached \"${track.name}\"")
                    }
                }
            } finally {
                _state.update { it.copy(isUploadingTrack = false) }
            }
        }
    }

    suspend fun renameTrack(spotId: String, trackId: String, name: String): Boolean {
        return when (val res = api.renameTrack(trackId, name.trim())) {
            is ApiResult.Failure -> {
                showNotice(res.message)
                false
            }
            is ApiResult.Success -> {
                loadSpotDetail(spotId)
                true
            }
        }
    }

    fun deleteTrack(spotId: String, track: SpotTrack) {
        viewModelScope.launch {
            when (val res = api.deleteTrack(track.id)) {
                is ApiResult.Failure -> showNotice(res.message)
                is ApiResult.Success -> {
                    _state.update {
                        if (it.activeTrackId == track.id) it.copy(activeTrackId = null, scrubPoint = null) else it
                    }
                    refreshAll(reloadActiveDetail = false)
                    loadSpotDetail(spotId)
                    showNotice("Removed \"${track.name}\"")
                }
            }
        }
    }

    fun onMapSearchQueryChanged(query: String) {
        _state.update { it.copy(mapSearchQuery = query) }
        geocodeJob?.cancel()
        val trimmed = query.trim()
        if (trimmed.length < 2) {
            _state.update { it.copy(mapSearchResults = emptyList(), isMapSearching = false) }
            return
        }
        if (ShareIntentParser.isGoogleMapsUrl(trimmed)) {
            _state.update { it.copy(mapSearchResults = emptyList(), isMapSearching = false) }
            return
        }
        geocodeJob = viewModelScope.launch {
            delay(280)
            _state.update { it.copy(isMapSearching = true) }
            val loc = _state.value.userLocation
            when (val res = api.geocode(trimmed, loc?.lat, loc?.lng)) {
                is ApiResult.Success -> {
                    _state.update { it.copy(mapSearchResults = res.data, isMapSearching = false) }
                }
                is ApiResult.Failure -> {
                    _state.update { it.copy(mapSearchResults = emptyList(), isMapSearching = false) }
                }
            }
        }
    }

    fun submitMapSearch() {
        val raw = _state.value.mapSearchQuery.trim()
        if (raw.isEmpty()) return
        if (ShareIntentParser.isGoogleMapsUrl(raw)) {
            val parsed = ShareIntentParser.parseSharedText(raw)
            val url = parsed?.url ?: raw
            resolveGoogleMapsLink(url, parsed?.suggestedTitle)
            _state.update { it.copy(mapSearchQuery = "", mapSearchResults = emptyList()) }
            return
        }
        val first = _state.value.mapSearchResults.firstOrNull()
        if (first != null) {
            pickGeocodeResult(first)
        }
    }

    fun pickGeocodeResult(result: GeocodeResult) {
        if (hasProtectedDraftSave()) return
        val shareSeed = _state.value.awaitingMapPickForShare
        val coords = LatLng(result.lat, result.lng)
        detailJob?.cancel()
        _state.update {
            it.copy(
                mapSearchQuery = "",
                mapSearchResults = emptyList(),
                awaitingMapPickForShare = null,
                flyTo = nextFlyTo(coords, zoom = 14.0),
                sheetState = SheetState.Draft(
                    DraftSpot(
                        coords = coords,
                        title = shareSeed?.suggestedTitle?.takeIf { s -> s.isNotBlank() } ?: result.title,
                        locationLabel = result.subtitle,
                        initialLink = shareSeed?.let { link ->
                            DraftLinkSeed(
                                url = link.url,
                                title = link.suggestedTitle,
                                labels = link.defaultLabels,
                            )
                        },
                    ),
                ),
            )
        }
    }

    fun clearMapSearch() {
        geocodeJob?.cancel()
        _state.update { it.copy(mapSearchQuery = "", mapSearchResults = emptyList(), isMapSearching = false) }
    }

    fun locateUser() {
        viewModelScope.launch {
            val coords = locationTracker.fetchCurrentLocation()
            if (coords == null) {
                showNotice("Could not get GPS fix yet")
                return@launch
            }
            _state.update {
                it.copy(
                    userLocation = coords,
                    flyTo = nextFlyTo(coords, zoom = 14.0),
                )
            }
        }
    }

    fun handleSharedLink(payload: SharedLinkPayload) {
        if (payload.isGoogleMaps) {
            resolveGoogleMapsLink(payload.url, payload.suggestedTitle)
        } else {
            _state.update {
                it.copy(
                    pendingShareLink = PendingShareLink(
                        url = payload.url,
                        suggestedTitle = payload.suggestedTitle,
                        sharedSnippet = payload.sharedSnippet,
                        defaultLabels = LinkHelpers.defaultLabelsForUrl(payload.url),
                    ),
                )
            }
        }
    }

    fun handleSharedGpx(filename: String, bytes: ByteArray) {
        sharedGpxJob?.cancel()
        sharedGpxJob = viewModelScope.launch {
            val server = settingsStore.awaitLoaded().parsedBaseUrl
            if (server == null) {
                showNotice("Server URL is not configured")
                return@launch
            }
            showNotice("Reading GPX route…")
            when (val res = api.previewTrack(bytes, filename = filename, expectedBase = server)) {
                is ApiResult.Failure -> showNotice(res.message)
                is ApiResult.Success -> {
                    if (settingsStore.current.value.parsedBaseUrl != server) return@launch
                    if (hasProtectedDraftSave()) {
                        showNotice("Finish or cancel the active save before importing a GPX route")
                        return@launch
                    }
                    val preview = res.data
                    val startCoords = LatLng(preview.startLat, preview.startLng)
                    val newDraft = DraftSpot(
                        coords = startCoords,
                        title = preview.name,
                        initialGpx = DraftGpxSeed(
                            filename = preview.filename,
                            bytes = bytes,
                            preview = preview,
                        ),
                        isResolvingPlace = true,
                    )
                    detailJob?.cancel()
                    _state.update {
                        it.copy(
                            snackbar = null,
                            pendingShareLink = null,
                            awaitingMapPickForShare = null,
                            flyTo = nextFitBounds(preview.bbox),
                            scrubPoint = null,
                            sheetState = SheetState.Draft(newDraft),
                        )
                    }
                    val rev = (api.reverseGeocode(startCoords.lat, startCoords.lng) as? ApiResult.Success)?.data
                    _state.update { current ->
                        val sheet = current.sheetState as? SheetState.Draft ?: return@update current
                        if (sheet.draft.id != newDraft.id) return@update current
                        current.copy(
                            sheetState = sheet.copy(
                                draft = sheet.draft.copy(
                                    locationLabel = rev?.locationLabel,
                                    isResolvingPlace = false,
                                ),
                            ),
                        )
                    }
                }
            }
        }
    }

    fun handleSharedGeo(payload: SharedGeoPayload) {
        if (hasProtectedDraftSave()) {
            showNotice("Finish or cancel the active save before opening a shared place")
            return
        }
        detailJob?.cancel()
        _state.update {
            it.copy(
                flyTo = nextFlyTo(payload.coords, zoom = 14.0),
                sheetState = SheetState.Draft(
                    DraftSpot(
                        coords = payload.coords,
                        title = payload.suggestedTitle.orEmpty(),
                        isResolvingPlace = true,
                    ),
                ),
            )
        }
        viewModelScope.launch {
            val rev = (api.reverseGeocode(payload.coords.lat, payload.coords.lng) as? ApiResult.Success)?.data
            _state.update { current ->
                val sheet = current.sheetState as? SheetState.Draft ?: return@update current
                val draft = sheet.draft
                if (draft.coords != payload.coords) return@update current
                current.copy(
                    sheetState = sheet.copy(
                        draft = draft.copy(
                            title = draft.title.ifBlank { rev?.title.orEmpty() },
                            locationLabel = rev?.locationLabel,
                            isResolvingPlace = false,
                        ),
                    ),
                )
            }
        }
    }

    fun dismissPendingShare() {
        _state.update { it.copy(pendingShareLink = null) }
    }

    fun attachPendingShareToSpot(spotId: String, title: String?, labels: List<String>) {
        val pending = _state.value.pendingShareLink ?: return
        _state.update { it.copy(pendingShareLink = null) }
        attachSharedLinkToSpot(
            spotId = spotId,
            url = pending.url,
            title = title,
            labels = labels,
            flyToSpot = true,
            onFailureRestore = { _state.update { it.copy(pendingShareLink = pending) } },
        )
    }

    private fun attachAwaitingShareToSpot(spotId: String, awaiting: PendingShareLink) {
        if (attachShareJob?.isActive == true) return
        _state.update { it.copy(awaitingMapPickForShare = null) }
        attachSharedLinkToSpot(
            spotId = spotId,
            url = awaiting.url,
            title = awaiting.suggestedTitle,
            labels = awaiting.defaultLabels,
            flyToSpot = false,
            onFailureRestore = { _state.update { it.copy(awaitingMapPickForShare = awaiting) } },
        )
    }

    private fun attachSharedLinkToSpot(
        spotId: String,
        url: String,
        title: String?,
        labels: List<String>,
        flyToSpot: Boolean,
        onFailureRestore: () -> Unit,
    ) {
        attachShareJob = viewModelScope.launch {
            val server = settingsStore.awaitLoaded().parsedBaseUrl
            if (server == null) {
                onFailureRestore()
                showNotice("Server URL is not configured")
                return@launch
            }
            val res = api.createLink(
                spotId = spotId,
                req = CreateLinkRequest(
                    url = url,
                    title = title?.trim()?.takeIf { it.isNotEmpty() },
                    labels = labels.takeIf { it.isNotEmpty() },
                ),
                expectedBase = server,
            )
            when (res) {
                is ApiResult.Failure -> {
                    onFailureRestore()
                    showNotice(res.message)
                }
                is ApiResult.Success -> {
                    if (settingsStore.current.value.parsedBaseUrl == server) {
                        selectSpot(spotId, flyToSpot = flyToSpot)
                    }
                    showNotice("Link attached")
                }
            }
        }
    }

    fun startNewSpotForPendingShare(title: String?, labels: List<String>) {
        if (hasProtectedDraftSave()) {
            showNotice("Finish or cancel the active save before placing a shared link")
            return
        }
        val pending = _state.value.pendingShareLink ?: return
        val cleanedTitle = title?.trim()?.takeIf { s -> s.isNotEmpty() }
        val prefillQuery = pending.searchQuery?.takeIf { it.isNotBlank() } ?: cleanedTitle
        detailJob?.cancel()
        _state.update {
            it.copy(
                pendingShareLink = null,
                sheetState = SheetState.SpotList,
                focusSearchSeq = it.focusSearchSeq + 1,
                awaitingMapPickForShare = pending.copy(
                    suggestedTitle = cleanedTitle,
                    defaultLabels = labels,
                ),
            )
        }
        if (prefillQuery != null) {
            onMapSearchQueryChanged(prefillQuery)
        }
    }

    fun consumeSearchFocus() {
        if (_state.value.focusSearchSeq != 0) {
            _state.update { it.copy(focusSearchSeq = 0) }
        }
    }

    fun cancelAwaitingMapPickForShare() {
        attachShareJob?.cancel()
        _state.update { it.copy(awaitingMapPickForShare = null) }
    }

    private fun resolveGoogleMapsLink(url: String, fallbackTitle: String?) {
        if (hasProtectedDraftSave()) {
            showNotice("Finish or cancel the active save before opening a shared place")
            return
        }
        val normalizedUrl = ShareIntentParser.normalizeGoogleMapsUrl(url)
        resolveMapsJob?.cancel()
        resolveMapsJob = viewModelScope.launch {
            showNotice("Resolving Google Maps link…")
            when (val res = api.resolveUrl(normalizedUrl)) {
                is ApiResult.Failure -> {
                    showNotice(res.message)
                    _state.update {
                        it.copy(
                            pendingShareLink = PendingShareLink(
                                url = normalizedUrl,
                                suggestedTitle = fallbackTitle,
                                searchQuery = null,
                                defaultLabels = emptyList(),
                            ),
                        )
                    }
                }
                is ApiResult.Success -> {
                    if (hasProtectedDraftSave()) {
                        showNotice("Finish or cancel the active save before opening a shared place")
                        return@launch
                    }
                    when (val data = res.data) {
                        is ResolveUrlResult.Resolved -> {
                            val coords = LatLng(data.lat, data.lng)
                            detailJob?.cancel()
                            _state.update {
                                it.copy(
                                    snackbar = null,
                                    flyTo = nextFlyTo(coords, zoom = 14.5),
                                    sheetState = SheetState.Draft(
                                        DraftSpot(
                                            coords = coords,
                                            title = data.suggestedTitle?.takeIf { s -> s.isNotBlank() }
                                                ?: fallbackTitle.orEmpty(),
                                            locationLabel = data.locationLabel,
                                            initialLink = DraftLinkSeed(
                                                url = data.resolvedUrl.ifBlank { normalizedUrl },
                                                title = data.suggestedTitle,
                                            ),
                                        ),
                                    ),
                                )
                            }
                        }
                        is ResolveUrlResult.NeedsLocation -> {
                            val resolvedTitle = data.suggestedTitle?.takeIf { s -> s.isNotBlank() }
                                ?: fallbackTitle
                            val query = data.searchQuery?.takeIf { s -> s.isNotBlank() }
                            _state.update {
                                it.copy(
                                    snackbar = null,
                                    pendingShareLink = PendingShareLink(
                                        url = data.resolvedUrl.ifBlank { normalizedUrl },
                                        suggestedTitle = resolvedTitle,
                                        searchQuery = query,
                                        defaultLabels = emptyList(),
                                    ),
                                )
                            }
                        }
                    }
                }
            }
        }
    }

    private fun nextFlyTo(coords: LatLng, zoom: Double): FlyToRequest =
        FlyToRequest(target = CameraTarget.Point(coords = coords, zoom = zoom), seq = ++flySeq)

    private fun nextFitBounds(bbox: TrackBBox): FlyToRequest =
        FlyToRequest(target = CameraTarget.Bounds(bbox = bbox), seq = ++flySeq)

    private fun showNotice(
        message: String,
        actionLabel: String? = null,
        onAction: (() -> Unit)? = null,
    ) {
        _state.update {
            it.copy(
                snackbar = SnackbarNotice(
                    id = ++noticeSeq,
                    message = message,
                    actionLabel = actionLabel,
                    onAction = onAction,
                ),
            )
        }
    }

    class Factory(
        private val api: TrailmarkApi,
        private val settingsStore: SettingsRepository,
        private val locationTracker: LocationProvider,
    ) : ViewModelProvider.Factory {
        @Suppress("UNCHECKED_CAST")
        override fun <T : ViewModel> create(modelClass: Class<T>): T {
            return TrailmarkViewModel(api, settingsStore, locationTracker) as T
        }
    }
}
