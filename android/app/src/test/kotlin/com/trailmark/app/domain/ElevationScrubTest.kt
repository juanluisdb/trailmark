package com.trailmark.app.domain

import com.trailmark.app.data.TrackPoint
import org.junit.Assert.assertEquals
import org.junit.Assert.assertNotNull
import org.junit.Assert.assertNull
import org.junit.Test

class ElevationScrubTest {
    private val samplePoints = listOf(
        TrackPoint(lat = 42.240, lng = 1.703, eleM = 1000.0, distM = 0.0),
        TrackPoint(lat = 42.242, lng = 1.705, eleM = 1050.0, distM = 500.0),
        TrackPoint(lat = 42.244, lng = 1.707, eleM = 1100.0, distM = 1000.0),
        TrackPoint(lat = 42.246, lng = 1.709, eleM = 1150.0, distM = 1500.0),
        TrackPoint(lat = 42.248, lng = 1.711, eleM = 1100.0, distM = 2000.0),
    )

    @Test
    fun returnsNullWhenInsufficientElevationPoints() {
        assertNull(findTrackPointAtFraction(emptyList(), 0.5f))
        assertNull(
            findTrackPointAtFraction(
                listOf(
                    TrackPoint(42.0, 1.0, null, 0.0),
                    TrackPoint(42.1, 1.1, 500.0, 100.0),
                ),
                0.5f,
            ),
        )
    }

    @Test
    fun clampsOutOfRangeFractionsAndComputesGrade() {
        val start = findTrackPointAtFraction(samplePoints, -0.4f)
        assertNotNull(start)
        assertEquals(0, start!!.index)
        assertEquals(1000.0, start.eleM, 1e-6)
        assertEquals(10, start.gradePct)

        val end = findTrackPointAtFraction(samplePoints, 1.8f)
        assertNotNull(end)
        assertEquals(4, end!!.index)
        assertEquals(1100.0, end.eleM, 1e-6)
        assertEquals(0, end.gradePct)
    }

    @Test
    fun picksNearestDistancePointAndGradeAtMidpoint() {
        val mid = findTrackPointAtFraction(samplePoints, 0.52f)
        assertNotNull(mid)
        assertEquals(2, mid!!.index)
        assertEquals(1000.0, mid.distM, 1e-6)
        assertEquals(5, mid.gradePct)
    }

    @Test
    fun returnsNullOnNonFiniteFractionAndHandlesNonZeroStartDistance() {
        assertNull(findTrackPointAtFraction(samplePoints, Float.NaN))
        assertNull(findTrackPointAtFraction(samplePoints, Float.POSITIVE_INFINITY))

        val offsetPoints = listOf(
            TrackPoint(lat = 42.240, lng = 1.703, eleM = 1000.0, distM = 1000.0),
            TrackPoint(lat = 42.244, lng = 1.707, eleM = 1100.0, distM = 2000.0),
            TrackPoint(lat = 42.248, lng = 1.711, eleM = 1200.0, distM = 3000.0),
        )
        val mid = findTrackPointAtFraction(offsetPoints, 0.5f)
        assertNotNull(mid)
        assertEquals(1, mid!!.index)
        assertEquals(2000.0, mid.distM, 1e-6)
    }
}
