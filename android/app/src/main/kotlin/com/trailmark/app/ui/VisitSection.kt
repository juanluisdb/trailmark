package com.trailmark.app.ui

import androidx.compose.foundation.clickable
import androidx.compose.foundation.horizontalScroll
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.PaddingValues
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.Spacer
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.size
import androidx.compose.foundation.rememberScrollState
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.material.icons.Icons
import androidx.compose.material.icons.filled.Star
import androidx.compose.material.icons.outlined.Add
import androidx.compose.material.icons.outlined.Check
import androidx.compose.material.icons.outlined.DeleteOutline
import androidx.compose.material.icons.outlined.Edit
import androidx.compose.material.icons.outlined.Route
import androidx.compose.material.icons.outlined.StarOutline
import androidx.compose.material3.Button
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
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.rememberCoroutineScope
import androidx.compose.runtime.setValue
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.text.style.TextOverflow
import androidx.compose.ui.unit.dp
import com.trailmark.app.data.SpotTrack
import com.trailmark.app.data.Visit
import com.trailmark.app.ui.theme.BorderLight
import com.trailmark.app.ui.theme.DraftAmber
import com.trailmark.app.ui.theme.ForestGreen
import com.trailmark.app.ui.theme.ForestGreenSoft
import com.trailmark.app.ui.theme.SlateInk
import com.trailmark.app.ui.theme.SlateMuted
import com.trailmark.app.ui.theme.SlateSubtle
import com.trailmark.app.ui.theme.SurfaceMuted
import kotlinx.coroutines.launch
import java.time.LocalDate

@Composable
fun VisitSection(
    spotId: String,
    visits: List<Visit>,
    tracks: List<SpotTrack>,
    activeTrackId: String?,
    showAddForm: Boolean,
    markingVisited: Boolean,
    onShowAddFormChange: (Boolean) -> Unit,
    onMarkBeenHere: () -> Unit,
    onSelectTrack: (String) -> Unit,
    onAddVisit: suspend (visitedOn: String?, trackId: String?, rating: Int?, notes: String) -> Boolean,
    onUpdateVisit: suspend (visitId: String, visitedOn: String?, trackId: String?, rating: Int?, notes: String) -> Boolean,
    onDeleteVisit: (Visit) -> Unit,
) {
    var editingVisitId by remember(spotId) { mutableStateOf<String?>(null) }
    val trackById = remember(tracks) { tracks.associateBy { it.id } }
    val defaultTrackId = when {
        tracks.size == 1 -> tracks.first().id
        tracks.size > 1 -> activeTrackId ?: tracks.first().id
        else -> null
    }

    Column(verticalArrangement = Arrangement.spacedBy(12.dp)) {
        HorizontalDivider(color = BorderLight)

        Row(
            modifier = Modifier.fillMaxWidth(),
            horizontalArrangement = Arrangement.SpaceBetween,
            verticalAlignment = Alignment.CenterVertically,
        ) {
            Text(
                text = "Journal",
                style = MaterialTheme.typography.titleMedium,
                color = SlateInk,
            )
            if (visits.isNotEmpty() || showAddForm) {
                TextButton(
                    onClick = {
                        editingVisitId = null
                        onShowAddFormChange(!showAddForm)
                    },
                ) {
                    Icon(
                        imageVector = Icons.Outlined.Add,
                        contentDescription = null,
                        modifier = Modifier.size(16.dp),
                    )
                    Spacer(modifier = Modifier.size(4.dp))
                    Text(
                        text = if (showAddForm) "Close" else "Log visit",
                        maxLines = 1,
                    )
                }
            }
        }

        if (visits.isEmpty() && !showAddForm) {
            Row(
                modifier = Modifier.fillMaxWidth(),
                horizontalArrangement = Arrangement.spacedBy(8.dp),
            ) {
                OutlinedButton(
                    onClick = onMarkBeenHere,
                    enabled = !markingVisited,
                    contentPadding = PaddingValues(horizontal = 12.dp, vertical = 10.dp),
                    modifier = Modifier.weight(1f),
                ) {
                    Icon(
                        imageVector = Icons.Outlined.Check,
                        contentDescription = null,
                        modifier = Modifier.size(16.dp),
                    )
                    Spacer(modifier = Modifier.size(6.dp))
                    Text(
                        text = if (markingVisited) "Saving…" else "Been here",
                        maxLines = 1,
                        overflow = TextOverflow.Ellipsis,
                    )
                }
                Button(
                    onClick = {
                        editingVisitId = null
                        onShowAddFormChange(true)
                    },
                    contentPadding = PaddingValues(horizontal = 12.dp, vertical = 10.dp),
                    modifier = Modifier.weight(1f),
                ) {
                    Icon(
                        imageVector = Icons.Outlined.Add,
                        contentDescription = null,
                        modifier = Modifier.size(16.dp),
                    )
                    Spacer(modifier = Modifier.size(6.dp))
                    Text(
                        text = "Log visit",
                        maxLines = 1,
                        overflow = TextOverflow.Ellipsis,
                    )
                }
            }
        }

        if (showAddForm) {
            val today = remember(spotId, showAddForm) { LocalDate.now().toString() }
            VisitEditorCard(
                editorKey = "add:$spotId",
                tracks = tracks,
                initialDate = today,
                initialTrackId = defaultTrackId,
                initialRating = null,
                initialNotes = "",
                submitLabel = "Save visit",
                onSubmit = { date, trackId, rating, notes ->
                    val ok = onAddVisit(date, trackId, rating, notes)
                    if (ok) onShowAddFormChange(false)
                    ok
                },
                onCancel = { onShowAddFormChange(false) },
            )
        }

        visits.forEachIndexed { index, visit ->
            if (index > 0) {
                HorizontalDivider(color = BorderLight.copy(alpha = 0.7f))
            }
            if (editingVisitId == visit.id) {
                VisitEditorCard(
                    editorKey = "edit:${visit.id}",
                    tracks = tracks,
                    initialDate = visit.visitedOn.orEmpty(),
                    initialTrackId = visit.trackId,
                    initialRating = visit.rating,
                    initialNotes = visit.notes,
                    submitLabel = "Save changes",
                    onSubmit = { date, trackId, rating, notes ->
                        val ok = onUpdateVisit(visit.id, date, trackId, rating, notes)
                        if (ok) editingVisitId = null
                        ok
                    },
                    onCancel = { editingVisitId = null },
                )
            } else {
                val linkedTrack = visit.trackId?.let { trackById[it] }
                Column(
                    modifier = Modifier.fillMaxWidth(),
                    verticalArrangement = Arrangement.spacedBy(6.dp),
                ) {
                    Row(
                        modifier = Modifier.fillMaxWidth(),
                        horizontalArrangement = Arrangement.SpaceBetween,
                        verticalAlignment = Alignment.CenterVertically,
                    ) {
                        Row(
                            verticalAlignment = Alignment.CenterVertically,
                            horizontalArrangement = Arrangement.spacedBy(8.dp),
                            modifier = Modifier.weight(1f),
                        ) {
                            if (visit.visitedOn == null) {
                                Row(
                                    verticalAlignment = Alignment.CenterVertically,
                                    horizontalArrangement = Arrangement.spacedBy(4.dp),
                                ) {
                                    Icon(
                                        imageVector = Icons.Outlined.Check,
                                        contentDescription = null,
                                        tint = ForestGreen,
                                        modifier = Modifier.size(14.dp),
                                    )
                                    Text(
                                        text = "Visited",
                                        style = MaterialTheme.typography.labelLarge,
                                        fontWeight = FontWeight.SemiBold,
                                        color = SlateMuted,
                                    )
                                }
                            } else {
                                Text(
                                    text = visit.visitedOn,
                                    style = MaterialTheme.typography.labelLarge,
                                    fontWeight = FontWeight.Medium,
                                    color = SlateMuted,
                                )
                            }
                            visit.rating?.let { r ->
                                Row(verticalAlignment = Alignment.CenterVertically) {
                                    repeat(r) {
                                        Icon(
                                            imageVector = Icons.Filled.Star,
                                            contentDescription = null,
                                            tint = DraftAmber,
                                            modifier = Modifier.size(14.dp),
                                        )
                                    }
                                }
                            }
                        }
                        Row {
                            IconButton(
                                onClick = {
                                    onShowAddFormChange(false)
                                    editingVisitId = visit.id
                                },
                                modifier = Modifier.size(34.dp),
                            ) {
                                Icon(
                                    imageVector = Icons.Outlined.Edit,
                                    contentDescription = "Edit visit",
                                    tint = SlateSubtle,
                                    modifier = Modifier.size(17.dp),
                                )
                            }
                            IconButton(
                                onClick = { onDeleteVisit(visit) },
                                modifier = Modifier.size(34.dp),
                            ) {
                                Icon(
                                    imageVector = Icons.Outlined.DeleteOutline,
                                    contentDescription = "Delete visit",
                                    tint = SlateSubtle,
                                    modifier = Modifier.size(17.dp),
                                )
                            }
                        }
                    }
                    if (linkedTrack != null) {
                        Surface(
                            shape = RoundedCornerShape(999.dp),
                            color = ForestGreenSoft,
                            modifier = Modifier.clickable { onSelectTrack(linkedTrack.id) },
                        ) {
                            Row(
                                modifier = Modifier.padding(horizontal = 8.dp, vertical = 4.dp),
                                verticalAlignment = Alignment.CenterVertically,
                                horizontalArrangement = Arrangement.spacedBy(4.dp),
                            ) {
                                Icon(
                                    imageVector = Icons.Outlined.Route,
                                    contentDescription = null,
                                    tint = ForestGreen,
                                    modifier = Modifier.size(13.dp),
                                )
                                Text(
                                    text = linkedTrack.name,
                                    style = MaterialTheme.typography.labelSmall,
                                    color = ForestGreen,
                                    maxLines = 1,
                                    overflow = TextOverflow.Ellipsis,
                                )
                            }
                        }
                    }
                    if (visit.notes.isNotBlank()) {
                        Text(
                            text = visit.notes,
                            style = MaterialTheme.typography.bodyLarge,
                            color = SlateInk,
                        )
                    }
                }
            }
        }
    }
}

@Composable
private fun VisitEditorCard(
    editorKey: String,
    tracks: List<SpotTrack>,
    initialDate: String,
    initialTrackId: String?,
    initialRating: Int?,
    initialNotes: String,
    submitLabel: String,
    onSubmit: suspend (date: String?, trackId: String?, rating: Int?, notes: String) -> Boolean,
    onCancel: () -> Unit,
) {
    val scope = rememberCoroutineScope()
    var date by remember(editorKey) { mutableStateOf(initialDate) }
    var trackId by remember(editorKey) { mutableStateOf(initialTrackId) }
    var rating by remember(editorKey) { mutableStateOf(initialRating) }
    var notes by remember(editorKey) { mutableStateOf(initialNotes) }
    var submitting by remember(editorKey) { mutableStateOf(false) }

    val dateValid = remember(date) {
        val trimmed = date.trim()
        trimmed.isEmpty() || runCatching { LocalDate.parse(trimmed) }.isSuccess
    }

    Surface(
        shape = RoundedCornerShape(14.dp),
        color = SurfaceMuted,
        modifier = Modifier.fillMaxWidth(),
    ) {
        Column(
            modifier = Modifier.padding(12.dp),
            verticalArrangement = Arrangement.spacedBy(10.dp),
        ) {
            Row(
                verticalAlignment = Alignment.CenterVertically,
                horizontalArrangement = Arrangement.spacedBy(8.dp),
            ) {
                OutlinedTextField(
                    value = date,
                    onValueChange = { date = it },
                    label = { Text("Date") },
                    placeholder = { Text("YYYY-MM-DD") },
                    isError = !dateValid,
                    singleLine = true,
                    modifier = Modifier.weight(1f),
                )
                if (date.isNotBlank()) {
                    TextButton(onClick = { date = "" }) { Text("Clear") }
                }
            }

            if (tracks.size == 1) {
                val only = tracks.first()
                Row(
                    verticalAlignment = Alignment.CenterVertically,
                    horizontalArrangement = Arrangement.spacedBy(8.dp),
                ) {
                    Text("Route", style = MaterialTheme.typography.labelMedium, color = SlateMuted)
                    FilterChip(
                        selected = trackId == only.id,
                        onClick = { trackId = if (trackId == only.id) null else only.id },
                        label = {
                            Text(
                                text = if (trackId == only.id) only.name else "Place only",
                                maxLines = 1,
                                overflow = TextOverflow.Ellipsis,
                            )
                        },
                        colors = FilterChipDefaults.filterChipColors(
                            selectedContainerColor = ForestGreen,
                            selectedLabelColor = Color.White,
                        ),
                    )
                }
            } else if (tracks.size > 1) {
                Column(verticalArrangement = Arrangement.spacedBy(4.dp)) {
                    Text("Route hiked", style = MaterialTheme.typography.labelMedium, color = SlateMuted)
                    Row(
                        modifier = Modifier.horizontalScroll(rememberScrollState()),
                        horizontalArrangement = Arrangement.spacedBy(6.dp),
                    ) {
                        tracks.forEach { track ->
                            FilterChip(
                                selected = trackId == track.id,
                                onClick = { trackId = track.id },
                                label = {
                                    Text(track.name, maxLines = 1, overflow = TextOverflow.Ellipsis)
                                },
                                colors = FilterChipDefaults.filterChipColors(
                                    selectedContainerColor = ForestGreen,
                                    selectedLabelColor = Color.White,
                                ),
                            )
                        }
                        FilterChip(
                            selected = trackId == null,
                            onClick = { trackId = null },
                            label = { Text("Place only") },
                            colors = FilterChipDefaults.filterChipColors(
                                selectedContainerColor = SlateInk,
                                selectedLabelColor = Color.White,
                            ),
                        )
                    }
                }
            }

            Row(
                verticalAlignment = Alignment.CenterVertically,
                horizontalArrangement = Arrangement.spacedBy(4.dp),
            ) {
                Text(
                    text = "Rating",
                    style = MaterialTheme.typography.labelMedium,
                    color = SlateMuted,
                    modifier = Modifier.padding(end = 4.dp),
                )
                for (star in 1..5) {
                    val active = rating != null && star <= rating!!
                    IconButton(
                        onClick = { rating = if (rating == star) null else star },
                        modifier = Modifier.size(36.dp),
                    ) {
                        Icon(
                            imageVector = if (active) Icons.Filled.Star else Icons.Outlined.StarOutline,
                            contentDescription = "$star stars",
                            tint = if (active) DraftAmber else SlateSubtle,
                        )
                    }
                }
            }
            OutlinedTextField(
                value = notes,
                onValueChange = { notes = it },
                label = { Text("Notes") },
                placeholder = { Text("Conditions, highlights, what you loved…") },
                minLines = 2,
                maxLines = 5,
                modifier = Modifier.fillMaxWidth(),
            )
            Row(
                modifier = Modifier.fillMaxWidth(),
                horizontalArrangement = Arrangement.spacedBy(8.dp),
            ) {
                OutlinedButton(
                    onClick = onCancel,
                    enabled = !submitting,
                    modifier = Modifier.weight(1f),
                ) {
                    Text("Cancel")
                }
                Button(
                    onClick = {
                        if (submitting || !dateValid) return@Button
                        submitting = true
                        scope.launch {
                            try {
                                onSubmit(date.trim().ifEmpty { null }, trackId, rating, notes)
                            } finally {
                                submitting = false
                            }
                        }
                    },
                    enabled = dateValid && !submitting,
                    modifier = Modifier.weight(1f),
                ) {
                    Text(if (submitting) "Saving…" else submitLabel)
                }
            }
        }
    }
}
