package com.trailmark.app.ui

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
import androidx.compose.foundation.rememberScrollState
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.foundation.verticalScroll
import androidx.compose.material.icons.Icons
import androidx.compose.material.icons.outlined.Close
import androidx.compose.material.icons.outlined.Link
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
import androidx.compose.runtime.Composable
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.rememberCoroutineScope
import androidx.compose.runtime.setValue
import kotlinx.coroutines.launch
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.text.font.FontFamily
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.text.style.TextOverflow
import androidx.compose.ui.unit.dp
import com.trailmark.app.data.SpotStatus
import com.trailmark.app.data.TrailList
import com.trailmark.app.domain.LinkHelpers
import com.trailmark.app.ui.theme.ForestGreen
import com.trailmark.app.ui.theme.ForestGreenSoft
import com.trailmark.app.ui.theme.SlateInk
import com.trailmark.app.ui.theme.SlateMuted
import com.trailmark.app.ui.theme.SlateSubtle
import java.util.Locale

@Composable
fun DraftSpotSheetContent(
    draft: DraftSpot,
    lists: List<TrailList>,
    pendingSave: DraftSave?,
    saving: Boolean,
    onSave: suspend (
        title: String,
        locationLabel: String?,
        status: SpotStatus,
        summary: String,
        listIds: Set<String>,
        initialLink: DraftLinkSeed?,
    ) -> Boolean,
    onCancel: () -> Unit,
) {
    val scope = rememberCoroutineScope()
    var title by remember(draft.id) { mutableStateOf(draft.title) }
    var status by remember(draft.id) { mutableStateOf(draft.status) }
    var summary by remember(draft.id) { mutableStateOf(draft.summary) }
    var selectedLists by remember(draft.id) { mutableStateOf(draft.listIds) }
    var submitting by remember(draft.id) { mutableStateOf(false) }

    val isSubmitting = submitting || saving
    val canEdit = !isSubmitting && pendingSave == null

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
                    text = "New spot",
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

        OutlinedTextField(
            value = pendingSave?.payload?.title ?: title,
            enabled = canEdit,
            onValueChange = { title = it },
            label = { Text("Name") },
            placeholder = { Text("e.g. Pedraforca, Estany de Banyoles") },
            singleLine = true,
            modifier = Modifier.fillMaxWidth(),
        )

        Row(
            horizontalArrangement = Arrangement.spacedBy(8.dp),
            modifier = Modifier.horizontalScroll(rememberScrollState()),
        ) {
            SpotStatus.entries.forEach { option ->
                FilterChip(
                    enabled = canEdit,
                    selected = (pendingSave?.payload?.status ?: status) == option,
                    onClick = { status = option },
                    label = { Text(option.displayLabel) },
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
                        val picked = list.id in (pendingSave?.listIds ?: selectedLists)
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
                            onSave(title, draft.locationLabel, status, summary, selectedLists, draft.initialLink)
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
                        else -> "Save spot"
                    },
                )
            }
        }
    }
}
