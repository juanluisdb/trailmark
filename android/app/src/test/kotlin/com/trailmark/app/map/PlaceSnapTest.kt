package com.trailmark.app.map

import kotlinx.serialization.json.JsonObject
import kotlinx.serialization.json.JsonPrimitive
import kotlinx.serialization.json.buildJsonArray
import kotlinx.serialization.json.buildJsonObject
import kotlinx.serialization.json.put
import org.junit.Assert.assertEquals
import org.junit.Assert.assertNull
import org.junit.Test
import org.maplibre.spatialk.geojson.Feature
import org.maplibre.spatialk.geojson.Point
import org.maplibre.spatialk.geojson.Position

class PlaceSnapTest {

    @Test
    fun placeSnap_prefersExactPoiOverNearbyTownAndIgnoresPolygons() {
        val candidates = listOf(
            RenderedPlaceCandidate(
                sourceLayer = "park",
                coords = null,
                name = "Parc Natural de la Zona Volcànica",
            ),
            RenderedPlaceCandidate(
                sourceLayer = "place",
                coords = LatLng(42.119, 2.765),
                name = "Banyoles",
                placeClass = "town",
            ),
            RenderedPlaceCandidate(
                sourceLayer = "poi",
                coords = LatLng(42.1261234, 2.7554321),
                name = "Club Natació Banyoles",
            ),
        )

        val hit = PlaceSnap.pickBest(candidates)
        assertEquals("Club Natació Banyoles", hit?.title)
        assertEquals(PlaceCategory.POI, hit?.category)
        assertEquals(LatLng(42.126123, 2.755432), hit?.coords)
    }

    @Test
    fun placeSnap_prefersMountainPeakWithElevationAndSkipsCountry() {
        val candidates = listOf(
            RenderedPlaceCandidate(
                sourceLayer = "place",
                coords = LatLng(40.0, -3.0),
                name = "Spain",
                placeClass = "country",
            ),
            RenderedPlaceCandidate(
                sourceLayer = "mountain_peak",
                coords = LatLng(42.631, 0.658),
                name = "Aneto",
                elevationMeters = 3404,
            ),
        )

        val hit = PlaceSnap.pickBest(candidates)
        assertEquals("Aneto", hit?.title)
        assertEquals(PlaceCategory.PEAK, hit?.category)
        assertEquals(3404, hit?.elevationMeters)
    }

    @Test
    fun placeSnap_returnsNullWhenOnlyExcludedPlaceClassesPresent() {
        val hit = PlaceSnap.pickBest(
            listOf(
                RenderedPlaceCandidate(
                    sourceLayer = "place",
                    coords = LatLng(41.8, 1.5),
                    name = "Catalonia",
                    placeClass = "state",
                ),
            ),
        )
        assertNull(hit)
    }

    @Test
    fun fromRenderedFeatures_ignoresRoadsAndNonPrimitivePropsAndPicksPeak() {
        val roadFeature = Feature(
            geometry = Point(Position(longitude = 1.70, latitude = 42.24)),
            properties = buildJsonObject {
                put("name", "C-16")
                put("class", "primary")
                put("nested", buildJsonArray { add(JsonPrimitive("x")) })
            },
        )
        val peakFeature = Feature(
            geometry = Point(Position(longitude = 1.7032, latitude = 42.2401)),
            properties = buildJsonObject {
                put("name", "Pedraforca")
                put("class", "peak")
                put("ele", 2506)
            },
        )

        val hit = PlaceSnap.fromRenderedFeatures(listOf(roadFeature, peakFeature))
        assertEquals("Pedraforca", hit?.title)
        assertEquals(PlaceCategory.PEAK, hit?.category)
        assertEquals(2506, hit?.elevationMeters)

        val onlyRoad = PlaceSnap.fromRenderedFeatures(listOf(roadFeature))
        assertNull(onlyRoad)
    }
}
