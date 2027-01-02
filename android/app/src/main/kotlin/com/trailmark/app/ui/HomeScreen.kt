package com.trailmark.app.ui

import android.Manifest
import android.content.pm.PackageManager
import androidx.activity.compose.BackHandler
import androidx.activity.compose.rememberLauncherForActivityResult
import androidx.activity.result.contract.ActivityResultContracts
import androidx.compose.foundation.clickable
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.BoxWithConstraints
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.Spacer
import androidx.compose.foundation.layout.WindowInsets
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.height
import androidx.compose.foundation.layout.navigationBars
import androidx.compose.foundation.layout.navigationBarsPadding
import androidx.compose.foundation.layout.offset
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.size
import androidx.compose.foundation.layout.statusBars
import androidx.compose.foundation.layout.statusBarsPadding
import androidx.compose.foundation.layout.width
import androidx.compose.foundation.shape.CircleShape
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.foundation.text.BasicTextField
import androidx.compose.foundation.text.KeyboardActions
import androidx.compose.foundation.text.KeyboardOptions
import androidx.compose.material.icons.Icons
import androidx.compose.material.icons.outlined.CenterFocusWeak
import androidx.compose.material.icons.outlined.Close
import androidx.compose.material.icons.outlined.GpsFixed
import androidx.compose.material.icons.outlined.Layers
import androidx.compose.material.icons.outlined.Place
import androidx.compose.material.icons.outlined.Route
import androidx.compose.material.icons.outlined.Search
import androidx.compose.material.icons.outlined.WarningAmber
import androidx.compose.material3.Button
import androidx.compose.material3.CircularProgressIndicator
import androidx.compose.material3.DropdownMenu
import androidx.compose.material3.FilterChip
import androidx.compose.material3.FilterChipDefaults
import androidx.compose.material3.HorizontalDivider
import androidx.compose.material3.Icon
import androidx.compose.material3.IconButton
import androidx.compose.material3.MaterialTheme
import androidx.compose.material3.OutlinedButton
import androidx.compose.material3.SnackbarDuration
import androidx.compose.material3.SnackbarHost
import androidx.compose.material3.SnackbarHostState
import androidx.compose.material3.SnackbarResult
import androidx.compose.material3.Surface
import androidx.compose.material3.Switch
import androidx.compose.material3.SwitchDefaults
import androidx.compose.material3.Text
import androidx.compose.material3.TextButton
import androidx.compose.runtime.Composable
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.runtime.collectAsState
import androidx.compose.runtime.derivedStateOf
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableIntStateOf
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.rememberCoroutineScope
import androidx.compose.runtime.setValue
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.focus.FocusRequester
import androidx.compose.ui.focus.focusRequester
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.graphics.vector.ImageVector
import androidx.compose.ui.layout.onSizeChanged
import androidx.compose.ui.platform.LocalContext
import androidx.compose.ui.platform.LocalDensity
import androidx.compose.ui.platform.LocalFocusManager
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.text.input.ImeAction
import androidx.compose.ui.text.style.TextOverflow
import androidx.compose.ui.unit.IntOffset
import androidx.compose.ui.unit.dp
import androidx.core.content.ContextCompat
import com.trailmark.app.data.GeocodeResult
import com.trailmark.app.domain.GpxReadResult
import com.trailmark.app.domain.ShareIntentParser
import com.trailmark.app.domain.readBoundedGpx
import com.trailmark.app.map.MapViewMode
import com.trailmark.app.map.TrailmarkMap
import com.trailmark.app.ui.theme.BorderLight
import com.trailmark.app.ui.theme.DangerRed
import com.trailmark.app.ui.theme.DangerRedSoft
import com.trailmark.app.ui.theme.ForestGreen
import com.trailmark.app.ui.theme.ForestGreenSoft
import com.trailmark.app.ui.theme.SlateInk
import com.trailmark.app.ui.theme.SlateMuted
import com.trailmark.app.ui.theme.SlateSubtle
import com.trailmark.app.ui.theme.SurfaceCanvas
import com.trailmark.app.ui.theme.SurfaceMuted
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.launch
import kotlinx.coroutines.withContext
import org.maplibre.compose.map.MapRuntime
import org.maplibre.compose.util.DpPadding
import kotlin.math.max
import kotlin.math.roundToInt

@Composable
fun HomeScreen(
    viewModel: TrailmarkViewModel,
    mapRuntime: MapRuntime,
) {
    val state by viewModel.state.collectAsState()
    val context = LocalContext.current
    val focusManager = LocalFocusManager.current
    val density = LocalDensity.current
    val scope = rememberCoroutineScope()

    val snackbarHostState = remember { SnackbarHostState() }
    val sheetState = rememberTrailmarkSheetState(initialDetent = SheetDetent.PEEK)
    var topChromeHeightPx by remember { mutableIntStateOf(0) }
    var fabColumnHeightPx by remember { mutableIntStateOf(0) }

    val locationPermissionLauncher = rememberLauncherForActivityResult(
        contract = ActivityResultContracts.RequestMultiplePermissions(),
    ) { grants ->
        val granted = grants[Manifest.permission.ACCESS_FINE_LOCATION] == true ||
            grants[Manifest.permission.ACCESS_COARSE_LOCATION] == true
        if (granted) {
            viewModel.locateUser()
        }
    }

    val gpxFileLauncher = rememberLauncherForActivityResult(
        contract = ActivityResultContracts.OpenDocument(),
    ) { uri ->
        val spotId = state.selectedSpotId ?: return@rememberLauncherForActivityResult
        if (uri == null) return@rememberLauncherForActivityResult
        val resolver = context.contentResolver
        scope.launch {
            val loaded = withContext(Dispatchers.IO) {
                readBoundedGpx(resolver, uri)
            }
            when (loaded) {
                is GpxReadResult.Ok -> viewModel.uploadTrack(spotId, loaded.bytes, loaded.displayName)
                GpxReadResult.TooLarge -> viewModel.notify("GPX file exceeds the 10 MB limit")
                GpxReadResult.Failed -> viewModel.notify("Could not read GPX file")
            }
        }
    }

    val sheetTransitionKey = when (val s = state.sheetState) {
        is SheetState.Detail -> "detail:${s.spotId}"
        is SheetState.Draft -> "draft:${s.draft.id}"
        is SheetState.MovePin -> "move:${s.detail.id}"
        SheetState.SpotList -> "list"
    }
    LaunchedEffect(sheetTransitionKey) {
        when (state.sheetState) {
            is SheetState.Detail, is SheetState.Draft -> sheetState.animateTo(SheetDetent.HALF)
            is SheetState.MovePin, SheetState.SpotList -> sheetState.animateTo(SheetDetent.PEEK)
        }
    }

    LaunchedEffect(state.snackbar?.id) {
        val notice = state.snackbar ?: return@LaunchedEffect
        val res = snackbarHostState.showSnackbar(
            message = notice.message,
            actionLabel = notice.actionLabel,
            duration = if (notice.actionLabel != null) SnackbarDuration.Long else SnackbarDuration.Short,
        )
        if (res == SnackbarResult.ActionPerformed) {
            notice.onAction?.invoke()
        }
        viewModel.dismissSnackbar(notice.id)
    }

    val isMovingPin = state.sheetState is SheetState.MovePin
    val hideSearchBar = state.sheetState is SheetState.Detail ||
        state.sheetState is SheetState.Draft ||
        isMovingPin

    val canHandleBack = isMovingPin ||
        state.sheetState !is SheetState.SpotList ||
        sheetState.targetDetent != SheetDetent.PEEK
    BackHandler(enabled = canHandleBack) {
        when (val sheet = state.sheetState) {
            is SheetState.MovePin -> viewModel.cancelMovePin()
            is SheetState.Detail -> {
                if (sheetState.targetDetent == SheetDetent.FULL) {
                    scope.launch { sheetState.animateTo(SheetDetent.HALF) }
                } else {
                    viewModel.clearSelection()
                }
            }
            is SheetState.Draft -> {
                if (sheetState.targetDetent == SheetDetent.FULL) {
                    scope.launch { sheetState.animateTo(SheetDetent.HALF) }
                } else if (!sheet.isSaving && sheet.pendingSave == null) {
                    viewModel.dismissDraft()
                }
            }
            SheetState.SpotList -> {
                val target = if (sheetState.targetDetent == SheetDetent.FULL) {
                    SheetDetent.HALF
                } else {
                    SheetDetent.PEEK
                }
                scope.launch { sheetState.animateTo(target) }
            }
        }
    }

    val statusBarTopPx = WindowInsets.statusBars.getTop(density).toFloat()
    val navBarBottomPx = WindowInsets.navigationBars.getBottom(density).toFloat()

    BoxWithConstraints(modifier = Modifier.fillMaxSize()) {
        val containerHeightPx = constraints.maxHeight.toFloat().coerceAtLeast(1f)
        val containerHeightDp = maxHeight.value
        val statusBarTopDp = with(density) { statusBarTopPx.toDp().value }
        val navBarBottomDp = with(density) { navBarBottomPx.toDp().value }
        val fullTopInsetPx = statusBarTopPx + with(density) { 12.dp.toPx() }
        val peekHeightPx = with(density) { 176.dp.toPx() } + navBarBottomPx

        val anchors = remember(containerHeightPx, peekHeightPx, fullTopInsetPx) {
            computeSheetAnchors(
                containerHeightPx = containerHeightPx,
                peekHeightPx = peekHeightPx,
                fullTopInsetPx = fullTopInsetPx,
                halfHeightFraction = 0.46f,
            )
        }

        val hasBanner = state.connectionBanner != ConnectionBanner.Hidden ||
            state.awaitingMapPickForShare != null
        val measuredTopDp = with(density) { topChromeHeightPx.toDp().value }
        val cameraTopDp = if (hideSearchBar && !hasBanner) {
            statusBarTopDp + 20f
        } else {
            max(measuredTopDp, statusBarTopDp + 64f)
        }

        val desiredBottomDetent = when (state.sheetState) {
            is SheetState.Detail, is SheetState.Draft -> {
                if (sheetState.settledDetent == SheetDetent.PEEK && sheetState.targetDetent == SheetDetent.PEEK) {
                    SheetDetent.PEEK
                } else {
                    SheetDetent.HALF
                }
            }
            else -> SheetDetent.PEEK
        }
        val rawBottomDp = if (isMovingPin) {
            148f + navBarBottomDp
        } else {
            with(density) {
                anchors.visibleHeightFor(desiredBottomDetent, containerHeightPx).toDp().value
            }
        }
        val safeBottomDp = computeSafeBottomMapPaddingDp(
            containerHeightDp = containerHeightDp,
            topChromeDp = cameraTopDp,
            sheetVisibleHeightDp = rawBottomDp,
        )
        val cameraPadding = DpPadding(
            left = 16.dp,
            top = cameraTopDp.dp,
            right = 16.dp,
            bottom = safeBottomDp.dp,
        )

        TrailmarkMap(
            mapRuntime = mapRuntime,
            serverBaseUrl = state.serverConfig.normalizedBaseUrl,
            tileReloadKey = state.tileReloadKey,
            mapView = state.mapView,
            showAllTracks = state.showAllTracks,
            spots = state.visibleSpots,
            selectedSpotId = state.selectedSpotId,
            selectedSpotTracks = state.selectedSpotTracks,
            activeTrackId = state.resolvedActiveTrackId,
            draftCoords = state.draftCoords,
            draftTrackCoords = state.draftTrackCoords,
            scrubPoint = state.scrubPoint,
            movingCoords = state.movingPinCoords,
            userLocation = state.userLocation,
            flyTo = state.flyTo,
            cameraPadding = cameraPadding,
            onSelectSpot = { id -> viewModel.selectSpot(id, flyToSpot = false) },
            onSelectTrack = viewModel::selectTrack,
            onTapTrackMarker = { label -> viewModel.notify(label) },
            onPickMap = viewModel::onMapPick,
            onMovePinCoords = viewModel::onMovePinCoords,
        )

        Column(
            modifier = Modifier
                .align(Alignment.TopCenter)
                .fillMaxWidth()
                .statusBarsPadding()
                .padding(horizontal = 14.dp, vertical = 10.dp),
            verticalArrangement = Arrangement.spacedBy(8.dp),
        ) {
            Column(
                modifier = Modifier
                    .fillMaxWidth()
                    .onSizeChanged { topChromeHeightPx = it.height + statusBarTopPx.roundToInt() + with(density) { 20.dp.roundToPx() } },
                verticalArrangement = Arrangement.spacedBy(8.dp),
            ) {
                if (!hideSearchBar) {
                    Row(
                        modifier = Modifier.fillMaxWidth(),
                        horizontalArrangement = Arrangement.spacedBy(8.dp),
                        verticalAlignment = Alignment.Top,
                    ) {
                        MapSearchInput(
                            query = state.mapSearchQuery,
                            isSearching = state.isMapSearching,
                            focusTrigger = state.focusSearchSeq,
                            onFocusConsumed = viewModel::consumeSearchFocus,
                            onQueryChange = viewModel::onMapSearchQueryChanged,
                            onSubmit = {
                                focusManager.clearFocus()
                                viewModel.submitMapSearch()
                            },
                            onClear = {
                                focusManager.clearFocus()
                                viewModel.clearMapSearch()
                            },
                            modifier = Modifier.weight(1f),
                        )
                        MapLayersButton(
                            mapView = state.mapView,
                            showAllTracks = state.showAllTracks,
                            onSelectMapView = viewModel::setMapView,
                            onToggleAllTracks = viewModel::toggleShowAllTracks,
                        )
                    }
                } else {
                    Box(modifier = Modifier.fillMaxWidth()) {
                        MapLayersButton(
                            mapView = state.mapView,
                            showAllTracks = state.showAllTracks,
                            onSelectMapView = viewModel::setMapView,
                            onToggleAllTracks = viewModel::toggleShowAllTracks,
                            modifier = Modifier.align(Alignment.TopEnd),
                        )
                    }
                }

                when (val banner = state.connectionBanner) {
                    ConnectionBanner.Hidden -> Unit
                    ConnectionBanner.Unauthorized -> {
                        ConnectionAlertBanner(
                            message = "API token required to connect to server",
                            actionLabel = "Settings",
                            onAction = viewModel::openSettings,
                        )
                    }
                    is ConnectionBanner.Offline -> {
                        ConnectionAlertBanner(
                            message = "Server unreachable: ${banner.message}",
                            actionLabel = "Settings",
                            onAction = viewModel::openSettings,
                        )
                    }
                }

                state.awaitingMapPickForShare?.let {
                    Surface(
                        shape = RoundedCornerShape(14.dp),
                        color = ForestGreenSoft,
                        shadowElevation = 4.dp,
                        modifier = Modifier.fillMaxWidth(),
                    ) {
                        Row(
                            modifier = Modifier.padding(horizontal = 14.dp, vertical = 10.dp),
                            horizontalArrangement = Arrangement.SpaceBetween,
                            verticalAlignment = Alignment.CenterVertically,
                        ) {
                            Text(
                                text = "Search above, tap the map, or tap a spot pin to attach",
                                style = MaterialTheme.typography.bodySmall,
                                color = ForestGreen,
                                fontWeight = FontWeight.Medium,
                                modifier = Modifier.weight(1f),
                            )
                            TextButton(onClick = viewModel::cancelAwaitingMapPickForShare) {
                                Text("Cancel", color = ForestGreen)
                            }
                        }
                    }
                }
            }

            if (!hideSearchBar && state.mapSearchResults.isNotEmpty()) {
                MapSearchResultsCard(
                    results = state.mapSearchResults,
                    onPickResult = { result ->
                        focusManager.clearFocus()
                        viewModel.pickGeocodeResult(result)
                    },
                )
            }
        }

        val fabHideThresholdPx = with(density) { 120.dp.toPx() }
        val showFloatingControls by remember(anchors, isMovingPin, fabHideThresholdPx) {
            derivedStateOf {
                !isMovingPin && sheetState.currentTopPx(anchors) > anchors.fullTopPx + fabHideThresholdPx
            }
        }
        val showFitButton = state.activeTrackBBox != null ||
            state.sheetState is SheetState.Detail ||
            state.sheetState is SheetState.Draft

        if (showFloatingControls) {
            val endMarginPx = with(density) { 14.dp.roundToPx() }
            val gapAboveSheetPx = with(density) { 12.dp.roundToPx() }
            val minFabTopPx = (topChromeHeightPx + with(density) { 8.dp.roundToPx() }).coerceAtLeast(0)
            Column(
                modifier = Modifier
                    .align(Alignment.TopEnd)
                    .onSizeChanged { fabColumnHeightPx = it.height }
                    .offset {
                        val desiredY = (sheetState.currentTopPx(anchors) - fabColumnHeightPx - gapAboveSheetPx).roundToInt()
                        IntOffset(-endMarginPx, max(minFabTopPx, desiredY))
                    },
                verticalArrangement = Arrangement.spacedBy(10.dp),
                horizontalAlignment = Alignment.CenterHorizontally,
            ) {
                if (showFitButton) {
                    FloatingMapIconButton(
                        icon = Icons.Outlined.CenterFocusWeak,
                        contentDescription = if (state.activeTrackBBox != null) "Fit route" else "Center on spot",
                        onClick = viewModel::refitActiveRoute,
                    )
                }
                FloatingMapIconButton(
                    icon = Icons.Outlined.GpsFixed,
                    contentDescription = "Locate me",
                    onClick = {
                        val hasFine = ContextCompat.checkSelfPermission(
                            context,
                            Manifest.permission.ACCESS_FINE_LOCATION,
                        ) == PackageManager.PERMISSION_GRANTED
                        val hasCoarse = ContextCompat.checkSelfPermission(
                            context,
                            Manifest.permission.ACCESS_COARSE_LOCATION,
                        ) == PackageManager.PERMISSION_GRANTED
                        if (hasFine || hasCoarse) {
                            viewModel.locateUser()
                        } else {
                            locationPermissionLauncher.launch(
                                arrayOf(
                                    Manifest.permission.ACCESS_FINE_LOCATION,
                                    Manifest.permission.ACCESS_COARSE_LOCATION,
                                ),
                            )
                        }
                    },
                )
            }
        }

        if (!isMovingPin) {
            TrailmarkBottomSheet(
                sheetState = sheetState,
                anchors = anchors,
                containerHeightPx = containerHeightPx,
            ) {
                when (val sheet = state.sheetState) {
                    is SheetState.Draft -> {
                        DraftSpotSheetContent(
                            draft = sheet.draft,
                            lists = state.lists,
                            spots = state.spots,
                            pendingSave = sheet.pendingSave,
                            saving = sheet.isSaving,
                            onSave = { title, loc, summary, listIds, link ->
                                viewModel.createSpotFromDraft(title, loc, summary, listIds, link)
                            },
                            onAttachToSpot = { spotId, trackName ->
                                viewModel.attachDraftToExistingSpot(spotId, trackName)
                            },
                            onCancel = { viewModel.dismissDraft() },
                        )
                    }
                    is SheetState.Detail -> {
                        when (val load = sheet.loadState) {
                            is DetailLoadState.Loaded -> {
                                SpotDetailSheetContent(
                                    detail = load.detail,
                                    lists = state.lists,
                                    activeTrackId = state.resolvedActiveTrackId,
                                    uploadingTrack = state.isUploadingTrack,
                                    onClose = { viewModel.clearSelection() },
                                    onUpdateMeta = { title, loc, summary ->
                                        viewModel.updateSpotMeta(load.detail.id, title, loc, summary)
                                    },
                                    onStartMovePin = { viewModel.startMovePin(load.detail) },
                                    onDeleteSpot = { viewModel.deleteSpot(load.detail) },
                                    onSetListMembership = { listId, included ->
                                        viewModel.setListMembership(load.detail.id, listId, included)
                                    },
                                    onSelectTrack = viewModel::selectTrack,
                                    onScrubPoint = viewModel::setScrubPoint,
                                    onPickGpxFile = { gpxFileLauncher.launch(arrayOf("*/*")) },
                                    onRenameTrack = { trackId, name ->
                                        viewModel.renameTrack(load.detail.id, trackId, name)
                                    },
                                    onDeleteTrack = { track -> viewModel.deleteTrack(load.detail.id, track) },
                                    onAddLink = { url, title, labels ->
                                        viewModel.addLink(load.detail.id, url, title, labels)
                                    },
                                    onUpdateLink = { linkId, url, title, labels ->
                                        viewModel.updateLink(load.detail.id, linkId, url, title, labels)
                                    },
                                    onDeleteLink = { link -> viewModel.deleteLinkWithUndo(load.detail.id, link) },
                                    onMarkBeenHere = { viewModel.markBeenHere(load.detail.id, load.detail.title) },
                                    onAddVisit = { date, trackId, rating, notes ->
                                        viewModel.addVisit(load.detail.id, date, trackId, rating, notes)
                                    },
                                    onUpdateVisit = { visitId, date, trackId, rating, notes ->
                                        viewModel.updateVisit(load.detail.id, visitId, date, trackId, rating, notes)
                                    },
                                    onDeleteVisit = { visit -> viewModel.deleteVisitWithUndo(load.detail.id, visit) },
                                    onCopiedCoords = { viewModel.notify("Coordinates copied") },
                                )
                            }
                            DetailLoadState.Loading -> {
                                Box(
                                    modifier = Modifier
                                        .fillMaxWidth()
                                        .height(220.dp),
                                    contentAlignment = Alignment.Center,
                                ) {
                                    CircularProgressIndicator(color = ForestGreen)
                                }
                            }
                            is DetailLoadState.Error -> {
                                Column(
                                    modifier = Modifier
                                        .fillMaxWidth()
                                        .padding(24.dp),
                                    verticalArrangement = Arrangement.spacedBy(12.dp),
                                    horizontalAlignment = Alignment.CenterHorizontally,
                                ) {
                                    Text(
                                        text = "Could not load spot",
                                        style = MaterialTheme.typography.titleMedium,
                                        fontWeight = FontWeight.SemiBold,
                                        color = SlateInk,
                                    )
                                    Text(
                                        text = load.message,
                                        style = MaterialTheme.typography.bodySmall,
                                        color = SlateMuted,
                                    )
                                    Row(horizontalArrangement = Arrangement.spacedBy(10.dp)) {
                                        OutlinedButton(onClick = { viewModel.clearSelection() }) {
                                            Text("Close")
                                        }
                                        Button(onClick = viewModel::retryActiveDetail) {
                                            Text("Retry")
                                        }
                                    }
                                }
                            }
                        }
                    }
                    SheetState.SpotList, is SheetState.MovePin -> {
                        SpotListSheetContent(
                            spots = state.visibleSpots,
                            totalCount = state.spots.size,
                            lists = state.lists,
                            visitFilter = state.visitFilter,
                            listFilterId = state.listFilterId,
                            filterQuery = state.spotFilterQuery,
                            isLoading = state.isLoading,
                            onVisitFilterChange = viewModel::setVisitFilter,
                            onListFilterChange = viewModel::setListFilter,
                            onFilterQueryChange = viewModel::setSpotFilterQuery,
                            onSelectSpot = { id -> viewModel.selectSpot(id, flyToSpot = true) },
                            onOpenListManager = viewModel::openListManager,
                            onOpenSettings = viewModel::openSettings,
                        )
                    }
                }
            }
        }

        if (isMovingPin) {
            Surface(
                shape = RoundedCornerShape(18.dp),
                color = SurfaceCanvas,
                shadowElevation = 8.dp,
                modifier = Modifier
                    .align(Alignment.BottomCenter)
                    .fillMaxWidth()
                    .navigationBarsPadding()
                    .padding(horizontal = 16.dp, vertical = 16.dp),
            ) {
                Column(
                    modifier = Modifier.padding(16.dp),
                    verticalArrangement = Arrangement.spacedBy(10.dp),
                ) {
                    Text(
                        text = "Tap anywhere on the map to move the pin",
                        style = MaterialTheme.typography.bodyMedium,
                        fontWeight = FontWeight.Medium,
                        color = SlateInk,
                    )
                    Row(horizontalArrangement = Arrangement.spacedBy(8.dp)) {
                        OutlinedButton(
                            onClick = viewModel::cancelMovePin,
                            modifier = Modifier.weight(1f),
                        ) {
                            Text("Cancel")
                        }
                        Button(
                            onClick = viewModel::confirmMovePin,
                            modifier = Modifier.weight(1f),
                        ) {
                            Text("Save pin")
                        }
                    }
                }
            }
        }

        val snackbarTopDp = with(density) {
            max(topChromeHeightPx.toFloat(), statusBarTopPx + 66.dp.toPx()).toDp()
        }
        SnackbarHost(
            hostState = snackbarHostState,
            modifier = Modifier
                .align(Alignment.TopCenter)
                .padding(top = snackbarTopDp, start = 12.dp, end = 12.dp),
        )
    }

    if (state.showSettings) {
        SettingsSheet(
            currentConfig = state.serverConfig,
            onTestConnection = viewModel::testConnection,
            onDismiss = viewModel::closeSettings,
            onSave = { url, token, cfId, cfSecret ->
                viewModel.saveServerSettings(url, token, cfId, cfSecret)
            },
        )
    }

    if (state.showListManager) {
        ListManagerDialog(
            lists = state.lists,
            onCreateList = viewModel::createList,
            onRenameList = viewModel::renameList,
            onDeleteList = viewModel::deleteList,
            onDismiss = viewModel::closeListManager,
        )
    }

    state.pendingShareLink?.let { pending ->
        ShareIntakeSheet(
            pending = pending,
            spots = state.spots,
            onAttachToSpot = viewModel::attachPendingShareToSpot,
            onCreateNewSpot = viewModel::startNewSpotForPendingShare,
            onDismiss = viewModel::dismissPendingShare,
        )
    }
}

@Composable
private fun FloatingMapIconButton(
    icon: ImageVector,
    contentDescription: String,
    onClick: () -> Unit,
    modifier: Modifier = Modifier,
) {
    Surface(
        onClick = onClick,
        shape = CircleShape,
        color = SurfaceCanvas.copy(alpha = 0.96f),
        shadowElevation = 5.dp,
        modifier = modifier.size(46.dp),
    ) {
        Box(contentAlignment = Alignment.Center) {
            Icon(
                imageVector = icon,
                contentDescription = contentDescription,
                tint = SlateInk,
                modifier = Modifier.size(21.dp),
            )
        }
    }
}

@Composable
private fun MapLayersButton(
    mapView: MapViewMode,
    showAllTracks: Boolean,
    onSelectMapView: (MapViewMode) -> Unit,
    onToggleAllTracks: () -> Unit,
    modifier: Modifier = Modifier,
) {
    var expanded by remember { mutableStateOf(false) }

    Box(modifier = modifier) {
        Surface(
            onClick = { expanded = true },
            shape = RoundedCornerShape(14.dp),
            color = SurfaceCanvas.copy(alpha = 0.96f),
            shadowElevation = 5.dp,
            modifier = Modifier.size(46.dp),
        ) {
            Box(contentAlignment = Alignment.Center) {
                Icon(
                    imageVector = Icons.Outlined.Layers,
                    contentDescription = "Map layers",
                    tint = if (mapView != MapViewMode.MAP || showAllTracks) ForestGreen else SlateInk,
                    modifier = Modifier.size(21.dp),
                )
            }
        }

        DropdownMenu(
            expanded = expanded,
            onDismissRequest = { expanded = false },
            containerColor = SurfaceCanvas,
        ) {
            Column(
                modifier = Modifier
                    .width(248.dp)
                    .padding(horizontal = 12.dp, vertical = 8.dp),
                verticalArrangement = Arrangement.spacedBy(10.dp),
            ) {
                Text(
                    text = "Map view",
                    style = MaterialTheme.typography.labelSmall,
                    color = SlateSubtle,
                )
                Row(
                    modifier = Modifier.fillMaxWidth(),
                    horizontalArrangement = Arrangement.spacedBy(6.dp),
                ) {
                    MapViewMode.entries.forEach { mode ->
                        FilterChip(
                            selected = mapView == mode,
                            onClick = { onSelectMapView(mode) },
                            label = {
                                Text(
                                    text = mode.label,
                                    style = MaterialTheme.typography.labelMedium,
                                    maxLines = 1,
                                )
                            },
                            colors = FilterChipDefaults.filterChipColors(
                                selectedContainerColor = ForestGreen,
                                selectedLabelColor = Color.White,
                                containerColor = SurfaceMuted,
                                labelColor = SlateInk,
                            ),
                            border = null,
                            modifier = Modifier.weight(1f),
                        )
                    }
                }
                HorizontalDivider(color = BorderLight)
                Row(
                    modifier = Modifier
                        .fillMaxWidth()
                        .clickable { onToggleAllTracks() }
                        .padding(vertical = 2.dp),
                    horizontalArrangement = Arrangement.SpaceBetween,
                    verticalAlignment = Alignment.CenterVertically,
                ) {
                    Row(
                        verticalAlignment = Alignment.CenterVertically,
                        horizontalArrangement = Arrangement.spacedBy(8.dp),
                    ) {
                        Icon(
                            imageVector = Icons.Outlined.Route,
                            contentDescription = null,
                            tint = if (showAllTracks) ForestGreen else SlateMuted,
                            modifier = Modifier.size(18.dp),
                        )
                        Text(
                            text = "All tracks",
                            style = MaterialTheme.typography.bodyMedium,
                            color = SlateInk,
                        )
                    }
                    Switch(
                        checked = showAllTracks,
                        onCheckedChange = { onToggleAllTracks() },
                        colors = SwitchDefaults.colors(
                            checkedThumbColor = Color.White,
                            checkedTrackColor = ForestGreen,
                        ),
                    )
                }
            }
        }
    }
}

@Composable
private fun MapSearchInput(
    query: String,
    isSearching: Boolean,
    focusTrigger: Int,
    onFocusConsumed: () -> Unit,
    onQueryChange: (String) -> Unit,
    onSubmit: () -> Unit,
    onClear: () -> Unit,
    modifier: Modifier = Modifier,
) {
    val isMapsLink = remember(query) { ShareIntentParser.isGoogleMapsUrl(query) }
    val focusRequester = remember { FocusRequester() }
    LaunchedEffect(focusTrigger) {
        if (focusTrigger > 0) {
            focusRequester.requestFocus()
            onFocusConsumed()
        }
    }

    Surface(
        shape = RoundedCornerShape(14.dp),
        color = SurfaceCanvas.copy(alpha = 0.96f),
        shadowElevation = 5.dp,
        modifier = modifier.fillMaxWidth(),
    ) {
        Row(
            modifier = Modifier
                .fillMaxWidth()
                .height(46.dp)
                .padding(horizontal = 12.dp),
            verticalAlignment = Alignment.CenterVertically,
        ) {
            Icon(
                imageVector = Icons.Outlined.Search,
                contentDescription = null,
                tint = SlateSubtle,
                modifier = Modifier.size(20.dp),
            )
            Spacer(modifier = Modifier.width(8.dp))
            Box(modifier = Modifier.weight(1f)) {
                if (query.isEmpty()) {
                    Text(
                        text = "Search place or paste link…",
                        style = MaterialTheme.typography.bodyMedium,
                        color = SlateSubtle,
                        maxLines = 1,
                        overflow = TextOverflow.Ellipsis,
                    )
                }
                BasicTextField(
                    value = query,
                    onValueChange = onQueryChange,
                    singleLine = true,
                    textStyle = MaterialTheme.typography.bodyMedium.copy(color = SlateInk),
                    keyboardOptions = KeyboardOptions(imeAction = ImeAction.Search),
                    keyboardActions = KeyboardActions(onSearch = { onSubmit() }),
                    modifier = Modifier
                        .fillMaxWidth()
                        .focusRequester(focusRequester),
                )
            }
            if (isSearching) {
                CircularProgressIndicator(
                    modifier = Modifier.size(18.dp),
                    strokeWidth = 2.dp,
                    color = ForestGreen,
                )
            } else if (isMapsLink) {
                TextButton(onClick = onSubmit) {
                    Text("Import", color = ForestGreen, fontWeight = FontWeight.SemiBold)
                }
            } else if (query.isNotEmpty()) {
                IconButton(onClick = onClear, modifier = Modifier.size(32.dp)) {
                    Icon(
                        imageVector = Icons.Outlined.Close,
                        contentDescription = "Clear search",
                        tint = SlateMuted,
                        modifier = Modifier.size(18.dp),
                    )
                }
            }
        }
    }
}

@Composable
private fun MapSearchResultsCard(
    results: List<GeocodeResult>,
    onPickResult: (GeocodeResult) -> Unit,
) {
    Surface(
        shape = RoundedCornerShape(16.dp),
        color = SurfaceCanvas,
        shadowElevation = 6.dp,
        modifier = Modifier.fillMaxWidth(),
    ) {
        Column {
            results.take(5).forEachIndexed { index, item ->
                Row(
                    modifier = Modifier
                        .fillMaxWidth()
                        .clickable { onPickResult(item) }
                        .padding(horizontal = 14.dp, vertical = 11.dp),
                    horizontalArrangement = Arrangement.spacedBy(10.dp),
                    verticalAlignment = Alignment.CenterVertically,
                ) {
                    Icon(
                        imageVector = Icons.Outlined.Place,
                        contentDescription = null,
                        tint = ForestGreen,
                        modifier = Modifier.size(18.dp),
                    )
                    Column(modifier = Modifier.weight(1f)) {
                        Text(
                            text = item.title,
                            style = MaterialTheme.typography.bodyMedium,
                            fontWeight = FontWeight.Medium,
                            color = SlateInk,
                            maxLines = 1,
                            overflow = TextOverflow.Ellipsis,
                        )
                        item.subtitle?.takeIf { it.isNotBlank() }?.let { sub ->
                            Text(
                                text = sub,
                                style = MaterialTheme.typography.bodySmall,
                                color = SlateSubtle,
                                maxLines = 1,
                                overflow = TextOverflow.Ellipsis,
                            )
                        }
                    }
                }
                if (index < results.take(5).lastIndex) {
                    HorizontalDivider(color = BorderLight)
                }
            }
        }
    }
}

@Composable
private fun ConnectionAlertBanner(
    message: String,
    actionLabel: String,
    onAction: () -> Unit,
) {
    Surface(
        shape = RoundedCornerShape(14.dp),
        color = DangerRedSoft,
        shadowElevation = 4.dp,
        modifier = Modifier.fillMaxWidth(),
    ) {
        Row(
            modifier = Modifier.padding(horizontal = 12.dp, vertical = 8.dp),
            verticalAlignment = Alignment.CenterVertically,
            horizontalArrangement = Arrangement.spacedBy(8.dp),
        ) {
            Icon(
                imageVector = Icons.Outlined.WarningAmber,
                contentDescription = null,
                tint = DangerRed,
                modifier = Modifier.size(18.dp),
            )
            Text(
                text = message,
                style = MaterialTheme.typography.bodySmall,
                color = DangerRed,
                maxLines = 2,
                overflow = TextOverflow.Ellipsis,
                modifier = Modifier.weight(1f),
            )
            TextButton(onClick = onAction) {
                Text(actionLabel, color = DangerRed, fontWeight = FontWeight.SemiBold)
            }
        }
    }
}
