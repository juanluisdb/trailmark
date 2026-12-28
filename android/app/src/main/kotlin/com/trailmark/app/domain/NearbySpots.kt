package com.trailmark.app.domain

import com.trailmark.app.data.SpotSummary
import com.trailmark.app.map.LatLng
import java.util.Locale
import kotlin.math.atan2
import kotlin.math.cos
import kotlin.math.roundToInt
import kotlin.math.sin
import kotlin.math.sqrt

data class NearbySpotMatch(
    val spot: SpotSummary,
    val distanceMeters: Double,
)

object NearbySpots {
    private const val EARTH_RADIUS_M = 6_371_000.0

    fun haversineMeters(a: LatLng, b: LatLng): Double {
        val dLat = Math.toRadians(b.lat - a.lat)
        val dLng = Math.toRadians(b.lng - a.lng)
        val lat1 = Math.toRadians(a.lat)
        val lat2 = Math.toRadians(b.lat)
        val sinLat = sin(dLat / 2.0)
        val sinLng = sin(dLng / 2.0)
        val h = (sinLat * sinLat + cos(lat1) * cos(lat2) * sinLng * sinLng).coerceIn(0.0, 1.0)
        return 2.0 * EARTH_RADIUS_M * atan2(sqrt(h), sqrt(1.0 - h))
    }

    fun find(
        coords: LatLng,
        spots: List<SpotSummary>,
        maxMeters: Double = 2000.0,
        limit: Int = 3,
    ): List<NearbySpotMatch> = spots
        .map { spot -> NearbySpotMatch(spot, haversineMeters(coords, LatLng(spot.lat, spot.lng))) }
        .filter { it.distanceMeters <= maxMeters }
        .sortedBy { it.distanceMeters }
        .take(limit)

    fun formatDistance(meters: Double): String = if (meters < 1000.0) {
        "${meters.roundToInt()} m"
    } else {
        String.format(Locale.US, "%.1f km", meters / 1000.0)
    }
}
