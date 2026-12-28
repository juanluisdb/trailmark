package com.trailmark.app.ui

import androidx.compose.animation.core.Spring
import androidx.compose.animation.core.spring
import androidx.compose.foundation.background
import androidx.compose.foundation.clickable
import androidx.compose.foundation.gestures.AnchoredDraggableDefaults
import androidx.compose.foundation.gestures.AnchoredDraggableState
import androidx.compose.foundation.gestures.DraggableAnchors
import androidx.compose.foundation.gestures.Orientation
import androidx.compose.foundation.gestures.anchoredDraggable
import androidx.compose.foundation.gestures.animateTo
import androidx.compose.foundation.interaction.MutableInteractionSource
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.height
import androidx.compose.foundation.layout.offset
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.width
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.material3.Surface
import androidx.compose.runtime.Composable
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.runtime.Stable
import androidx.compose.runtime.remember
import androidx.compose.runtime.rememberCoroutineScope
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.geometry.Offset
import androidx.compose.ui.input.nestedscroll.NestedScrollConnection
import androidx.compose.ui.input.nestedscroll.NestedScrollSource
import androidx.compose.ui.input.nestedscroll.nestedScroll
import androidx.compose.ui.platform.LocalDensity
import androidx.compose.ui.semantics.Role
import androidx.compose.ui.semantics.contentDescription
import androidx.compose.ui.semantics.role
import androidx.compose.ui.semantics.semantics
import androidx.compose.ui.unit.IntOffset
import androidx.compose.ui.unit.Velocity
import androidx.compose.ui.unit.dp
import com.trailmark.app.ui.theme.BorderLight
import com.trailmark.app.ui.theme.SurfaceCanvas
import kotlinx.coroutines.launch
import kotlin.math.abs
import kotlin.math.max
import kotlin.math.roundToInt

private val SheetSpringSpec = spring<Float>(
    dampingRatio = Spring.DampingRatioNoBouncy,
    stiffness = Spring.StiffnessMediumLow,
)

@Stable
class TrailmarkSheetState(
    initialDetent: SheetDetent = SheetDetent.PEEK,
) {
    val draggableState: AnchoredDraggableState<SheetDetent> = AnchoredDraggableState(
        initialValue = initialDetent,
    )

    val currentDetent: SheetDetent
        get() = draggableState.currentValue

    val settledDetent: SheetDetent
        get() = draggableState.settledValue

    val targetDetent: SheetDetent
        get() = draggableState.targetValue

    fun currentTopPx(anchors: SheetAnchorOffsets): Float {
        val raw = draggableState.offset
        return if (raw.isNaN()) anchors.topFor(draggableState.targetValue) else raw
    }

    fun currentVisibleHeightPx(anchors: SheetAnchorOffsets, containerHeightPx: Float): Float =
        max(0f, containerHeightPx - currentTopPx(anchors))

    suspend fun animateTo(detent: SheetDetent) {
        draggableState.animateTo(detent, SheetSpringSpec)
    }
}

@Composable
fun rememberTrailmarkSheetState(
    initialDetent: SheetDetent = SheetDetent.PEEK,
): TrailmarkSheetState = remember { TrailmarkSheetState(initialDetent) }

fun nextDetentOnHandleTap(current: SheetDetent): SheetDetent = when (current) {
    SheetDetent.PEEK -> SheetDetent.HALF
    SheetDetent.HALF -> SheetDetent.FULL
    SheetDetent.FULL -> SheetDetent.HALF
}

fun resolveSheetFlingTarget(
    currentTopPx: Float,
    velocityYPxPerSec: Float,
    anchors: SheetAnchorOffsets,
    velocityThresholdPxPerSec: Float,
    hysteresisPx: Float = 12f,
): SheetDetent {
    if (velocityYPxPerSec < -velocityThresholdPxPerSec) {
        return when {
            currentTopPx > anchors.halfTopPx + hysteresisPx -> SheetDetent.HALF
            else -> SheetDetent.FULL
        }
    }
    if (velocityYPxPerSec > velocityThresholdPxPerSec) {
        return when {
            currentTopPx < anchors.halfTopPx - hysteresisPx -> SheetDetent.HALF
            else -> SheetDetent.PEEK
        }
    }
    val dFull = abs(currentTopPx - anchors.fullTopPx)
    val dHalf = abs(currentTopPx - anchors.halfTopPx)
    val dPeek = abs(currentTopPx - anchors.peekTopPx)
    return when {
        dPeek <= dHalf && dPeek <= dFull -> SheetDetent.PEEK
        dFull <= dHalf -> SheetDetent.FULL
        else -> SheetDetent.HALF
    }
}

@Composable
fun TrailmarkBottomSheet(
    sheetState: TrailmarkSheetState,
    anchors: SheetAnchorOffsets,
    containerHeightPx: Float,
    modifier: Modifier = Modifier,
    content: @Composable () -> Unit,
) {
    val density = LocalDensity.current
    val scope = rememberCoroutineScope()
    val flingVelocityThresholdPx = with(density) { 420.dp.toPx() }
    val hysteresisPx = with(density) { 12.dp.toPx() }

    LaunchedEffect(anchors) {
        val newAnchors = DraggableAnchors {
            SheetDetent.FULL at anchors.fullTopPx
            SheetDetent.HALF at anchors.halfTopPx
            SheetDetent.PEEK at anchors.peekTopPx
        }
        sheetState.draggableState.updateAnchors(
            newAnchors = newAnchors,
            newTarget = sheetState.draggableState.targetValue,
        )
    }

    val flingBehavior = AnchoredDraggableDefaults.flingBehavior(
        state = sheetState.draggableState,
        positionalThreshold = { distance -> distance * 0.35f },
        animationSpec = SheetSpringSpec,
    )

    val nestedScrollConnection = remember(sheetState, anchors, flingVelocityThresholdPx, hysteresisPx) {
        object : NestedScrollConnection {
            override fun onPreScroll(available: Offset, source: NestedScrollSource): Offset {
                val deltaY = available.y
                if (deltaY < 0f && source == NestedScrollSource.UserInput) {
                    val currentTop = sheetState.currentTopPx(anchors)
                    if (currentTop > anchors.fullTopPx + 0.5f) {
                        val consumedY = sheetState.draggableState.dispatchRawDelta(deltaY)
                        return Offset(0f, consumedY)
                    }
                }
                return Offset.Zero
            }

            override fun onPostScroll(
                consumed: Offset,
                available: Offset,
                source: NestedScrollSource,
            ): Offset {
                val deltaY = available.y
                if (deltaY > 0f && source == NestedScrollSource.UserInput) {
                    val consumedY = sheetState.draggableState.dispatchRawDelta(deltaY)
                    return Offset(0f, consumedY)
                }
                return Offset.Zero
            }

            override suspend fun onPreFling(available: Velocity): Velocity {
                val currentTop = sheetState.currentTopPx(anchors)
                if (available.y < 0f && currentTop > anchors.fullTopPx + 0.5f) {
                    val target = resolveSheetFlingTarget(
                        currentTopPx = currentTop,
                        velocityYPxPerSec = available.y,
                        anchors = anchors,
                        velocityThresholdPxPerSec = flingVelocityThresholdPx,
                        hysteresisPx = hysteresisPx,
                    )
                    sheetState.animateTo(target)
                    return available
                }
                return Velocity.Zero
            }

            override suspend fun onPostFling(consumed: Velocity, available: Velocity): Velocity {
                val currentTop = sheetState.currentTopPx(anchors)
                val settledTop = anchors.topFor(sheetState.settledDetent)
                if (abs(currentTop - settledTop) > 1f) {
                    val target = resolveSheetFlingTarget(
                        currentTopPx = currentTop,
                        velocityYPxPerSec = available.y,
                        anchors = anchors,
                        velocityThresholdPxPerSec = flingVelocityThresholdPx,
                        hysteresisPx = hysteresisPx,
                    )
                    sheetState.animateTo(target)
                    return available
                }
                return Velocity.Zero
            }
        }
    }

    val sheetHeightDp = with(density) { max(1f, containerHeightPx - anchors.fullTopPx).toDp() }
    val handleInteractionSource = remember { MutableInteractionSource() }

    Surface(
        shape = RoundedCornerShape(topStart = 24.dp, topEnd = 24.dp),
        color = SurfaceCanvas,
        shadowElevation = 10.dp,
        modifier = modifier
            .fillMaxWidth()
            .height(sheetHeightDp)
            .offset { IntOffset(0, sheetState.currentTopPx(anchors).roundToInt()) }
            .nestedScroll(nestedScrollConnection),
    ) {
        Column(modifier = Modifier.fillMaxSize()) {
            Box(
                modifier = Modifier
                    .fillMaxWidth()
                    .height(48.dp)
                    .anchoredDraggable(
                        state = sheetState.draggableState,
                        orientation = Orientation.Vertical,
                        flingBehavior = flingBehavior,
                    )
                    .clickable(
                        interactionSource = handleInteractionSource,
                        indication = null,
                        onClick = {
                            val next = nextDetentOnHandleTap(sheetState.targetDetent)
                            scope.launch { sheetState.animateTo(next) }
                        },
                    )
                    .semantics {
                        role = Role.Button
                        contentDescription = when (sheetState.targetDetent) {
                            SheetDetent.PEEK -> "Expand sheet"
                            SheetDetent.HALF -> "Expand sheet to full height"
                            SheetDetent.FULL -> "Collapse sheet to half height"
                        }
                    },
                contentAlignment = Alignment.Center,
            ) {
                Box(
                    modifier = Modifier
                        .width(38.dp)
                        .height(4.dp)
                        .background(BorderLight, RoundedCornerShape(999.dp)),
                )
            }

            Box(
                modifier = Modifier
                    .fillMaxWidth()
                    .weight(1f),
            ) {
                content()
            }
        }
    }
}
