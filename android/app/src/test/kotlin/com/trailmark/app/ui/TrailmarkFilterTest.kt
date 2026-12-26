package com.trailmark.app.ui

import com.trailmark.app.data.SpotStatus
import com.trailmark.app.data.SpotSummary
import org.junit.Assert.assertEquals
import org.junit.Test

class TrailmarkFilterTest {

    private val spots = listOf(
        SpotSummary(
            id = "s1",
            title = "Estany de Banyoles",
            locationLabel = "Banyoles, Catalonia, Spain",
            lat = 42.126,
            lng = 2.755,
            status = SpotStatus.DONE,
            summary = "Easy sunrise walk around the lake",
            listIds = listOf("l_favs", "l_girona"),
            visitCount = 2,
            lastRating = 5,
            createdAt = "2026-12-20T10:00:00Z",
            updatedAt = "2026-12-20T10:00:00Z",
        ),
        SpotSummary(
            id = "s2",
            title = "Pedraforca",
            locationLabel = "Saldes, Catalonia, Spain",
            lat = 42.240,
            lng = 1.703,
            status = SpotStatus.WANT_TO_GO,
            summary = "Classic alpine ridge scramble",
            listIds = listOf("l_pyrenees"),
            visitCount = 0,
            lastRating = null,
            createdAt = "2026-12-21T10:00:00Z",
            updatedAt = "2026-12-21T10:00:00Z",
        ),
        SpotSummary(
            id = "s3",
            title = "Eus",
            locationLabel = "Occitanie, France",
            lat = 42.643,
            lng = 2.456,
            status = SpotStatus.WANT_TO_GO,
            summary = null,
            listIds = listOf("l_favs"),
            visitCount = 0,
            lastRating = null,
            createdAt = "2026-12-22T10:00:00Z",
            updatedAt = "2026-12-22T10:00:00Z",
        ),
    )

    @Test
    fun spotFilter_combinesStatusListAndSearchQuery() {
        val wantInFavs = filterSpots(
            spots = spots,
            statusFilter = SpotStatus.WANT_TO_GO,
            listFilterId = "l_favs",
            query = "",
        )
        assertEquals(listOf("s3"), wantInFavs.map { it.id })

        val queryByLocation = filterSpots(
            spots = spots,
            statusFilter = null,
            listFilterId = null,
            query = "france",
        )
        assertEquals(listOf("s3"), queryByLocation.map { it.id })

        val queryBySummary = filterSpots(
            spots = spots,
            statusFilter = SpotStatus.WANT_TO_GO,
            listFilterId = null,
            query = "scramble",
        )
        assertEquals(listOf("s2"), queryBySummary.map { it.id })
    }
}
