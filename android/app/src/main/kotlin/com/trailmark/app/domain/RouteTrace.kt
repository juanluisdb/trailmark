package com.trailmark.app.domain

import kotlin.math.cos
import kotlin.math.max
import kotlin.math.min

data class TracePoint(val x: Float, val y: Float)

data class ProjectedRouteTrace(
    val points: List<TracePoint>,
    val start: TracePoint,
)

fun projectRouteTrace(
    coords: List<List<Double>>,
    latitude: Double,
    width: Float,
    height: Float,
    padding: Float = 4f,
): ProjectedRouteTrace? {
    val cosLat = max(cos(Math.toRadians(latitude)), 0.1)
    val raw = ArrayList<Pair<Double, Double>>(coords.size)
    for (pair in coords) {
        if (pair.size < 2) continue
        val lng = pair[0]
        val lat = pair[1]
        if (lng.isFinite() && lat.isFinite()) {
            raw.add((lng * cosLat) to -lat)
        }
    }
    if (raw.size < 2) return null

    var minX = Double.POSITIVE_INFINITY
    var maxX = Double.NEGATIVE_INFINITY
    var minY = Double.POSITIVE_INFINITY
    var maxY = Double.NEGATIVE_INFINITY
    for ((x, y) in raw) {
        minX = min(minX, x)
        maxX = max(maxX, x)
        minY = min(minY, y)
        maxY = max(maxY, y)
    }

    val spanX = maxX - minX
    val spanY = maxY - minY
    if (spanX < 1e-9 && spanY < 1e-9) return null

    val innerW = max(width - padding * 2f, 1f).toDouble()
    val innerH = max(height - padding * 2f, 1f).toDouble()
    val scale = min(
        if (spanX > 1e-9) innerW / spanX else Double.POSITIVE_INFINITY,
        if (spanY > 1e-9) innerH / spanY else Double.POSITIVE_INFINITY,
    )
    if (!scale.isFinite()) return null

    val midX = minX + spanX / 2.0
    val midY = minY + spanY / 2.0
    val cx = width / 2.0
    val cy = height / 2.0
    val points = raw.map { (x, y) ->
        TracePoint(
            x = (cx + (x - midX) * scale).toFloat(),
            y = (cy + (y - midY) * scale).toFloat(),
        )
    }
    return ProjectedRouteTrace(points = points, start = points.first())
}
