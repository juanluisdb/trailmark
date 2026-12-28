package com.trailmark.app.ui

import androidx.compose.foundation.gestures.detectHorizontalDragGestures
import androidx.compose.foundation.gestures.detectTapGestures
import androidx.compose.foundation.horizontalScroll
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.IntrinsicSize
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.Spacer
import androidx.compose.foundation.layout.fillMaxHeight
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.height
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.size
import androidx.compose.foundation.rememberScrollState
import androidx.compose.material.icons.Icons
import androidx.compose.material.icons.outlined.Add
import androidx.compose.material.icons.outlined.Check
import androidx.compose.material.icons.outlined.DeleteOutline
import androidx.compose.material.icons.outlined.Edit
import androidx.compose.material3.AlertDialog
import androidx.compose.material3.Button
import androidx.compose.material3.FilterChip
import androidx.compose.material3.FilterChipDefaults
import androidx.compose.material3.HorizontalDivider
import androidx.compose.material3.Icon
import androidx.compose.material3.IconButton
import androidx.compose.material3.MaterialTheme
import androidx.compose.material3.OutlinedButton
import androidx.compose.material3.OutlinedTextField
import androidx.compose.material3.Text
import androidx.compose.material3.TextButton
import androidx.compose.material3.VerticalDivider
import androidx.compose.runtime.Composable
import androidx.compose.runtime.DisposableEffect
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.rememberCoroutineScope
import androidx.compose.runtime.rememberUpdatedState
import androidx.compose.runtime.setValue
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.drawWithCache
import androidx.compose.ui.geometry.Offset
import androidx.compose.ui.graphics.Brush
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.graphics.Path
import androidx.compose.ui.graphics.PathEffect
import androidx.compose.ui.graphics.StrokeCap
import androidx.compose.ui.graphics.StrokeJoin
import androidx.compose.ui.graphics.drawscope.Stroke
import androidx.compose.ui.input.pointer.pointerInput
import androidx.compose.ui.semantics.contentDescription
import androidx.compose.ui.semantics.semantics
import androidx.compose.ui.text.font.FontFamily
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.text.style.TextOverflow
import androidx.compose.ui.unit.dp
import androidx.compose.ui.unit.sp
import com.trailmark.app.data.SpotTrack
import com.trailmark.app.data.TrackPoint
import com.trailmark.app.data.Visit
import com.trailmark.app.domain.ElevationScrubReading
import com.trailmark.app.domain.findTrackPointAtFraction
import com.trailmark.app.ui.theme.BorderLight
import com.trailmark.app.ui.theme.DangerRed
import com.trailmark.app.ui.theme.ForestGreen
import com.trailmark.app.ui.theme.SlateInk
import com.trailmark.app.ui.theme.SlateMuted
import com.trailmark.app.ui.theme.SlateSubtle
import com.trailmark.app.ui.theme.SurfaceCanvas
import com.trailmark.app.ui.theme.TrailRust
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

fun formatElevationRange(minEle: Double, maxEle: Double): String {
    val lo = minEle.roundToInt()
    val hi = maxEle.roundToInt()
    return when {
        lo == hi -> "$lo m"
        lo < 0 -> "$lo to $hi m"
        else -> "$lo–$hi m"
    }
}

@Composable
fun TrackSection(
    spotId: String,
    spotTitle: String,
    tracks: List<SpotTrack>,
    visits: List<Visit>,
    activeTrackId: String?,
    uploading: Boolean,
    onSelectTrack: (String) -> Unit,
    onScrubPoint: (TrackPoint?) -> Unit,
    onPickGpxFile: () -> Unit,
    onRenameTrack: suspend (trackId: String, name: String) -> Boolean,
    onDeleteTrack: (SpotTrack) -> Unit,
) {
    val scope = rememberCoroutineScope()
    var editingId by remember(spotId) { mutableStateOf<String?>(null) }
    var editName by remember(spotId) { mutableStateOf("") }
    var savingName by remember(spotId) { mutableStateOf(false) }
    var pendingDeleteTrack by remember(spotId) { mutableStateOf<SpotTrack?>(null) }

    val activeTrack = tracks.firstOrNull { it.id == activeTrackId } ?: tracks.firstOrNull() ?: return
    val visitCountByTrack = remember(visits) {
        visits.mapNotNull { it.trackId }.groupingBy { it }.eachCount()
    }
    val activeVisits = visitCountByTrack[activeTrack.id] ?: 0
    val showTrackName = tracks.size > 1 ||
        !activeTrack.name.trim().equals(spotTitle.trim(), ignoreCase = true)

    Column(
        modifier = Modifier.fillMaxWidth(),
        verticalArrangement = Arrangement.spacedBy(10.dp),
    ) {
        HorizontalDivider(color = BorderLight)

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

        Row(
            modifier = Modifier
                .fillMaxWidth()
                .height(IntrinsicSize.Min),
            verticalAlignment = Alignment.CenterVertically,
        ) {
            MetricColumn(
                label = "Distance",
                value = formatTrackDistance(activeTrack.distanceM),
                modifier = Modifier
                    .weight(1f)
                    .padding(end = 10.dp),
            )
            VerticalDivider(color = BorderLight, modifier = Modifier.fillMaxHeight())
            MetricColumn(
                label = "Ascent",
                value = activeTrack.elevationGainM?.let { "+${formatTrackElevation(it)}" } ?: "—",
                modifier = Modifier
                    .weight(1f)
                    .padding(horizontal = 10.dp),
            )
            VerticalDivider(color = BorderLight, modifier = Modifier.fillMaxHeight())
            MetricColumn(
                label = if (activeTrack.maxEleM != null) "High point" else "Loss",
                value = when {
                    activeTrack.maxEleM != null -> formatTrackElevation(activeTrack.maxEleM)
                    activeTrack.elevationLossM != null -> "-${formatTrackElevation(activeTrack.elevationLossM)}"
                    else -> "—"
                },
                modifier = Modifier
                    .weight(1f)
                    .padding(start = 10.dp),
            )
        }

        ElevationProfileCanvas(
            trackId = activeTrack.id,
            points = activeTrack.detailPoints,
            onScrubPoint = onScrubPoint,
        )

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
                    if (showTrackName) {
                        Text(
                            text = activeTrack.name,
                            style = MaterialTheme.typography.bodySmall,
                            fontWeight = FontWeight.Medium,
                            color = SlateInk,
                            maxLines = 1,
                            overflow = TextOverflow.Ellipsis,
                        )
                    }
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
                        style = MaterialTheme.typography.labelMedium,
                        color = if (activeVisits > 0) ForestGreen else SlateSubtle,
                        maxLines = 1,
                        overflow = TextOverflow.Ellipsis,
                    )
                }
                Row(verticalAlignment = Alignment.CenterVertically) {
                    IconButton(
                        onClick = {
                            editName = activeTrack.name
                            editingId = activeTrack.id
                        },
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
                    ) {
                        Icon(
                            imageVector = Icons.Outlined.DeleteOutline,
                            contentDescription = "Remove ${activeTrack.name}",
                            tint = SlateMuted,
                            modifier = Modifier.size(18.dp),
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
                        Text(
                            text = if (uploading) "Uploading…" else "GPX",
                            maxLines = 1,
                        )
                    }
                }
            }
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
private fun MetricColumn(
    label: String,
    value: String,
    modifier: Modifier = Modifier,
) {
    Column(modifier = modifier) {
        Text(
            text = label,
            style = MaterialTheme.typography.labelSmall,
            color = SlateSubtle,
            maxLines = 1,
        )
        Spacer(modifier = Modifier.height(2.dp))
        Text(
            text = value,
            style = MaterialTheme.typography.titleMedium.copy(
                fontSize = 18.sp,
                lineHeight = 22.sp,
                fontWeight = FontWeight.SemiBold,
                fontFeatureSettings = "tnum",
            ),
            color = SlateInk,
            maxLines = 1,
            overflow = TextOverflow.Ellipsis,
        )
    }
}

@Composable
private fun ElevationProfileCanvas(
    trackId: String,
    points: List<TrackPoint>,
    onScrubPoint: (TrackPoint?) -> Unit,
) {
    val elePoints = remember(points) {
        points.filter { it.eleM != null && it.eleM.isFinite() }
    }
    val currentElePoints by rememberUpdatedState(elePoints)
    val currentOnScrub by rememberUpdatedState(onScrubPoint)
    var activeScrub by remember(trackId) { mutableStateOf<ElevationScrubReading?>(null) }

    DisposableEffect(trackId) {
        onDispose { currentOnScrub(null) }
    }

    if (elePoints.size < 2) return

    val minEle = remember(elePoints) { elePoints.minOf { it.eleM!! } }
    val maxEle = remember(elePoints) { elePoints.maxOf { it.eleM!! } }
    val startDist = remember(elePoints) { elePoints.first().distM }
    val distSpan = remember(elePoints) { max(elePoints.last().distM - elePoints.first().distM, 1.0) }
    val eleSpan = remember(minEle, maxEle) { max(maxEle - minEle, 20.0) }

    fun updateScrub(xPx: Float, widthPx: Int) {
        if (widthPx <= 0) return
        val reading = findTrackPointAtFraction(currentElePoints, xPx / widthPx.toFloat())
        activeScrub = reading
        currentOnScrub(reading?.point)
    }

    val chartA11yDescription = activeScrub?.let { r ->
        val grade = r.gradePct?.let { g -> if (g > 0) ", plus $g percent grade" else ", $g percent grade" }.orEmpty()
        "Elevation profile, ${formatTrackDistance(r.distM)}, ${formatTrackElevation(r.eleM)}$grade"
    } ?: "Elevation profile, ${formatElevationRange(minEle, maxEle)}"

    Column(modifier = Modifier.fillMaxWidth()) {
        Row(
            modifier = Modifier.fillMaxWidth(),
            horizontalArrangement = Arrangement.SpaceBetween,
            verticalAlignment = Alignment.CenterVertically,
        ) {
            Text(
                text = "Elevation",
                style = MaterialTheme.typography.labelSmall,
                color = SlateSubtle,
            )
            val reading = activeScrub
            if (reading != null) {
                val gradeText = reading.gradePct?.let { g ->
                    if (g > 0) " · +$g%" else " · $g%"
                }.orEmpty()
                Text(
                    text = "${formatTrackDistance(reading.distM)} · ${formatTrackElevation(reading.eleM)}$gradeText",
                    style = MaterialTheme.typography.labelSmall.copy(
                        fontFeatureSettings = "tnum",
                        fontWeight = FontWeight.Medium,
                    ),
                    fontFamily = FontFamily.Monospace,
                    color = TrailRust,
                )
            } else {
                Text(
                    text = formatElevationRange(minEle, maxEle),
                    style = MaterialTheme.typography.labelSmall.copy(fontFeatureSettings = "tnum"),
                    fontFamily = FontFamily.Monospace,
                    color = SlateSubtle,
                )
            }
        }
        Spacer(modifier = Modifier.height(6.dp))
        Box(
            modifier = Modifier
                .fillMaxWidth()
                .height(84.dp)
                .semantics { contentDescription = chartA11yDescription }
                .pointerInput(trackId) {
                    detectHorizontalDragGestures(
                        onDragStart = { offset -> updateScrub(offset.x, size.width) },
                        onDragEnd = {
                            activeScrub = null
                            currentOnScrub(null)
                        },
                        onDragCancel = {
                            activeScrub = null
                            currentOnScrub(null)
                        },
                        onHorizontalDrag = { change, _ ->
                            change.consume()
                            updateScrub(change.position.x, size.width)
                        },
                    )
                }
                .pointerInput(trackId) {
                    detectTapGestures(
                        onTap = { offset ->
                            if (activeScrub != null) {
                                activeScrub = null
                                currentOnScrub(null)
                            } else {
                                updateScrub(offset.x, size.width)
                            }
                        },
                    )
                }
                .drawWithCache {
                    val topPad = 4.dp.toPx()
                    val plotHeight = max(1f, size.height - topPad - 2.dp.toPx())
                    val linePath = Path()
                    val fillPath = Path()
                    var lastX = 0f
                    elePoints.forEachIndexed { idx, pt ->
                        val x = (((pt.distM - startDist) / distSpan) * size.width).toFloat()
                        lastX = x
                        val y = ((1.0 - (pt.eleM!! - minEle) / eleSpan) * plotHeight).toFloat() + topPad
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

                    val fillBrush = Brush.verticalGradient(
                        colors = listOf(
                            TrailRust.copy(alpha = 0.22f),
                            TrailRust.copy(alpha = 0.02f),
                        ),
                    )
                    val lineStroke = Stroke(
                        width = 2.dp.toPx(),
                        cap = StrokeCap.Round,
                        join = StrokeJoin.Round,
                    )
                    val dashEffect = PathEffect.dashPathEffect(floatArrayOf(6f, 6f), 0f)
                    val baselineStroke = 1.dp.toPx()
                    val scrubOuterRadius = 5.5.dp.toPx()
                    val scrubInnerRadius = 3.5.dp.toPx()

                    onDrawBehind {
                        drawLine(
                            color = BorderLight,
                            start = Offset(0f, size.height),
                            end = Offset(size.width, size.height),
                            strokeWidth = baselineStroke,
                        )
                        drawPath(path = fillPath, brush = fillBrush)
                        drawPath(path = linePath, color = TrailRust, style = lineStroke)

                        val reading = activeScrub
                        if (reading != null) {
                            val sx = (((reading.distM - startDist) / distSpan) * size.width).toFloat()
                            val sy = ((1.0 - (reading.eleM - minEle) / eleSpan) * plotHeight).toFloat() + topPad
                            drawLine(
                                color = TrailRust.copy(alpha = 0.55f),
                                start = Offset(sx, 0f),
                                end = Offset(sx, size.height),
                                strokeWidth = 1.25.dp.toPx(),
                                pathEffect = dashEffect,
                            )
                            drawCircle(
                                color = SurfaceCanvas,
                                radius = scrubOuterRadius,
                                center = Offset(sx, sy),
                            )
                            drawCircle(
                                color = TrailRust,
                                radius = scrubInnerRadius,
                                center = Offset(sx, sy),
                            )
                        }
                    }
                },
        )
    }
}
