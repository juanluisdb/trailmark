package com.trailmark.app.ui

import org.junit.Assert.assertEquals
import org.junit.Test

class TrackFormattingTest {
    @Test
    fun formatsPositiveRangeWithEnDash() {
        assertEquals("1650–2320 m", formatElevationRange(1650.0, 2320.0))
    }

    @Test
    fun formatsNegativeMinRangeUnambiguously() {
        assertEquals("-7 to 90 m", formatElevationRange(-7.0, 90.0))
        assertEquals("-12 to -2 m", formatElevationRange(-12.0, -2.0))
    }

    @Test
    fun formatsFlatElevationAsSingleValue() {
        assertEquals("500 m", formatElevationRange(500.2, 499.8))
    }
}
