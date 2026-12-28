package com.trailmark.app.ui

import androidx.compose.foundation.clickable
import androidx.compose.foundation.horizontalScroll
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.Spacer
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.height
import androidx.compose.foundation.layout.heightIn
import androidx.compose.foundation.layout.navigationBarsPadding
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.size
import androidx.compose.foundation.layout.width
import androidx.compose.foundation.lazy.LazyColumn
import androidx.compose.foundation.lazy.items
import androidx.compose.foundation.rememberScrollState
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.foundation.verticalScroll
import androidx.compose.material.icons.Icons
import androidx.compose.material.icons.filled.Star
import androidx.compose.material.icons.outlined.Add
import androidx.compose.material.icons.outlined.Check
import androidx.compose.material.icons.outlined.DeleteOutline
import androidx.compose.material.icons.outlined.Edit
import androidx.compose.material.icons.outlined.Place
import androidx.compose.material.icons.outlined.Search
import androidx.compose.material.icons.outlined.Settings
import androidx.compose.material3.AlertDialog
import androidx.compose.material3.FilterChip
import androidx.compose.material3.FilterChipDefaults
import androidx.compose.material3.HorizontalDivider
import androidx.compose.material3.Icon
import androidx.compose.material3.IconButton
import androidx.compose.material3.MaterialTheme
import androidx.compose.material3.OutlinedTextField
import androidx.compose.material3.Surface
import androidx.compose.material3.Text
import androidx.compose.material3.TextButton
import androidx.compose.runtime.Composable
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.rememberCoroutineScope
import androidx.compose.runtime.setValue
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.clip
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.text.style.TextOverflow
import androidx.compose.ui.unit.dp
import com.trailmark.app.data.SpotSummary
import com.trailmark.app.data.TrailList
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

@Composable
fun SpotListSheetContent(
    spots: List<SpotSummary>,
    totalCount: Int,
    lists: List<TrailList>,
    visitFilter: VisitFilter,
    listFilterId: String?,
    filterQuery: String,
    isLoading: Boolean,
    onVisitFilterChange: (VisitFilter) -> Unit,
    onListFilterChange: (String?) -> Unit,
    onFilterQueryChange: (String) -> Unit,
    onSelectSpot: (String) -> Unit,
    onOpenListManager: () -> Unit,
    onOpenSettings: () -> Unit,
) {
    val showCollectionControls = totalCount > 0 ||
        lists.isNotEmpty() ||
        filterQuery.isNotBlank() ||
        listFilterId != null ||
        visitFilter != VisitFilter.ALL

    Column(
        modifier = Modifier
            .fillMaxWidth()
            .padding(horizontal = 20.dp),
    ) {
        Row(
            modifier = Modifier.fillMaxWidth(),
            horizontalArrangement = Arrangement.SpaceBetween,
            verticalAlignment = Alignment.CenterVertically,
        ) {
            Row(verticalAlignment = Alignment.CenterVertically) {
                Text(
                    text = "Trailmark",
                    style = MaterialTheme.typography.titleLarge,
                    fontWeight = FontWeight.Bold,
                    color = ForestGreen,
                )
                if (totalCount > 0) {
                    Spacer(modifier = Modifier.width(8.dp))
                    Text(
                        text = if (spots.size == totalCount) "$totalCount" else "${spots.size}/$totalCount",
                        style = MaterialTheme.typography.bodySmall,
                        color = SlateSubtle,
                    )
                }
            }
            IconButton(onClick = onOpenSettings) {
                Icon(
                    imageVector = Icons.Outlined.Settings,
                    contentDescription = "Server settings",
                    tint = SlateMuted,
                )
            }
        }

        if (showCollectionControls) {
            OutlinedTextField(
                value = filterQuery,
                onValueChange = onFilterQueryChange,
                placeholder = { Text("Filter spots & notes…", style = MaterialTheme.typography.bodyMedium) },
                leadingIcon = {
                    Icon(
                        imageVector = Icons.Outlined.Search,
                        contentDescription = null,
                        tint = SlateSubtle,
                    )
                },
                singleLine = true,
                shape = RoundedCornerShape(12.dp),
                modifier = Modifier.fillMaxWidth(),
            )

            Spacer(modifier = Modifier.height(10.dp))

            Row(
                modifier = Modifier
                    .fillMaxWidth()
                    .horizontalScroll(rememberScrollState()),
                horizontalArrangement = Arrangement.spacedBy(8.dp),
            ) {
                VisitFilter.entries.forEach { option ->
                    FilterChip(
                        selected = visitFilter == option,
                        onClick = { onVisitFilterChange(option) },
                        label = { Text(option.label) },
                        colors = FilterChipDefaults.filterChipColors(
                            selectedContainerColor = ForestGreen,
                            selectedLabelColor = Color.White,
                        ),
                    )
                }
            }

            Spacer(modifier = Modifier.height(4.dp))

            Row(
                modifier = Modifier
                    .fillMaxWidth()
                    .horizontalScroll(rememberScrollState()),
                horizontalArrangement = Arrangement.spacedBy(8.dp),
                verticalAlignment = Alignment.CenterVertically,
            ) {
                if (lists.isNotEmpty()) {
                    FilterChip(
                        selected = listFilterId == null,
                        onClick = { onListFilterChange(null) },
                        label = { Text("All lists") },
                        colors = FilterChipDefaults.filterChipColors(
                            selectedContainerColor = SlateInk,
                            selectedLabelColor = Color.White,
                        ),
                    )
                    lists.forEach { list ->
                        FilterChip(
                            selected = listFilterId == list.id,
                            onClick = { onListFilterChange(if (listFilterId == list.id) null else list.id) },
                            label = { Text("${list.name} ${list.spotCount}") },
                            colors = FilterChipDefaults.filterChipColors(
                                selectedContainerColor = ForestGreen,
                                selectedLabelColor = Color.White,
                            ),
                        )
                    }
                }
                Surface(
                    shape = RoundedCornerShape(10.dp),
                    color = SurfaceMuted,
                    modifier = Modifier
                        .clip(RoundedCornerShape(10.dp))
                        .clickable(onClick = onOpenListManager),
                ) {
                    Row(
                        modifier = Modifier.padding(horizontal = 10.dp, vertical = 7.dp),
                        verticalAlignment = Alignment.CenterVertically,
                        horizontalArrangement = Arrangement.spacedBy(4.dp),
                    ) {
                        Icon(
                            imageVector = Icons.Outlined.Add,
                            contentDescription = "Manage lists",
                            modifier = Modifier.size(16.dp),
                            tint = SlateInk,
                        )
                        Text(
                            text = "Lists",
                            style = MaterialTheme.typography.labelMedium,
                            color = SlateInk,
                        )
                    }
                }
            }

            Spacer(modifier = Modifier.height(8.dp))
            HorizontalDivider(color = BorderLight)
        }

        if (isLoading && spots.isEmpty()) {
            Box(
                modifier = Modifier
                    .fillMaxWidth()
                    .padding(vertical = 32.dp),
                contentAlignment = Alignment.Center,
            ) {
                Text("Loading spots…", style = MaterialTheme.typography.bodyMedium, color = SlateSubtle)
            }
        } else if (spots.isEmpty()) {
            Column(
                modifier = Modifier
                    .fillMaxWidth()
                    .padding(vertical = 28.dp),
                horizontalAlignment = Alignment.CenterHorizontally,
                verticalArrangement = Arrangement.spacedBy(8.dp),
            ) {
                Text(
                    text = if (totalCount == 0) {
                        "Tap the map, search a place, or share a GPX route."
                    } else {
                        "No matching spots"
                    },
                    style = MaterialTheme.typography.bodyMedium,
                    color = SlateMuted,
                )
                if (totalCount > 0) {
                    TextButton(
                        onClick = {
                            onFilterQueryChange("")
                            onListFilterChange(null)
                            onVisitFilterChange(VisitFilter.ALL)
                        },
                    ) {
                        Text("Clear filters", color = ForestGreen)
                    }
                }
            }
        } else {
            LazyColumn(
                modifier = Modifier
                    .fillMaxWidth()
                    .navigationBarsPadding()
                    .padding(bottom = 16.dp),
            ) {
                items(spots, key = { it.id }) { spot ->
                    SpotRow(spot = spot, onClick = { onSelectSpot(spot.id) })
                    HorizontalDivider(color = BorderLight.copy(alpha = 0.7f))
                }
            }
        }
    }
}

@Composable
private fun SpotRow(
    spot: SpotSummary,
    onClick: () -> Unit,
) {
    val visited = spot.visitCount > 0

    Row(
        modifier = Modifier
            .fillMaxWidth()
            .clickable(onClick = onClick)
            .padding(vertical = 13.dp),
        horizontalArrangement = Arrangement.spacedBy(12.dp),
        verticalAlignment = Alignment.CenterVertically,
    ) {
        Column(
            modifier = Modifier.weight(1f),
            verticalArrangement = Arrangement.spacedBy(3.dp),
        ) {
            Row(
                verticalAlignment = Alignment.CenterVertically,
                horizontalArrangement = Arrangement.spacedBy(6.dp),
            ) {
                Text(
                    text = spot.title,
                    style = MaterialTheme.typography.titleMedium,
                    color = SlateInk,
                    maxLines = 1,
                    overflow = TextOverflow.Ellipsis,
                    modifier = Modifier.weight(1f, fill = false),
                )
                spot.lastRating?.let { rating ->
                    Row(
                        verticalAlignment = Alignment.CenterVertically,
                        horizontalArrangement = Arrangement.spacedBy(2.dp),
                    ) {
                        Icon(
                            imageVector = Icons.Filled.Star,
                            contentDescription = null,
                            tint = DraftAmber,
                            modifier = Modifier.size(13.dp),
                        )
                        Text(
                            text = "$rating",
                            style = MaterialTheme.typography.labelMedium,
                            color = SlateMuted,
                        )
                    }
                }
            }

            Row(
                verticalAlignment = Alignment.CenterVertically,
                horizontalArrangement = Arrangement.spacedBy(5.dp),
            ) {
                if (visited) {
                    Icon(
                        imageVector = Icons.Outlined.Check,
                        contentDescription = null,
                        tint = ForestGreen,
                        modifier = Modifier.size(13.dp),
                    )
                    Text(
                        text = "Visited",
                        style = MaterialTheme.typography.labelMedium,
                        color = ForestGreen,
                    )
                } else {
                    Icon(
                        imageVector = Icons.Outlined.Place,
                        contentDescription = null,
                        tint = SlateSubtle,
                        modifier = Modifier.size(13.dp),
                    )
                    Text(
                        text = "To explore",
                        style = MaterialTheme.typography.labelMedium,
                        color = SlateSubtle,
                    )
                }
                spot.locationLabel?.takeIf { it.isNotBlank() }?.let { loc ->
                    Text("·", style = MaterialTheme.typography.labelMedium, color = SlateSubtle)
                    Text(
                        text = loc,
                        style = MaterialTheme.typography.bodySmall,
                        color = SlateMuted,
                        maxLines = 1,
                        overflow = TextOverflow.Ellipsis,
                    )
                }
            }

            if (spot.trackCount > 0 && spot.primaryDistanceM != null) {
                val statsText = buildString {
                    append(formatTrackDistance(spot.primaryDistanceM))
                    spot.primaryElevationGainM?.let { gain ->
                        append(" · +${formatTrackElevation(gain)}")
                    }
                    if (spot.trackCount > 1) {
                        append(" · ${spot.trackCount} routes")
                    }
                }
                Text(
                    text = statsText,
                    style = MaterialTheme.typography.labelMedium.copy(fontFeatureSettings = "tnum"),
                    color = ForestGreen,
                    maxLines = 1,
                    overflow = TextOverflow.Ellipsis,
                )
            } else {
                spot.summary?.takeIf { it.isNotBlank() }?.let { summary ->
                    Text(
                        text = summary,
                        style = MaterialTheme.typography.bodySmall,
                        color = SlateSubtle,
                        maxLines = 1,
                        overflow = TextOverflow.Ellipsis,
                    )
                }
            }
        }

        spot.primaryPreviewCoords?.takeIf { it.size >= 2 }?.let { coords ->
            RouteTraceCanvas(coords = coords, latitude = spot.lat)
        }
    }
}

@Composable
fun ListManagerDialog(
    lists: List<TrailList>,
    onCreateList: suspend (String) -> Boolean,
    onRenameList: suspend (String, String) -> Boolean,
    onDeleteList: (String) -> Unit,
    onDismiss: () -> Unit,
) {
    val scope = rememberCoroutineScope()
    var newName by remember { mutableStateOf("") }
    var editingId by remember { mutableStateOf<String?>(null) }
    var editingName by remember { mutableStateOf("") }
    var submitting by remember { mutableStateOf(false) }

    AlertDialog(
        onDismissRequest = onDismiss,
        containerColor = SurfaceCanvas,
        title = { Text("Lists", fontWeight = FontWeight.SemiBold) },
        text = {
            Column(
                modifier = Modifier
                    .heightIn(max = 360.dp)
                    .verticalScroll(rememberScrollState()),
                verticalArrangement = Arrangement.spacedBy(12.dp),
            ) {
                Row(
                    horizontalArrangement = Arrangement.spacedBy(8.dp),
                    verticalAlignment = Alignment.CenterVertically,
                ) {
                    OutlinedTextField(
                        value = newName,
                        onValueChange = { newName = it },
                        placeholder = { Text("New list") },
                        singleLine = true,
                        modifier = Modifier.weight(1f),
                    )
                    TextButton(
                        onClick = {
                            if (newName.isBlank() || submitting) return@TextButton
                            submitting = true
                            scope.launch {
                                try {
                                    if (onCreateList(newName)) {
                                        newName = ""
                                    }
                                } finally {
                                    submitting = false
                                }
                            }
                        },
                        enabled = newName.isNotBlank() && !submitting,
                    ) {
                        Text("Add")
                    }
                }

                lists.forEach { list ->
                    if (editingId == list.id) {
                        Row(
                            verticalAlignment = Alignment.CenterVertically,
                            horizontalArrangement = Arrangement.spacedBy(6.dp),
                        ) {
                            OutlinedTextField(
                                value = editingName,
                                onValueChange = { editingName = it },
                                singleLine = true,
                                modifier = Modifier.weight(1f),
                            )
                            TextButton(
                                onClick = {
                                    if (editingName.isBlank() || submitting) return@TextButton
                                    submitting = true
                                    scope.launch {
                                        try {
                                            if (onRenameList(list.id, editingName)) {
                                                editingId = null
                                            }
                                        } finally {
                                            submitting = false
                                        }
                                    }
                                },
                                enabled = editingName.isNotBlank() && !submitting,
                            ) {
                                Text("Save")
                            }
                        }
                    } else {
                        Row(
                            modifier = Modifier.fillMaxWidth(),
                            verticalAlignment = Alignment.CenterVertically,
                            horizontalArrangement = Arrangement.SpaceBetween,
                        ) {
                            Column(modifier = Modifier.weight(1f)) {
                                Text(
                                    text = list.name,
                                    style = MaterialTheme.typography.bodyMedium,
                                    fontWeight = FontWeight.Medium,
                                )
                                Text(
                                    text = "${list.spotCount} ${if (list.spotCount == 1) "spot" else "spots"}",
                                    style = MaterialTheme.typography.bodySmall,
                                    color = SlateSubtle,
                                )
                            }
                            Row {
                                IconButton(onClick = {
                                    editingId = list.id
                                    editingName = list.name
                                }) {
                                    Icon(
                                        imageVector = Icons.Outlined.Edit,
                                        contentDescription = "Rename ${list.name}",
                                        tint = SlateMuted,
                                    )
                                }
                                IconButton(onClick = { onDeleteList(list.id) }) {
                                    Icon(
                                        imageVector = Icons.Outlined.DeleteOutline,
                                        contentDescription = "Delete ${list.name}",
                                        tint = DangerRed,
                                    )
                                }
                            }
                        }
                    }
                }
            }
        },
        confirmButton = {
            TextButton(onClick = onDismiss) { Text("Done") }
        },
    )
}
