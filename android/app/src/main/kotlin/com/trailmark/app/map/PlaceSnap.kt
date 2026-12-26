package com.trailmark.app.map

import kotlinx.serialization.json.JsonObject
import kotlinx.serialization.json.JsonPrimitive
import kotlinx.serialization.json.contentOrNull
import kotlinx.serialization.json.doubleOrNull
import org.maplibre.spatialk.geojson.Feature
import org.maplibre.spatialk.geojson.Geometry
import org.maplibre.spatialk.geojson.Point
import kotlin.math.roundToInt

enum class PlaceCategory {
    PEAK,
    POI,
    WATER,
    PLACE,
    PARK,
}

data class LatLng(
    val lat: Double,
    val lng: Double,
)

data class SnappedPlaceHit(
    val title: String,
    val coords: LatLng,
    val elevationMeters: Int? = null,
    val category: PlaceCategory,
)

data class RenderedPlaceCandidate(
    val sourceLayer: String?,
    val coords: LatLng?,
    val name: String?,
    val placeClass: String? = null,
    val elevationMeters: Int? = null,
)

object PlaceSnap {
    private val layerPriority: Map<String, Pair<Int, PlaceCategory>> = mapOf(
        "mountain_peak" to (0 to PlaceCategory.PEAK),
        "poi" to (1 to PlaceCategory.POI),
        "water_name" to (2 to PlaceCategory.WATER),
        "place" to (3 to PlaceCategory.PLACE),
        "park" to (4 to PlaceCategory.PARK),
    )

    private val excludedPlaceClasses = setOf("continent", "country", "state")

    private val nonPlaceFeatureClasses = setOf(
        "motorway", "trunk", "primary", "secondary", "tertiary", "minor", "service",
        "track", "path", "rail", "transit", "ferry", "aerialway", "aeroway",
        "boundary", "building", "landcover", "landuse", "waterway",
    )

    fun pickBest(candidates: List<RenderedPlaceCandidate>): SnappedPlaceHit? {
        var bestRank = Int.MAX_VALUE
        var bestHit: SnappedPlaceHit? = null

        for (candidate in candidates) {
            val layer = candidate.sourceLayer ?: continue
            val (rank, category) = layerPriority[layer] ?: continue
            val coords = candidate.coords ?: continue
            val title = candidate.name?.trim()?.takeIf { it.isNotEmpty() } ?: continue
            if (layer == "place" && candidate.placeClass in excludedPlaceClasses) continue

            if (rank < bestRank) {
                bestRank = rank
                bestHit = SnappedPlaceHit(
                    title = title,
                    coords = LatLng(
                        lat = round6(coords.lat),
                        lng = round6(coords.lng),
                    ),
                    elevationMeters = candidate.elevationMeters?.takeIf { it > 0 },
                    category = category,
                )
            }
        }

        return bestHit
    }

    fun fromRenderedFeatures(
        features: List<Feature<Geometry, JsonObject?>>,
    ): SnappedPlaceHit? {
        val candidates = features.map { feature ->
            val point = feature.geometry as? Point
            val coords = point?.coordinates?.let { LatLng(it.latitude, it.longitude) }
            val props = feature.properties
            val name = props?.extractName()
            val placeClass = props?.stringProp("class")
            val ele = props?.doubleProp("ele")?.roundToInt()
            RenderedPlaceCandidate(
                sourceLayer = inferLayerFromProperties(props),
                coords = coords,
                name = name,
                placeClass = placeClass,
                elevationMeters = ele,
            )
        }
        return pickBest(candidates)
    }

    private fun JsonObject.stringProp(key: String): String? =
        (this[key] as? JsonPrimitive)?.contentOrNull

    private fun JsonObject.doubleProp(key: String): Double? =
        (this[key] as? JsonPrimitive)?.doubleOrNull

    private fun JsonObject.extractName(): String? {
        for (key in listOf("name", "name:latin", "name:en")) {
            val value = stringProp(key)?.trim()
            if (!value.isNullOrEmpty()) return value
        }
        return null
    }

    private fun inferLayerFromProperties(props: JsonObject?): String? {
        if (props == null) return null
        val cls = props.stringProp("class")
        if (props.doubleProp("ele") != null && (cls == null || cls == "peak" || cls == "mountain_peak")) {
            return "mountain_peak"
        }
        return when (cls) {
            "city", "town", "village", "hamlet", "suburb", "neighbourhood",
            "isolated_dwelling", "locality", "island", "country", "state", "continent",
            -> "place"
            "lake", "river", "pond", "reservoir", "bay", "sea", "ocean" -> "water_name"
            "national_park", "protected_area", "park" -> "park"
            null -> null
            in nonPlaceFeatureClasses -> null
            else -> "poi"
        }
    }

    private fun round6(value: Double): Double = kotlin.math.round(value * 1_000_000.0) / 1_000_000.0
}
