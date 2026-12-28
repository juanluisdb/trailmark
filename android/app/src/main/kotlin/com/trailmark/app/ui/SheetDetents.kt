package com.trailmark.app.ui

import kotlin.math.max
import kotlin.math.min

enum class SheetDetent {
    PEEK,
    HALF,
    FULL,
}

data class SheetAnchorOffsets(
    val fullTopPx: Float,
    val halfTopPx: Float,
    val peekTopPx: Float,
) {
    fun topFor(detent: SheetDetent): Float = when (detent) {
        SheetDetent.FULL -> fullTopPx
        SheetDetent.HALF -> halfTopPx
        SheetDetent.PEEK -> peekTopPx
    }

    fun visibleHeightFor(detent: SheetDetent, containerHeightPx: Float): Float =
        max(0f, containerHeightPx - topFor(detent))
}

fun computeSheetAnchors(
    containerHeightPx: Float,
    peekHeightPx: Float,
    fullTopInsetPx: Float,
    halfHeightFraction: Float = 0.46f,
): SheetAnchorOffsets {
    val safeHeight = max(containerHeightPx, 1f)
    val fullTop = fullTopInsetPx.coerceIn(0f, safeHeight * 0.25f)
    val peekTop = (safeHeight - peekHeightPx).coerceIn(fullTop, safeHeight)
    val desiredHalfTop = safeHeight * (1f - halfHeightFraction)
    val halfTop = desiredHalfTop.coerceIn(fullTop, peekTop)
    return SheetAnchorOffsets(
        fullTopPx = fullTop,
        halfTopPx = halfTop,
        peekTopPx = peekTop,
    )
}

fun computeSafeBottomMapPaddingDp(
    containerHeightDp: Float,
    topChromeDp: Float,
    sheetVisibleHeightDp: Float,
    minVisibleMapDp: Float = 160f,
): Float {
    val maxBottom = max(0f, containerHeightDp - topChromeDp - minVisibleMapDp)
    return min(max(0f, sheetVisibleHeightDp), maxBottom)
}
