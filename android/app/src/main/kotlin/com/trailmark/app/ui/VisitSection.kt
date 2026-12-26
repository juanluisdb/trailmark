package com.trailmark.app.ui

import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.size
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.material.icons.Icons
import androidx.compose.material.icons.filled.Star
import androidx.compose.material.icons.outlined.Add
import androidx.compose.material.icons.outlined.Book
import androidx.compose.material.icons.outlined.DeleteOutline
import androidx.compose.material.icons.outlined.Edit
import androidx.compose.material.icons.outlined.StarOutline
import androidx.compose.material3.Button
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
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.unit.dp
import com.trailmark.app.data.Visit
import com.trailmark.app.ui.theme.DangerRed
import com.trailmark.app.ui.theme.DraftAmber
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
    onAddVisit: suspend (visitedOn: String, rating: Int?, notes: String) -> Boolean,
    onUpdateVisit: suspend (visitId: String, visitedOn: String, rating: Int?, notes: String) -> Boolean,
    onDeleteVisit: (Visit) -> Unit,
) {
    var showAddForm by remember(spotId) { mutableStateOf(false) }
    var editingVisitId by remember(spotId) { mutableStateOf<String?>(null) }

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
                    imageVector = Icons.Outlined.Book,
                    contentDescription = null,
                    tint = SlateMuted,
                    modifier = Modifier.size(18.dp),
                )
                Text(
                    text = "Visits (${visits.size})",
                    style = MaterialTheme.typography.titleSmall,
                    fontWeight = FontWeight.SemiBold,
                    color = SlateInk,
                )
            }
            TextButton(onClick = {
                editingVisitId = null
                showAddForm = !showAddForm
            }) {
                Icon(
                    imageVector = Icons.Outlined.Add,
                    contentDescription = null,
                    modifier = Modifier.size(16.dp),
                )
                Text(if (showAddForm) "Close" else "Log visit")
            }
        }

        if (showAddForm) {
            VisitEditorCard(
                initialDate = LocalDate.now().toString(),
                initialRating = null,
                initialNotes = "",
                submitLabel = "Save visit",
                onSubmit = { date, rating, notes ->
                    val ok = onAddVisit(date, rating, notes)
                    if (ok) showAddForm = false
                    ok
                },
                onCancel = { showAddForm = false },
            )
        }

        if (visits.isEmpty() && !showAddForm) {
            Text(
                text = "Log a private note and rating once you hike or visit this spot.",
                style = MaterialTheme.typography.bodySmall,
                color = SlateSubtle,
            )
        }

        visits.forEach { visit ->
            if (editingVisitId == visit.id) {
                VisitEditorCard(
                    initialDate = visit.visitedOn,
                    initialRating = visit.rating,
                    initialNotes = visit.notes,
                    submitLabel = "Save changes",
                    onSubmit = { date, rating, notes ->
                        val ok = onUpdateVisit(visit.id, date, rating, notes)
                        if (ok) editingVisitId = null
                        ok
                    },
                    onCancel = { editingVisitId = null },
                )
            } else {
                Surface(
                    shape = RoundedCornerShape(12.dp),
                    color = SurfaceMuted,
                    modifier = Modifier.fillMaxWidth(),
                ) {
                    Column(
                        modifier = Modifier.padding(12.dp),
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
                            ) {
                                Text(
                                    text = visit.visitedOn,
                                    style = MaterialTheme.typography.labelLarge,
                                    fontWeight = FontWeight.SemiBold,
                                    color = SlateInk,
                                )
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
                                        showAddForm = false
                                        editingVisitId = visit.id
                                    },
                                    modifier = Modifier.size(34.dp),
                                ) {
                                    Icon(
                                        imageVector = Icons.Outlined.Edit,
                                        contentDescription = "Edit visit",
                                        tint = SlateMuted,
                                        modifier = Modifier.size(18.dp),
                                    )
                                }
                                IconButton(
                                    onClick = { onDeleteVisit(visit) },
                                    modifier = Modifier.size(34.dp),
                                ) {
                                    Icon(
                                        imageVector = Icons.Outlined.DeleteOutline,
                                        contentDescription = "Delete visit",
                                        tint = DangerRed,
                                        modifier = Modifier.size(18.dp),
                                    )
                                }
                            }
                        }
                        if (visit.notes.isNotBlank()) {
                            Text(
                                text = visit.notes,
                                style = MaterialTheme.typography.bodyMedium,
                                color = SlateInk,
                            )
                        }
                    }
                }
            }
        }
    }
}

@Composable
private fun VisitEditorCard(
    initialDate: String,
    initialRating: Int?,
    initialNotes: String,
    submitLabel: String,
    onSubmit: suspend (date: String, rating: Int?, notes: String) -> Boolean,
    onCancel: () -> Unit,
) {
    val scope = rememberCoroutineScope()
    var date by remember(initialDate) { mutableStateOf(initialDate) }
    var rating by remember(initialRating) { mutableStateOf(initialRating) }
    var notes by remember(initialNotes) { mutableStateOf(initialNotes) }
    var submitting by remember { mutableStateOf(false) }

    val dateValid = remember(date) {
        runCatching { LocalDate.parse(date.trim()) }.isSuccess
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
            OutlinedTextField(
                value = date,
                onValueChange = { date = it },
                label = { Text("Date (YYYY-MM-DD)") },
                isError = date.isNotBlank() && !dateValid,
                singleLine = true,
                modifier = Modifier.fillMaxWidth(),
            )
            Row(
                verticalAlignment = Alignment.CenterVertically,
                horizontalArrangement = Arrangement.spacedBy(4.dp),
            ) {
                Text(
                    text = "Rating:",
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
                label = { Text("Private notes") },
                placeholder = { Text("How was the trail, conditions, parking, food…") },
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
                                onSubmit(date, rating, notes)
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
