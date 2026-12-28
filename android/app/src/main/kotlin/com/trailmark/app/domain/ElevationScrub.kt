package com.trailmark.app.domain

import com.trailmark.app.data.TrackPoint
import kotlin.math.abs
import kotlin.math.max
import kotlin.math.min
import kotlin.math.roundToInt

data class ElevationScrubReading(
    val index: Int,
    val point: TrackPoint,
    val eleM: Double,
    val distM: Double,
    val gradePct: Int?,
)

fun findTrackPointAtFraction(
    points: List<TrackPoint>,
    fraction: Float,
): ElevationScrubReading? {
    if (!fraction.isFinite()) return null
    val elePoints = if (points.all { it.eleM != null && it.eleM.isFinite() }) {
        points
    } else {
        points.filter { it.eleM != null && it.eleM.isFinite() }
    }
    if (elePoints.size < 2) return null

    val clamped = fraction.coerceIn(0f, 1f)
    val startDist = elePoints.first().distM
    val endDist = elePoints.last().distM
    val distSpan = max(endDist - startDist, 1.0)
    val targetDist = startDist + clamped * distSpan

    var bestIdx = 0
    var bestDiff = Double.POSITIVE_INFINITY
    for (i in elePoints.indices) {
        val diff = abs(elePoints[i].distM - targetDist)
        if (diff < bestDiff) {
            bestDiff = diff
            bestIdx = i
        }
    }

    val chosen = elePoints[bestIdx]
    val lo = elePoints[max(0, bestIdx - 2)]
    val hi = elePoints[min(elePoints.lastIndex, bestIdx + 2)]
    val dd = hi.distM - lo.distM
    val gradePct = if (dd >= 10.0) {
        (((hi.eleM!! - lo.eleM!!) / dd) * 100.0).roundToInt()
    } else {
        null
    }

    return ElevationScrubReading(
        index = bestIdx,
        point = chosen,
        eleM = chosen.eleM!!,
        distM = chosen.distM,
        gradePct = gradePct,
    )
}
