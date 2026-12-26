package com.trailmark.app.ui

import android.content.ClipData
import android.content.ClipboardManager
import android.content.Context
import android.content.Intent
import android.net.Uri
import androidx.compose.foundation.clickable
import androidx.compose.foundation.horizontalScroll
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Column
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
import androidx.compose.material.icons.outlined.Close
import androidx.compose.material.icons.outlined.ContentCopy
import androidx.compose.material.icons.outlined.DeleteOutline
import androidx.compose.material.icons.outlined.Directions
import androidx.compose.material.icons.outlined.Edit
import androidx.compose.material.icons.outlined.MyLocation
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
import androidx.compose.ui.platform.LocalContext
import androidx.compose.ui.text.font.FontFamily
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.text.style.TextOverflow
import androidx.compose.ui.unit.dp
import com.trailmark.app.data.PatchField
import com.trailmark.app.data.SpotDetail
import com.trailmark.app.data.SpotLink
import com.trailmark.app.data.SpotStatus
import com.trailmark.app.data.TrailList
import com.trailmark.app.data.Visit
import com.trailmark.app.domain.LinkHelpers
import com.trailmark.app.ui.theme.BorderLight
import com.trailmark.app.ui.theme.DangerRed
import com.trailmark.app.ui.theme.ForestGreen
import com.trailmark.app.ui.theme.SlateInk
import com.trailmark.app.ui.theme.SlateMuted
import com.trailmark.app.ui.theme.SlateSubtle
import com.trailmark.app.ui.theme.SurfaceMuted
import kotlinx.coroutines.launch
import java.util.Locale

@Composable
fun SpotDetailSheetContent(
    detail: SpotDetail,
    lists: List<TrailList>,
    onClose: () -> Unit,
    onUpdateMeta: suspend (
        title: String?,
        locationLabel: PatchField<String>,
        status: SpotStatus?,
        summary: PatchField<String>,
    ) -> Boolean,
    onStartMovePin: () -> Unit,
    onDeleteSpot: () -> Unit,
    onSetLists: (List<String>) -> Unit,
    onAddLink: suspend (url: String, title: String?, labels: List<String>) -> Boolean,
    onUpdateLink: suspend (linkId: String, url: String, title: String?, labels: List<String>) -> Boolean,
    onDeleteLink: (SpotLink) -> Unit,
    onAddVisit: suspend (visitedOn: String, rating: Int?, notes: String) -> Boolean,
    onUpdateVisit: suspend (visitId: String, visitedOn: String, rating: Int?, notes: String) -> Boolean,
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

    val coordsText = remember(detail.lat, detail.lng) {
        String.format(Locale.US, "%.5f, %.5f", detail.lat, detail.lng)
    }
    val scrollState = rememberScrollState()
    LaunchedEffect(detail.id) {
        scrollState.scrollTo(0)
    }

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
                    fontWeight = FontWeight.SemiBold,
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
                    label = { Text("Location label") },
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
                                        null,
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
                verticalAlignment = Alignment.Top,
            ) {
                Column(modifier = Modifier.weight(1f)) {
                    Text(
                        text = detail.title,
                        style = MaterialTheme.typography.titleLarge,
                        fontWeight = FontWeight.SemiBold,
                        color = SlateInk,
                    )
                    detail.locationLabel?.takeIf { it.isNotBlank() }?.let { loc ->
                        Text(
                            text = loc,
                            style = MaterialTheme.typography.bodySmall,
                            color = SlateMuted,
                            maxLines = 2,
                            overflow = TextOverflow.Ellipsis,
                        )
                    }
                    Row(
                        verticalAlignment = Alignment.CenterVertically,
                        horizontalArrangement = Arrangement.spacedBy(4.dp),
                        modifier = Modifier
                            .padding(top = 4.dp)
                            .clickable {
                                val cm = context.getSystemService(Context.CLIPBOARD_SERVICE) as? ClipboardManager
                                cm?.setPrimaryClip(ClipData.newPlainText("Coordinates", coordsText))
                                onCopiedCoords()
                            },
                    ) {
                        Text(
                            text = coordsText,
                            style = MaterialTheme.typography.labelSmall,
                            fontFamily = FontFamily.Monospace,
                            color = SlateSubtle,
                        )
                        Icon(
                            imageVector = Icons.Outlined.ContentCopy,
                            contentDescription = "Copy coordinates",
                            tint = SlateSubtle,
                            modifier = Modifier.size(13.dp),
                        )
                    }
                }
                Row {
                    IconButton(onClick = {
                        editTitle = detail.title
                        editLocationLabel = detail.locationLabel.orEmpty()
                        editSummary = detail.summary.orEmpty()
                        editingMeta = true
                    }) {
                        Icon(
                            imageVector = Icons.Outlined.Edit,
                            contentDescription = "Edit spot",
                            tint = SlateMuted,
                        )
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

            detail.summary?.takeIf { it.isNotBlank() }?.let { summary ->
                Text(
                    text = summary,
                    style = MaterialTheme.typography.bodyMedium,
                    color = SlateInk,
                )
            }
        }

        Row(
            modifier = Modifier.fillMaxWidth(),
            horizontalArrangement = Arrangement.spacedBy(8.dp),
        ) {
            Surface(
                shape = RoundedCornerShape(10.dp),
                color = ForestGreen,
                modifier = Modifier
                    .weight(1f)
                    .clickable {
                        val uri = LinkHelpers.buildGeoIntentUri(detail.lat, detail.lng, detail.title)
                        runCatching {
                            context.startActivity(Intent(Intent.ACTION_VIEW, Uri.parse(uri)))
                        }
                    },
            ) {
                Row(
                    modifier = Modifier.padding(horizontal = 14.dp, vertical = 10.dp),
                    horizontalArrangement = Arrangement.Center,
                    verticalAlignment = Alignment.CenterVertically,
                ) {
                    Icon(
                        imageVector = Icons.Outlined.Directions,
                        contentDescription = null,
                        tint = Color.White,
                        modifier = Modifier.size(18.dp),
                    )
                    Spacer(modifier = Modifier.size(6.dp))
                    Text(
                        text = "Directions",
                        style = MaterialTheme.typography.labelLarge,
                        color = Color.White,
                    )
                }
            }

            Surface(
                shape = RoundedCornerShape(10.dp),
                color = SurfaceMuted,
                modifier = Modifier
                    .weight(1f)
                    .clickable(onClick = onStartMovePin),
            ) {
                Row(
                    modifier = Modifier.padding(horizontal = 14.dp, vertical = 10.dp),
                    horizontalArrangement = Arrangement.Center,
                    verticalAlignment = Alignment.CenterVertically,
                ) {
                    Icon(
                        imageVector = Icons.Outlined.MyLocation,
                        contentDescription = null,
                        tint = SlateInk,
                        modifier = Modifier.size(18.dp),
                    )
                    Spacer(modifier = Modifier.size(6.dp))
                    Text(
                        text = "Move pin",
                        style = MaterialTheme.typography.labelLarge,
                        color = SlateInk,
                    )
                }
            }
        }

        Row(
            horizontalArrangement = Arrangement.spacedBy(8.dp),
            modifier = Modifier.horizontalScroll(rememberScrollState()),
        ) {
            SpotStatus.entries.forEach { status ->
                FilterChip(
                    selected = detail.status == status,
                    onClick = {
                        if (detail.status != status) {
                            scope.launch {
                                onUpdateMeta(null, PatchField.Missing, status, PatchField.Missing)
                            }
                        }
                    },
                    label = { Text(status.displayLabel) },
                    colors = FilterChipDefaults.filterChipColors(
                        selectedContainerColor = ForestGreen,
                        selectedLabelColor = Color.White,
                    ),
                )
            }
        }

        if (lists.isNotEmpty()) {
            Column(verticalArrangement = Arrangement.spacedBy(6.dp)) {
                Text("Lists", style = MaterialTheme.typography.labelMedium, color = SlateMuted)
                Row(
                    horizontalArrangement = Arrangement.spacedBy(8.dp),
                    modifier = Modifier.horizontalScroll(rememberScrollState()),
                ) {
                    lists.forEach { list ->
                        val active = list.id in detail.listIds
                        FilterChip(
                            selected = active,
                            onClick = {
                                val next = if (active) {
                                    detail.listIds.filter { it != list.id }
                                } else {
                                    detail.listIds + list.id
                                }
                                onSetLists(next)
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

        HorizontalDivider(color = BorderLight)

        LinkSection(
            spotId = detail.id,
            links = detail.links,
            onAddLink = onAddLink,
            onUpdateLink = onUpdateLink,
            onDeleteLink = onDeleteLink,
        )

        HorizontalDivider(color = BorderLight)

        VisitSection(
            spotId = detail.id,
            visits = detail.visits,
            onAddVisit = onAddVisit,
            onUpdateVisit = onUpdateVisit,
            onDeleteVisit = onDeleteVisit,
        )

        HorizontalDivider(color = BorderLight)

        TextButton(
            onClick = onDeleteSpot,
            modifier = Modifier.align(Alignment.Start),
        ) {
            Icon(
                imageVector = Icons.Outlined.DeleteOutline,
                contentDescription = null,
                tint = DangerRed,
                modifier = Modifier.size(18.dp),
            )
            Spacer(modifier = Modifier.size(6.dp))
            Text("Delete spot", color = DangerRed)
        }
    }
}
