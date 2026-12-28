package com.trailmark.app.ui

import androidx.compose.ui.unit.dp
import com.trailmark.app.map.trackBoundsCameraFit
import org.junit.Assert.assertEquals
import org.junit.Assert.assertTrue
import org.junit.Test

class SheetDetentsTest {
    @Test
    fun anchorsStayOrderedOnStandardPhoneHeight() {
        val anchors = computeSheetAnchors(
            containerHeightPx = 2400f,
            peekHeightPx = 360f,
            fullTopInsetPx = 140f,
            halfHeightFraction = 0.46f,
        )
        assertTrue(anchors.fullTopPx < anchors.halfTopPx)
        assertTrue(anchors.halfTopPx < anchors.peekTopPx)
        assertEquals(2400f * 0.54f, anchors.halfTopPx, 0.5f)
        assertEquals(2040f, anchors.peekTopPx, 0.5f)
    }

    @Test
    fun anchorsClampGracefullyOnVeryShortLandscapeViewport() {
        val anchors = computeSheetAnchors(
            containerHeightPx = 400f,
            peekHeightPx = 360f,
            fullTopInsetPx = 120f,
        )
        assertTrue(anchors.fullTopPx <= anchors.halfTopPx)
        assertTrue(anchors.halfTopPx <= anchors.peekTopPx)
    }

    @Test
    fun safeBottomPaddingLeavesMinimumVisibleMapStrip() {
        val half = computeSafeBottomMapPaddingDp(
            containerHeightDp = 900f,
            topChromeDp = 64f,
            sheetVisibleHeightDp = 414f,
        )
        assertEquals(414f, half, 0.1f)

        val full = computeSafeBottomMapPaddingDp(
            containerHeightDp = 900f,
            topChromeDp = 64f,
            sheetVisibleHeightDp = 820f,
            minVisibleMapDp = 160f,
        )
        assertEquals(676f, full, 0.1f)
    }

    @Test
    fun handleTapCyclesPeekHalfFullHalf() {
        assertEquals(SheetDetent.HALF, nextDetentOnHandleTap(SheetDetent.PEEK))
        assertEquals(SheetDetent.FULL, nextDetentOnHandleTap(SheetDetent.HALF))
        assertEquals(SheetDetent.HALF, nextDetentOnHandleTap(SheetDetent.FULL))
    }

    @Test
    fun flingTargetRespectsDirectionAndNearestDetent() {
        val anchors = computeSheetAnchors(
            containerHeightPx = 2000f,
            peekHeightPx = 300f,
            fullTopInsetPx = 100f,
            halfHeightFraction = 0.46f,
        )
        assertEquals(
            SheetDetent.HALF,
            resolveSheetFlingTarget(anchors.peekTopPx - 20f, -900f, anchors, 400f),
        )
        assertEquals(
            SheetDetent.FULL,
            resolveSheetFlingTarget(anchors.halfTopPx - 20f, -900f, anchors, 400f),
        )
        assertEquals(
            SheetDetent.HALF,
            resolveSheetFlingTarget(anchors.fullTopPx + 20f, 900f, anchors, 400f),
        )
        assertEquals(
            SheetDetent.PEEK,
            resolveSheetFlingTarget(anchors.halfTopPx + 20f, 900f, anchors, 400f),
        )
        assertEquals(
            SheetDetent.HALF,
            resolveSheetFlingTarget(anchors.halfTopPx + 40f, 0f, anchors, 400f),
        )
    }

    @Test
    fun trackBoundsCameraFitLeavesCameraPaddingNullToAvoidDoubleInsets() {
        val fit = trackBoundsCameraFit()
        assertEquals(null, fit.cameraPadding)
        assertEquals(28.dp, fit.fitPadding.top)
    }
}
