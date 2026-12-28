package com.trailmark.app.ui

import android.content.ClipData
import android.content.ClipboardManager
import android.content.Context
import android.content.Intent
import android.net.Uri
import androidx.compose.foundation.clickable
import androidx.compose.foundation.horizontalScroll
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.ExperimentalLayoutApi
import androidx.compose.foundation.layout.FlowRow
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.Spacer
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.imePadding
import androidx.compose.foundation.layout.navigationBarsPadding
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.size
import androidx.compose.foundation.rememberScrollState
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.foundation.verticalScroll
import androidx.compose.material.icons.Icons
import androidx.compose.material.icons.filled.Star
import androidx.compose.material.icons.outlined.Check
import androidx.compose.material.icons.outlined.Close
import androidx.compose.material.icons.outlined.ContentCopy
import androidx.compose.material.icons.outlined.DeleteOutline
import androidx.compose.material.icons.outlined.Directions
import androidx.compose.material.icons.outlined.Edit
import androidx.compose.material.icons.outlined.Folder
import androidx.compose.material.icons.outlined.Link
import androidx.compose.material.icons.outlined.MoreHoriz
import androidx.compose.material.icons.outlined.MyLocation
import androidx.compose.material.icons.outlined.Route
import androidx.compose.material3.AlertDialog
import androidx.compose.material3.Button
import androidx.compose.material3.DropdownMenu
import androidx.compose.material3.DropdownMenuItem
import androidx.compose.material3.FilterChip
import androidx.compose.material3.FilterChipDefaults
import androidx.compose.material3.HorizontalDivider
import androidx.compose.material3.Icon
import androidx.compose.material3.IconButton
import androidx.compose.material3.MaterialTheme
import androidx.compose.material3.OutlinedButton
import androidx.compose.material3.OutlinedTextField
import androidx.compose.material3.Surface
import androidx.compose.material3.Text
import androidx.compose.material3.TextButton
import androidx.compose.runtime.Composable
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.rememberCoroutineScope
import androidx.compose.runtime.setValue
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.graphics.vector.ImageVector
import androidx.compose.ui.platform.LocalContext
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.text.style.TextOverflow
import androidx.compose.ui.unit.dp
import com.trailmark.app.data.PatchField
import com.trailmark.app.data.SpotDetail
import com.trailmark.app.data.SpotLink
import com.trailmark.app.data.SpotTrack
import com.trailmark.app.data.TrackPoint
import com.trailmark.app.data.TrailList
import com.trailmark.app.data.Visit
import com.trailmark.app.domain.LinkHelpers
import com.trailmark.app.ui.theme.BorderLight
import com.trailmark.app.ui.theme.DangerRed
import com.trailmark.app.ui.theme.DraftAmber
import com.trailmark.app.ui.theme.ForestGreen
import com.trailmark.app.ui.theme.SlateInk
import com.trailmark.app.ui.theme.SlateMuted
import com.trailmark.app.ui.theme.SlateSubtle
import com.trailmark.app.ui.theme.SurfaceCanvas
import com.trailmark.app.ui.theme.SurfaceMuted
import kotlinx.coroutines.launch
import java.util.Locale

@OptIn(ExperimentalLayoutApi::class)
@Composable
fun SpotDetailSheetContent(
    detail: SpotDetail,
    lists: List<TrailList>,
    activeTrackId: String?,
    uploadingTrack: Boolean,
    onClose: () -> Unit,
    onUpdateMeta: suspend (
        title: String?,
        locationLabel: PatchField<String>,
        summary: PatchField<String>,
    ) -> Boolean,
    onStartMovePin: () -> Unit,
    onDeleteSpot: () -> Unit,
    onSetListMembership: (String, Boolean) -> Unit,
    onSelectTrack: (String) -> Unit,
    onScrubPoint: (TrackPoint?) -> Unit,
    onPickGpxFile: () -> Unit,
    onRenameTrack: suspend (trackId: String, name: String) -> Boolean,
    onDeleteTrack: (SpotTrack) -> Unit,
    onAddLink: suspend (url: String, title: String?, labels: List<String>) -> Boolean,
    onUpdateLink: suspend (linkId: String, url: String, title: String?, labels: List<String>) -> Boolean,
    onDeleteLink: (SpotLink) -> Unit,
    onMarkBeenHere: suspend () -> Boolean,
    onAddVisit: suspend (visitedOn: String?, trackId: String?, rating: Int?, notes: String) -> Boolean,
    onUpdateVisit: suspend (visitId: String, visitedOn: String?, trackId: String?, rating: Int?, notes: String) -> Boolean,
    onDeleteVisit: (Visit) -> Unit,
    onCopiedCoords: () -> Unit,
) {
    val context = LocalContext.current
    val scope = rememberCoroutineScope()
    var editingMeta by remember(detail.id) { mutableStateOf(false) }
    var editTitle by remember(detail.id, detail.title) { mutableStateOf(detail.title) }
    var editLocationLabel by remember(detail.id, detail.locationLabel) {
        mutableStateOf(detail.locationLabel.orEmpty())
    }
    var editSummary by remember(detail.id, detail.summary) { mutableStateOf(detail.summary.orEmpty()) }
    var savingMeta by remember(detail.id) { mutableStateOf(false) }
    var markingVisited by remember(detail.id) { mutableStateOf(false) }
    var showAddVisitForm by remember(detail.id) { mutableStateOf(false) }
    var showAddLinkForm by remember(detail.id) { mutableStateOf(false) }
    var showListPicker by remember(detail.id) { mutableStateOf(false) }
    var menuExpanded by remember(detail.id) { mutableStateOf(false) }
    var confirmDeleteSpot by remember(detail.id) { mutableStateOf(false) }

    val coordsText = remember(detail.lat, detail.lng) {
        String.format(Locale.US, "%.5f, %.5f", detail.lat, detail.lng)
    }
    val scrollState = rememberScrollState()
    LaunchedEffect(detail.id) {
        scrollState.scrollTo(0)
    }

    val latestRating = detail.visits.firstOrNull { it.rating != null }?.rating
    val hasAssignedLists = lists.any { it.id in detail.listIds }
    val showListsSection = lists.isNotEmpty() && (hasAssignedLists || showListPicker)
    val showQuietTrack = detail.tracks.isEmpty()
    val showQuietLink = detail.links.isEmpty() && !showAddLinkForm
    val showQuietList = lists.isNotEmpty() && !showListsSection
    val hasQuietTriggers = showQuietTrack || showQuietLink || showQuietList

    Column(
        modifier = Modifier
            .fillMaxWidth()
            .verticalScroll(scrollState)
            .navigationBarsPadding()
            .imePadding()
            .padding(horizontal = 20.dp)
            .padding(bottom = 28.dp),
        verticalArrangement = Arrangement.spacedBy(14.dp),
    ) {
        if (editingMeta) {
            Column(verticalArrangement = Arrangement.spacedBy(10.dp)) {
                Text(
                    text = "Edit spot",
                    style = MaterialTheme.typography.titleMedium,
                    color = SlateInk,
                )
                OutlinedTextField(
                    value = editTitle,
                    onValueChange = { editTitle = it },
                    label = { Text("Name") },
                    singleLine = true,
                    modifier = Modifier.fillMaxWidth(),
                )
                OutlinedTextField(
                    value = editLocationLabel,
                    onValueChange = { editLocationLabel = it },
                    label = { Text("Location") },
                    singleLine = true,
                    modifier = Modifier.fillMaxWidth(),
                )
                OutlinedTextField(
                    value = editSummary,
                    onValueChange = { editSummary = it },
                    label = { Text("Note") },
                    minLines = 2,
                    maxLines = 4,
                    modifier = Modifier.fillMaxWidth(),
                )
                Row(horizontalArrangement = Arrangement.spacedBy(8.dp)) {
                    OutlinedButton(
                        onClick = {
                            editTitle = detail.title
                            editLocationLabel = detail.locationLabel.orEmpty()
                            editSummary = detail.summary.orEmpty()
                            editingMeta = false
                        },
                        enabled = !savingMeta,
                        modifier = Modifier.weight(1f),
                    ) {
                        Text("Cancel")
                    }
                    Button(
                        onClick = {
                            if (savingMeta) return@Button
                            savingMeta = true
                            scope.launch {
                                try {
                                    val ok = onUpdateMeta(
                                        editTitle.trim(),
                                        PatchField.ofNullable(editLocationLabel.trim().ifEmpty { null }),
                                        PatchField.ofNullable(editSummary.trim().ifEmpty { null }),
                                    )
                                    if (ok) editingMeta = false
                                } finally {
                                    savingMeta = false
                                }
                            }
                        },
                        enabled = editTitle.isNotBlank() && !savingMeta,
                        modifier = Modifier.weight(1f),
                    ) {
                        Text(if (savingMeta) "Saving…" else "Save")
                    }
                }
            }
        } else {
            Row(
                modifier = Modifier.fillMaxWidth(),
                horizontalArrangement = Arrangement.SpaceBetween,
                verticalAlignment = Alignment.CenterVertically,
            ) {
                Surface(
                    shape = RoundedCornerShape(10.dp),
                    color = SurfaceMuted,
                    modifier = Modifier.clickable {
                        val uri = LinkHelpers.buildGeoIntentUri(detail.lat, detail.lng, detail.title)
                        runCatching {
                            context.startActivity(Intent(Intent.ACTION_VIEW, Uri.parse(uri)))
                        }
                    },
                ) {
                    Row(
                        modifier = Modifier.padding(horizontal = 12.dp, vertical = 8.dp),
                        verticalAlignment = Alignment.CenterVertically,
                        horizontalArrangement = Arrangement.spacedBy(6.dp),
                    ) {
                        Icon(
                            imageVector = Icons.Outlined.Directions,
                            contentDescription = null,
                            tint = ForestGreen,
                            modifier = Modifier.size(17.dp),
                        )
                        Text(
                            text = "Directions",
                            style = MaterialTheme.typography.labelLarge,
                            color = ForestGreen,
                            maxLines = 1,
                        )
                    }
                }

                Row(verticalAlignment = Alignment.CenterVertically) {
                    Box {
                        IconButton(onClick = { menuExpanded = true }) {
                            Icon(
                                imageVector = Icons.Outlined.MoreHoriz,
                                contentDescription = "Spot actions",
                                tint = SlateMuted,
                            )
                        }
                        DropdownMenu(
                            expanded = menuExpanded,
                            onDismissRequest = { menuExpanded = false },
                            containerColor = SurfaceCanvas,
                        ) {
                            DropdownMenuItem(
                                text = { Text("Edit spot") },
                                leadingIcon = {
                                    Icon(Icons.Outlined.Edit, contentDescription = null, tint = SlateMuted)
                                },
                                onClick = {
                                    menuExpanded = false
                                    editTitle = detail.title
                                    editLocationLabel = detail.locationLabel.orEmpty()
                                    editSummary = detail.summary.orEmpty()
                                    editingMeta = true
                                },
                            )
                            DropdownMenuItem(
                                text = { Text("Move pin") },
                                leadingIcon = {
                                    Icon(Icons.Outlined.MyLocation, contentDescription = null, tint = SlateMuted)
                                },
                                onClick = {
                                    menuExpanded = false
                                    onStartMovePin()
                                },
                            )
                            DropdownMenuItem(
                                text = { Text(coordsText) },
                                leadingIcon = {
                                    Icon(Icons.Outlined.ContentCopy, contentDescription = null, tint = SlateMuted)
                                },
                                onClick = {
                                    menuExpanded = false
                                    val cm = context.getSystemService(Context.CLIPBOARD_SERVICE) as? ClipboardManager
                                    cm?.setPrimaryClip(ClipData.newPlainText("Coordinates", coordsText))
                                    onCopiedCoords()
                                },
                            )
                            HorizontalDivider(color = BorderLight)
                            DropdownMenuItem(
                                text = { Text("Delete spot", color = DangerRed) },
                                leadingIcon = {
                                    Icon(Icons.Outlined.DeleteOutline, contentDescription = null, tint = DangerRed)
                                },
                                onClick = {
                                    menuExpanded = false
                                    confirmDeleteSpot = true
                                },
                            )
                        }
                    }
                    IconButton(onClick = onClose) {
                        Icon(
                            imageVector = Icons.Outlined.Close,
                            contentDescription = "Close spot detail",
                            tint = SlateMuted,
                        )
                    }
                }
            }

            Column(verticalArrangement = Arrangement.spacedBy(4.dp)) {
                Text(
                    text = detail.title,
                    style = MaterialTheme.typography.headlineSmall,
                    color = SlateInk,
                )
                FlowRow(
                    horizontalArrangement = Arrangement.spacedBy(6.dp),
                    verticalArrangement = Arrangement.spacedBy(2.dp),
                ) {
                    detail.locationLabel?.takeIf { it.isNotBlank() }?.let { loc ->
                        Text(
                            text = loc,
                            style = MaterialTheme.typography.bodySmall,
                            color = SlateMuted,
                            maxLines = 1,
                            overflow = TextOverflow.Ellipsis,
                        )
                        Text(
                            text = "·",
                            style = MaterialTheme.typography.bodySmall,
                            color = SlateSubtle,
                        )
                    }
                    if (detail.visits.isEmpty()) {
                        Text(
                            text = "To explore",
                            style = MaterialTheme.typography.bodySmall,
                            color = SlateMuted,
                        )
                    } else {
                        Row(
                            verticalAlignment = Alignment.CenterVertically,
                            horizontalArrangement = Arrangement.spacedBy(3.dp),
                        ) {
                            Icon(
                                imageVector = Icons.Outlined.Check,
                                contentDescription = null,
                                tint = ForestGreen,
                                modifier = Modifier.size(14.dp),
                            )
                            Text(
                                text = if (detail.visits.size == 1) "Visited" else "Visited ${detail.visits.size}×",
                                style = MaterialTheme.typography.bodySmall,
                                fontWeight = FontWeight.Medium,
                                color = ForestGreen,
                            )
                        }
                    }
                    latestRating?.let { r ->
                        Text(
                            text = "·",
                            style = MaterialTheme.typography.bodySmall,
                            color = SlateSubtle,
                        )
                        Row(
                            verticalAlignment = Alignment.CenterVertically,
                            horizontalArrangement = Arrangement.spacedBy(2.dp),
                        ) {
                            Icon(
                                imageVector = Icons.Filled.Star,
                                contentDescription = null,
                                tint = DraftAmber,
                                modifier = Modifier.size(14.dp),
                            )
                            Text(
                                text = "$r",
                                style = MaterialTheme.typography.bodySmall,
                                color = SlateInk,
                            )
                        }
                    }
                }
            }

            detail.summary?.takeIf { it.isNotBlank() }?.let { summary ->
                Text(
                    text = summary,
                    style = MaterialTheme.typography.bodyMedium,
                    color = SlateMuted,
                )
            }
        }

        TrackSection(
            spotId = detail.id,
            spotTitle = detail.title,
            tracks = detail.tracks,
            visits = detail.visits,
            activeTrackId = activeTrackId,
            uploading = uploadingTrack,
            onSelectTrack = onSelectTrack,
            onScrubPoint = onScrubPoint,
            onPickGpxFile = onPickGpxFile,
            onRenameTrack = onRenameTrack,
            onDeleteTrack = onDeleteTrack,
        )

        VisitSection(
            spotId = detail.id,
            visits = detail.visits,
            tracks = detail.tracks,
            activeTrackId = activeTrackId,
            showAddForm = showAddVisitForm,
            markingVisited = markingVisited,
            onShowAddFormChange = { showAddVisitForm = it },
            onMarkBeenHere = {
                if (markingVisited) return@VisitSection
                markingVisited = true
                scope.launch {
                    try {
                        onMarkBeenHere()
                    } finally {
                        markingVisited = false
                    }
                }
            },
            onSelectTrack = onSelectTrack,
            onAddVisit = onAddVisit,
            onUpdateVisit = onUpdateVisit,
            onDeleteVisit = onDeleteVisit,
        )

        if (showListsSection) {
            Column(verticalArrangement = Arrangement.spacedBy(8.dp)) {
                HorizontalDivider(color = BorderLight)
                Text("Lists", style = MaterialTheme.typography.titleMedium, color = SlateInk)
                Row(
                    horizontalArrangement = Arrangement.spacedBy(8.dp),
                    modifier = Modifier.horizontalScroll(rememberScrollState()),
                ) {
                    lists.forEach { list ->
                        val active = list.id in detail.listIds
                        FilterChip(
                            selected = active,
                            onClick = { onSetListMembership(list.id, !active) },
                            label = { Text(list.name) },
                            colors = FilterChipDefaults.filterChipColors(
                                selectedContainerColor = ForestGreen,
                                selectedLabelColor = Color.White,
                            ),
                        )
                    }
                }
            }
        }

        LinkSection(
            spotId = detail.id,
            links = detail.links,
            showAddForm = showAddLinkForm,
            onShowAddFormChange = { showAddLinkForm = it },
            onAddLink = onAddLink,
            onUpdateLink = onUpdateLink,
            onDeleteLink = onDeleteLink,
        )

        if (hasQuietTriggers) {
            Column(verticalArrangement = Arrangement.spacedBy(10.dp)) {
                HorizontalDivider(color = BorderLight)
                FlowRow(
                    horizontalArrangement = Arrangement.spacedBy(8.dp),
                    verticalArrangement = Arrangement.spacedBy(8.dp),
                ) {
                    if (showQuietTrack) {
                        QuietActionChip(
                            icon = Icons.Outlined.Route,
                            label = if (uploadingTrack) "Uploading…" else "Add GPX",
                            enabled = !uploadingTrack,
                            onClick = onPickGpxFile,
                        )
                    }
                    if (showQuietLink) {
                        QuietActionChip(
                            icon = Icons.Outlined.Link,
                            label = "Add link",
                            onClick = { showAddLinkForm = true },
                        )
                    }
                    if (showQuietList) {
                        QuietActionChip(
                            icon = Icons.Outlined.Folder,
                            label = "Add to list",
                            onClick = { showListPicker = true },
                        )
                    }
                }
            }
        }
    }

    if (confirmDeleteSpot) {
        AlertDialog(
            onDismissRequest = { confirmDeleteSpot = false },
            containerColor = SurfaceCanvas,
            title = { Text("Delete \"${detail.title}\"?") },
            text = {
                Text("This permanently deletes this spot along with its GPX routes, links, and visit journal.")
            },
            confirmButton = {
                TextButton(
                    onClick = {
                        confirmDeleteSpot = false
                        onDeleteSpot()
                    },
                ) {
                    Text("Delete", color = DangerRed)
                }
            },
            dismissButton = {
                TextButton(onClick = { confirmDeleteSpot = false }) {
                    Text("Cancel")
                }
            },
        )
    }
}

@Composable
private fun QuietActionChip(
    icon: ImageVector,
    label: String,
    enabled: Boolean = true,
    onClick: () -> Unit,
) {
    Surface(
        shape = RoundedCornerShape(10.dp),
        color = SurfaceMuted,
        modifier = Modifier.clickable(enabled = enabled, onClick = onClick),
    ) {
        Row(
            modifier = Modifier.padding(horizontal = 12.dp, vertical = 8.dp),
            verticalAlignment = Alignment.CenterVertically,
            horizontalArrangement = Arrangement.spacedBy(6.dp),
        ) {
            Icon(
                imageVector = icon,
                contentDescription = null,
                tint = SlateMuted,
                modifier = Modifier.size(16.dp),
            )
            Text(
                text = label,
                style = MaterialTheme.typography.labelLarge,
                color = SlateInk,
                maxLines = 1,
            )
        }
    }
}
