package com.trailmark.app.domain

import org.junit.Assert.assertEquals
import org.junit.Assert.assertNotNull
import org.junit.Assert.assertNull
import org.junit.Assert.assertTrue
import org.junit.Test
import kotlin.math.cos

class RouteTraceTest {
    @Test
    fun returnsNullForFewerThanTwoPointsOrZeroSpan() {
        assertNull(projectRouteTrace(emptyList(), 42.0, 66f, 50f))
        assertNull(projectRouteTrace(listOf(listOf(1.7, 42.2)), 42.2, 66f, 50f))
        assertNull(projectRouteTrace(listOf(listOf(1.7, 42.2), listOf(1.7, 42.2)), 42.2, 66f, 50f))
    }

    @Test
    fun projectsLoopWithinBoundsWithLatitudeCorrection() {
        val coords = listOf(
            listOf(1.70, 42.24),
            listOf(1.72, 42.24),
            listOf(1.72, 42.26),
            listOf(1.70, 42.26),
            listOf(1.70, 42.24),
        )
        val trace = projectRouteTrace(coords, 42.25, 66f, 50f, padding = 4f)
        assertNotNull(trace)
        val pts = trace!!.points
        assertEquals(5, pts.size)
        for (pt in pts) {
            assertTrue(pt.x.isFinite() && pt.y.isFinite())
            assertTrue("x=${pt.x}", pt.x >= 3.99f && pt.x <= 62.01f)
            assertTrue("y=${pt.y}", pt.y >= 3.99f && pt.y <= 46.01f)
        }
        val w = pts.maxOf { it.x } - pts.minOf { it.x }
        val h = pts.maxOf { it.y } - pts.minOf { it.y }
        assertEquals(cos(Math.toRadians(42.25)), (w / h).toDouble(), 0.02)
    }

    @Test
    fun handlesVerticalLineWithoutNaN() {
        val trace = projectRouteTrace(
            listOf(listOf(2.0, 41.0), listOf(2.0, 41.5)),
            41.25,
            66f,
            50f,
            padding = 4f,
        )
        assertNotNull(trace)
        for (pt in trace!!.points) {
            assertTrue(pt.x.isFinite() && pt.y.isFinite())
        }
    }
}
