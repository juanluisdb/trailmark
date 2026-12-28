package com.trailmark.app.ui

import androidx.compose.foundation.clickable
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.ExperimentalLayoutApi
import androidx.compose.foundation.layout.FlowRow
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.Spacer
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.heightIn
import androidx.compose.foundation.layout.imePadding
import androidx.compose.foundation.layout.navigationBarsPadding
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.size
import androidx.compose.foundation.lazy.LazyColumn
import androidx.compose.foundation.lazy.items
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.material.icons.Icons
import androidx.compose.material.icons.outlined.AddLocationAlt
import androidx.compose.material.icons.outlined.Link
import androidx.compose.material.icons.outlined.Place
import androidx.compose.material.icons.outlined.Search
import androidx.compose.material3.Button
import androidx.compose.material3.ExperimentalMaterial3Api
import androidx.compose.material3.FilterChip
import androidx.compose.material3.FilterChipDefaults
import androidx.compose.material3.HorizontalDivider
import androidx.compose.material3.Icon
import androidx.compose.material3.MaterialTheme
import androidx.compose.material3.ModalBottomSheet
import androidx.compose.material3.OutlinedTextField
import androidx.compose.material3.Surface
import androidx.compose.material3.Text
import androidx.compose.material3.rememberModalBottomSheetState
import androidx.compose.runtime.Composable
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.setValue
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.text.style.TextOverflow
import androidx.compose.ui.unit.dp
import com.trailmark.app.data.SpotSummary
import com.trailmark.app.domain.LinkHelpers
import com.trailmark.app.ui.theme.BorderLight
import com.trailmark.app.ui.theme.ForestGreen
import com.trailmark.app.ui.theme.ForestGreenSoft
import com.trailmark.app.ui.theme.SlateInk
import com.trailmark.app.ui.theme.SlateMuted
import com.trailmark.app.ui.theme.SlateSubtle
import okhttp3.HttpUrl.Companion.toHttpUrlOrNull

@OptIn(ExperimentalMaterial3Api::class, ExperimentalLayoutApi::class)
@Composable
fun ShareIntakeSheet(
    pending: PendingShareLink,
    spots: List<SpotSummary>,
    onAttachToSpot: (spotId: String, title: String?, labels: List<String>) -> Unit,
    onCreateNewSpot: (title: String?, labels: List<String>) -> Unit,
    onDismiss: () -> Unit,
) {
    val sheetState = rememberModalBottomSheetState(skipPartiallyExpanded = true)
    val cleanUrlPreview = remember(pending.url) {
        val parsed = pending.url.toHttpUrlOrNull()
        if (parsed != null) {
            val host = parsed.host.removePrefix("www.")
            val path = parsed.encodedPath.trimEnd('/')
            if (path.isNotEmpty() && path != "/") "$host$path" else host
        } else {
            pending.url
        }
    }
    var title by remember(pending.url) { mutableStateOf(pending.suggestedTitle.orEmpty()) }
    var selectedPresets by remember(pending.url) { mutableStateOf(pending.defaultLabels.toSet()) }
    var spotQuery by remember { mutableStateOf("") }

    val matchingSpots = remember(spots, spotQuery) {
        val q = spotQuery.trim().lowercase()
        if (q.isEmpty()) {
            spots
        } else {
            spots.filter {
                q in it.title.lowercase() ||
                    (it.locationLabel?.lowercase()?.contains(q) == true)
            }
        }
    }

    ModalBottomSheet(
        onDismissRequest = onDismiss,
        sheetState = sheetState,
        containerColor = Color.White,
    ) {
        Column(
            modifier = Modifier
                .fillMaxWidth()
                .navigationBarsPadding()
                .imePadding()
                .padding(horizontal = 20.dp)
                .padding(bottom = 24.dp),
            verticalArrangement = Arrangement.spacedBy(12.dp),
        ) {
            Text(
                text = "Save link to Trailmark",
                style = MaterialTheme.typography.titleLarge,
                fontWeight = FontWeight.SemiBold,
                color = SlateInk,
            )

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
                        pending.sharedSnippet?.takeIf { it.isNotBlank() }?.let { snippet ->
                            Text(
                                text = snippet,
                                style = MaterialTheme.typography.bodyMedium,
                                fontWeight = FontWeight.Medium,
                                color = SlateInk,
                                maxLines = 2,
                                overflow = TextOverflow.Ellipsis,
                            )
                        }
                        Text(
                            text = cleanUrlPreview,
                            style = if (pending.sharedSnippet.isNullOrBlank()) {
                                MaterialTheme.typography.bodyMedium
                            } else {
                                MaterialTheme.typography.bodySmall
                            },
                            color = if (pending.sharedSnippet.isNullOrBlank()) SlateInk else SlateMuted,
                            maxLines = 1,
                            overflow = TextOverflow.Ellipsis,
                        )
                    }
                }
            }

            Button(
                onClick = {
                    onCreateNewSpot(title.takeIf { it.isNotBlank() }, selectedPresets.toList())
                },
                modifier = Modifier.fillMaxWidth(),
            ) {
                Icon(
                    imageVector = Icons.Outlined.AddLocationAlt,
                    contentDescription = null,
                    modifier = Modifier.size(18.dp),
                )
                Spacer(modifier = Modifier.size(8.dp))
                Text("Find place on map")
            }

            if (spots.isNotEmpty()) {
                HorizontalDivider(color = BorderLight)
                Text(
                    text = "Or attach to an existing spot",
                    style = MaterialTheme.typography.labelLarge,
                    color = SlateMuted,
                )
                OutlinedTextField(
                    value = spotQuery,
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
                LazyColumn(
                    modifier = Modifier
                        .fillMaxWidth()
                        .heightIn(max = 200.dp),
                ) {
                    items(matchingSpots, key = { it.id }) { spot ->
                        Row(
                            modifier = Modifier
                                .fillMaxWidth()
                                .clickable {
                                    onAttachToSpot(
                                        spot.id,
                                        title.takeIf { it.isNotBlank() },
                                        selectedPresets.toList(),
                                    )
                                }
                                .padding(vertical = 10.dp),
                            horizontalArrangement = Arrangement.spacedBy(10.dp),
                            verticalAlignment = Alignment.CenterVertically,
                        ) {
                            Icon(
                                imageVector = Icons.Outlined.Place,
                                contentDescription = null,
                                tint = ForestGreen,
                                modifier = Modifier.size(20.dp),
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

            HorizontalDivider(color = BorderLight)

            OutlinedTextField(
                value = title,
                onValueChange = { title = it },
                label = { Text("Link title (optional)") },
                placeholder = { Text("Leave blank or add a short note") },
                singleLine = true,
                modifier = Modifier.fillMaxWidth(),
            )

            FlowRow(
                horizontalArrangement = Arrangement.spacedBy(6.dp),
                verticalArrangement = Arrangement.spacedBy(4.dp),
            ) {
                LinkHelpers.PRESETS.forEach { preset ->
                    val picked = preset.id in selectedPresets
                    FilterChip(
                        selected = picked,
                        onClick = {
                            selectedPresets = if (picked) {
                                selectedPresets - preset.id
                            } else {
                                selectedPresets + preset.id
                            }
                        },
                        label = { Text(preset.label) },
                        colors = FilterChipDefaults.filterChipColors(
                            selectedContainerColor = ForestGreen,
                            selectedLabelColor = Color.White,
                        ),
                    )
                }
            }
        }
    }
}
