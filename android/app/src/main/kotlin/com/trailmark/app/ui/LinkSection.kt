package com.trailmark.app.ui

import android.content.Intent
import android.net.Uri
import androidx.compose.foundation.clickable
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.ExperimentalLayoutApi
import androidx.compose.foundation.layout.FlowRow
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.Spacer
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.height
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.size
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.foundation.text.KeyboardOptions
import androidx.compose.material.icons.Icons
import androidx.compose.material.icons.automirrored.outlined.OpenInNew
import androidx.compose.material.icons.outlined.Add
import androidx.compose.material.icons.outlined.DeleteOutline
import androidx.compose.material.icons.outlined.Edit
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
import androidx.compose.ui.platform.LocalContext
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.text.input.KeyboardType
import androidx.compose.ui.text.style.TextOverflow
import androidx.compose.ui.unit.dp
import com.trailmark.app.data.SpotLink
import com.trailmark.app.domain.LinkHelpers
import com.trailmark.app.ui.theme.DangerRed
import com.trailmark.app.ui.theme.ForestGreen
import com.trailmark.app.ui.theme.ForestGreenSoft
import com.trailmark.app.ui.theme.SlateInk
import com.trailmark.app.ui.theme.SlateMuted
import com.trailmark.app.ui.theme.SlateSubtle
import com.trailmark.app.ui.theme.SurfaceMuted
import kotlinx.coroutines.launch
import okhttp3.HttpUrl.Companion.toHttpUrlOrNull

@Composable
fun LinkSection(
    spotId: String,
    links: List<SpotLink>,
    onAddLink: suspend (url: String, title: String?, labels: List<String>) -> Boolean,
    onUpdateLink: suspend (linkId: String, url: String, title: String?, labels: List<String>) -> Boolean,
    onDeleteLink: (SpotLink) -> Unit,
) {
    val context = LocalContext.current
    var showAddForm by remember(spotId) { mutableStateOf(false) }
    var editingLinkId by remember(spotId) { mutableStateOf<String?>(null) }

    Column(verticalArrangement = Arrangement.spacedBy(10.dp)) {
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
                    imageVector = Icons.Outlined.Link,
                    contentDescription = null,
                    tint = SlateMuted,
                    modifier = Modifier.size(18.dp),
                )
                Text(
                    text = "Links (${links.size})",
                    style = MaterialTheme.typography.titleSmall,
                    fontWeight = FontWeight.SemiBold,
                    color = SlateInk,
                )
            }
            TextButton(onClick = {
                editingLinkId = null
                showAddForm = !showAddForm
            }) {
                Icon(
                    imageVector = Icons.Outlined.Add,
                    contentDescription = null,
                    modifier = Modifier.size(16.dp),
                )
                Text(if (showAddForm) "Close" else "Add link")
            }
        }

        if (showAddForm) {
            LinkEditorCard(
                initialUrl = "",
                initialTitle = "",
                initialLabels = emptyList(),
                submitLabel = "Attach link",
                autoInferPresetsOnUrlChange = true,
                onSubmit = { url, title, labels ->
                    val ok = onAddLink(url, title, labels)
                    if (ok) showAddForm = false
                    ok
                },
                onCancel = { showAddForm = false },
            )
        }

        if (links.isEmpty() && !showAddForm) {
            Text(
                text = "Save Wikiloc routes, Google Maps pins, TikToks, or Instagram reels here.",
                style = MaterialTheme.typography.bodySmall,
                color = SlateSubtle,
            )
        }

        links.forEach { link ->
            if (editingLinkId == link.id) {
                LinkEditorCard(
                    initialUrl = link.url,
                    initialTitle = link.title.orEmpty(),
                    initialLabels = link.labels,
                    submitLabel = "Save link",
                    autoInferPresetsOnUrlChange = false,
                    onSubmit = { url, title, labels ->
                        val ok = onUpdateLink(link.id, url, title, labels)
                        if (ok) editingLinkId = null
                        ok
                    },
                    onCancel = { editingLinkId = null },
                )
            } else {
                LinkRowCard(
                    link = link,
                    onOpen = {
                        val safeUrl = link.url.trim().toHttpUrlOrNull() ?: return@LinkRowCard
                        if (safeUrl.scheme != "http" && safeUrl.scheme != "https") return@LinkRowCard
                        runCatching {
                            val intent = Intent(Intent.ACTION_VIEW, Uri.parse(safeUrl.toString()))
                            context.startActivity(intent)
                        }
                    },
                    onEdit = {
                        showAddForm = false
                        editingLinkId = link.id
                    },
                    onDelete = { onDeleteLink(link) },
                )
            }
        }
    }
}

@OptIn(ExperimentalLayoutApi::class)
@Composable
private fun LinkRowCard(
    link: SpotLink,
    onOpen: () -> Unit,
    onEdit: () -> Unit,
    onDelete: () -> Unit,
) {
    val display = remember(link.url, link.title) { LinkHelpers.formatDisplay(link.url, link.title) }

    Surface(
        shape = RoundedCornerShape(12.dp),
        color = SurfaceMuted,
        modifier = Modifier
            .fillMaxWidth()
            .clickable(onClick = onOpen),
    ) {
        Column(modifier = Modifier.padding(12.dp)) {
            Row(
                modifier = Modifier.fillMaxWidth(),
                horizontalArrangement = Arrangement.SpaceBetween,
                verticalAlignment = Alignment.Top,
            ) {
                Column(modifier = Modifier.weight(1f)) {
                    Text(
                        text = display.primary,
                        style = MaterialTheme.typography.bodyMedium,
                        fontWeight = FontWeight.Medium,
                        color = SlateInk,
                        maxLines = 2,
                        overflow = TextOverflow.Ellipsis,
                    )
                    Text(
                        text = "${link.kind.displayLabel} · ${display.host}",
                        style = MaterialTheme.typography.bodySmall,
                        color = SlateSubtle,
                        maxLines = 1,
                        overflow = TextOverflow.Ellipsis,
                    )
                }
                Row(verticalAlignment = Alignment.CenterVertically) {
                    IconButton(onClick = onOpen, modifier = Modifier.size(34.dp)) {
                        Icon(
                            imageVector = Icons.AutoMirrored.Outlined.OpenInNew,
                            contentDescription = "Open link",
                            tint = SlateMuted,
                            modifier = Modifier.size(18.dp),
                        )
                    }
                    IconButton(onClick = onEdit, modifier = Modifier.size(34.dp)) {
                        Icon(
                            imageVector = Icons.Outlined.Edit,
                            contentDescription = "Edit link",
                            tint = SlateMuted,
                            modifier = Modifier.size(18.dp),
                        )
                    }
                    IconButton(onClick = onDelete, modifier = Modifier.size(34.dp)) {
                        Icon(
                            imageVector = Icons.Outlined.DeleteOutline,
                            contentDescription = "Delete link",
                            tint = DangerRed,
                            modifier = Modifier.size(18.dp),
                        )
                    }
                }
            }

            if (link.labels.isNotEmpty()) {
                Spacer(modifier = Modifier.height(6.dp))
                FlowRow(
                    horizontalArrangement = Arrangement.spacedBy(6.dp),
                    verticalArrangement = Arrangement.spacedBy(4.dp),
                ) {
                    link.labels.forEach { label ->
                        Surface(
                            shape = RoundedCornerShape(999.dp),
                            color = ForestGreenSoft,
                        ) {
                            Text(
                                text = LinkHelpers.formatLabel(label),
                                style = MaterialTheme.typography.labelSmall,
                                color = ForestGreen,
                                modifier = Modifier.padding(horizontal = 8.dp, vertical = 3.dp),
                            )
                        }
                    }
                }
            }
        }
    }
}

@OptIn(ExperimentalLayoutApi::class)
@Composable
fun LinkEditorCard(
    initialUrl: String,
    initialTitle: String,
    initialLabels: List<String>,
    submitLabel: String,
    autoInferPresetsOnUrlChange: Boolean,
    onSubmit: suspend (url: String, title: String?, labels: List<String>) -> Boolean,
    onCancel: () -> Unit,
) {
    val scope = rememberCoroutineScope()
    val presetIds = remember { LinkHelpers.PRESETS.map { it.id }.toSet() }
    var url by remember(initialUrl) { mutableStateOf(initialUrl) }
    var title by remember(initialTitle) { mutableStateOf(initialTitle) }
    var selectedPresets by remember(initialLabels) {
        mutableStateOf(
            initialLabels
                .map { it.lowercase() }
                .filter { it in presetIds }
                .toSet(),
        )
    }
    var customLabelsText by remember(initialLabels) {
        mutableStateOf(
            initialLabels
                .filter { it.lowercase() !in presetIds }
                .joinToString(", "),
        )
    }
    var userTouchedPresets by remember { mutableStateOf(initialLabels.isNotEmpty()) }
    var submitting by remember { mutableStateOf(false) }

    Surface(
        shape = RoundedCornerShape(14.dp),
        color = SurfaceMuted,
        modifier = Modifier.fillMaxWidth(),
    ) {
        Column(
            modifier = Modifier.padding(12.dp),
            verticalArrangement = Arrangement.spacedBy(10.dp),
        ) {
            OutlinedTextField(
                value = url,
                onValueChange = { next ->
                    url = next
                    if (autoInferPresetsOnUrlChange && !userTouchedPresets) {
                        selectedPresets = LinkHelpers.defaultLabelsForUrl(next).toSet()
                    }
                },
                label = { Text("URL") },
                placeholder = { Text("https://wikiloc.com/… or TikTok / Maps") },
                singleLine = true,
                keyboardOptions = KeyboardOptions(keyboardType = KeyboardType.Uri),
                modifier = Modifier.fillMaxWidth(),
            )
            OutlinedTextField(
                value = title,
                onValueChange = { title = it },
                label = { Text("Title (optional)") },
                placeholder = { Text("e.g. Circular route via north ridge") },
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
                            userTouchedPresets = true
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
            OutlinedTextField(
                value = customLabelsText,
                onValueChange = { customLabelsText = it },
                label = { Text("Custom labels (optional, comma-separated)") },
                singleLine = true,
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
                        if (submitting) return@Button
                        val custom = customLabelsText
                            .split(',')
                            .map { it.trim() }
                            .filter { it.isNotEmpty() }
                        val allLabels = (selectedPresets.toList() + custom).distinct()
                        submitting = true
                        scope.launch {
                            try {
                                onSubmit(url, title.takeIf { it.isNotBlank() }, allLabels)
                            } finally {
                                submitting = false
                            }
                        }
                    },
                    enabled = url.isNotBlank() && !submitting,
                    modifier = Modifier.weight(1f),
                ) {
                    Text(if (submitting) "Saving…" else submitLabel)
                }
            }
        }
    }
}
