package com.trailmark.app.ui

import androidx.compose.foundation.Canvas
import androidx.compose.foundation.background
import androidx.compose.foundation.clickable
import androidx.compose.foundation.horizontalScroll
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.Spacer
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.height
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.size
import androidx.compose.foundation.rememberScrollState
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.material.icons.Icons
import androidx.compose.material.icons.outlined.Add
import androidx.compose.material.icons.outlined.Check
import androidx.compose.material.icons.outlined.DeleteOutline
import androidx.compose.material.icons.outlined.Edit
import androidx.compose.material.icons.outlined.Route
import androidx.compose.material.icons.outlined.UploadFile
import androidx.compose.material3.AlertDialog
import androidx.compose.material3.Button
import androidx.compose.material3.FilterChip
import androidx.compose.material3.FilterChipDefaults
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
import androidx.compose.ui.geometry.Offset
import androidx.compose.ui.graphics.Brush
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.graphics.Path
import androidx.compose.ui.graphics.StrokeCap
import androidx.compose.ui.graphics.StrokeJoin
import androidx.compose.ui.graphics.drawscope.Stroke
import androidx.compose.ui.text.font.FontFamily
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.text.style.TextOverflow
import androidx.compose.ui.unit.dp
import com.trailmark.app.data.SpotTrack
import com.trailmark.app.data.TrackPoint
import com.trailmark.app.data.Visit
import com.trailmark.app.ui.theme.BorderLight
import com.trailmark.app.ui.theme.DangerRed
import com.trailmark.app.ui.theme.ForestGreen
import com.trailmark.app.ui.theme.ForestGreenDark
import com.trailmark.app.ui.theme.SlateInk
import com.trailmark.app.ui.theme.SlateMuted
import com.trailmark.app.ui.theme.SlateSubtle
import com.trailmark.app.ui.theme.SurfaceMuted
import kotlinx.coroutines.launch
import java.util.Locale
import kotlin.math.max
import kotlin.math.roundToInt

fun formatTrackDistance(meters: Double): String {
    if (!meters.isFinite() || meters < 0) return "0 m"
    if (meters < 1000.0) return "${meters.roundToInt()} m"
    val km = meters / 1000.0
    return if (km >= 100.0) "${km.roundToInt()} km" else String.format(Locale.US, "%.1f km", km)
}

fun formatTrackElevation(meters: Double?): String {
    if (meters == null || !meters.isFinite()) return "—"
    return "${meters.roundToInt()} m"
}

@Composable
fun TrackSection(
    spotId: String,
    tracks: List<SpotTrack>,
    visits: List<Visit>,
    activeTrackId: String?,
    uploading: Boolean,
    onSelectTrack: (String) -> Unit,
    onPickGpxFile: () -> Unit,
    onRenameTrack: suspend (trackId: String, name: String) -> Boolean,
    onDeleteTrack: (SpotTrack) -> Unit,
) {
    val scope = rememberCoroutineScope()
    var editingId by remember(spotId) { mutableStateOf<String?>(null) }
    var editName by remember(spotId) { mutableStateOf("") }
    var savingName by remember(spotId) { mutableStateOf(false) }
    var pendingDeleteTrack by remember(spotId) { mutableStateOf<SpotTrack?>(null) }

    val activeTrack = tracks.firstOrNull { it.id == activeTrackId } ?: tracks.firstOrNull()
    val visitCountByTrack = remember(visits) {
        visits.mapNotNull { it.trackId }.groupingBy { it }.eachCount()
    }

    if (activeTrack == null) {
        Surface(
            shape = RoundedCornerShape(12.dp),
            color = SurfaceMuted,
            modifier = Modifier
                .fillMaxWidth()
                .clickable(enabled = !uploading, onClick = onPickGpxFile),
        ) {
            Row(
                modifier = Modifier.padding(horizontal = 14.dp, vertical = 12.dp),
                horizontalArrangement = Arrangement.Center,
                verticalAlignment = Alignment.CenterVertically,
            ) {
                Icon(
                    imageVector = Icons.Outlined.UploadFile,
                    contentDescription = null,
                    tint = ForestGreen,
                    modifier = Modifier.size(18.dp),
                )
                Spacer(modifier = Modifier.size(8.dp))
                Text(
                    text = if (uploading) "Uploading GPX…" else "Attach GPX route",
                    style = MaterialTheme.typography.labelLarge,
                    color = ForestGreen,
                )
            }
        }
        return
    }

    val activeVisits = visitCountByTrack[activeTrack.id] ?: 0

    Surface(
        shape = RoundedCornerShape(14.dp),
        color = Color(0xFFF4F8F5),
        modifier = Modifier.fillMaxWidth(),
    ) {
        Column(
            modifier = Modifier.padding(12.dp),
            verticalArrangement = Arrangement.spacedBy(10.dp),
        ) {
            Row(
                modifier = Modifier.fillMaxWidth(),
                horizontalArrangement = Arrangement.SpaceBetween,
                verticalAlignment = Alignment.CenterVertically,
            ) {
                Row(
                    verticalAlignment = Alignment.CenterVertically,
                    horizontalArrangement = Arrangement.spacedBy(6.dp),
                ) {
                    Icon(
                        imageVector = Icons.Outlined.Route,
                        contentDescription = null,
                        tint = ForestGreenDark,
                        modifier = Modifier.size(18.dp),
                    )
                    Text(
                        text = if (tracks.size == 1) "GPX Route" else "GPX Routes (${tracks.size})",
                        style = MaterialTheme.typography.titleSmall,
                        fontWeight = FontWeight.SemiBold,
                        color = ForestGreenDark,
                    )
                }
                TextButton(
                    onClick = onPickGpxFile,
                    enabled = !uploading,
                ) {
                    Icon(
                        imageVector = Icons.Outlined.Add,
                        contentDescription = null,
                        modifier = Modifier.size(16.dp),
                    )
                    Text(if (uploading) "Uploading…" else "Add GPX")
                }
            }

            if (tracks.size > 1) {
                Row(
                    modifier = Modifier
                        .fillMaxWidth()
                        .horizontalScroll(rememberScrollState()),
                    horizontalArrangement = Arrangement.spacedBy(6.dp),
                ) {
                    tracks.forEach { track ->
                        val selected = track.id == activeTrack.id
                        val count = visitCountByTrack[track.id] ?: 0
                        FilterChip(
                            selected = selected,
                            onClick = {
                                editingId = null
                                onSelectTrack(track.id)
                            },
                            leadingIcon = if (count > 0) {
                                {
                                    Icon(
                                        imageVector = Icons.Outlined.Check,
                                        contentDescription = "Hiked",
                                        modifier = Modifier.size(15.dp),
                                    )
                                }
                            } else {
                                null
                            },
                            label = {
                                Text(
                                    text = "${track.name} · ${formatTrackDistance(track.distanceM)}",
                                    maxLines = 1,
                                    overflow = TextOverflow.Ellipsis,
                                )
                            },
                            colors = FilterChipDefaults.filterChipColors(
                                selectedContainerColor = ForestGreen,
                                selectedLabelColor = Color.White,
                                selectedLeadingIconColor = Color.White,
                            ),
                        )
                    }
                }
            }

            if (editingId == activeTrack.id) {
                Column(verticalArrangement = Arrangement.spacedBy(8.dp)) {
                    OutlinedTextField(
                        value = editName,
                        onValueChange = { editName = it },
                        label = { Text("Route name") },
                        singleLine = true,
                        modifier = Modifier.fillMaxWidth(),
                    )
                    Row(horizontalArrangement = Arrangement.spacedBy(8.dp)) {
                        OutlinedButton(
                            onClick = { editingId = null },
                            enabled = !savingName,
                            modifier = Modifier.weight(1f),
                        ) {
                            Text("Cancel")
                        }
                        Button(
                            onClick = {
                                if (editName.isBlank() || savingName) return@Button
                                savingName = true
                                scope.launch {
                                    try {
                                        if (onRenameTrack(activeTrack.id, editName.trim())) {
                                            editingId = null
                                        }
                                    } finally {
                                        savingName = false
                                    }
                                }
                            },
                            enabled = editName.isNotBlank() && !savingName,
                            modifier = Modifier.weight(1f),
                        ) {
                            Text(if (savingName) "Saving…" else "Save")
                        }
                    }
                }
            } else {
                Row(
                    modifier = Modifier.fillMaxWidth(),
                    horizontalArrangement = Arrangement.SpaceBetween,
                    verticalAlignment = Alignment.CenterVertically,
                ) {
                    Column(modifier = Modifier.weight(1f)) {
                        Text(
                            text = activeTrack.name,
                            style = MaterialTheme.typography.bodyMedium,
                            fontWeight = FontWeight.SemiBold,
                            color = SlateInk,
                            maxLines = 1,
                            overflow = TextOverflow.Ellipsis,
                        )
                        val meta = buildString {
                            append(if (activeTrack.isLoop) "Loop" else "Point-to-point")
                            if (activeTrack.waypoints.isNotEmpty()) {
                                val w = activeTrack.waypoints.size
                                append(" · $w ${if (w == 1) "waypoint" else "waypoints"}")
                            }
                            if (activeVisits > 0) {
                                append(if (activeVisits == 1) " · Hiked" else " · Hiked ${activeVisits}×")
                            }
                        }
                        Text(
                            text = meta,
                            style = MaterialTheme.typography.labelSmall,
                            color = if (activeVisits > 0) ForestGreen else SlateSubtle,
                        )
                    }
                    Row {
                        IconButton(
                            onClick = {
                                editName = activeTrack.name
                                editingId = activeTrack.id
                            },
                            modifier = Modifier.size(34.dp),
                        ) {
                            Icon(
                                imageVector = Icons.Outlined.Edit,
                                contentDescription = "Rename ${activeTrack.name}",
                                tint = SlateMuted,
                                modifier = Modifier.size(18.dp),
                            )
                        }
                        IconButton(
                            onClick = { pendingDeleteTrack = activeTrack },
                            modifier = Modifier.size(34.dp),
                        ) {
                            Icon(
                                imageVector = Icons.Outlined.DeleteOutline,
                                contentDescription = "Remove ${activeTrack.name}",
                                tint = DangerRed,
                                modifier = Modifier.size(18.dp),
                            )
                        }
                    }
                }
            }

            Row(
                modifier = Modifier.fillMaxWidth(),
                horizontalArrangement = Arrangement.spacedBy(8.dp),
            ) {
                TrackStatTile(
                    label = "Distance",
                    value = formatTrackDistance(activeTrack.distanceM),
                    modifier = Modifier.weight(1f),
                )
                TrackStatTile(
                    label = "Gain",
                    value = activeTrack.elevationGainM?.let { "+${formatTrackElevation(it)}" } ?: "—",
                    modifier = Modifier.weight(1f),
                )
                TrackStatTile(
                    label = if (activeTrack.maxEleM != null) "Max ele" else "Loss",
                    value = when {
                        activeTrack.maxEleM != null -> formatTrackElevation(activeTrack.maxEleM)
                        activeTrack.elevationLossM != null -> "-${formatTrackElevation(activeTrack.elevationLossM)}"
                        else -> "—"
                    },
                    modifier = Modifier.weight(1f),
                )
            }

            ElevationProfileCanvas(points = activeTrack.detailPoints)
        }
    }

    pendingDeleteTrack?.let { target ->
        AlertDialog(
            onDismissRequest = { pendingDeleteTrack = null },
            title = { Text("Remove GPX route?") },
            text = {
                Text("\"${target.name}\" will be deleted and unlinked from any visits that referenced it.")
            },
            confirmButton = {
                TextButton(
                    onClick = {
                        pendingDeleteTrack = null
                        onDeleteTrack(target)
                    },
                ) {
                    Text("Remove", color = DangerRed)
                }
            },
            dismissButton = {
                TextButton(onClick = { pendingDeleteTrack = null }) {
                    Text("Cancel")
                }
            },
        )
    }
}

@Composable
private fun TrackStatTile(
    label: String,
    value: String,
    modifier: Modifier = Modifier,
) {
    Column(
        modifier = modifier
            .background(Color.White, RoundedCornerShape(10.dp))
            .padding(horizontal = 10.dp, vertical = 8.dp),
    ) {
        Text(text = label, style = MaterialTheme.typography.labelSmall, color = SlateSubtle)
        Text(
            text = value,
            style = MaterialTheme.typography.bodyMedium,
            fontFamily = FontFamily.Monospace,
            fontWeight = FontWeight.SemiBold,
            color = SlateInk,
        )
    }
}

@Composable
private fun ElevationProfileCanvas(points: List<TrackPoint>) {
    val elePoints = remember(points) {
        points.filter { it.eleM != null && it.eleM.isFinite() }
    }
    if (elePoints.size < 2) {
        Surface(
            shape = RoundedCornerShape(10.dp),
            color = Color.White,
            modifier = Modifier.fillMaxWidth(),
        ) {
            Text(
                text = "No elevation profile in this GPX file.",
                style = MaterialTheme.typography.bodySmall,
                color = SlateSubtle,
                modifier = Modifier.padding(10.dp),
            )
        }
        return
    }

    val minEle = remember(elePoints) { elePoints.minOf { it.eleM!! } }
    val maxEle = remember(elePoints) { elePoints.maxOf { it.eleM!! } }
    val maxDist = remember(elePoints) { max(elePoints.last().distM, 1.0) }

    Surface(
        shape = RoundedCornerShape(10.dp),
        color = Color.White,
        modifier = Modifier.fillMaxWidth(),
    ) {
        Column(modifier = Modifier.padding(horizontal = 10.dp, vertical = 8.dp)) {
            Row(
                modifier = Modifier.fillMaxWidth(),
                horizontalArrangement = Arrangement.SpaceBetween,
            ) {
                Text(
                    text = "Elevation profile",
                    style = MaterialTheme.typography.labelSmall,
                    color = SlateSubtle,
                )
                Text(
                    text = "${minEle.roundToInt()}–${maxEle.roundToInt()} m",
                    style = MaterialTheme.typography.labelSmall,
                    fontFamily = FontFamily.Monospace,
                    color = SlateMuted,
                )
            }
            Spacer(modifier = Modifier.height(6.dp))
            Canvas(
                modifier = Modifier
                    .fillMaxWidth()
                    .height(74.dp),
            ) {
                val eleSpan = max(maxEle - minEle, 20.0)
                val linePath = Path()
                val fillPath = Path()
                var lastX = 0f
                elePoints.forEachIndexed { idx, pt ->
                    val x = ((pt.distM / maxDist) * size.width).toFloat()
                    lastX = x
                    val y = ((1.0 - (pt.eleM!! - minEle) / eleSpan) * (size.height - 6.dp.toPx())).toFloat() + 3.dp.toPx()
                    if (idx == 0) {
                        linePath.moveTo(x, y)
                        fillPath.moveTo(x, size.height)
                        fillPath.lineTo(x, y)
                    } else {
                        linePath.lineTo(x, y)
                        fillPath.lineTo(x, y)
                    }
                }
                fillPath.lineTo(lastX, size.height)
                fillPath.close()

                drawLine(
                    color = BorderLight,
                    start = Offset(0f, size.height),
                    end = Offset(size.width, size.height),
                    strokeWidth = 1.dp.toPx(),
                )
                drawPath(
                    path = fillPath,
                    brush = Brush.verticalGradient(
                        colors = listOf(
                            ForestGreen.copy(alpha = 0.24f),
                            ForestGreen.copy(alpha = 0.02f),
                        ),
                    ),
                )
                drawPath(
                    path = linePath,
                    color = ForestGreen,
                    style = Stroke(
                        width = 2.dp.toPx(),
                        cap = StrokeCap.Round,
                        join = StrokeJoin.Round,
                    ),
                )
            }
        }
    }
}
