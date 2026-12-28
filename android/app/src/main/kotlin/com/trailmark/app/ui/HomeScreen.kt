package com.trailmark.app.ui

import android.Manifest
import android.content.ContentResolver
import android.content.pm.PackageManager
import android.net.Uri
import android.provider.OpenableColumns
import androidx.activity.compose.rememberLauncherForActivityResult
import androidx.activity.result.contract.ActivityResultContracts
import androidx.compose.foundation.clickable
import androidx.compose.foundation.horizontalScroll
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.PaddingValues
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.Spacer
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.height
import androidx.compose.foundation.layout.heightIn
import androidx.compose.foundation.layout.navigationBarsPadding
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.size
import androidx.compose.foundation.layout.statusBarsPadding
import androidx.compose.foundation.layout.width
import androidx.compose.foundation.rememberScrollState
import androidx.compose.foundation.shape.CircleShape
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.foundation.text.BasicTextField
import androidx.compose.foundation.text.KeyboardActions
import androidx.compose.foundation.text.KeyboardOptions
import androidx.compose.material.icons.Icons
import androidx.compose.material.icons.outlined.Close
import androidx.compose.material.icons.outlined.GpsFixed
import androidx.compose.material.icons.outlined.Place
import androidx.compose.material.icons.outlined.Route
import androidx.compose.material.icons.outlined.Search
import androidx.compose.material.icons.outlined.WarningAmber
import androidx.compose.material3.BottomSheetScaffold
import androidx.compose.material3.Button
import androidx.compose.material3.CircularProgressIndicator
import androidx.compose.material3.ExperimentalMaterial3Api
import androidx.compose.material3.FilterChip
import androidx.compose.material3.FilterChipDefaults
import androidx.compose.material3.FloatingActionButton
import androidx.compose.material3.HorizontalDivider
import androidx.compose.material3.Icon
import androidx.compose.material3.IconButton
import androidx.compose.material3.MaterialTheme
import androidx.compose.material3.OutlinedButton
import androidx.compose.material3.SheetValue
import androidx.compose.material3.SnackbarDuration
import androidx.compose.material3.SnackbarHost
import androidx.compose.material3.SnackbarHostState
import androidx.compose.material3.SnackbarResult
import androidx.compose.material3.Surface
import androidx.compose.material3.Text
import androidx.compose.material3.TextButton
import androidx.compose.material3.rememberBottomSheetScaffoldState
import androidx.compose.material3.rememberStandardBottomSheetState
import androidx.compose.runtime.Composable
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.runtime.collectAsState
import androidx.compose.runtime.getValue
import androidx.compose.runtime.remember
import androidx.compose.runtime.rememberCoroutineScope
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.platform.LocalContext
import androidx.compose.ui.platform.LocalFocusManager
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.text.input.ImeAction
import androidx.compose.ui.text.style.TextOverflow
import androidx.compose.ui.unit.dp
import androidx.core.content.ContextCompat
import com.trailmark.app.data.GeocodeResult
import com.trailmark.app.domain.ShareIntentParser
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
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.launch
import kotlinx.coroutines.withContext
import org.maplibre.compose.map.MapRuntime
import java.io.ByteArrayOutputStream

@OptIn(ExperimentalMaterial3Api::class)
@Composable
fun HomeScreen(
    viewModel: TrailmarkViewModel,
    mapRuntime: MapRuntime,
) {
    val state by viewModel.state.collectAsState()
    val context = LocalContext.current
    val focusManager = LocalFocusManager.current
    val scope = rememberCoroutineScope()

    val snackbarHostState = remember { SnackbarHostState() }
    val bottomSheetState = rememberStandardBottomSheetState(
        initialValue = SheetValue.PartiallyExpanded,
        skipHiddenState = true,
    )
    val scaffoldState = rememberBottomSheetScaffoldState(
        bottomSheetState = bottomSheetState,
        snackbarHostState = snackbarHostState,
    )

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
                readBoundedGpx(resolver, uri, maxBytes = 10 * 1024 * 1024)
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
        is SheetState.Draft -> "draft:${s.draft.coords}"
        is SheetState.MovePin -> "move:${s.detail.id}"
        SheetState.SpotList -> "list"
    }
    LaunchedEffect(sheetTransitionKey) {
        when (state.sheetState) {
            is SheetState.Detail, is SheetState.Draft -> bottomSheetState.expand()
            is SheetState.MovePin -> bottomSheetState.partialExpand()
            SheetState.SpotList -> Unit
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

    BottomSheetScaffold(
        scaffoldState = scaffoldState,
        sheetPeekHeight = if (isMovingPin) 0.dp else 176.dp,
        sheetContainerColor = Color.White,
        sheetShadowElevation = 8.dp,
        sheetShape = RoundedCornerShape(topStart = 24.dp, topEnd = 24.dp),
        snackbarHost = { SnackbarHost(snackbarHostState) },
        sheetContent = {
            Box(
                modifier = Modifier
                    .fillMaxWidth()
                    .heightIn(min = 120.dp, max = 560.dp),
            ) {
                when (val sheet = state.sheetState) {
                    is SheetState.Draft -> {
                        DraftSpotSheetContent(
                            draft = sheet.draft,
                            lists = state.lists,
                            pendingSave = sheet.pendingSave,
                            saving = sheet.isSaving,
                            onSave = { title, loc, summary, listIds, link ->
                                viewModel.createSpotFromDraft(title, loc, summary, listIds, link)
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
                                    onClose = {
                                        viewModel.clearSelection()
                                        scope.launch { bottomSheetState.partialExpand() }
                                    },
                                    onUpdateMeta = { title, loc, summary ->
                                        viewModel.updateSpotMeta(load.detail.id, title, loc, summary)
                                    },
                                    onStartMovePin = { viewModel.startMovePin(load.detail) },
                                    onDeleteSpot = { viewModel.deleteSpot(load.detail) },
                                    onSetListMembership = { listId, included -> viewModel.setListMembership(load.detail.id, listId, included) },
                                    onSelectTrack = viewModel::selectTrack,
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
                                        .height(420.dp),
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
                                        OutlinedButton(onClick = {
                                            viewModel.clearSelection()
                                            scope.launch { bottomSheetState.partialExpand() }
                                        }) {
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
        },
    ) { _ ->
        Box(modifier = Modifier.fillMaxSize()) {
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
                movingCoords = state.movingPinCoords,
                userLocation = state.userLocation,
                flyTo = state.flyTo,
                contentPadding = PaddingValues(top = 136.dp, bottom = 180.dp),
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
                horizontalAlignment = Alignment.CenterHorizontally,
            ) {
                MapSearchBar(
                    query = state.mapSearchQuery,
                    results = state.mapSearchResults,
                    isSearching = state.isMapSearching,
                    onQueryChange = viewModel::onMapSearchQueryChanged,
                    onSubmit = {
                        focusManager.clearFocus()
                        viewModel.submitMapSearch()
                    },
                    onPickResult = { result ->
                        focusManager.clearFocus()
                        viewModel.pickGeocodeResult(result)
                    },
                    onClear = {
                        focusManager.clearFocus()
                        viewModel.clearMapSearch()
                    },
                )

                Surface(
                    shape = RoundedCornerShape(999.dp),
                    color = Color.White.copy(alpha = 0.94f),
                    shadowElevation = 4.dp,
                ) {
                    Row(
                        modifier = Modifier
                            .horizontalScroll(rememberScrollState())
                            .padding(horizontal = 6.dp, vertical = 2.dp),
                        horizontalArrangement = Arrangement.spacedBy(4.dp),
                    ) {
                        MapViewMode.entries.forEach { mode ->
                            FilterChip(
                                selected = state.mapView == mode,
                                onClick = { viewModel.setMapView(mode) },
                                label = { Text(mode.label, style = MaterialTheme.typography.labelMedium) },
                                colors = FilterChipDefaults.filterChipColors(
                                    selectedContainerColor = ForestGreen,
                                    selectedLabelColor = Color.White,
                                    labelColor = SlateInk,
                                ),
                                border = null,
                            )
                        }
                        FilterChip(
                            selected = state.showAllTracks,
                            onClick = viewModel::toggleShowAllTracks,
                            leadingIcon = {
                                Icon(
                                    imageVector = Icons.Outlined.Route,
                                    contentDescription = null,
                                    modifier = Modifier.size(15.dp),
                                )
                            },
                            label = { Text("Tracks", style = MaterialTheme.typography.labelMedium) },
                            colors = FilterChipDefaults.filterChipColors(
                                selectedContainerColor = SlateInk,
                                selectedLabelColor = Color.White,
                                selectedLeadingIconColor = Color.White,
                                labelColor = SlateInk,
                            ),
                            border = null,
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
                                text = "Tap the map or search above to place your shared link",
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

            if (!isMovingPin) {
                FloatingActionButton(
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
                    shape = CircleShape,
                    containerColor = Color.White,
                    contentColor = SlateInk,
                    modifier = Modifier
                        .align(Alignment.BottomEnd)
                        .padding(end = 16.dp, bottom = 196.dp),
                ) {
                    Icon(
                        imageVector = Icons.Outlined.GpsFixed,
                        contentDescription = "Locate me",
                    )
                }
            }

            if (isMovingPin) {
                Surface(
                    shape = RoundedCornerShape(18.dp),
                    color = Color.White,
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
        }
    }

    if (state.showSettings) {
        SettingsSheet(
            currentConfig = state.serverConfig,
            onTestConnection = viewModel::testConnection,
            onDismiss = viewModel::closeSettings,
            onSave = { url, token -> viewModel.saveServerSettings(url, token) },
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
private fun MapSearchBar(
    query: String,
    results: List<GeocodeResult>,
    isSearching: Boolean,
    onQueryChange: (String) -> Unit,
    onSubmit: () -> Unit,
    onPickResult: (GeocodeResult) -> Unit,
    onClear: () -> Unit,
) {
    val isMapsLink = remember(query) { ShareIntentParser.isGoogleMapsUrl(query) }

    Column(modifier = Modifier.fillMaxWidth()) {
        Surface(
            shape = RoundedCornerShape(16.dp),
            color = Color.White.copy(alpha = 0.96f),
            shadowElevation = 5.dp,
            modifier = Modifier.fillMaxWidth(),
        ) {
            Row(
                modifier = Modifier
                    .fillMaxWidth()
                    .padding(horizontal = 14.dp, vertical = 12.dp),
                verticalAlignment = Alignment.CenterVertically,
            ) {
                Icon(
                    imageVector = Icons.Outlined.Search,
                    contentDescription = null,
                    tint = SlateSubtle,
                    modifier = Modifier.size(20.dp),
                )
                Spacer(modifier = Modifier.width(10.dp))
                Box(modifier = Modifier.weight(1f)) {
                    if (query.isEmpty()) {
                        Text(
                            text = "Search place or paste Google Maps link…",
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
                        modifier = Modifier.fillMaxWidth(),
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
                    IconButton(onClick = onClear, modifier = Modifier.size(28.dp)) {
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

        if (results.isNotEmpty()) {
            Spacer(modifier = Modifier.height(6.dp))
            Surface(
                shape = RoundedCornerShape(16.dp),
                color = Color.White,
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

private sealed interface GpxReadResult {
    data class Ok(val displayName: String, val bytes: ByteArray) : GpxReadResult
    data object TooLarge : GpxReadResult
    data object Failed : GpxReadResult
}

private fun readBoundedGpx(
    resolver: ContentResolver,
    uri: Uri,
    maxBytes: Int,
): GpxReadResult {
    var displayName = "track.gpx"
    var reportedSize: Long? = null
    runCatching {
        resolver.query(
            uri,
            arrayOf(OpenableColumns.DISPLAY_NAME, OpenableColumns.SIZE),
            null,
            null,
            null,
        )?.use { cursor ->
            if (cursor.moveToFirst()) {
                val nameIdx = cursor.getColumnIndex(OpenableColumns.DISPLAY_NAME)
                if (nameIdx >= 0 && !cursor.isNull(nameIdx)) {
                    cursor.getString(nameIdx)?.takeIf { it.isNotBlank() }?.let { displayName = it }
                }
                val sizeIdx = cursor.getColumnIndex(OpenableColumns.SIZE)
                if (sizeIdx >= 0 && !cursor.isNull(sizeIdx)) {
                    reportedSize = cursor.getLong(sizeIdx)
                }
            }
        }
    }
    if (reportedSize != null && reportedSize > maxBytes.toLong()) {
        return GpxReadResult.TooLarge
    }
    return runCatching {
        resolver.openInputStream(uri)?.use { stream ->
            val out = ByteArrayOutputStream()
            val buf = ByteArray(16 * 1024)
            var total = 0
            while (true) {
                val n = stream.read(buf)
                if (n <= 0) break
                total += n
                if (total > maxBytes) return@use GpxReadResult.TooLarge
                out.write(buf, 0, n)
            }
            val bytes = out.toByteArray()
            if (bytes.isEmpty()) GpxReadResult.Failed else GpxReadResult.Ok(displayName, bytes)
        } ?: GpxReadResult.Failed
    }.getOrElse { GpxReadResult.Failed }
}
