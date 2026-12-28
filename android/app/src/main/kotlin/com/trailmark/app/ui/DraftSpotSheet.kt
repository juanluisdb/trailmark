package com.trailmark.app.ui

import androidx.compose.foundation.clickable
import androidx.compose.foundation.horizontalScroll
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.Spacer
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.height
import androidx.compose.foundation.layout.imePadding
import androidx.compose.foundation.layout.navigationBarsPadding
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.size
import androidx.compose.foundation.rememberScrollState
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.foundation.verticalScroll
import androidx.compose.material.icons.Icons
import androidx.compose.material.icons.outlined.Close
import androidx.compose.material.icons.outlined.Link
import androidx.compose.material.icons.outlined.Place
import androidx.compose.material.icons.outlined.Route
import androidx.compose.material.icons.outlined.Search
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
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.rememberCoroutineScope
import androidx.compose.runtime.setValue
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.text.font.FontFamily
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.text.style.TextOverflow
import androidx.compose.ui.unit.dp
import com.trailmark.app.data.SpotSummary
import com.trailmark.app.data.TrailList
import com.trailmark.app.domain.LinkHelpers
import com.trailmark.app.domain.NearbySpots
import com.trailmark.app.ui.theme.BorderLight
import com.trailmark.app.ui.theme.ForestGreen
import com.trailmark.app.ui.theme.ForestGreenDark
import com.trailmark.app.ui.theme.ForestGreenSoft
import com.trailmark.app.ui.theme.SlateInk
import com.trailmark.app.ui.theme.SlateMuted
import com.trailmark.app.ui.theme.SlateSubtle
import com.trailmark.app.ui.theme.SurfaceMuted
import kotlinx.coroutines.launch
import java.util.Locale

@Composable
fun DraftSpotSheetContent(
    draft: DraftSpot,
    lists: List<TrailList>,
    spots: List<SpotSummary>,
    pendingSave: DraftSave?,
    saving: Boolean,
    onSave: suspend (
        title: String,
        locationLabel: String?,
        summary: String,
        listIds: Set<String>,
        initialLink: DraftLinkSeed?,
    ) -> Boolean,
    onAttachToSpot: suspend (spotId: String, trackName: String?) -> Boolean,
    onCancel: () -> Unit,
) {
    val scope = rememberCoroutineScope()
    var title by remember(draft.id) { mutableStateOf(draft.title) }
    var summary by remember(draft.id) { mutableStateOf(draft.summary) }
    var selectedLists by remember(draft.id) { mutableStateOf(draft.listIds) }
    var submitting by remember(draft.id) { mutableStateOf(false) }
    var attachingSpotId by remember(draft.id) { mutableStateOf<String?>(null) }
    var showAllSpotsPicker by remember(draft.id) { mutableStateOf(false) }
    var spotQuery by remember(draft.id) { mutableStateOf("") }

    val isSubmitting = submitting || saving || attachingSpotId != null
    val canEdit = !isSubmitting && pendingSave == null
    val canAttachExisting = (draft.initialGpx != null || draft.initialLink != null) && pendingSave == null
    val nearbySpots = remember(draft.coords, spots, canAttachExisting) {
        if (canAttachExisting) NearbySpots.find(draft.coords, spots) else emptyList()
    }
    val matchingSpots = remember(spots, spotQuery, showAllSpotsPicker) {
        if (!showAllSpotsPicker) {
            emptyList()
        } else {
            val q = spotQuery.trim().lowercase()
            spots.filter { q.isEmpty() || q in it.title.lowercase() || (it.locationLabel?.lowercase()?.contains(q) == true) }
                .take(8)
        }
    }

    LaunchedEffect(draft.title) {
        if (canEdit && title.isBlank() && draft.title.isNotBlank()) {
            title = draft.title
        }
    }

    Column(
        modifier = Modifier
            .fillMaxWidth()
            .verticalScroll(rememberScrollState())
            .navigationBarsPadding()
            .imePadding()
            .padding(horizontal = 20.dp)
            .padding(bottom = 24.dp),
        verticalArrangement = Arrangement.spacedBy(12.dp),
    ) {
        Row(
            modifier = Modifier.fillMaxWidth(),
            horizontalArrangement = Arrangement.SpaceBetween,
            verticalAlignment = Alignment.CenterVertically,
        ) {
            Column(modifier = Modifier.weight(1f)) {
                Text(
                    text = if (draft.initialGpx != null) "Import GPX route" else "New spot",
                    style = MaterialTheme.typography.titleLarge,
                    fontWeight = FontWeight.SemiBold,
                    color = SlateInk,
                )
                val subtitle = if (pendingSave != null) {
                    pendingSave.payload.locationLabel
                } else {
                    draft.locationLabel ?: if (draft.isResolvingPlace) "Looking up place…" else null
                }
                subtitle?.let {
                    Text(
                        text = it,
                        style = MaterialTheme.typography.bodySmall,
                        color = SlateMuted,
                        maxLines = 1,
                        overflow = TextOverflow.Ellipsis,
                    )
                }
                Text(
                    text = String.format(Locale.US, "%.5f, %.5f", draft.coords.lat, draft.coords.lng),
                    style = MaterialTheme.typography.labelSmall,
                    fontFamily = FontFamily.Monospace,
                    color = SlateSubtle,
                )
            }
            IconButton(onClick = onCancel, enabled = !isSubmitting) {
                Icon(imageVector = Icons.Outlined.Close, contentDescription = "Close draft")
            }
        }

        draft.initialGpx?.let { gpx ->
            val p = gpx.preview
            val stats = buildString {
                append(if (p.isLoop) "Loop" else "Point-to-point")
                append(" · ${formatTrackDistance(p.distanceM)}")
                p.elevationGainM?.let { append(" · +${formatTrackElevation(it)}") }
                if (p.waypoints.isNotEmpty()) {
                    append(" · ${p.waypoints.size} wpts")
                }
            }
            Surface(
                shape = RoundedCornerShape(12.dp),
                color = ForestGreenSoft,
                modifier = Modifier.fillMaxWidth(),
            ) {
                Row(
                    modifier = Modifier.padding(12.dp),
                    horizontalArrangement = Arrangement.spacedBy(10.dp),
                    verticalAlignment = Alignment.CenterVertically,
                ) {
                    Icon(
                        imageVector = Icons.Outlined.Route,
                        contentDescription = null,
                        tint = ForestGreenDark,
                    )
                    Column(modifier = Modifier.weight(1f)) {
                        Text(
                            text = gpx.filename,
                            style = MaterialTheme.typography.labelMedium,
                            color = ForestGreenDark,
                            fontWeight = FontWeight.SemiBold,
                            maxLines = 1,
                            overflow = TextOverflow.Ellipsis,
                        )
                        Text(
                            text = stats,
                            style = MaterialTheme.typography.bodySmall,
                            fontFamily = FontFamily.Monospace,
                            color = SlateInk,
                        )
                    }
                }
            }
        }

        draft.initialLink?.let { seed ->
            val display = remember(seed) { LinkHelpers.formatDisplay(seed.url, seed.title) }
            Surface(
                shape = RoundedCornerShape(12.dp),
                color = ForestGreenSoft,
                modifier = Modifier.fillMaxWidth(),
            ) {
                Row(
                    modifier = Modifier.padding(12.dp),
                    horizontalArrangement = Arrangement.spacedBy(10.dp),
                    verticalAlignment = Alignment.CenterVertically,
                ) {
                    Icon(
                        imageVector = Icons.Outlined.Link,
                        contentDescription = null,
                        tint = ForestGreen,
                    )
                    Column(modifier = Modifier.weight(1f)) {
                        Text(
                            text = "Link will be attached",
                            style = MaterialTheme.typography.labelSmall,
                            color = ForestGreen,
                            fontWeight = FontWeight.SemiBold,
                        )
                        Text(
                            text = display.primary,
                            style = MaterialTheme.typography.bodySmall,
                            color = SlateInk,
                            maxLines = 1,
                            overflow = TextOverflow.Ellipsis,
                        )
                    }
                }
            }
        }

        if (nearbySpots.isNotEmpty()) {
            Column(verticalArrangement = Arrangement.spacedBy(6.dp)) {
                Text(
                    text = if (draft.initialGpx != null) "Attach route to a nearby spot" else "Attach link to a nearby spot",
                    style = MaterialTheme.typography.labelMedium,
                    color = SlateMuted,
                )
                nearbySpots.forEach { match ->
                    Surface(
                        shape = RoundedCornerShape(12.dp),
                        color = SurfaceMuted,
                        modifier = Modifier
                            .fillMaxWidth()
                            .clickable(enabled = !isSubmitting) {
                                attachingSpotId = match.spot.id
                                scope.launch {
                                    try {
                                        onAttachToSpot(match.spot.id, title.trim().takeIf { it.isNotEmpty() })
                                    } finally {
                                        attachingSpotId = null
                                    }
                                }
                            },
                    ) {
                        Row(
                            modifier = Modifier.padding(horizontal = 12.dp, vertical = 10.dp),
                            horizontalArrangement = Arrangement.SpaceBetween,
                            verticalAlignment = Alignment.CenterVertically,
                        ) {
                            Row(
                                horizontalArrangement = Arrangement.spacedBy(8.dp),
                                verticalAlignment = Alignment.CenterVertically,
                                modifier = Modifier.weight(1f),
                            ) {
                                Icon(
                                    imageVector = Icons.Outlined.Place,
                                    contentDescription = null,
                                    tint = ForestGreen,
                                    modifier = Modifier.size(18.dp),
                                )
                                Column {
                                    Text(
                                        text = match.spot.title,
                                        style = MaterialTheme.typography.bodyMedium,
                                        fontWeight = FontWeight.Medium,
                                        color = SlateInk,
                                        maxLines = 1,
                                        overflow = TextOverflow.Ellipsis,
                                    )
                                    Text(
                                        text = "${NearbySpots.formatDistance(match.distanceMeters)} away",
                                        style = MaterialTheme.typography.labelSmall,
                                        color = SlateSubtle,
                                    )
                                }
                            }
                            Text(
                                text = if (attachingSpotId == match.spot.id) "Attaching…" else "Attach",
                                style = MaterialTheme.typography.labelMedium,
                                color = ForestGreen,
                                fontWeight = FontWeight.SemiBold,
                            )
                        }
                    }
                }
            }
        }

        if (pendingSave != null) {
            Surface(
                shape = RoundedCornerShape(12.dp),
                color = SurfaceMuted,
                modifier = Modifier.fillMaxWidth(),
            ) {
                Column(
                    modifier = Modifier.padding(12.dp),
                    verticalArrangement = Arrangement.spacedBy(4.dp),
                ) {
                    Text(
                        text = "The server may have saved this spot. Tap Retry save to recover without creating a duplicate.",
                        style = MaterialTheme.typography.bodySmall,
                        color = SlateInk,
                    )
                    if (pendingSave.hadGpxBeforeRestart && draft.initialGpx == null) {
                        Text(
                            text = "Your GPX file could not be kept across restart. Re-attach it from spot details after recovery.",
                            style = MaterialTheme.typography.bodySmall,
                            color = SlateMuted,
                        )
                    }
                }
            }
        }

        OutlinedTextField(
            value = pendingSave?.payload?.title ?: title,
            enabled = canEdit,
            onValueChange = { title = it },
            label = { Text("Name") },
            placeholder = { Text("e.g. Pedraforca, Estany de Banyoles") },
            singleLine = true,
            modifier = Modifier.fillMaxWidth(),
        )

        if (lists.isNotEmpty()) {
            Column(verticalArrangement = Arrangement.spacedBy(6.dp)) {
                Text("Lists", style = MaterialTheme.typography.labelMedium, color = SlateMuted)
                Row(
                    horizontalArrangement = Arrangement.spacedBy(8.dp),
                    modifier = Modifier.horizontalScroll(rememberScrollState()),
                ) {
                    lists.forEach { list ->
                        val picked = list.id in (pendingSave?.payload?.listIds ?: selectedLists)
                        FilterChip(
                            enabled = canEdit,
                            selected = picked,
                            onClick = {
                                selectedLists = if (picked) selectedLists - list.id else selectedLists + list.id
                            },
                            label = { Text(list.name) },
                            colors = FilterChipDefaults.filterChipColors(
                                selectedContainerColor = SlateInk,
                                selectedLabelColor = Color.White,
                            ),
                        )
                    }
                }
            }
        }

        OutlinedTextField(
            value = if (pendingSave == null) summary else pendingSave.payload.summary.orEmpty(),
            enabled = canEdit,
            onValueChange = { summary = it },
            label = { Text("Note (optional)") },
            placeholder = { Text("Why you saved it, best season, access tips…") },
            minLines = 2,
            maxLines = 4,
            modifier = Modifier.fillMaxWidth(),
        )

        Spacer(modifier = Modifier.height(4.dp))

        Row(
            modifier = Modifier.fillMaxWidth(),
            horizontalArrangement = Arrangement.spacedBy(10.dp),
        ) {
            OutlinedButton(
                onClick = onCancel,
                enabled = !isSubmitting,
                modifier = Modifier.weight(1f),
            ) {
                Text("Cancel")
            }
            Button(
                onClick = {
                    if (isSubmitting) return@Button
                    submitting = true
                    scope.launch {
                        try {
                            onSave(title, draft.locationLabel, summary, selectedLists, draft.initialLink)
                        } finally {
                            submitting = false
                        }
                    }
                },
                enabled = (title.isNotBlank() || pendingSave != null) && !isSubmitting,
                modifier = Modifier.weight(1f),
            ) {
                Text(
                    when {
                        isSubmitting -> "Saving…"
                        pendingSave != null -> "Retry save"
                        draft.initialGpx != null -> "Save as new hike"
                        else -> "Save spot"
                    },
                )
            }
        }

        if (canAttachExisting && spots.isNotEmpty()) {
            TextButton(
                onClick = { showAllSpotsPicker = !showAllSpotsPicker },
                enabled = !isSubmitting,
                modifier = Modifier.align(Alignment.CenterHorizontally),
            ) {
                Text(
                    text = if (showAllSpotsPicker) "Hide existing spots" else "Or attach to an existing spot…",
                    color = SlateMuted,
                )
            }
            if (showAllSpotsPicker) {
                Column(verticalArrangement = Arrangement.spacedBy(8.dp)) {
                    OutlinedTextField(
                        value = spotQuery,
                        enabled = !isSubmitting,
                        onValueChange = { spotQuery = it },
                        placeholder = { Text("Filter your spots…") },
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
                    matchingSpots.forEach { spot ->
                        Row(
                            modifier = Modifier
                                .fillMaxWidth()
                                .clickable(enabled = !isSubmitting) {
                                    attachingSpotId = spot.id
                                    scope.launch {
                                        try {
                                            onAttachToSpot(spot.id, title.trim().takeIf { it.isNotEmpty() })
                                        } finally {
                                            attachingSpotId = null
                                        }
                                    }
                                }
                                .padding(vertical = 8.dp),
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
                                    text = spot.title,
                                    style = MaterialTheme.typography.bodyMedium,
                                    fontWeight = FontWeight.Medium,
                                    maxLines = 1,
                                    overflow = TextOverflow.Ellipsis,
                                )
                                spot.locationLabel?.takeIf { it.isNotBlank() }?.let { loc ->
                                    Text(
                                        text = loc,
                                        style = MaterialTheme.typography.bodySmall,
                                        color = SlateSubtle,
                                        maxLines = 1,
                                        overflow = TextOverflow.Ellipsis,
                                    )
                                }
                            }
                        }
                        HorizontalDivider(color = BorderLight.copy(alpha = 0.5f))
                    }
                }
            }
        }
    }
}
