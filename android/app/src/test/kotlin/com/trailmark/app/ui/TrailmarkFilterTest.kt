package com.trailmark.app.ui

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
            summary = null,
            listIds = listOf("l_favs"),
            visitCount = 0,
            lastRating = null,
            createdAt = "2026-12-22T10:00:00Z",
            updatedAt = "2026-12-22T10:00:00Z",
        ),
    )

    @Test
    fun spotFilter_combinesVisitFilterListAndSearchQuery() {
        val unvisitedInFavs = filterSpots(
            spots = spots,
            visitFilter = VisitFilter.TO_EXPLORE,
            listFilterId = "l_favs",
            query = "",
        )
        assertEquals(listOf("s3"), unvisitedInFavs.map { it.id })

        val visited = filterSpots(
            spots = spots,
            visitFilter = VisitFilter.VISITED,
            listFilterId = null,
            query = "",
        )
        assertEquals(listOf("s1"), visited.map { it.id })

        val queryByLocation = filterSpots(
            spots = spots,
            visitFilter = VisitFilter.ALL,
            listFilterId = null,
            query = "france",
        )
        assertEquals(listOf("s3"), queryByLocation.map { it.id })

        val queryBySummary = filterSpots(
            spots = spots,
            visitFilter = VisitFilter.TO_EXPLORE,
            listFilterId = null,
            query = "scramble",
        )
        assertEquals(listOf("s2"), queryBySummary.map { it.id })
    }
}
